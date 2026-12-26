import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Row } from '../../db/connection.ts';
import { can } from '../../../shared/permissions.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { addDays, lastDay, nextMonth, previousMonth, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, list, listQuery, month, optionalText, parse, rupees } from '../../lib/input.ts';
import { countUnbilled, now } from '../billing/core.ts';
import { above, key, method, past, person } from '../billing/payments.ts';
import { balanceBefore, closedThrough, figures, sentBefore } from './core.ts';

const SALARY = "(source='advance' OR (source='expense' AND source_id IN (SELECT id FROM expenses WHERE staff_id IS NOT NULL)))";
/** For people who may not see salaries: one salary total for each day and account. */
const HIDDEN = `SELECT day,method,kind,amount,source,source_id FROM money_moves WHERE NOT (${SALARY}) UNION ALL SELECT day,method,'salaries',sum(amount),'salaries',0 FROM money_moves WHERE ${SALARY} GROUP BY day,method`;

const DETAIL: Record<string, string> = {
  expense: 'SELECT description d FROM expenses WHERE id=?', advance: 'SELECT s.name d FROM staff_advances a JOIN staff s ON s.id=a.staff_id WHERE a.id=?', transfer: 'SELECT note d FROM transfers WHERE id=?', count: 'SELECT reason d FROM cash_counts WHERE id=?',
  payment: 'SELECT s.name d FROM payments p JOIN students s ON s.id=p.student_id WHERE p.id=?', deposit: 'SELECT s.name d FROM deposit_entries e JOIN students s ON s.id=e.student_id WHERE e.id=?',
};

export const accountRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'accounts.read' } } as const, write = { config: { access: 'accounts.write' } } as const, close = { config: { access: 'months.close' } } as const;
  const balance = (m: string) => balanceBefore(db, m, addDays(today(), 1));

  app.get('/api/accounts', read, () => ({
    today: today(), closed: closedThrough(db),
    accounts: db.all<Row>("SELECT * FROM money_accounts ORDER BY method='Cash' DESC,method='Bank transfer' DESC,method DESC").map((a) => ({ ...a, balance: balance(a.method) })),
    lastCount: db.one('SELECT * FROM cash_counts ORDER BY id DESC') ?? null,
    // Cash that people say they already paid, but which does not count until the bill is approved.
    waitingCash: db.one<{ n: number }>("SELECT coalesce(sum(total),0) n FROM expenses WHERE status='Pending' AND pay_method='Cash'")!.n,
    undated: db.one<{ n: number }>("SELECT coalesce(sum(amount),0) n FROM payments WHERE method='Imported'")!.n,
  }));
  app.post('/api/accounts/opening', close, (req) => {
    const b = parse(z.object({ method, amount: rupees, date: past }), req.body);
    return db.tx(() => {
      const before = db.one<Row>('SELECT opening,opening_on FROM money_accounts WHERE method=?', b.method)!;
      db.run('UPDATE money_accounts SET opening=?,opening_on=? WHERE method=?', b.amount, b.date, b.method);
      audit(db, actorOf(req), 'update', 'opening balance', b.method, before, { opening: b.amount, opening_on: b.date });
      return { ok: true };
    });
  });
  app.get('/api/account-moves', read, (req) => {
    const q = parse(listQuery.extend({ method: method.optional() }), req.query);
    const page = list(db, q, { select: 'm.*', from: `(${can(req.user!.role, 'salaries.read') ? 'SELECT * FROM money_moves' : HIDDEN}) m`, where: q.method ? ['m.method=?'] : [], args: q.method ? [q.method] : [], search: ['m.kind', 'm.day'], sorts: { date: 'm.day', amount: 'm.amount' }, defaultSort: ['date', 'desc'], id: 'm.source,m.source_id,m.amount' });
    // Looked up only for the rows on this page.
    return { ...page, items: page.items.map((m, i) => ({ ...m, id: i, detail: DETAIL[m.source] ? db.one<{ d: string }>(DETAIL[m.source]!, m.source_id)?.d ?? '' : '' })) };
  });
  /** Moving money between your own accounts is neither income nor spending. */
  app.post('/api/transfers', write, (req, reply) => {
    const b = parse(z.object({ from: method, to: method, amount: above, date: past, note: optionalText(200), request_key: key }), req.body);
    if (b.from === b.to) throw new AppError('Choose two accounts.', 400, 'invalid', { to: 'Choose a different account.' });
    const id = db.tx(() => {
      const old = sentBefore(db, 'transfers', b.request_key, (r) => r.amount === b.amount && r.from_method === b.from);
      if (old) return old.id as number;
      const by = person(req), { id } = db.run('INSERT INTO transfers(moved_on,from_method,to_method,amount,note,recorded_by,recorded_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?)', b.date, b.from, b.to, b.amount, b.note, by.id, by.name, b.request_key, now());
      audit(db, actorOf(req), 'create', 'transfer', id, null, { from: b.from, to: b.to, amount: b.amount, date: b.date, note: b.note });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.get('/api/cash-counts', read, (req) => list(db, parse(listQuery, req.query), { select: 'c.*', from: 'cash_counts c', search: ['c.reason', 'c.recorded_name'], sorts: { date: 'c.id' }, defaultSort: ['date', 'desc'], id: 'c.id' }));
  /** After a count, the cash balance is what was counted. The difference is kept with its reason. */
  app.post('/api/cash-counts', write, (req, reply) => {
    const b = parse(z.object({ counted: rupees, reason: optionalText(300), request_key: key }), req.body);
    const saved = db.tx(() => {
      const old = sentBefore(db, 'cash_counts', b.request_key, (r) => r.counted === b.counted);
      if (old) return old;
      if (db.one<Row>("SELECT opening_on FROM money_accounts WHERE method='Cash'")!.opening_on === null) fail('The owner must enter the opening cash balance first.');
      const expected = balance('Cash'), difference = b.counted - expected, by = person(req);
      if (difference && !b.reason) throw new AppError('Say why the cash is different.', 400, 'invalid', { reason: `The records say PKR ${(expected / 100).toLocaleString('en-US')}. Count again, or say why it is different.` });
      const { id } = db.run('INSERT INTO cash_counts(counted_on,expected,counted,difference,reason,recorded_by,recorded_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?)', today(), expected, b.counted, difference, b.reason, by.id, by.name, b.request_key, now());
      audit(db, actorOf(req), 'create', 'cash count', id, null, { expected, counted: b.counted, difference, reason: b.reason });
      return { id, difference };
    });
    return reply.code(201).send({ ok: true, id: saved.id, difference: saved.difference });
  });

  /** What still has to be finished before a month can be closed. */
  const blockers = (m: string) => {
    const end = lastDay(m), n = (sql: string, ...a: string[]) => db.one<{ n: number }>(sql, ...a)!.n;
    return [
      [n("SELECT count(*) n FROM expenses WHERE status='Pending' AND (spent_on<=? OR pay_on<=?)", end, end), 'expenses waiting for a decision', '/expenses?status=Waiting'],
      [n("SELECT count(*) n FROM invoices WHERE state='Draft' AND month<=?", m), 'draft invoices not issued', '/invoices?status=Draft'],
    ].filter(([count]) => count).map(([count, what, to]) => ({ count, what, to }));
  };
  const totals = (m: string) => { const f = figures(db, `${m}-01`, lastDay(m)); return { billedNet: f.billedNet, receivedNet: f.receivedNet, spending: f.spending.reduce((n, s) => n + s.amount, 0), accountsChange: f.accountsChange }; };
  app.get('/api/month-closes', { config: { access: 'budgets.read' } }, (req) => {
    const q = parse(z.object({ month: month.optional() }), req.query), closed = closedThrough(db), m = closed ? nextMonth(closed) : q.month ?? previousMonth(today().slice(0, 7));
    return {
      closed, first: !closed, next: { month: m, ended: lastDay(m) < today(), blockers: blockers(m), unbilled: countUnbilled(db, m), totals: totals(m) },
      items: db.all<Row>('SELECT * FROM month_closes ORDER BY month DESC').map((c) => { const saved = JSON.parse(c.totals); return { id: Number(c.month.replace('-', '')), month: c.month, closed_name: c.closed_name, closed_at: c.closed_at, ...saved, unchanged: JSON.stringify(saved) === JSON.stringify(totals(c.month)) }; }),
    };
  });
  app.post('/api/month-closes', close, (req, reply) => {
    const b = parse(z.object({ month, accept_unbilled: z.boolean().default(false) }), req.body);
    db.tx(() => {
      const closed = closedThrough(db);
      if (closed && b.month !== nextMonth(closed)) fail(b.month <= closed ? 'That month is already closed.' : 'Close the months in order.', 409, 'rule');
      if (lastDay(b.month) >= today()) fail('This month has not ended yet.');
      const left = blockers(b.month);
      if (left.length) fail(`Finish these first: ${left.map((x) => `${x.count} ${x.what}`).join(', ')}.`, 409, 'rule');
      if (countUnbilled(db, b.month) && !b.accept_unbilled) fail('Some residents who stayed that month have no invoice. Create the invoices, or confirm that they should not be billed.', 409, 'unbilled');
      const t = totals(b.month), by = person(req);
      db.run('INSERT INTO month_closes(month,closed_by,closed_name,closed_at,totals) VALUES(?,?,?,?,?)', b.month, by.id, by.name, now(), JSON.stringify(t));
      audit(db, actorOf(req), 'create', 'month close', b.month, null, t);
    });
    return reply.code(201).send({ ok: true });
  });
};

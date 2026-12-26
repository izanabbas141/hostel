import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { nextMonth, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, month, parse, rupees, text, whole } from '../../lib/input.ts';
import { getSetting } from '../../lib/settings.ts';
import { addLine, applyCredit, buildMonth, issueInvoice, now, overdueBefore, STATUS } from './core.ts';

const STATUSES = ['Draft', 'Issued', 'Partly paid', 'Paid', 'Overdue', 'Cancelled'] as const;
export const COLUMNS = `i.id,i.number,i.student_id,i.month,i.days,i.issued_on,i.due_date,i.state,i.total,i.paid,i.total-i.paid balance,i.imported,s.name student_name`;

export function invoiceDetail(db: Db, id: number, studentId: number | null = null) {
  const invoice = db.one<Row>(`SELECT ${COLUMNS},s.phone student_phone,${STATUS} status FROM invoices i JOIN students s ON s.id=i.student_id WHERE i.id=?`, overdueBefore(db), id);
  if (!invoice || (studentId !== null && (invoice.student_id !== studentId || invoice.state === 'Draft'))) return fail('Record not found', 404, 'not_found');
  return {
    ...invoice,
    lines: db.all('SELECT id,kind,label,detail,amount FROM invoice_lines WHERE invoice_id=? ORDER BY id', id),
    payments: db.all(`SELECT p.id,p.receipt_no,p.kind,p.paid_on,p.method,a.amount FROM (SELECT payment_id,sum(amount) amount FROM allocations WHERE invoice_id=? GROUP BY payment_id) a JOIN payments p ON p.id=a.payment_id ORDER BY p.id`, id),
  };
}

export const invoiceRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'fees.read' } } as const, write = { config: { access: 'fees.write' } } as const;
  const find = (id: number) => db.one<Row>('SELECT * FROM invoices WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');

  app.get('/api/invoices', read, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(STATUSES).optional(), month: month.optional(), student: whole(1).optional() }), req.query), cutoff = overdueBefore(db);
    const where: string[] = [], args: (string | number)[] = [cutoff];
    if (q.status) { where.push('i.status=?'); args.push(q.status); }
    if (q.month) { where.push('i.month=?'); args.push(q.month); }
    if (q.student) { where.push('i.student_id=?'); args.push(q.student); }
    return list(db, q, {
      select: 'i.*', from: `(SELECT ${COLUMNS},${STATUS} status FROM invoices i JOIN students s ON s.id=i.student_id) i`, where, args,
      search: ['i.student_name', "printf('INV-%06d',i.number)"],
      sorts: { number: 'i.number', resident: 'i.student_name COLLATE NOCASE', month: 'i.month', due: 'i.due_date', total: 'i.total', balance: 'i.balance' },
      defaultSort: ['month', 'desc'], id: 'i.id',
    });
  });
  app.get('/api/invoices/:id', read, (req) => {
    const id = idOf(req.params);
    return { ...invoiceDetail(db, id), pending: db.all("SELECT id,type,amount,reason FROM approvals WHERE status='Pending' AND type IN ('discount','cancel_invoice') AND subject_id=?", id) };
  });

  const checkMonth = (m: string) => { if (m > nextMonth(today().slice(0, 7))) fail('Invoices can be made up to one month ahead.'); };
  const preview = (m: string) => {
    const all = buildMonth(db, m), ready = all.filter((x) => !x.problems.length);
    return { month: m, ready, waiting: all.filter((x) => x.problems.length), total: ready.reduce((n, x) => n + x.total, 0) };
  };
  app.get('/api/invoice-runs/preview', read, (req) => {
    const { month: m } = parse(z.object({ month }), req.query);
    checkMonth(m);
    const dueDay = getSetting(db, 'fees.due_day');
    return { ...preview(m), existing: db.one<{ n: number }>("SELECT count(*) n FROM invoices WHERE month=? AND state!='Cancelled'", m)!.n, due_date: dueDay ? `${m}-${String(dueDay).padStart(2, '0')}` : null };
  });
  /** Safe to repeat: a resident who already has an invoice for the month is skipped. */
  app.post('/api/invoice-runs', write, (req, reply) => {
    const b = parse(z.object({ month, due_date: day, draft: z.boolean().default(false), expected_count: whole(0), expected_total: z.number().int() }), req.body);
    checkMonth(b.month);
    if (b.due_date < `${b.month}-01`) throw new AppError('Choose a due date in or after this month.', 400, 'invalid', { due_date: 'Choose a due date in or after this month.' });
    const created = db.tx(() => {
      const { ready, total } = preview(b.month);
      if (ready.length && (ready.length !== b.expected_count || total !== b.expected_total)) fail('Something changed since the preview. Check the new amounts, then save again.', 409, 'changed');
      return ready.map((x) => {
        const { id } = db.run("INSERT INTO invoices(student_id,month,days,due_date,state,created_at) VALUES(?,?,?,?,'Draft',?)", x.student_id, b.month, x.days, b.due_date, now());
        for (const l of x.lines) addLine(db, id, l);
        if (!b.draft) issueInvoice(db, id, b.due_date);
        audit(db, actorOf(req), 'create', 'invoice', id, null, { resident: x.name, month: b.month, total: x.total, state: b.draft ? 'Draft' : 'Issued' });
        return id;
      });
    });
    return reply.code(201).send({ ok: true, created: created.length, ids: created });
  });

  app.post('/api/invoices/:id/issue', write, (req) => {
    const id = idOf(req.params), b = parse(z.object({ due_date: day }), req.body);
    return db.tx(() => {
      find(id);
      const number = issueInvoice(db, id, b.due_date);
      audit(db, actorOf(req), 'update', 'invoice', id, { state: 'Draft' }, { state: 'Issued', number, due_date: b.due_date });
      return { ok: true };
    });
  });
  app.post('/api/invoices/:id/charges', write, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ label: text(80), amount: rupees.refine((n) => n > 0, 'Enter an amount above zero.') }), req.body);
    db.tx(() => {
      const invoice = find(id);
      if (invoice.state === 'Cancelled') fail('A cancelled invoice cannot change.');
      addLine(db, id, { kind: 'custom', label: b.label, detail: 'Added later', amount: b.amount });
      if (invoice.state === 'Issued') applyCredit(db, invoice.student_id);
      audit(db, actorOf(req), 'create', 'invoice charge', id, null, b);
    });
    return reply.code(201).send({ ok: true });
  });
  app.put('/api/invoices/:id/due-date', write, (req) => {
    const id = idOf(req.params), b = parse(z.object({ due_date: day }), req.body);
    return db.tx(() => {
      const before = find(id);
      if (before.state === 'Cancelled') fail('A cancelled invoice cannot change.');
      db.run('UPDATE invoices SET due_date=? WHERE id=?', b.due_date, id);
      audit(db, actorOf(req), 'update', 'invoice', id, { due_date: before.due_date }, b);
      return { ok: true };
    });
  });
  /** A draft was never sent, so it can be dropped directly. An issued invoice needs the owner's approval. */
  app.post('/api/invoices/:id/discard', write, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      if (find(id).state !== 'Draft') fail('Only a draft can be discarded. Ask the owner to cancel an issued invoice.');
      db.run("UPDATE invoices SET state='Cancelled' WHERE id=?", id);
      audit(db, actorOf(req), 'update', 'invoice', id, { state: 'Draft' }, { state: 'Cancelled' });
      return { ok: true };
    });
  });

  const late = () => db.all<Row>(`SELECT ${COLUMNS} FROM invoices i JOIN students s ON s.id=i.student_id WHERE i.state='Issued' AND i.paid<i.total AND i.due_date<?
    AND NOT EXISTS(SELECT 1 FROM invoice_lines l WHERE l.invoice_id=i.id AND l.kind='late_fee') ORDER BY i.due_date,i.id`, overdueBefore(db));
  app.get('/api/late-fees', read, () => ({ amount: getSetting(db, 'fees.late_fee'), grace_days: getSetting(db, 'fees.grace_days'), items: late() }));
  /** Adds the flat late fee once to each chosen overdue invoice. */
  app.post('/api/late-fees', write, (req, reply) => {
    const b = parse(z.object({ invoice_ids: z.array(whole(1)).min(1, 'Choose at least one invoice.').max(1000) }), req.body);
    const amount = getSetting(db, 'fees.late_fee');
    if (amount === null) return fail('The late fee is not set. The owner can set it on the Settings page.');
    const added = db.tx(() => {
      const allowed = new Map(late().map((i) => [i.id, i]));
      return b.invoice_ids.filter((id) => allowed.has(id)).map((id) => {
        addLine(db, id, { kind: 'late_fee', label: 'Late fee', detail: '', amount });
        applyCredit(db, allowed.get(id)!.student_id);
        audit(db, actorOf(req), 'create', 'late fee', id, null, { amount });
        return id;
      });
    });
    return reply.code(201).send({ ok: true, added: added.length });
  });
};

import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { lastDay, monthName, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, month, optionalText, parse, text } from '../../lib/input.ts';
import { above, key, method, past, person } from '../billing/payments.ts';
import { closedThrough, decideExpense, enterExpense, payExpense, sentBefore } from './core.ts';

/** The salary in force on a month's last day. */
const RATE = `(SELECT amount FROM staff_salaries x WHERE x.staff_id=s.id AND x.starts_on<=? ORDER BY x.starts_on DESC LIMIT 1)`;

export const salaryRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'salaries.read' } } as const, manage = { config: { access: 'salaries.manage' } } as const;
  const find = (id: number) => db.one<Row>('SELECT * FROM staff WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const bill = (id: number, m: string) => db.one<Row>("SELECT * FROM expenses WHERE staff_id=? AND salary_month=? AND status!='Rejected' AND reversed=0 AND reverses_id IS NULL", id, m);

  app.get('/api/staff', read, (req) => {
    const { month: m } = parse(z.object({ month: month.default(today().slice(0, 7)) }), req.query);
    return { month: m, items: db.all(`SELECT s.*,${RATE} salary,e.id expense_id,e.total billed,e.paid FROM staff s LEFT JOIN expenses e ON e.staff_id=s.id AND e.salary_month=? AND e.status!='Rejected' AND e.reversed=0 AND e.reverses_id IS NULL
      ORDER BY s.left_on IS NOT NULL,s.name COLLATE NOCASE`, lastDay(m), m).map((s) => ({ ...s, works: s.joined_on <= lastDay(m) && (!s.left_on || s.left_on >= `${m}-01`) })) };
  });
  const body = z.object({ name: text(120), job: text(80), phone: optionalText(40), joined_on: day, left_on: z.union([z.literal('').transform(() => null), day]).nullish() });
  const check = (b: z.output<typeof body>) => { if (b.left_on && b.left_on < b.joined_on) throw new AppError('Check the dates.', 400, 'invalid', { left_on: 'This is before the day they joined.' }); };
  app.post('/api/staff', manage, (req, reply) => {
    const b = parse(body.extend({ salary: above }), req.body);
    check(b);
    const id = db.tx(() => {
      const { id } = db.run('INSERT INTO staff(name,job,phone,joined_on,left_on) VALUES(?,?,?,?,?)', b.name, b.job, b.phone, b.joined_on, b.left_on ?? null);
      db.run('INSERT INTO staff_salaries(staff_id,amount,starts_on) VALUES(?,?,?)', id, b.salary, b.joined_on);
      audit(db, actorOf(req), 'create', 'staff', id, null, b);
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/staff/:id', manage, (req) => {
    const id = idOf(req.params), b = parse(body, req.body);
    check(b);
    return db.tx(() => {
      const before = find(id);
      db.run('UPDATE staff SET name=?,job=?,phone=?,joined_on=?,left_on=? WHERE id=?', b.name, b.job, b.phone, b.joined_on, b.left_on ?? null, id);
      audit(db, actorOf(req), 'update', 'staff', id, before, { ...b, left_on: b.left_on ?? null });
      return { ok: true };
    });
  });
  app.post('/api/staff/:id/salary', manage, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ amount: above, starts_on: day }), req.body);
    db.tx(() => {
      find(id);
      if (db.one('SELECT 1 x FROM staff_salaries WHERE staff_id=? AND starts_on=?', id, b.starts_on)) throw new AppError('Check the date.', 400, 'invalid', { starts_on: 'A salary already starts on this day.' });
      db.run('INSERT INTO staff_salaries(staff_id,amount,starts_on) VALUES(?,?,?)', id, b.amount, b.starts_on);
      audit(db, actorOf(req), 'create', 'salary', id, null, b);
    });
    return reply.code(201).send({ ok: true });
  });
  /** Pays all or part of one month's salary. The bill is the salary the owner set, so it needs no further approval. Only the owner may pay a different total. */
  app.post('/api/staff/:id/pay', { config: { access: 'salaries.pay' } }, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ month, amount: above, date: past, method, reference: optionalText(200), request_key: key, total: above.nullish(), note: optionalText(200) }), req.body), by = person(req);
    if (b.month > today().slice(0, 7)) throw new AppError('Check the month.', 400, 'invalid', { month: 'This month has not started.' });
    db.tx(() => {
      const s = find(id), old = sentBefore(db, 'expense_payments', b.request_key, (r) => r.amount === b.amount);
      if (old) return;
      let e = bill(id, b.month);
      if (e && b.total && b.total !== e.total) fail('This month\'s salary was already entered with another total. Reverse it first.');
      if (!e) {
        if (s.joined_on > lastDay(b.month) || (s.left_on && s.left_on < `${b.month}-01`)) fail(`${s.name} did not work here in that month.`);
        const rate = db.one<Row>(`SELECT ${RATE} n FROM staff s WHERE s.id=?`, lastDay(b.month), id)!.n as number | null;
        if (b.total && b.total !== rate && req.user!.role !== 'owner') fail('Only the owner can pay a different total.', 403, 'forbidden');
        const total = b.total ?? rate ?? fail('The owner must set this salary first.');
        if (b.total && b.total !== rate && !b.note) throw new AppError('Say why.', 400, 'invalid', { note: 'Say why the total is different.' });
        const closed = closedThrough(db), end = lastDay(b.month), category = db.one<{ id: number }>("SELECT id FROM expense_categories WHERE key='salaries'")!.id;
        const made = enterExpense(db, {
          // The cost belongs to the month that was worked, unless that month is closed.
          spent_on: (closed && b.month <= closed) || end > today() ? today() : end, description: `Salary for ${monthName(b.month)}, ${s.name}`, notes: b.note, lines: [{ category_id: category, amount: total, note: '' }], staff_id: id, salary_month: b.month, key: null,
        }, by);
        decideExpense(db, made, true, 'Salary set by the owner', by);
        e = bill(id, b.month)!;
      }
      if (b.amount > e.total - e.paid) throw new AppError('Check the amount.', 400, 'invalid', { amount: `Only PKR ${(e.total - e.paid) / 100} is left to pay for this month.` });
      payExpense(db, { expense_id: e.id, amount: b.amount, date: b.date, method: b.method, reference: b.reference, key: b.request_key }, by);
      audit(db, actorOf(req), 'create', 'salary payment', id, null, { month: b.month, amount: b.amount, total: e.total, date: b.date, method: b.method });
    });
    return reply.code(201).send({ ok: true });
  });
};

import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { lastDay, monthName, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, month, optionalText, parse, rupees, text } from '../../lib/input.ts';
import { above, key, method, past, person } from '../billing/payments.ts';
import { addAdvance, advanceLeft, closedThrough, decideExpense, enterExpense, payExpense, sentBefore } from './core.ts';

/** The salary in force on a month's last day. */
const RATE = `(SELECT amount FROM staff_salaries x WHERE x.staff_id=s.id AND x.starts_on<=? ORDER BY x.starts_on DESC LIMIT 1)`;

export const salaryRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'salaries.read' } } as const, manage = { config: { access: 'salaries.manage' } } as const;
  const find = (id: number) => db.one<Row>('SELECT * FROM staff WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const bill = (id: number, m: string) => db.one<Row>("SELECT * FROM expenses WHERE staff_id=? AND salary_month=? AND status!='Rejected' AND reversed=0 AND reverses_id IS NULL", id, m);

  app.get('/api/staff', read, (req) => {
    const { month: m } = parse(z.object({ month: month.default(today().slice(0, 7)) }), req.query);
    return { month: m, items: db.all(`SELECT s.*,${RATE} salary,(SELECT coalesce(sum(amount),0) FROM staff_advances a WHERE a.staff_id=s.id) advance,e.id expense_id,e.total billed,e.paid FROM staff s LEFT JOIN expenses e ON e.staff_id=s.id AND e.salary_month=? AND e.status!='Rejected' AND e.reversed=0 AND e.reverses_id IS NULL
      ORDER BY s.left_on IS NOT NULL,s.name COLLATE NOCASE`, lastDay(m), m).map((s) => ({ ...s, works: s.joined_on <= lastDay(m) && (!s.left_on || s.left_on >= `${m}-01`) })) };
  });
  const body = z.object({ name: text(120), job: text(80), phone: optionalText(40), joined_on: day, left_on: z.union([z.literal('').transform(() => null), day]).nullish(),
    duty: optionalText(200), emergency: optionalText(200), address: optionalText(300), notes: optionalText(1000) });
  const check = (b: z.output<typeof body>) => { if (b.left_on && b.left_on < b.joined_on) throw new AppError('Check the dates.', 400, 'invalid', { left_on: 'This is before the day they joined.' }); };
  app.post('/api/staff', manage, (req, reply) => {
    const b = parse(body.extend({ salary: above }), req.body);
    check(b);
    const id = db.tx(() => {
      const { id } = db.run('INSERT INTO staff(name,job,phone,joined_on,left_on,duty,emergency,address,notes) VALUES(?,?,?,?,?,?,?,?,?)', b.name, b.job, b.phone, b.joined_on, b.left_on ?? null, b.duty, b.emergency, b.address, b.notes);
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
      db.run('UPDATE staff SET name=?,job=?,phone=?,joined_on=?,left_on=?,duty=?,emergency=?,address=?,notes=? WHERE id=?', b.name, b.job, b.phone, b.joined_on, b.left_on ?? null, b.duty, b.emergency, b.address, b.notes, id);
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
    const id = idOf(req.params), b = parse(z.object({ month, amount: rupees, from_advance: z.union([z.literal('').transform(() => 0), rupees]).nullish().transform((v) => v ?? 0), date: past, method, reference: optionalText(200), request_key: key, total: above.nullish(), note: optionalText(200) }), req.body), by = person(req);
    if (!b.amount && !b.from_advance) throw new AppError('Check the amount.', 400, 'invalid', { amount: 'Enter an amount above zero.' });
    if (b.month > today().slice(0, 7)) throw new AppError('Check the month.', 400, 'invalid', { month: 'This month has not started.' });
    db.tx(() => {
      const s = find(id), old = sentBefore(db, 'expense_payments', b.request_key, (r) => r.amount === (b.amount || b.from_advance));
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
      if (b.from_advance > advanceLeft(db, id)) throw new AppError('Check the advance.', 400, 'invalid', { from_advance: `Only PKR ${advanceLeft(db, id) / 100} of the advance is left.` });
      if (b.amount + b.from_advance > e.total - e.paid) throw new AppError('Check the amount.', 400, 'invalid', { amount: `Only PKR ${(e.total - e.paid) / 100} is left to pay for this month.` });
      const pay = { expense_id: e.id as number, date: b.date, method: b.method };
      if (b.amount) payExpense(db, { ...pay, amount: b.amount, reference: b.reference, key: b.request_key }, by);
      if (b.from_advance) {
        // The advance comes back to the account and pays the salary at the same moment, so no cash moves.
        addAdvance(db, { ...pay, staff_id: id, amount: -b.from_advance, note: `Taken from the salary for ${monthName(b.month)}`, key: null }, by);
        payExpense(db, { ...pay, amount: b.from_advance, reference: 'Taken from the advance', key: b.amount ? null : b.request_key }, by);
      }
      audit(db, actorOf(req), 'create', 'salary payment', id, null, { month: b.month, amount: b.amount, from_advance: b.from_advance, total: e.total, date: b.date, method: b.method });
    });
    return reply.code(201).send({ ok: true });
  });
  /** An accountant may lend up to one month's salary in all. The owner may lend more. */
  app.post('/api/staff/:id/advances', { config: { access: 'salaries.pay' } }, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ amount: above, date: past, method, note: optionalText(200), request_key: key }), req.body);
    db.tx(() => {
      const s = find(id);
      if (sentBefore(db, 'staff_advances', b.request_key, (r) => r.staff_id === id && r.amount === b.amount)) return;
      if (s.left_on && s.left_on < today()) fail(`${s.name} no longer works here.`);
      const rate = db.one<Row>(`SELECT ${RATE} n FROM staff s WHERE s.id=?`, today(), id)!.n as number | null;
      if (req.user!.role !== 'owner' && advanceLeft(db, id) + b.amount > (rate ?? 0)) fail('Only the owner can give advances above one month\'s salary.', 403, 'forbidden');
      addAdvance(db, { staff_id: id, amount: b.amount, date: b.date, method: b.method, note: b.note, key: b.request_key }, person(req));
      audit(db, actorOf(req), 'create', 'staff advance', id, null, { amount: b.amount, date: b.date, method: b.method, note: b.note });
    });
    return reply.code(201).send({ ok: true });
  });
  app.get('/api/payslips/:id', read, (req) => {
    const e = db.one<Row>('SELECT e.id,e.number,e.total,e.paid,e.salary_month month,e.notes,e.reversed,e.staff_id,s.name staff_name,s.job FROM expenses e JOIN staff s ON s.id=e.staff_id WHERE e.id=? AND e.reverses_id IS NULL', idOf(req.params)) ?? fail('Record not found', 404, 'not_found');
    return { ...e, today: today(), advance: advanceLeft(db, e.staff_id), payments: db.all('SELECT id,amount,paid_on,method,reference FROM expense_payments WHERE expense_id=? ORDER BY id', e.id),
      attendance: db.all('SELECT status,count(*) n FROM staff_attendance WHERE staff_id=? AND day BETWEEN ? AND ? GROUP BY status', e.staff_id, `${e.month}-01`, lastDay(e.month)) };
  });
};

import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, rupees, text, whole } from '../../lib/input.ts';
import { account, addDeposit, addPayment, applyCredit, creditOf, depositOf, dueOf, METHODS, now, refundCredit, type Person } from './core.ts';

export const person = (req: FastifyRequest): Person => ({ id: req.user!.id, name: req.user!.display_name || req.user!.username });
const past = day.refine((d) => d <= today(), 'This date is in the future.');
const above = rupees.refine((n) => n > 0, 'Enter an amount above zero.');
const key = z.string('This form is out of date. Open it again.').regex(/^[\w-]{16,64}$/, 'This form is out of date. Open it again.');
const method = z.enum(METHODS, 'Choose how it was paid.');

export function paymentDetail(db: Db, id: number, studentId: number | null = null) {
  const p = db.one<Row>(`SELECT p.id,p.receipt_no,p.student_id,p.kind,p.amount,p.paid_on,p.method,p.reference,p.received_name,p.reason,p.reverses_id,p.created_at,s.name student_name,
    (SELECT o.receipt_no FROM payments o WHERE o.id=p.reverses_id) reverses_no,(SELECT r.receipt_no FROM payments r WHERE r.reverses_id=p.id) reversed_by_no
    FROM payments p JOIN students s ON s.id=p.student_id WHERE p.id=?`, id);
  if (!p || (studentId !== null && p.student_id !== studentId)) return fail('Record not found', 404, 'not_found');
  return {
    ...p, ...account(db, p.student_id), today: today(),
    invoices: db.all('SELECT i.id,i.number,i.month,sum(a.amount) amount FROM allocations a JOIN invoices i ON i.id=a.invoice_id WHERE a.payment_id=? GROUP BY i.id ORDER BY i.month', id),
  };
}

export const paymentRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'fees.read' } } as const, write = { config: { access: 'fees.write' } } as const;
  const student = (id: number) => db.one<Row>('SELECT * FROM students WHERE id=?', id) ?? fail('Choose an existing resident.');
  /** Returns the earlier record when the same form is sent twice, and refuses a key reused for something else. */
  const repeated = (table: 'payments' | 'deposit_entries' | 'settlements', k: string, same: (row: Row) => boolean) => {
    const row = db.one<Row>(`SELECT * FROM ${table} WHERE request_key=?`, k);
    if (row && !same(row)) fail('This form was already used for a different entry. Open it again.', 409, 'duplicate');
    return row;
  };

  app.get('/api/payments', read, (req) => {
    const q = parse(listQuery.extend({ method: z.enum([...METHODS, 'Deposit', 'Imported']).optional(), student: whole(1).optional() }), req.query);
    const where: string[] = [], args: (string | number)[] = [];
    if (q.method) { where.push('p.method=?'); args.push(q.method); }
    if (q.student) { where.push('p.student_id=?'); args.push(q.student); }
    return list(db, q, {
      select: `p.id,p.receipt_no,p.student_id,p.kind,p.amount,p.paid_on,p.method,p.reference,p.received_name,p.reason,s.name student_name,(SELECT o.receipt_no FROM payments o WHERE o.id=p.reverses_id) reverses_no,
        EXISTS(SELECT 1 FROM payments r WHERE r.reverses_id=p.id) reversed,EXISTS(SELECT 1 FROM approvals a WHERE a.type='reverse_payment' AND a.subject_id=p.id AND a.status='Pending') reversal_asked`,
      from: 'payments p JOIN students s ON s.id=p.student_id', where, args, search: ['s.name', "printf('R-%06d',p.receipt_no)", 'p.reference'],
      sorts: { receipt: 'p.receipt_no', resident: 's.name COLLATE NOCASE', date: 'p.paid_on', amount: 'p.amount' }, defaultSort: ['receipt', 'desc'], id: 'p.id',
    });
  });
  app.get('/api/payments/:id', read, (req) => paymentDetail(db, idOf(req.params)));

  app.post('/api/payments', write, (req, reply) => {
    const b = parse(z.object({ student_id: whole(1), amount: above, date: past, method, reference: optionalText(200), invoice_id: whole(1).nullish(), request_key: key }), req.body);
    const id = db.tx(() => {
      const old = repeated('payments', b.request_key, (r) => r.student_id === b.student_id && r.amount === b.amount);
      if (old) return old.id as number;
      student(b.student_id);
      if (b.invoice_id && !db.one('SELECT 1 x FROM invoices WHERE id=? AND student_id=?', b.invoice_id, b.student_id)) fail('That invoice belongs to another resident.');
      const id = addPayment(db, { ...b, key: b.request_key }, person(req));
      audit(db, actorOf(req), 'create', 'payment', id, null, { resident: b.student_id, amount: b.amount, date: b.date, method: b.method, reference: b.reference });
      return id;
    });
    return reply.code(201).send(paymentDetail(db, id));
  });

  /** One page of everything a resident owes, paid and has on deposit. */
  app.get('/api/students/:id/account', read, (req) => {
    const id = idOf(req.params);
    student(id);
    return { ...account(db, id), deposits: db.all('SELECT d.*,EXISTS(SELECT 1 FROM deposit_entries r WHERE r.reverses_id=d.id) reversed FROM deposit_entries d WHERE student_id=? ORDER BY id DESC', id),
      settlements: db.all('SELECT * FROM settlements WHERE student_id=? ORDER BY id DESC', id) };
  });

  app.post('/api/deposits', write, (req, reply) => {
    const b = parse(z.object({ student_id: whole(1), amount: above, date: past, method, reference: optionalText(200), request_key: key }), req.body);
    const id = db.tx(() => {
      const old = repeated('deposit_entries', b.request_key, (r) => r.student_id === b.student_id && r.amount === b.amount);
      if (old) return old.id as number;
      student(b.student_id);
      const id = addDeposit(db, { ...b, kind: 'received', key: b.request_key }, person(req));
      audit(db, actorOf(req), 'create', 'deposit', id, null, { resident: b.student_id, amount: b.amount, date: b.date, method: b.method });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.get('/api/deposits/:id', read, (req) => {
    const d = db.one<Row>('SELECT d.*,s.name student_name FROM deposit_entries d JOIN students s ON s.id=d.student_id WHERE d.id=?', idOf(req.params)) ?? fail('Record not found', 404, 'not_found');
    return { ...d, held: depositOf(db, d.student_id), today: today() };
  });

  /** Check-out money: dues come out of credit and the deposit, then deductions, and the rest is refunded. */
  const settlementBody = z.object({
    date: past, method, reference: optionalText(200), request_key: key,
    deductions: z.array(z.object({ label: text(80), amount: above })).max(20).default([]),
  });
  const plan = (studentId: number, deductions: number) => {
    const deposit = depositOf(db, studentId), credit = creditOf(db, studentId), due = dueOf(db, studentId), fromDeposit = Math.min(due, deposit);
    return { deposit, credit, due, from_deposit: fromDeposit, deductions, refund: deposit - fromDeposit - deductions + credit, still_due: due - fromDeposit };
  };
  app.get('/api/students/:id/settlement', read, (req) => { const id = idOf(req.params); student(id); return plan(id, 0); });
  app.post('/api/students/:id/settlement', write, (req, reply) => {
    const studentId = idOf(req.params), b = parse(settlementBody, req.body), by = person(req), taken = b.deductions.reduce((n, d) => n + d.amount, 0);
    const id = db.tx(() => {
      const old = repeated('settlements', b.request_key, (r) => r.student_id === studentId && r.deductions === taken);
      if (old) return old.id as number;
      student(studentId);
      if (db.one("SELECT 1 x FROM invoices WHERE student_id=? AND state='Draft'", studentId)) fail('Issue or discard this resident\'s draft invoices first.');
      if (db.one("SELECT 1 x FROM approvals WHERE student_id=? AND status='Pending'", studentId)) fail('An approval is still waiting for this resident. The owner must decide it first.');
      applyCredit(db, studentId);
      const p = plan(studentId, taken);
      if (!p.deposit && !p.credit) fail('This resident has no deposit or credit to settle.');
      if (taken > p.deposit - p.from_deposit) fail('The deductions are more than the deposit that is left after unpaid fees.');
      const s = db.run('INSERT INTO settlements(student_id,settled_on,deposit,credit,dues,deductions,refund,still_due,method,reference,recorded_by,recorded_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        studentId, b.date, p.deposit, p.credit, p.from_deposit, taken, p.refund, p.still_due, b.method, b.reference, by.id, by.name, b.request_key, now());
      const entry = { student_id: studentId, date: b.date, settlement_id: s.id };
      if (p.from_deposit) {
        addDeposit(db, { ...entry, kind: 'dues', amount: -p.from_deposit, reason: 'Unpaid fees' }, by);
        addPayment(db, { student_id: studentId, amount: p.from_deposit, date: b.date, method: 'Deposit', reference: `Settlement ${s.id}`, key: null }, by);
      }
      for (const d of b.deductions) addDeposit(db, { ...entry, kind: 'deduction', amount: -d.amount, reason: d.label }, by);
      const back = p.deposit - p.from_deposit - taken;
      if (back) addDeposit(db, { ...entry, kind: 'refund', amount: -back, method: b.method, reference: b.reference }, by);
      if (p.credit) refundCredit(db, studentId, p.credit, b.date, b.method, b.reference, `Credit returned, settlement ${s.id}`, by);
      audit(db, actorOf(req), 'create', 'settlement', s.id, null, { resident: studentId, ...p });
      return s.id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.get('/api/settlements/:id', read, (req) => {
    const id = idOf(req.params), s = db.one<Row>('SELECT t.*,s.name student_name FROM settlements t JOIN students s ON s.id=t.student_id WHERE t.id=?', id) ?? fail('Record not found', 404, 'not_found');
    return { ...s, entries: db.all('SELECT kind,amount,reason FROM deposit_entries WHERE settlement_id=? ORDER BY id', id) };
  });
};

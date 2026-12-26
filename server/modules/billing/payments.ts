import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, rupees, whole } from '../../lib/input.ts';
import { account, addDeposit, addPayment, depositOf, METHODS, type Person } from './core.ts';

export const person = (req: FastifyRequest): Person => ({ id: req.user!.id, name: req.user!.display_name || req.user!.username });
export const past = day.refine((d) => d <= today(), 'This date is in the future.');
export const above = rupees.refine((n) => n > 0, 'Enter an amount above zero.');
export const key = z.string('This form is out of date. Open it again.').regex(/^[\w-]{16,64}$/, 'This form is out of date. Open it again.');
export const method = z.enum(METHODS, 'Choose how it was paid.');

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
  const repeated = (table: 'payments' | 'deposit_entries', k: string, same: (row: Row) => boolean) => {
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
      settlements: db.all('SELECT * FROM settlements WHERE student_id=? ORDER BY id DESC', id),
      checkout: db.one("SELECT c.refund,c.prepared_name FROM checkouts c JOIN approvals a ON a.type='check_out' AND a.subject_id=c.id WHERE c.student_id=? AND a.status='Pending'", id) ?? null };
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

  app.get('/api/settlements/:id', read, (req) => {
    const id = idOf(req.params), s = db.one<Row>('SELECT t.*,s.name student_name,c.prepared_name FROM settlements t JOIN students s ON s.id=t.student_id LEFT JOIN checkouts c ON c.id=t.checkout_id WHERE t.id=?', id) ?? fail('Record not found', 404, 'not_found');
    return { ...s, entries: db.all('SELECT kind,amount,reason FROM deposit_entries WHERE settlement_id=? ORDER BY id', id) };
  });
};

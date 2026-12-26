import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { can } from '../../../shared/permissions.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { idOf, list, listQuery, optionalText, parse, rupees, text, whole } from '../../lib/input.ts';
import { addDeposit, addLine, now, reversePayment, type Person } from './core.ts';
import { person } from './payments.ts';

const TYPES = ['reverse_payment', 'reverse_deposit', 'discount', 'cancel_invoice'] as const;
type Type = (typeof TYPES)[number];
const missing = () => fail('Record not found', 404, 'not_found');

/** Checks a request when it is made, and returns whose it is and for how much. */
function check(db: Db, type: Type, id: number, amount: number | undefined): { student_id: number; amount: number } {
  if (type === 'reverse_payment') {
    const p = db.one<Row>('SELECT * FROM payments WHERE id=?', id) ?? missing();
    if (p.kind !== 'payment' || p.method === 'Deposit') fail('This entry cannot be reversed.');
    if (db.one('SELECT 1 x FROM payments WHERE reverses_id=?', id)) fail('This payment was already reversed.', 409, 'duplicate');
    return { student_id: p.student_id, amount: p.amount };
  }
  if (type === 'reverse_deposit') {
    const d = db.one<Row>('SELECT * FROM deposit_entries WHERE id=?', id) ?? missing();
    if (d.kind !== 'received') fail('Only a received deposit can be reversed.');
    if (db.one('SELECT 1 x FROM deposit_entries WHERE reverses_id=?', id)) fail('This deposit was already reversed.', 409, 'duplicate');
    return { student_id: d.student_id, amount: d.amount };
  }
  const i = db.one<Row>('SELECT * FROM invoices WHERE id=?', id) ?? missing();
  if (i.state !== 'Issued') fail('Only an issued invoice can be changed this way.');
  if (type === 'cancel_invoice') {
    if (i.paid) fail('Reverse the payments on this invoice before cancelling it.');
    return { student_id: i.student_id, amount: i.total };
  }
  if (!amount) throw new AppError('Enter the amount.', 400, 'invalid', { amount: 'Enter an amount above zero.' });
  if (amount > i.total - i.paid) throw new AppError('Check the amount.', 400, 'invalid', { amount: 'This is more than the balance.' });
  return { student_id: i.student_id, amount };
}
function carryOut(db: Db, a: Row, by: Person) {
  check(db, a.type, a.subject_id, a.amount);
  if (a.type === 'reverse_payment') reversePayment(db, a.subject_id, a.reason, by);
  if (a.type === 'reverse_deposit') addDeposit(db, { student_id: a.student_id, kind: 'reversal', amount: -a.amount, date: today(), reason: a.reason, reverses_id: a.subject_id }, by);
  if (a.type === 'discount') addLine(db, a.subject_id, { kind: 'discount', label: 'Discount', detail: a.reason, amount: -a.amount });
  if (a.type === 'cancel_invoice') db.run("UPDATE invoices SET state='Cancelled' WHERE id=?", a.subject_id);
}

export const approvalRoutes: Module = (app, { db }) => {
  app.get('/api/approvals', { config: { access: 'approvals.request' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(['Pending', 'Approved', 'Rejected']).optional() }), req.query);
    return list(db, q, {
      select: `a.*,s.name student_name,r.username requested_name,d.username decided_name,
        CASE a.type WHEN 'reverse_payment' THEN (SELECT printf('R-%06d',receipt_no) FROM payments WHERE id=a.subject_id) WHEN 'reverse_deposit' THEN (SELECT printf('D-%06d',number) FROM deposit_entries WHERE id=a.subject_id)
          ELSE (SELECT printf('INV-%06d',number) FROM invoices WHERE id=a.subject_id) END subject`,
      from: 'approvals a JOIN students s ON s.id=a.student_id JOIN users r ON r.id=a.requested_by LEFT JOIN users d ON d.id=a.decided_by',
      where: q.status ? ['a.status=?'] : [], args: q.status ? [q.status] : [], search: ['s.name', 'a.reason'], sorts: { at: 'a.id' }, defaultSort: ['at', 'desc'], id: 'a.id',
    });
  });
  /** Staff requests wait for the owner. The owner's own requests take effect at once, with the reason recorded. */
  app.post('/api/approvals', { config: { access: 'approvals.request' } }, (req, reply) => {
    const b = parse(z.object({ type: z.enum(TYPES), subject_id: whole(1), amount: rupees.optional(), reason: text(300) }), req.body), owner = can(req.user!.role, 'approvals.decide');
    const status = db.tx(() => {
      const { student_id, amount } = check(db, b.type, b.subject_id, b.amount);
      if (db.one("SELECT 1 x FROM approvals WHERE type=? AND subject_id=? AND status='Pending'", b.type, b.subject_id)) fail('This was already requested and is waiting for the owner.', 409, 'duplicate');
      const { id } = db.run("INSERT INTO approvals(type,subject_id,student_id,amount,reason,status,requested_by,requested_at) VALUES(?,?,?,?,?,'Pending',?,?)", b.type, b.subject_id, student_id, amount, b.reason, req.user!.id, now());
      audit(db, actorOf(req), 'request', b.type, b.subject_id, null, { amount, reason: b.reason });
      if (!owner) return 'Pending';
      decide(id, 'Approved', 'Done by the owner', req);
      return 'Approved';
    });
    return reply.code(201).send({ ok: true, status });
  });

  function decide(id: number, status: 'Approved' | 'Rejected', note: string, req: Parameters<typeof person>[0]) {
    const a = db.one<Row>('SELECT * FROM approvals WHERE id=?', id) ?? missing();
    if (a.status !== 'Pending') fail('This request was already decided.', 409, 'duplicate');
    if (status === 'Approved') carryOut(db, a, person(req));
    db.run('UPDATE approvals SET status=?,decided_by=?,decided_at=?,note=? WHERE id=?', status, req.user!.id, now(), note, id);
    audit(db, actorOf(req), status === 'Approved' ? 'approve' : 'reject', a.type, a.subject_id, null, { amount: a.amount, reason: a.reason, note });
  }
  app.post('/api/approvals/:id/decision', { config: { access: 'approvals.decide' } }, (req) => {
    const id = idOf(req.params), b = parse(z.object({ approve: z.boolean(), note: optionalText(300) }), req.body);
    if (!b.approve && !b.note) throw new AppError('Say why.', 400, 'invalid', { note: 'Say why, so the person who asked knows.' });
    return db.tx(() => { decide(id, b.approve ? 'Approved' : 'Rejected', b.note, req); return { ok: true }; });
  });
};

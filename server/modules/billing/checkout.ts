/** Check-out money: staff prepare it, and it becomes final only when the owner approves. */
import type { Db, Row } from '../../db/connection.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { addDeposit, addPayment, applyCredit, creditOf, depositOf, dueOf, now, refundCredit, type Person } from './core.ts';

export interface Deduction { label: string; amount: number }
interface NewCheckout { student_id: number; date: string | null; method: string; reference: string; request_key: string; deductions: Deduction[] }
const FIGURES = ['deposit', 'credit', 'dues', 'deductions', 'refund', 'still_due'] as const;

/** Dues come out of the deposit, then deductions. The rest and any credit are refunded. */
export function settlementPlan(db: Db, studentId: number, deductions = 0) {
  const deposit = depositOf(db, studentId), credit = creditOf(db, studentId), due = dueOf(db, studentId), dues = Math.min(due, deposit);
  return { deposit, credit, due, dues, deductions, refund: deposit - dues - deductions + credit, still_due: due - dues };
}
function ready(db: Db, studentId: number, taken: number) {
  if (db.one("SELECT 1 x FROM invoices WHERE student_id=? AND state='Draft'", studentId)) fail('Issue or discard this resident\'s draft invoices first.');
  if (db.one("SELECT 1 x FROM approvals WHERE student_id=? AND type!='check_out' AND status='Pending'", studentId)) fail('Another request is still waiting for this resident. The owner must decide it first.');
  applyCredit(db, studentId);
  const p = settlementPlan(db, studentId, taken);
  if (!p.deposit && !p.credit) fail('This resident has no deposit or credit to settle.');
  if (taken > p.deposit - p.dues) fail('The deductions are more than the deposit that is left after unpaid fees.');
  return p;
}

/** Saves the figures for the owner to see. No deposit or refund moves. */
export function prepareCheckout(db: Db, b: NewCheckout, by: Person) {
  if (db.one("SELECT 1 x FROM approvals WHERE student_id=? AND type='check_out' AND status='Pending'", b.student_id)) fail('A check-out for this resident is already waiting for the owner.', 409, 'duplicate');
  const p = ready(db, b.student_id, b.deductions.reduce((n, d) => n + d.amount, 0));
  const { id } = db.run('INSERT INTO checkouts(student_id,settled_on,deposit,credit,dues,deductions,refund,still_due,items,method,reference,prepared_by,prepared_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    b.student_id, b.date, p.deposit, p.credit, p.dues, p.deductions, p.refund, p.still_due, JSON.stringify(b.deductions), b.method, b.reference, by.id, by.name, b.request_key, now());
  return { id, ...p };
}

/** Moves the money, after the approval is recorded. Refuses if anything changed since it was prepared. */
export function finaliseCheckout(db: Db, id: number, by: Person) {
  const c = db.one<Row>('SELECT * FROM checkouts WHERE id=?', id)!, items = JSON.parse(c.items) as Deduction[], studentId = c.student_id as number, date = (c.settled_on as string | null) ?? today();
  const p = ready(db, studentId, c.deductions);
  if (FIGURES.some((k) => p[k] !== c[k])) fail('This resident\'s account changed after the check-out was prepared. Reject it, so that it can be prepared again with the new amounts.', 409, 'changed');
  const s = db.run('INSERT INTO settlements(student_id,settled_on,deposit,credit,dues,deductions,refund,still_due,method,reference,recorded_by,recorded_name,request_key,created_at,checkout_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    studentId, date, p.deposit, p.credit, p.dues, p.deductions, p.refund, p.still_due, c.method, c.reference, by.id, by.name, c.request_key, now(), id);
  const entry = { student_id: studentId, date, settlement_id: s.id };
  if (p.dues) {
    addDeposit(db, { ...entry, kind: 'dues', amount: -p.dues, reason: 'Unpaid fees' }, by);
    addPayment(db, { student_id: studentId, amount: p.dues, date, method: 'Deposit', reference: `Settlement ${s.id}`, key: null }, by);
  }
  for (const d of items) addDeposit(db, { ...entry, kind: 'deduction', amount: -d.amount, reason: d.label }, by);
  const back = p.deposit - p.dues - p.deductions;
  if (back) addDeposit(db, { ...entry, kind: 'refund', amount: -back, method: c.method, reference: c.reference }, by);
  if (p.credit) refundCredit(db, studentId, p.credit, date, c.method, c.reference, `Credit returned, settlement ${s.id}`, by);
  return s.id;
}

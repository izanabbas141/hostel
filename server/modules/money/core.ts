/** The money rules shared by expenses, accounts, budgets and reports. */
import type { Db, Row } from '../../db/connection.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { getSetting } from '../../lib/settings.ts';
import type { User } from '../auth/sessions.ts';
import { now, type Person } from '../billing/core.ts';

/** The last closed month, or null. Everything up to it is locked. */
export const closedThrough = (db: Db) => db.one<{ m: string | null }>('SELECT max(month) m FROM month_closes')!.m;

/** Returns the earlier record when the same form is sent twice. */
export function sentBefore(db: Db, table: 'expenses' | 'expense_payments' | 'transfers' | 'cash_counts' | 'staff_advances' | 'stock_moves' | 'complaints' | 'payment_proofs', key: string, same: (row: Row) => boolean) {
  const row = db.one<Row>(`SELECT * FROM ${table} WHERE request_key=?`, key);
  if (row && !same(row)) fail('This form was already used for a different entry. Open it again.', 409, 'duplicate');
  return row;
}

export interface Line { category_id: number; amount: number; note: string }
export interface NewExpense {
  spent_on: string; due_date?: string | null; vendor_id?: number | null; description: string; notes?: string; lines: Line[]; pay?: { method: string; on: string; reference: string } | null;
  recurring_id?: number | null; recurring_month?: string | null; staff_id?: number | null; salary_month?: string | null; reverses_id?: number | null; key: string | null;
}
export function enterExpense(db: Db, e: NewExpense, by: Person) {
  const total = e.lines.reduce((n, l) => n + l.amount, 0);
  const { id } = db.run(`INSERT INTO expenses(number,spent_on,due_date,vendor_id,description,notes,total,status,pay_method,pay_on,pay_reference,recurring_id,recurring_month,staff_id,salary_month,reverses_id,entered_by,entered_name,entered_at,request_key)
    VALUES((SELECT coalesce(max(number),0)+1 FROM expenses),?,?,?,?,?,?,'Pending',?,?,?,?,?,?,?,?,?,?,?,?)`,
  e.spent_on, e.due_date ?? null, e.vendor_id ?? null, e.description, e.notes ?? '', total, e.pay?.method ?? null, e.pay?.on ?? null, e.pay?.reference ?? '',
  e.recurring_id ?? null, e.recurring_month ?? null, e.staff_id ?? null, e.salary_month ?? null, e.reverses_id ?? null, by.id, by.name, now(), e.key);
  for (const l of e.lines) db.run('INSERT INTO expense_lines(expense_id,category_id,amount,note) VALUES(?,?,?,?)', id, l.category_id, l.amount, l.note);
  return id;
}

export const payExpense = (db: Db, p: { expense_id: number; amount: number; date: string; method: string; reference: string; key: string | null }, by: Person) =>
  db.run('INSERT INTO expense_payments(expense_id,amount,paid_on,method,reference,recorded_by,recorded_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    p.expense_id, p.amount, p.date, p.method, p.reference, by.id, by.name, p.key, now()).id;

/** The owner may approve anything. A manager may approve other people's bills up to the owner's limit. */
export function mayApprove(db: Db, user: User, e: Row) {
  if (user.role === 'owner') return true;
  const limit = getSetting(db, 'expenses.manager_limit');
  return user.role === 'manager' && limit !== null && e.entered_by !== user.id && e.staff_id === null && e.reverses_id === null && e.total <= limit;
}

/** Records the decision. Approving also records the payment made at entry, or undoes the expense it reverses. */
export function decideExpense(db: Db, id: number, approve: boolean, note: string, by: Person) {
  db.run('UPDATE expenses SET status=?,decided_by=?,decided_name=?,decided_at=?,decision_note=? WHERE id=?', approve ? 'Approved' : 'Rejected', by.id, by.name, now(), note, id);
  if (!approve) return;
  const e = db.one<Row>('SELECT * FROM expenses WHERE id=?', id)!;
  if (e.pay_method) payExpense(db, { expense_id: id, amount: e.total, date: e.pay_on, method: e.pay_method, reference: e.pay_reference, key: null }, by);
  if (!e.reverses_id) return;
  const paid = db.all<{ method: string; n: number }>('SELECT method,sum(amount) n FROM expense_payments WHERE expense_id=? GROUP BY method HAVING n!=0', e.reverses_id);
  for (const p of paid) payExpense(db, { expense_id: id, amount: -p.n, date: today(), method: p.method, reference: '', key: null }, by);
  db.run('UPDATE expenses SET reversed=1 WHERE id=?', e.reverses_id);
  // An advance that was taken from a reversed salary is owed again.
  for (const a of db.all<{ staff_id: number; method: string; n: number }>('SELECT staff_id,method,sum(amount) n FROM staff_advances WHERE expense_id=? GROUP BY method HAVING n<0', e.reverses_id))
    addAdvance(db, { staff_id: a.staff_id, amount: -a.n, date: today(), method: a.method, expense_id: id, note: 'Salary payment reversed', key: null }, by);
}

/** Money given to a staff member is plus. What is taken back from a salary is minus. */
export const addAdvance = (db: Db, a: { staff_id: number; amount: number; date: string; method: string; expense_id?: number; note: string; key: string | null }, by: Person) =>
  db.run('INSERT INTO staff_advances(staff_id,amount,day,method,expense_id,note,recorded_by,recorded_name,request_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', a.staff_id, a.amount, a.date, a.method, a.expense_id ?? null, a.note, by.id, by.name, a.key, now()).id;
export const advanceLeft = (db: Db, staffId: number) => db.one<{ n: number }>('SELECT coalesce(sum(amount),0) n FROM staff_advances WHERE staff_id=?', staffId)!.n;

/** What an account held at the start of a day. Works backwards from the opening balance when the day is before it. */
export function balanceBefore(db: Db, method: string, day: string) {
  const a = db.one<{ opening: number | null; opening_on: string | null }>('SELECT opening,opening_on FROM money_accounts WHERE method=?', method)!;
  const before = (d: string) => db.one<{ n: number }>('SELECT coalesce(sum(amount),0) n FROM money_moves WHERE method=? AND day<?', method, d)!.n;
  return a.opening_on ? a.opening! + before(day) - before(a.opening_on) : before(day);
}

/** Approved spending by category for bills dated in the period. */
export const spending = (db: Db, from: string, to: string) => db.all<{ id: number; name: string; amount: number }>(
  `SELECT c.id,c.name,sum(l.amount) amount FROM expenses e JOIN expense_lines l ON l.expense_id=e.id JOIN expense_categories c ON c.id=l.category_id
   WHERE e.status='Approved' AND e.spent_on BETWEEN ? AND ? GROUP BY c.id HAVING amount!=0 ORDER BY amount DESC,c.name`, from, to);

const KINDS: Record<string, string> = { rent: 'Rent', mess: 'Mess', electricity: 'Electricity', laundry: 'Laundry', parking: 'Parking', custom: 'Other charges', late_fee: 'Late fees', discount: 'Discounts' };
export interface Figures {
  billed: { label: string; amount: number }[]; kept: number; spending: { id: number; name: string; amount: number }[]; received: number; refunds: number; paid: number; deposits: number; counts: number; advances: number;
  billedNet: number; receivedNet: number; accountsChange: number;
}
/** Income and spending two ways: what was billed, and what was actually received and paid. The two are never added together. */
export function figures(db: Db, from: string, to: string): Figures {
  const one = (sql: string) => db.one<{ n: number }>(sql, from, to)!.n;
  const billed = db.all<{ kind: string; amount: number }>(`SELECT l.kind,sum(l.amount) amount FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
    WHERE i.state='Issued' AND coalesce(l.billed_in,i.month) BETWEEN ? AND ? GROUP BY l.kind ORDER BY l.kind='discount',amount DESC`, from.slice(0, 7), to.slice(0, 7)).map((x) => ({ label: KINDS[x.kind]!, amount: x.amount }));
  const kept = -one("SELECT coalesce(sum(amount),0) n FROM deposit_entries WHERE kind='deduction' AND entry_date BETWEEN ? AND ?"), costs = spending(db, from, to);
  const received = one("SELECT coalesce(sum(amount),0) n FROM payments WHERE kind!='refund' AND paid_on BETWEEN ? AND ?"), refunds = one("SELECT coalesce(sum(amount),0) n FROM payments WHERE kind='refund' AND paid_on BETWEEN ? AND ?");
  const paid = one('SELECT coalesce(sum(amount),0) n FROM expense_payments WHERE paid_on BETWEEN ? AND ?');
  const sum = (rows: { amount: number }[]) => rows.reduce((n, r) => n + r.amount, 0);
  return {
    billed, kept, spending: costs, received, refunds, paid, deposits: one('SELECT coalesce(sum(amount),0) n FROM deposit_entries WHERE entry_date BETWEEN ? AND ?'),
    counts: one('SELECT coalesce(sum(difference),0) n FROM cash_counts WHERE counted_on BETWEEN ? AND ?'),
    advances: 0 - one('SELECT coalesce(sum(amount),0) n FROM staff_advances WHERE day BETWEEN ? AND ?'),
    billedNet: sum(billed) + kept - sum(costs), receivedNet: received + refunds + kept - paid,
    accountsChange: one('SELECT coalesce(sum(amount),0) n FROM money_moves WHERE day BETWEEN ? AND ?'),
  };
}

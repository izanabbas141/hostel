/** The billing rules. Everything here is synchronous and must run inside a transaction when it writes. */
import type { Db, Row } from '../../db/connection.ts';
import { addDays, daysBetween, daysInMonth, nextMonth, today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { getSetting } from '../../lib/settings.ts';

export const METHODS = ['Cash', 'Bank transfer', 'JazzCash', 'Easypaisa'] as const;
export const now = () => new Date().toISOString();

/** rate × days ÷ days in the month, to the nearest paisa. */
export const prorate = (rate: number, days: number, inMonth: number) => Math.round((rate * days) / inMonth);
/** Rounds to the owner's step in rupees. No step means exact paisa. */
export const roundTo = (paisa: number, rupees: number | null) => (rupees ? Math.round(paisa / (rupees * 100)) * rupees * 100 : paisa);
export const units = (hundredths: number) => String(hundredths / 100);

/** An unpaid invoice is overdue once its due date plus the grace days have passed. */
export const overdueBefore = (db: Db) => addDays(today(), -(getSetting(db, 'fees.grace_days') ?? 0));
/** Needs one argument: overdueBefore(). */
export const STATUS = `CASE WHEN i.state!='Issued' THEN i.state WHEN i.paid>=i.total THEN 'Paid' WHEN i.due_date<? THEN 'Overdue' WHEN i.paid>0 THEN 'Partly paid' ELSE 'Issued' END`;

export interface Line { kind: string; label: string; detail: string; amount: number }
export interface Problem { item_id?: number; text: string; reading?: { item_id: number; label: string; previous: number | null } }
export interface Built { student_id: number; name: string; days: number; lines: Line[]; total: number; problems: Problem[] }

/** Which days of the month a resident stays. Check-in counts, check-out does not. */
function stayDays(db: Db, studentId: number, month: string) {
  const first = `${month}-01`, after = `${nextMonth(month)}-01`, days = new Set<number>();
  for (const b of db.all<{ start: string; end: string }>("SELECT start,end FROM bookings WHERE student_id=? AND status IN ('Confirmed','Completed') AND start<? AND end>?", studentId, after, first))
    for (let d = b.start > first ? b.start : first; d < b.end && d < after; d = addDays(d, 1)) days.add(Number(d.slice(8)));
  return days;
}

/** Works out one resident's invoice for a month from their plan. Saves nothing. */
export function buildInvoice(db: Db, student: { id: number; name: string }, month: string): Built {
  const inMonth = daysInMonth(month), step = getSetting(db, 'fees.rounding'), stay = stayDays(db, student.id, month);
  const lines: Line[] = [], problems: Problem[] = [];
  const items = db.all<Row>("SELECT * FROM plan_items WHERE student_id=? ORDER BY kind='discount',id", student.id);
  const day = (n: number) => `${month}-${String(n).padStart(2, '0')}`;
  for (const item of items) {
    const prices = db.all<{ amount: number; starts_on: string }>('SELECT amount,starts_on FROM plan_prices WHERE item_id=? ORDER BY starts_on', item.id);
    const billed = [...stay].map(day).filter((d) => prices.length && d >= prices[0]!.starts_on && (!item.ended_on || d < item.ended_on)).sort();
    if (!billed.length) continue;
    // The price in force on the first billed day is used for the whole month.
    const price = prices.findLast((p) => p.starts_on <= billed[0]!)!.amount, sign = item.kind === 'discount' ? -1 : 1;
    if (item.billing === 'metered') {
      const reading = db.one<Row>('SELECT * FROM meter_readings WHERE item_id=? AND month=?', item.id, month);
      if (!reading) {
        const last = db.one<{ current: number }>('SELECT current FROM meter_readings WHERE item_id=? AND month<? ORDER BY month DESC', item.id, month);
        problems.push({ text: `Needs a meter reading for ${item.label}`, reading: { item_id: item.id, label: item.label, previous: last?.current ?? null } });
        continue;
      }
      const used = reading.current - reading.previous;
      lines.push({ kind: item.kind, label: item.label, amount: roundTo(Math.round((price * used) / 100), step), detail: `${units(reading.previous)} to ${units(reading.current)}: ${units(used)} units at PKR ${price / 100}` });
    } else {
      const part = item.prorate && billed.length < inMonth;
      lines.push({ kind: item.kind, label: item.label, amount: sign * (part ? roundTo(prorate(price, billed.length, inMonth), step) : price), detail: part ? `${billed.length} of ${inMonth} days` : '' });
    }
  }
  if (!lines.length && !problems.length) problems.push({ text: 'Has no fee plan for this month' });
  const total = lines.reduce((n, l) => n + l.amount, 0);
  if (total < 0) problems.push({ text: 'Discounts are more than the charges' });
  return { student_id: student.id, name: student.name, days: stay.size, lines, total, problems };
}

/** Everyone staying in the month who does not have an invoice for it yet. */
const UNBILLED = `students s WHERE EXISTS(SELECT 1 FROM bookings b WHERE b.student_id=s.id AND b.status IN ('Confirmed','Completed') AND b.start<? AND b.end>?)
  AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.student_id=s.id AND i.month=? AND i.state!='Cancelled')`;
const span = (month: string) => [`${nextMonth(month)}-01`, `${month}-01`, month];
export const countUnbilled = (db: Db, month: string) => db.one<{ n: number }>(`SELECT count(*) n FROM ${UNBILLED}`, ...span(month))!.n;
export const buildMonth = (db: Db, month: string): Built[] =>
  db.all<{ id: number; name: string }>(`SELECT s.id,s.name FROM ${UNBILLED} ORDER BY s.name COLLATE NOCASE,s.id`, ...span(month)).map((s) => buildInvoice(db, s, month));

export const addLine = (db: Db, invoiceId: number, l: Line) =>
  // A charge or discount added after its month was closed counts in the current month.
  db.run(`INSERT INTO invoice_lines(invoice_id,kind,label,detail,amount,created_at,billed_in)
    SELECT id,?,?,?,?,?,iif(month<=(SELECT max(month) FROM month_closes),?,NULL) FROM invoices WHERE id=?`, l.kind, l.label, l.detail, l.amount, now(), today().slice(0, 7), invoiceId);

export function issueInvoice(db: Db, id: number, dueDate: string) {
  const invoice = db.one<Row>('SELECT * FROM invoices WHERE id=?', id)!;
  if (invoice.state !== 'Draft') fail('Only a draft can be issued.');
  const number = db.one<{ n: number }>('SELECT coalesce(max(number),0)+1 n FROM invoices')!.n;
  db.run("UPDATE invoices SET state='Issued',number=?,issued_on=?,due_date=? WHERE id=?", number, today(), dueDate, id);
  applyCredit(db, invoice.student_id);
  return number;
}

export const creditOf = (db: Db, studentId: number) => db.one<{ n: number }>(
  `SELECT coalesce((SELECT sum(amount) FROM payments WHERE student_id=?),0)-coalesce((SELECT sum(a.amount) FROM allocations a JOIN payments p ON p.id=a.payment_id WHERE p.student_id=?),0) n`, studentId, studentId)!.n;
export const depositOf = (db: Db, studentId: number) => db.one<{ n: number }>('SELECT coalesce(sum(amount),0) n FROM deposit_entries WHERE student_id=?', studentId)!.n;
export const dueOf = (db: Db, studentId: number) => db.one<{ n: number }>("SELECT coalesce(sum(total-paid),0) n FROM invoices WHERE student_id=? AND state='Issued'", studentId)!.n;

/** Spreads an amount over open invoices, the oldest month first. Returns what is left. */
function allocate(db: Db, paymentId: number, studentId: number, amount: number, firstInvoice: number | null = null) {
  const open = db.all<{ id: number; balance: number }>("SELECT id,total-paid balance FROM invoices WHERE student_id=? AND state='Issued' AND paid<total ORDER BY id=? DESC,month,id", studentId, firstInvoice ?? 0);
  let left = amount;
  for (const i of open) {
    if (left <= 0) break;
    const part = Math.min(left, i.balance);
    db.run('INSERT INTO allocations(payment_id,invoice_id,amount,created_at) VALUES(?,?,?,?)', paymentId, i.id, part, now());
    left -= part;
  }
  return left;
}
/** Uses money the resident already paid in advance. */
export function applyCredit(db: Db, studentId: number) {
  let credit = creditOf(db, studentId);
  if (credit <= 0) return;
  for (const p of db.all<{ id: number; spare: number }>(`SELECT p.id,p.amount-coalesce((SELECT sum(a.amount) FROM allocations a WHERE a.payment_id=p.id),0) spare FROM payments p
    WHERE p.student_id=? AND p.kind='payment' AND NOT EXISTS(SELECT 1 FROM payments r WHERE r.reverses_id=p.id) ORDER BY p.id`, studentId)) {
    const use = Math.min(credit, p.spare);
    if (use <= 0) continue;
    const rest = allocate(db, p.id, studentId, use);
    credit -= use - rest;
    if (rest > 0 || credit <= 0) return;
  }
}

export interface Person { id: number; name: string }
interface NewPayment { student_id: number; amount: number; date: string | null; method: string; reference: string; key: string | null; invoice_id?: number | null }
const nextReceipt = (db: Db) => db.one<{ n: number }>('SELECT coalesce(max(receipt_no),0)+1 n FROM payments')!.n;

export function addPayment(db: Db, p: NewPayment, by: Person) {
  const { id } = db.run("INSERT INTO payments(receipt_no,student_id,kind,amount,paid_on,method,reference,received_by,received_name,request_key,created_at) VALUES(?,?,'payment',?,?,?,?,?,?,?,?)",
    nextReceipt(db), p.student_id, p.amount, p.date, p.method, p.reference, by.id, by.name, p.key, now());
  allocate(db, id, p.student_id, p.amount, p.invoice_id ?? null);
  return id;
}

export function reversePayment(db: Db, id: number, reason: string, by: Person) {
  const p = db.one<Row>('SELECT * FROM payments WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  if (p.kind !== 'payment') fail('Only a payment can be reversed.');
  if (p.method === 'Deposit') fail('This was paid from the deposit during check-out, so it cannot be reversed on its own.');
  if (db.one('SELECT 1 x FROM payments WHERE reverses_id=?', id)) fail('This payment was already reversed.', 409, 'duplicate');
  const r = db.run("INSERT INTO payments(receipt_no,student_id,kind,amount,paid_on,method,reference,received_by,received_name,reverses_id,reason,created_at) VALUES(?,?,'reversal',?,?,?,?,?,?,?,?,?)",
    nextReceipt(db), p.student_id, -p.amount, today(), p.method, p.reference, by.id, by.name, id, reason, now());
  for (const a of db.all<{ invoice_id: number; n: number }>('SELECT invoice_id,sum(amount) n FROM allocations WHERE payment_id=? GROUP BY invoice_id HAVING n!=0', id))
    db.run('INSERT INTO allocations(payment_id,invoice_id,amount,created_at) VALUES(?,?,?,?)', r.id, a.invoice_id, -a.n, now());
  if (creditOf(db, p.student_id) < 0) fail('Part of this payment was already refunded to the resident, so it cannot be reversed.');
  applyCredit(db, p.student_id);
  return r.id;
}
export function refundCredit(db: Db, studentId: number, amount: number, date: string, method: string, reference: string, reason: string, by: Person) {
  return db.run("INSERT INTO payments(receipt_no,student_id,kind,amount,paid_on,method,reference,received_by,received_name,reason,created_at) VALUES(?,?,'refund',?,?,?,?,?,?,?,?)",
    nextReceipt(db), studentId, -amount, date, method, reference, by.id, by.name, reason, now()).id;
}

interface NewDeposit { student_id: number; kind: string; amount: number; date: string; method?: string; reference?: string; reason?: string; reverses_id?: number | null; settlement_id?: number | null; key?: string | null }
export const addDeposit = (db: Db, d: NewDeposit, by: Person) =>
  db.run(`INSERT INTO deposit_entries(number,student_id,kind,amount,entry_date,method,reference,reason,recorded_by,recorded_name,reverses_id,settlement_id,request_key,created_at)
    VALUES((SELECT coalesce(max(number),0)+1 FROM deposit_entries),?,?,?,?,?,?,?,?,?,?,?,?,?)`, d.student_id, d.kind, d.amount, d.date, d.method ?? '', d.reference ?? '', d.reason ?? '',
  by.id, by.name, d.reverses_id ?? null, d.settlement_id ?? null, d.key ?? null, now()).id;

export function account(db: Db, studentId: number) {
  return { due: dueOf(db, studentId), credit: creditOf(db, studentId), deposit: depositOf(db, studentId) };
}
/** Days past the due date, for the ageing report. */
export const daysLate = (dueDate: string) => daysBetween(dueDate, today());

import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import type { Permission } from '../../../shared/permissions.ts';
import type { Column, Report, Section } from '../../../shared/report.ts';
import { addDays, dayName, lastDay, monthName, nextMonth, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, parse, whole } from '../../lib/input.ts';
import { getBrand } from '../../lib/settings.ts';
import { METHODS, overdueBefore } from '../billing/core.ts';
import { usedPercent } from './budgets.ts';
import { balanceBefore, figures, spending } from './core.ts';

interface Range { from: string; to: string }
const col = (key: string, label: string, type: Column['type'] = 'text'): Column => ({ key, label, type });
const sum = (rows: Row[], key: string) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
const months = ({ from, to }: Range) => { const out: string[] = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) out.push(m); return out; };
/** Invoices and budgets belong to a whole month, so these reports always cover whole months. */
const whole_ = (r: Range): Range => ({ from: `${r.from.slice(0, 7)}-01`, to: lastDay(r.to.slice(0, 7)) });
const amounts = (title: string, note: string, rows: Row[], label = 'Item'): Section => ({ title, note, columns: [col('label', label), col('amount', 'Amount', 'money')], rows });

function income(db: Db, range: Range): Report {
  const r = whole_(range), f = figures(db, r.from, r.to), kept = f.kept ? [{ label: 'Deductions kept from deposits', amount: f.kept }] : [];
  const billed = [...f.billed, ...kept], spent = f.spending.map((s) => ({ label: s.name, amount: s.amount }));
  const waiting = db.one<{ n: number }>("SELECT coalesce(sum(total),0) n FROM expenses WHERE status='Pending' AND spent_on BETWEEN ? AND ?", r.from, r.to)!.n;
  const undated = db.one<{ n: number }>("SELECT coalesce(sum(amount),0) n FROM payments WHERE method='Imported'")!.n;
  return {
    title: 'Income and expenses', ...r,
    notes: ['Billed figures count invoices and bills in the month they belong to, paid or not. Received and paid figures count money on the day it moved. They answer different questions, so do not add them together.',
      'Security deposits and transfers between your own accounts are not income or spending.',
      ...(waiting ? [`Bills of PKR ${(waiting / 100).toLocaleString('en-US')} are still waiting for approval and are not included.`] : []),
      ...(undated ? [`Payments of PKR ${(undated / 100).toLocaleString('en-US')} imported from the old records have no date, so they are in no period of the received figures.`] : [])],
    sections: [
      { ...amounts('Billed: income', 'Invoices for these months.', billed), total: { label: 'Income billed', amount: sum(billed, 'amount') } },
      { ...amounts('Billed: spending', 'Approved bills dated in these months.', spent, 'Category'), total: { label: 'Spending', amount: sum(spent, 'amount') } },
      { ...amounts('Billed: net', 'Income billed minus spending.', []), total: { label: 'Net, billed', amount: f.billedNet } },
      { ...amounts('Received and paid', 'Money that actually moved in this period.', [{ label: 'Fees received', amount: f.received }, ...(f.refunds ? [{ label: 'Credit returned to residents', amount: f.refunds }] : []), ...kept, { label: 'Bills and salaries paid', amount: -f.paid }]), total: { label: 'Net, received minus paid', amount: f.receivedNet } },
    ],
  };
}

const FLOWS: [string, string][] = [['fees', 'Fees received, less reversals'], ['refunds', 'Credit returned to residents'], ['deposits', 'Security deposits, received less returned'], ['expenses', 'Bills and salaries paid'], ['advances', 'Staff advances, given less taken back'], ['transfers', 'Moved between accounts'], ['counts', 'Cash count differences']];
function cashFlow(db: Db, r: Range): Report {
  const moved = db.all<{ method: string; kind: string; n: number }>('SELECT method,kind,sum(amount) n FROM money_moves WHERE day BETWEEN ? AND ? GROUP BY method,kind', r.from, r.to);
  const line = (label: string, value: (m: string) => number): Row => { const row: Row = { label, total: 0 }; for (const m of METHODS) { row[m] = value(m); row.total += row[m]; } return row; };
  const start = line('Balance at the start', (m) => balanceBefore(db, m, r.from)), flows = FLOWS.map(([kind, label]) => line(label, (m) => moved.find((x) => x.method === m && x.kind === kind)?.n ?? 0)).filter((x) => METHODS.some((m) => x[m]));
  const unset = db.all<{ method: string }>('SELECT method FROM money_accounts WHERE opening IS NULL').map((a) => a.method);
  return {
    title: 'Cash flow by account', ...r, notes: ['Money received and paid, on the day it moved. Security deposits and staff advances change the balance but are not income or spending.', ...(unset.length ? [`No opening balance is set for ${unset.join(', ')}, so those balances only add up the recorded entries.`] : [])],
    sections: [{ title: 'Accounts', columns: [col('label', 'Entry'), ...METHODS.map((m) => col(m, m, 'money')), col('total', 'All accounts', 'money')], rows: [start, ...flows, line('Change in the period', (m) => flows.reduce((n, f) => n + f[m], 0))], total: line('Balance at the end', (m) => balanceBefore(db, m, addDays(r.to, 1))) }],
  };
}

function budget(db: Db, range: Range): Report {
  const r = whole_(range), spent = new Map(spending(db, r.from, r.to).map((s) => [s.id, s.amount]));
  const rows = db.all<Row>('SELECT c.id,c.name label,sum(b.amount) budget FROM expense_categories c LEFT JOIN budgets b ON b.category_id=c.id AND b.month BETWEEN ? AND ? GROUP BY c.id', r.from.slice(0, 7), r.to.slice(0, 7))
    .map((c) => ({ label: c.label, budget: c.budget ?? null, actual: spent.get(c.id) ?? 0, left: c.budget ? c.budget - (spent.get(c.id) ?? 0) : null, used: c.budget ? usedPercent(spent.get(c.id) ?? 0, c.budget) : null })).filter((c) => c.budget || c.actual).sort((a, b) => b.actual - a.actual);
  const total = sum(rows, 'budget'), planned = rows.filter((x) => x.budget), actual = sum(planned, 'actual');
  return { title: 'Budget and actual spending', ...r, notes: ['Actual spending is approved bills dated in these months, paid or not. A minus sign in the last amount means over budget.', ...(planned.length < rows.length ? ['The total compares only the categories that have a budget.'] : [])],
    sections: [{ title: 'Categories', columns: [col('label', 'Category'), col('budget', 'Budget', 'money'), col('actual', 'Actual', 'money'), col('used', 'Used', 'percent'), col('left', 'Left', 'money')], rows, total: { label: 'Total with a budget', budget: total, actual, left: total - actual, used: total ? usedPercent(actual, total) : null } }] };
}

function collections(db: Db, range: Range): Report {
  const r = whole_(range), cutoff = overdueBefore(db);
  const rows = db.all<Row>(`SELECT i.month,count(*) invoices,sum(total) billed,sum(paid) paid,sum(total-paid) owed,sum(iif(due_date<? AND paid<total,total-paid,0)) overdue FROM invoices i WHERE state='Issued' AND month BETWEEN ? AND ? GROUP BY month ORDER BY month`, cutoff, r.from.slice(0, 7), r.to.slice(0, 7)).map((x) => ({ ...x, part: x.billed ? usedPercent(x.paid, x.billed) : null }));
  const methods = db.all<Row>("SELECT method label,count(*) entries,sum(amount) amount FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY method ORDER BY amount DESC", r.from, r.to).map((m) => ({ ...m, label: m.label === 'Deposit' ? 'Taken from security deposits' : m.label }));
  const billed = sum(rows, 'billed'), paid = sum(rows, 'paid');
  return { title: 'Fees collected and outstanding', ...r, notes: [`The first table follows the invoices of each month and shows how much of them is paid as of ${dayName(today())}. The second shows money received in the period, whichever month it paid for.`],
    sections: [
      { title: 'Invoices by month', columns: [col('month', 'Month', 'month'), col('invoices', 'Invoices', 'number'), col('billed', 'Billed', 'money'), col('paid', 'Paid so far', 'money'), col('part', 'Paid', 'percent'), col('owed', 'Outstanding', 'money'), col('overdue', 'Of that, overdue', 'money')], rows,
        total: { month: 'Total', invoices: sum(rows, 'invoices'), billed, paid, part: billed ? usedPercent(paid, billed) : null, owed: sum(rows, 'owed'), overdue: sum(rows, 'overdue') } },
      { title: 'Money received', columns: [col('label', 'Paid by'), col('entries', 'Entries', 'number'), col('amount', 'Amount', 'money')], rows: methods, total: { label: 'Total', entries: sum(methods, 'entries'), amount: sum(methods, 'amount') } }] };
}

function occupancy(db: Db, range: Range): Report {
  const r = whole_(range), beds = db.one<{ n: number }>('SELECT coalesce(sum(capacity),0) n FROM units WHERE maintenance=0')!.n;
  const rows = months(r).filter((m) => `${m}-01` <= today()).map((m) => {
    const from = `${m}-01`, to = lastDay(m) < today() ? lastDay(m) : today(), after = addDays(to, 1), days = Number(to.slice(8));
    const nights = db.one<{ n: number }>("SELECT coalesce(sum(julianday(min(end,?))-julianday(max(start,?))),0) n FROM bookings WHERE status IN ('Confirmed','Completed') AND start<? AND end>?", after, from, after, from)!.n;
    const spent = sum(spending(db, from, lastDay(m)), 'amount'), average = nights / days;
    return { month: m, days, beds, average: Math.round(average * 100) / 100, full: beds ? usedPercent(average, beds) : null, spent, each: average >= 1 ? Math.round(spent / average) : null };
  });
  return { title: 'Occupancy and cost per resident', ...r, notes: ['Average residents is the nights stayed divided by the days in the month. The current month is counted up to today.', 'Cost per resident is that month\'s approved spending divided by the average residents. It is left empty when the average is below one.', 'Spaces are the ones available now, because past changes to rooms are not recorded.'],
    sections: [{ title: 'By month', columns: [col('month', 'Month', 'month'), col('beds', 'Spaces', 'number'), col('average', 'Average residents', 'number'), col('full', 'Full', 'percent'), col('spent', 'Spending', 'money'), col('each', 'Cost per resident', 'money')], rows }] };
}

function vendors(db: Db, r: Range): Report {
  const rows = db.all<Row>(`SELECT coalesce(v.name,'No vendor given') label,count(*) bills,sum(e.total) billed,sum(e.paid) paid,sum(iif(e.reversed=0 AND e.reverses_id IS NULL,e.total-e.paid,0)) owed FROM expenses e LEFT JOIN vendors v ON v.id=e.vendor_id
    WHERE e.status='Approved' AND e.staff_id IS NULL AND e.spent_on BETWEEN ? AND ? GROUP BY v.id ORDER BY billed DESC`, r.from, r.to);
  const bills = db.all<Row>(`SELECT e.spent_on day,printf('E-%06d',e.number) number,coalesce(v.name,'No vendor given') vendor,e.description,e.total billed,e.paid FROM expenses e LEFT JOIN vendors v ON v.id=e.vendor_id
    WHERE e.status='Approved' AND e.staff_id IS NULL AND e.spent_on BETWEEN ? AND ? ORDER BY vendor COLLATE NOCASE,e.spent_on,e.id`, r.from, r.to);
  return { title: 'Vendor history', ...r, notes: ['Approved bills dated in the period, with what has been paid on them so far. Reversed bills appear twice and cancel out. Salaries are in their own report.'],
    sections: [{ title: 'Vendors', columns: [col('label', 'Vendor'), col('bills', 'Bills', 'number'), col('billed', 'Billed', 'money'), col('paid', 'Paid', 'money'), col('owed', 'Still to pay', 'money')], rows, total: { label: 'Total', bills: sum(rows, 'bills'), billed: sum(rows, 'billed'), paid: sum(rows, 'paid'), owed: sum(rows, 'owed') } },
      { title: 'Bills', columns: [col('day', 'Date', 'date'), col('number', 'Expense'), col('vendor', 'Vendor'), col('description', 'Description'), col('billed', 'Billed', 'money'), col('paid', 'Paid', 'money')], rows: bills }] };
}

function salaries(db: Db, range: Range): Report {
  const r = whole_(range), rows = db.all<Row>(`SELECT s.name label,s.job,e.salary_month month,sum(e.total) billed,sum(e.paid) paid,sum(e.total-e.paid) owed FROM expenses e JOIN staff s ON s.id=e.staff_id
    WHERE e.status='Approved' AND e.reversed=0 AND e.reverses_id IS NULL AND e.salary_month BETWEEN ? AND ? GROUP BY s.id,e.salary_month ORDER BY e.salary_month,s.name COLLATE NOCASE`, r.from.slice(0, 7), r.to.slice(0, 7));
  return { title: 'Salary history', ...r, notes: ['Salaries by the month they were earned. A month appears after its first payment is recorded.'], sections: [{ title: 'Salaries', columns: [col('month', 'Month', 'month'), col('label', 'Name'), col('job', 'Job'), col('billed', 'Salary', 'money'), col('paid', 'Paid', 'money'), col('owed', 'Still to pay', 'money')], rows, total: { month: 'Total', billed: sum(rows, 'billed'), paid: sum(rows, 'paid'), owed: sum(rows, 'owed') } }] };
}

function statement(db: Db, r: Range, studentId?: number): Report {
  if (!studentId) throw new AppError('Choose a resident.', 400, 'invalid', { student: 'Choose a resident.' });
  const s = db.one<Row>('SELECT name FROM students WHERE id=?', studentId) ?? fail('Record not found', 404, 'not_found');
  // Times are stored in UTC; Pakistan is five hours ahead all year.
  const all = db.all<Row>(`SELECT * FROM (
      SELECT iif(i.imported,i.month||'-01',max(i.issued_on,date(l.created_at,'+5 hours'))) day,0 kind,i.number n,CASE WHEN i.imported THEN 'Imported invoice' ELSE 'Invoice' END||printf(' INV-%06d',i.number)||' for '||i.month||iif(min(l.detail)='Added later',', added later','') description,sum(l.amount) charge,0 payment
        FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.student_id=? AND i.state='Issued' GROUP BY i.id,iif(i.imported,i.month||'-01',max(i.issued_on,date(l.created_at,'+5 hours')))
      UNION ALL SELECT coalesce(p.paid_on,(SELECT min(i.month)||'-01' FROM allocations a JOIN invoices i ON i.id=a.invoice_id WHERE a.payment_id=p.id),substr(p.created_at,1,10)),1,p.receipt_no,
        CASE p.kind WHEN 'reversal' THEN 'Reversal' WHEN 'refund' THEN 'Credit returned' ELSE 'Payment' END||printf(' R-%06d, ',p.receipt_no)||CASE p.method WHEN 'Imported' THEN 'imported, date not recorded' WHEN 'Deposit' THEN 'from the deposit' ELSE p.method END,0,p.amount FROM payments p WHERE p.student_id=?
    ) ORDER BY day,kind,n`, studentId, studentId);
  let balance = sum(all.filter((x) => x.day < r.from), 'charge') - sum(all.filter((x) => x.day < r.from), 'payment');
  const rows: Row[] = [{ day: r.from, description: 'Balance brought forward', charge: null, payment: null, balance }];
  for (const x of all.filter((x) => x.day >= r.from && x.day <= r.to)) { balance += x.charge - x.payment; rows.push({ day: x.day, description: x.description.replace(/(?<= for )\d{4}-\d\d/, monthName), charge: x.charge || null, payment: x.payment || null, balance }); }
  const NAMES: Record<string, string> = { received: 'Received', reversal: 'Reversed', dues: 'Used for unpaid fees', deduction: 'Deduction', refund: 'Returned' };
  const deposits = db.all<Row>('SELECT entry_date day,kind,reason,amount FROM deposit_entries WHERE student_id=? AND entry_date BETWEEN ? AND ? ORDER BY id', studentId, r.from, r.to).map((d) => ({ day: d.day, description: NAMES[d.kind] + (d.kind === 'deduction' ? `: ${d.reason}` : ''), amount: d.amount }));
  const held = db.one<{ n: number }>('SELECT coalesce(sum(amount),0) n FROM deposit_entries WHERE student_id=? AND entry_date<=?', studentId, r.to)!.n;
  return { title: `Statement for ${s.name}`, ...r, notes: ['A minus balance means the resident has paid in advance.'],
    sections: [{ title: 'Fees', columns: [col('day', 'Date', 'date'), col('description', 'Entry'), col('charge', 'Charged', 'money'), col('payment', 'Paid', 'money'), col('balance', 'Balance', 'money')], rows, total: { day: '', description: 'Balance at the end', balance } },
      ...(deposits.length || held ? [{ title: 'Security deposit', note: 'This is the resident\'s own money. It is not part of the fees above.', columns: [col('day', 'Date', 'date'), col('description', 'Entry'), col('amount', 'Amount', 'money')], rows: deposits, total: { day: '', description: 'Deposit held at the end', amount: held } }] : [])] };
}

/** Text that a spreadsheet would run as a formula gets a quote in front. Real numbers stay numbers. */
export const csvText = (v: unknown) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export function toCsv(r: Report, hostel: string) {
  const lines = [[hostel], [r.title], [`${r.from} to ${r.to}`], ...r.notes.map((n) => [n])].map((l) => l.map(csvText).join(','));
  for (const s of r.sections) {
    lines.push('', csvText(s.title), s.columns.map((c) => csvText(c.type === 'money' ? `${c.label} (PKR)` : c.type === 'percent' ? `${c.label} (%)` : c.label)).join(','));
    for (const row of [...s.rows, ...(s.total ? [s.total] : [])]) lines.push(s.columns.map((c) => { const v = row[c.key]; return typeof v === 'number' ? String(c.type === 'money' ? v / 100 : v) : csvText(v); }).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const REPORTS: Record<string, { needs: Permission; make: (db: Db, r: Range, student?: number) => Report }> = {
  income: { needs: 'budgets.read', make: income }, 'cash-flow': { needs: 'budgets.read', make: cashFlow }, budget: { needs: 'budgets.read', make: budget }, collections: { needs: 'fees.read', make: collections },
  occupancy: { needs: 'budgets.read', make: occupancy }, vendors: { needs: 'expenses.read', make: vendors }, salaries: { needs: 'salaries.read', make: salaries }, statement: { needs: 'fees.read', make: statement },
};
export const reportRoutes: Module = (app, { db }) => {
  for (const [name, report] of Object.entries(REPORTS)) app.get(`/api/reports/${name}`, { config: { access: report.needs } }, (req, reply) => {
    const q = parse(z.object({ from: day, to: day, student: whole(1).optional(), format: z.enum(['json', 'csv']).default('json') }), req.query);
    if (q.to < q.from) throw new AppError('Check the dates.', 400, 'invalid', { to: 'This is before the first date.' });
    if (months(q).length > 60) fail('Choose five years or less.');
    const made = report.make(db, q, q.student);
    if (q.format === 'json') return made;
    return reply.type('text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}-${made.from}-to-${made.to}.csv"`).send(toCsv(made, getBrand(db).name));
  });
};

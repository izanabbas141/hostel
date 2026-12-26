import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { can } from '../../shared/permissions.ts';
import { addDays, today } from '../lib/dates.ts';
import { countUnbilled, overdueBefore } from './billing/core.ts';
import { budgetMonth } from './money/budgets.ts';
import { billsDue, waitingFor } from './money/expenses.ts';
import { lowStock } from './operations/mess.ts';
import { OCCUPIED } from './units.ts';

export const dashboardRoutes: Module = (app, { db, config }) => {
  app.get('/api/dashboard', { config: { access: 'dashboard.read' } }, (req) => {
    const now = today(), role = req.user!.role, month = now.slice(0, 7);
    const cutoff = overdueBefore(db);
    const money = (where = '', ...args: string[]) => db.one<Row>(`SELECT coalesce(sum(total),0) billed,coalesce(sum(paid),0) received,count(*) records,coalesce(sum(paid<total),0) unpaid,
      coalesce(sum(paid<total AND due_date<?),0) overdue,coalesce(sum(iif(due_date<?,total-paid,0)),0) overdueAmount FROM invoices WHERE state='Issued' ${where}`, cutoff, cutoff, ...args)!;
    const lastBackup = db.one<Row>('SELECT at,offsite FROM backup_runs WHERE ok=1 ORDER BY id DESC');
    return {
      today: now, month,
      residents: db.one<Row>("SELECT count(*) total,(SELECT count(DISTINCT student_id) FROM bookings WHERE status='Confirmed' AND start<=? AND end>?) staying FROM students", now, now),
      ...(can(role, 'fees.read') ? {
        fees: { thisMonth: money('AND month=?', month), allMonths: money() },
        notBilled: countUnbilled(db, month),
        drafts: db.one<{ n: number }>("SELECT count(*) n FROM invoices WHERE state='Draft'")!.n,
      } : {}),
      ...(can(role, 'approvals.decide') ? { approvals: db.one<{ n: number }>("SELECT count(*) n FROM approvals WHERE status='Pending'")!.n } : {}),
      ...(can(role, 'budgets.read') ? { spending: budgetMonth(db, month).filter((c) => c.spent || c.budget).sort((a, b) => b.spent - a.spent) } : {}),
      ...(can(role, 'expenses.read') ? { billsDue: billsDue(db) } : {}),
      ...(can(role, 'expenses.approve') ? { expensesWaiting: waitingFor(db, req.user!) } : {}),
      ...(can(role, 'fees.write') ? { proofsWaiting: db.one<{ n: number }>("SELECT count(*) n FROM payment_proofs WHERE status='Waiting'")!.n } : {}),
      ...(can(role, 'complaints.manage') ? { complaints: db.one<Row>("SELECT count(*) open,coalesce(sum(priority='Urgent'),0) urgent FROM complaints WHERE status!='Resolved'"), lowStock: lowStock(db), absent: db.one<Row>("SELECT count(*) n,day FROM attendance WHERE roll='Night' AND status='Absent' AND day=(SELECT max(day) FROM attendance WHERE roll='Night') AND day>=?", addDays(now, -1)),
        visits: db.all("SELECT id,json_extract(details,'$.name') name,visit_on FROM inquiries WHERE status='Visit' AND visit_on<=? ORDER BY visit_on LIMIT 10", now) } : {}),
      withoutBed: db.one<{ n: number }>("SELECT count(*) n FROM bookings WHERE status='Confirmed' AND start<=? AND end>? AND bed_id IS NULL", now, now)!.n,
      leavingSoon: db.all(`SELECT b.id,s.name student_name,u.name unit_name,b.end FROM bookings b JOIN students s ON s.id=b.student_id JOIN units u ON u.id=b.unit_id
        WHERE b.status='Confirmed' AND b.end BETWEEN ? AND ? ORDER BY b.end LIMIT 10`, now, addDays(now, 7)),
      notEnded: db.one<{ n: number }>("SELECT count(*) n FROM bookings WHERE status='Confirmed' AND end<?", now)!.n,
      units: db.all(`SELECT u.id,u.name,u.type,u.capacity,u.maintenance,${OCCUPIED} occupied FROM units u ORDER BY u.type DESC,u.name COLLATE NOCASE LIMIT 300`, now, now),
      ...(can(role, 'inquiries.read') ? { newInquiries: db.one<{ n: number }>("SELECT count(*) n FROM inquiries WHERE status='New'")!.n } : {}),
      ...(can(role, 'backups.manage') ? { backup: { lastAt: lastBackup?.at ?? null, offsite: config.offsiteDir ? lastBackup?.offsite ?? null : 'not set' } } : {}),
    };
  });
};

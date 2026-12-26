import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Row } from '../../db/connection.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { idOf, list, listQuery, month, parse } from '../../lib/input.ts';
import { LANGUAGES, reminder, whatsappNumber } from '../../lib/reminders.ts';
import { getBrand } from '../../lib/settings.ts';
import { account, overdueBefore, STATUS } from './core.ts';
import { COLUMNS, invoiceDetail } from './invoices.ts';
import { paymentDetail } from './payments.ts';

/** One row for each resident who owes money, with the balance split by how late it is. */
const DUES = `(SELECT student_id,sum(balance) balance,count(*) invoices,sum(iif(age='no_date',balance,0)) no_date,sum(iif(age='current',balance,0)) current,
    sum(iif(age='d30',balance,0)) d30,sum(iif(age='d60',balance,0)) d60,sum(iif(age='d61',balance,0)) d61
  FROM (SELECT student_id,total-paid balance,CASE WHEN due_date IS NULL THEN 'no_date' WHEN due_date>=? THEN 'current' WHEN julianday(?)-julianday(due_date)<=30 THEN 'd30' WHEN julianday(?)-julianday(due_date)<=60 THEN 'd60' ELSE 'd61' END age
    FROM invoices WHERE state='Issued' AND paid<total) GROUP BY student_id)`;

export const dueRoutes: Module = (app, { db }) => {
  const read = { config: { access: 'dues.read' } } as const;
  app.get('/api/dues', read, (req) => {
    const q = parse(listQuery.extend({ age: z.enum(['no_date', 'current', 'd30', 'd60', 'd61']).optional() }), req.query), now = today(), dates = [overdueBefore(db), now, now];
    return {
      ...list<Row>(db, q, {
        select: `d.student_id id,s.name student_name,s.phone,d.*,(SELECT u.name FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.student_id=s.id AND b.status='Confirmed' AND b.start<=? AND b.end>? LIMIT 1) unit_name`,
        from: `${DUES} d JOIN students s ON s.id=d.student_id`, selectArgs: [now, now], args: dates, where: q.age ? [`d.${q.age}>0`] : [], search: ['s.name', 's.phone'],
        sorts: { resident: 's.name COLLATE NOCASE', balance: 'd.balance', no_date: 'd.no_date', current: 'd.current', d30: 'd.d30', d60: 'd.d60', d61: 'd.d61' }, defaultSort: ['balance', 'desc'], id: 'd.student_id',
      }),
      totals: db.one(`SELECT coalesce(sum(balance),0) balance,coalesce(sum(no_date),0) no_date,coalesce(sum(current),0) current,coalesce(sum(d30),0) d30,coalesce(sum(d60),0) d60,coalesce(sum(d61),0) d61 FROM ${DUES}`, ...dates),
    };
  });
  app.get('/api/dues/:id/reminders', read, (req) => {
    const id = idOf(req.params), s = db.one<Row>('SELECT * FROM students WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
    const open = db.all<Row>("SELECT month,due_date,total-paid balance FROM invoices WHERE student_id=? AND state='Issued' AND paid<total ORDER BY month", id);
    if (!open.length) fail('This resident does not owe anything.');
    const due = open.map((i) => i.due_date as string | null).filter((d) => d !== null).sort()[0] ?? null;
    const facts = { hostel: getBrand(db).name, name: s.name as string, balance: open.reduce((n, i) => n + i.balance, 0), months: open.map((i) => i.month as string), due, late: Boolean(due && due < today()) };
    return { name: s.name, phone: s.phone, whatsapp: whatsappNumber(s.phone), texts: Object.fromEntries(LANGUAGES.map((l) => [l, reminder(facts, l)])) };
  });

  // A resident's own records. The resident always comes from the session, never from the request.
  const own = { config: { access: 'own.read' } } as const;
  app.get('/api/me/account', own, (req) => account(db, req.user!.student_id!));
  app.get('/api/me/invoices', own, (req) => list(db, parse(listQuery, req.query), {
    select: `${COLUMNS},${STATUS} status`, from: 'invoices i JOIN students s ON s.id=i.student_id', where: ["i.student_id=?", "i.state!='Draft'"], selectArgs: [overdueBefore(db)], args: [req.user!.student_id!], search: ['i.month'],
    sorts: { month: 'i.month' }, defaultSort: ['month', 'desc'], id: 'i.id',
  }));
  app.get('/api/me/invoices/:id', own, (req) => invoiceDetail(db, idOf(req.params), req.user!.student_id));
  app.get('/api/me/payments', own, (req) => list(db, parse(listQuery, req.query), {
    select: 'p.id,p.receipt_no,p.kind,p.amount,p.paid_on,p.method,p.reference,p.reason', from: 'payments p', where: ['p.student_id=?'], args: [req.user!.student_id!], search: ['p.reference'],
    sorts: { receipt: 'p.receipt_no' }, defaultSort: ['receipt', 'desc'], id: 'p.id',
  }));
  app.get('/api/me/payments/:id', own, (req) => paymentDetail(db, idOf(req.params), req.user!.student_id));
};

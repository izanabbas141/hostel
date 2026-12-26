import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { z } from 'zod';
import { can } from '../../shared/permissions.ts';
import { parse } from '../lib/input.ts';

/** The quick search. Each kind of result needs the same permission as its own page. */
export const searchRoutes: Module = (app, { db }) => {
  app.get('/api/search', { config: { access: 'dashboard.read' } }, (req) => {
    const { q } = parse(z.object({ q: z.string().trim().max(60).default('') }), req.query), role = req.user!.role;
    if (!q) return { items: [] };
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, number = Number(q.match(/^(?:r|inv|e)?-?0*(\d{1,9})$/i)?.[1] ?? 0), kind = q[0]!.toLowerCase(), items: Row[] = [];
    if (can(role, 'students.read')) items.push(...db.all<Row>("SELECT id,name title,phone detail FROM students WHERE name LIKE ? ESCAPE '\\' OR replace(replace(phone,' ',''),'-','') LIKE ? ESCAPE '\\' ORDER BY name LIKE ? ESCAPE '\\' DESC,name COLLATE NOCASE LIMIT 6", like, like.replace(/[\s-]/g, ''), like.slice(1)).map((x) => ({ kind: 'Resident', title: x.title, detail: x.detail, to: `/residents/${x.id}` })));
    if (can(role, 'units.read')) items.push(...db.all<Row>("SELECT id,name,building,floor FROM units WHERE name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 5", like).map((x) => ({ kind: 'Room', title: x.name, detail: [x.building, x.floor].filter(Boolean).join(', '), to: `/rooms?q=${encodeURIComponent(x.name)}` })));
    if (can(role, 'fees.read')) {
      if (number && kind !== 'i' && kind !== 'e') items.push(...db.all<Row>('SELECT p.id,p.receipt_no n,p.amount,s.name FROM payments p JOIN students s ON s.id=p.student_id WHERE p.receipt_no=?', number).map((x) => ({ kind: 'Receipt', number: x.n, title: x.name, amount: x.amount, to: `/print/receipt/${x.id}` })));
      if (number && kind !== 'r' && kind !== 'e') items.push(...db.all<Row>('SELECT i.id,i.number n,i.total amount,s.name FROM invoices i JOIN students s ON s.id=i.student_id WHERE i.number=?', number).map((x) => ({ kind: 'Invoice', number: x.n, title: x.name, amount: x.amount, to: `/invoices/${x.id}` })));
      if (q.length >= 3) items.push(...db.all<Row>("SELECT p.id,p.receipt_no n,p.amount,s.name FROM payments p JOIN students s ON s.id=p.student_id WHERE p.reference LIKE ? ESCAPE '\\' AND p.method!='Imported' ORDER BY p.id DESC LIMIT 4", like).map((x) => ({ kind: 'Receipt', number: x.n, title: x.name, amount: x.amount, to: `/print/receipt/${x.id}` })));
    }
    return { items };
  });
};

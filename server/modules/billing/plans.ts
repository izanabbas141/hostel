import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { can } from '../../../shared/permissions.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, month, optionalText, parse, rupees, text } from '../../lib/input.ts';
import { now } from './core.ts';

const KINDS = ['rent', 'mess', 'electricity', 'laundry', 'parking', 'custom', 'discount'] as const;
const itemBody = z.object({
  kind: z.enum(KINDS, 'Choose what this is for.'), label: optionalText(80), billing: z.enum(['fixed', 'metered']).default('fixed'),
  prorate: z.boolean().default(false), amount: rupees, starts_on: day,
});
const reading = z.union([z.string(), z.number()], 'Enter the reading.').transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter a number, such as 1204 or 1204.5.').transform((v) => { const [a, b = ''] = v.split('.'); return Number(a) * 100 + Number(b.padEnd(2, '0')); }));

export function planOf(db: Db, studentId: number) {
  const now = today();
  return db.all<Row>('SELECT * FROM plan_items WHERE student_id=? ORDER BY ended_on IS NOT NULL,id', studentId).map((item) => {
    const prices = db.all<{ amount: number; starts_on: string }>('SELECT amount,starts_on FROM plan_prices WHERE item_id=? ORDER BY starts_on', item.id);
    return { ...item, prices, current: prices.findLast((p) => p.starts_on <= now)?.amount ?? null, ended: Boolean(item.ended_on && item.ended_on <= now) };
  });
}

export const planRoutes: Module = (app, { db }) => {
  const write = { config: { access: 'fees.write' } } as const;
  const find = (id: number) => db.one<Row>('SELECT * FROM plan_items WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const mayDiscount = (role: Parameters<typeof can>[0]) => { if (!can(role, 'approvals.decide')) fail('Only the owner can add or change a monthly discount.', 403, 'forbidden'); };

  app.post('/api/students/:id/plan', write, (req, reply) => {
    const studentId = idOf(req.params), b = parse(itemBody, req.body);
    if (b.kind === 'discount') mayDiscount(req.user!.role);
    if (b.kind === 'custom' && !b.label) throw new AppError('Give this charge a name.', 400, 'invalid', { label: 'Give this charge a name.' });
    if (b.billing === 'metered' && b.kind === 'discount') fail('A discount cannot be metered.');
    const label = b.label || b.kind[0]!.toUpperCase() + b.kind.slice(1);
    const id = db.tx(() => {
      if (!db.one('SELECT 1 x FROM students WHERE id=?', studentId)) fail('Record not found', 404, 'not_found');
      if (db.one("SELECT 1 x FROM plan_items WHERE student_id=? AND kind=? AND label=? AND (ended_on IS NULL OR ended_on>?)", studentId, b.kind, label, b.starts_on))
        fail(`${label} is already in this plan. Change its price instead.`, 409, 'duplicate');
      const item = db.run('INSERT INTO plan_items(student_id,kind,label,billing,prorate,created_at) VALUES(?,?,?,?,?,?)', studentId, b.kind, label, b.billing, b.prorate && b.billing === 'fixed' ? 1 : 0, now());
      db.run('INSERT INTO plan_prices(item_id,amount,starts_on) VALUES(?,?,?)', item.id, b.amount, b.starts_on);
      audit(db, actorOf(req), 'create', 'plan item', item.id, null, { resident: studentId, label, billing: b.billing, amount: b.amount, starts_on: b.starts_on });
      return item.id;
    });
    return reply.code(201).send({ ok: true, id });
  });

  /** A new price starts on its own date. Invoices that were already made do not change. */
  app.post('/api/plan-items/:id/prices', write, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ amount: rupees, starts_on: day }), req.body);
    db.tx(() => {
      const item = find(id);
      if (item.kind === 'discount') mayDiscount(req.user!.role);
      const last = db.one<{ amount: number; starts_on: string }>('SELECT amount,starts_on FROM plan_prices WHERE item_id=? ORDER BY starts_on DESC', id)!;
      if (b.starts_on <= last.starts_on) throw new AppError('Choose a later date.', 400, 'invalid', { starts_on: `The last price starts on ${last.starts_on}. Choose a later date.` });
      db.run('INSERT INTO plan_prices(item_id,amount,starts_on) VALUES(?,?,?)', id, b.amount, b.starts_on);
      audit(db, actorOf(req), 'update', 'plan item', id, { amount: last.amount, starts_on: last.starts_on }, b);
    });
    return reply.code(201).send({ ok: true });
  });
  app.post('/api/plan-items/:id/end', write, (req) => {
    const id = idOf(req.params), b = parse(z.object({ ended_on: day }), req.body);
    return db.tx(() => {
      const item = find(id);
      if (item.kind === 'discount') mayDiscount(req.user!.role);
      if (item.ended_on) fail('This item was already ended.');
      db.run('UPDATE plan_items SET ended_on=? WHERE id=?', b.ended_on, id);
      audit(db, actorOf(req), 'update', 'plan item', id, { ended_on: null }, b);
      return { ok: true };
    });
  });

  app.put('/api/plan-items/:id/readings', write, (req) => {
    const id = idOf(req.params), b = parse(z.object({ month, previous: reading, current: reading }), req.body);
    if (b.current < b.previous) throw new AppError('Check the readings.', 400, 'invalid', { current: 'This is lower than the previous reading.' });
    return db.tx(() => {
      const item = find(id);
      if (item.billing !== 'metered') fail('This item does not use a meter.');
      if (db.one("SELECT 1 x FROM invoices WHERE student_id=? AND month=? AND state!='Cancelled'", item.student_id, b.month)) fail('This month already has an invoice, so its reading cannot change.', 409, 'in_use');
      const before = db.one<Row>('SELECT previous,current FROM meter_readings WHERE item_id=? AND month=?', id, b.month);
      db.run('INSERT INTO meter_readings(item_id,month,previous,current) VALUES(?,?,?,?) ON CONFLICT(item_id,month) DO UPDATE SET previous=excluded.previous,current=excluded.current', id, b.month, b.previous, b.current);
      audit(db, actorOf(req), before ? 'update' : 'create', 'meter reading', id, before, b);
      return { ok: true };
    });
  });
};

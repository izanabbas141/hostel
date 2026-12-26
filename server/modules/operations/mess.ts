import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { MEALS } from '../../../shared/operations.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { addDays, clock, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, text, whole } from '../../lib/input.ts';
import { getSetting } from '../../lib/settings.ts';
import { now } from '../billing/core.ts';
import { key, person } from '../billing/payments.ts';
import { sentBefore } from '../money/core.ts';
import { onLeave, STAYING } from './register.ts';

/** The first day a resident may still change. Null while the owner has not set a cut-off time. */
export function firstOpenDay(db: Db) {
  const cutoff = getSetting(db, 'mess.cutoff');
  return cutoff === null ? null : addDays(today(), clock() < cutoff ? 1 : 2);
}
export const menuOf = (db: Db) => db.all<{ day: number; meal: string; items: string }>("SELECT * FROM menu WHERE items!='' ORDER BY day");
export function setOptOut(db: Db, studentId: number, date: string, meal: string, out: boolean, by: string) {
  if (out) db.run('INSERT INTO meal_optouts VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING', date, meal, studentId, by, now());
  else db.run('DELETE FROM meal_optouts WHERE day=? AND meal=? AND student_id=?', date, meal, studentId);
}
const quantity = z.union([z.string(), z.number()], 'Enter a quantity.').transform((v) => String(v).trim()).pipe(z.string().regex(/^\d{1,7}(\.\d{1,3})?$/, 'Enter a quantity, such as 10 or 2.5.').transform((v) => { const [a, b = ''] = v.split('.'); return Number(a) * 1000 + Number(b.padEnd(3, '0')); }));
const LEFT = '(SELECT coalesce(sum(quantity),0) FROM stock_moves m WHERE m.item_id=i.id)';
export const lowStock = (db: Db) => db.all<{ name: string }>(`SELECT i.name FROM stock_items i WHERE i.active=1 AND i.low_at>0 AND ${LEFT}<=i.low_at ORDER BY i.name`).map((x) => x.name);

export const messRoutes: Module = (app, { db }) => {
  const manage = { config: { access: 'mess.manage' } } as const;
  const find = (id: number) => db.one<Row>(`SELECT i.*,${LEFT} in_stock FROM stock_items i WHERE i.id=?`, id) ?? fail('Record not found', 404, 'not_found');
  app.get('/api/menu', manage, () => ({ items: menuOf(db), cutoff: getSetting(db, 'mess.cutoff') }));
  app.put('/api/menu', manage, (req) => {
    const b = parse(z.object({ day: whole(1, 7), meals: z.object({ Breakfast: optionalText(300), Lunch: optionalText(300), Dinner: optionalText(300) }) }), req.body);
    return db.tx(() => {
      const before = Object.fromEntries(db.all<Row>('SELECT meal,items FROM menu WHERE day=?', b.day).map((m) => [m.meal, m.items]));
      for (const m of MEALS) db.run('INSERT INTO menu VALUES(?,?,?) ON CONFLICT DO UPDATE SET items=excluded.items', b.day, m, b.meals[m]);
      audit(db, actorOf(req), 'update', 'menu', b.day, before, b.meals);
      return { ok: true };
    });
  });
  /** How many plates to cook: everyone staying, less leave and opt-outs. */
  app.get('/api/meal-counts', manage, (req) => {
    const { date } = parse(z.object({ date: day.default(addDays(today(), 1)) }), req.query), away = onLeave(db, date), here = db.all<{ id: number }>(`SELECT student_id id FROM ${STAYING}`, date, date).map((x) => x.id), eating = here.filter((id) => !away.has(id));
    const out = db.all<Row>('SELECT o.meal,o.student_id,s.name FROM meal_optouts o JOIN students s ON s.id=o.student_id WHERE o.day=? ORDER BY s.name', date).filter((o) => eating.includes(o.student_id));
    return { date, staying: here.length, on_leave: here.length - eating.length, meals: MEALS.map((meal) => { const names = out.filter((o) => o.meal === meal).map((o) => o.name as string); return { meal, eating: eating.length - names.length, out: names }; }) };
  });
  /** Staff can change any day, for example for a resident who phones. */
  app.put('/api/meal-optouts', manage, (req) => {
    const b = parse(z.object({ student_id: whole(1), date: day, meals: z.array(z.enum(MEALS)).max(3) }), req.body);
    return db.tx(() => {
      if (!db.one('SELECT 1 x FROM students WHERE id=?', b.student_id)) fail('Choose an existing resident.');
      for (const m of MEALS) setOptOut(db, b.student_id, b.date, m, b.meals.includes(m), person(req).name);
      audit(db, actorOf(req), 'update', 'meals', b.student_id, null, { date: b.date, not_eating: b.meals.join(', ') || 'none' });
      return { ok: true };
    });
  });

  app.get('/api/stock', manage, () => ({ items: db.all<Row>(`SELECT i.*,${LEFT} in_stock FROM stock_items i WHERE i.active=1 ORDER BY i.name`).map((i) => ({ ...i, low: i.low_at > 0 && i.in_stock <= i.low_at })) }));
  const itemBody = z.object({ name: text(80), unit: text(20), low_at: quantity.default(0) });
  app.post('/api/stock', manage, (req, reply) => {
    const b = parse(itemBody, req.body);
    const id = db.tx(() => {
      if (db.one('SELECT 1 x FROM stock_items WHERE name=?', b.name)) throw new AppError('This item is already in the list.', 409, 'duplicate', { name: 'This item is already in the list.' });
      const { id } = db.run('INSERT INTO stock_items(name,unit,low_at) VALUES(?,?,?)', b.name, b.unit, b.low_at);
      audit(db, actorOf(req), 'create', 'stock item', id, null, b);
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/stock/:id', manage, (req) => {
    const id = idOf(req.params), b = parse(itemBody, req.body);
    return db.tx(() => {
      const before = find(id);
      if (db.one('SELECT 1 x FROM stock_items WHERE name=? AND id!=?', b.name, id)) throw new AppError('This item is already in the list.', 409, 'duplicate', { name: 'This item is already in the list.' });
      db.run('UPDATE stock_items SET name=?,unit=?,low_at=? WHERE id=?', b.name, b.unit, b.low_at, id);
      audit(db, actorOf(req), 'update', 'stock item', id, { name: before.name, unit: before.unit, low_at: before.low_at }, b);
      return { ok: true };
    });
  });
  app.get('/api/stock/:id/moves', manage, (req) => { find(idOf(req.params)); return list(db, parse(listQuery, req.query), { select: 'm.*', from: 'stock_moves m', where: ['m.item_id=?'], args: [idOf(req.params)], search: ['m.note'], sorts: { at: 'm.id' }, defaultSort: ['at', 'desc'], id: 'm.id' }); });
  app.post('/api/stock/:id/moves', manage, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ kind: z.enum(['Bought', 'Used', 'Counted'], 'Choose what happened.'), quantity, note: optionalText(200), request_key: key }), req.body);
    if (b.kind !== 'Counted' && !b.quantity) throw new AppError('Check the quantity.', 400, 'invalid', { quantity: 'Enter a quantity above zero.' });
    db.tx(() => {
      const item = find(id);
      if (sentBefore(db, 'stock_moves', b.request_key, (r) => r.item_id === id && r.kind === b.kind)) return;
      if (b.kind === 'Used' && b.quantity > item.in_stock) throw new AppError('Check the quantity.', 400, 'invalid', { quantity: `Only ${item.in_stock / 1000} ${item.unit} is in stock. Count it if that is wrong.` });
      db.run('INSERT INTO stock_moves(item_id,kind,quantity,note,by_name,at,request_key) VALUES(?,?,?,?,?,?,?)', id, b.kind, b.kind === 'Bought' ? b.quantity : b.kind === 'Used' ? -b.quantity : b.quantity - item.in_stock, b.note, person(req).name, now(), b.request_key);
    });
    return reply.code(201).send({ ok: true });
  });
};

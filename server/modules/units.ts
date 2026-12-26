import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { fail } from '../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, rupees, text, whole } from '../lib/input.ts';

const unitBody = z.object({
  name: text(60), type: z.enum(['Hostel', 'Flat'], 'Choose hostel room or flat.'), capacity: whole(1, 100), rent: rupees,
  building: optionalText(60), floor: optionalText(60), maintenance: z.boolean().default(false).transform(Number),
  /** Which room type on the website it counts for. */
  type_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish().transform((v) => v ?? null),
});
export const OCCUPIED = `(SELECT count(*) FROM bookings b WHERE b.unit_id=u.id AND b.status='Confirmed' AND b.start<=? AND b.end>?)`;

/** Keeps the numbered beds equal to the capacity. Beds with history are put away, not deleted. */
function setBeds(db: Db, unitId: number, capacity: number) {
  for (let n = 1; n <= capacity; n++) db.run('INSERT INTO beds(unit_id,number) VALUES(?,?) ON CONFLICT(unit_id,number) DO UPDATE SET active=1', unitId, n);
  db.run('UPDATE beds SET active=0 WHERE unit_id=? AND number>?', unitId, capacity);
}
/** Uses the spelling that is already there, so "ground" and "Ground" are one floor. */
const sameSpelling = (db: Db, column: 'building' | 'floor', value: string) => db.one<{ v: string }>(`SELECT ${column} v FROM units WHERE ${column}=? COLLATE NOCASE LIMIT 1`, value)?.v ?? value;

export const unitRoutes: Module = (app, { db }) => {
  const find = (id: number) => db.one<Row>('SELECT * FROM units WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');

  app.get('/api/units', { config: { access: 'units.read' } }, (req) => {
    const q = parse(listQuery.extend({ type: z.enum(['Hostel', 'Flat']).optional() }), req.query), now = today();
    // The occupied count is worked out once per row, in a subquery, so it can also be sorted.
    return list(db, q, {
      select: 'u.*,CASE WHEN u.maintenance=1 THEN 0 ELSE max(0,u.capacity-u.occupied) END free',
      from: `(SELECT u.*,${OCCUPIED} occupied FROM units u) u`, args: [now, now, ...(q.type ? [q.type] : [])],
      where: q.type ? ['u.type=?'] : [], search: ['u.name'],
      sorts: { name: 'u.name COLLATE NOCASE', type: 'u.type', capacity: 'u.capacity', occupied: 'u.occupied', rent: 'u.rent' },
      defaultSort: ['name', 'asc'], id: 'u.id',
    });
  });
  /** Every bed on one day: who is in it, or when it is next taken. */
  app.get('/api/occupancy', { config: { access: 'units.read' } }, (req) => {
    const { date } = parse(z.object({ date: day.default(today()) }), req.query);
    const stays = db.all<Row>("SELECT b.id,b.unit_id,b.bed_id,b.student_id,s.name student_name,b.start,b.end FROM bookings b JOIN students s ON s.id=b.student_id WHERE b.status='Confirmed' AND b.end>? ORDER BY b.start", date), beds = db.all<Row>('SELECT * FROM beds WHERE active=1 ORDER BY number');
    const here = stays.filter((b) => b.start <= date), inBed = new Map(here.filter((b) => b.bed_id).map((b) => [b.bed_id, b])), next = new Map<number, string>();
    for (const b of stays) if (b.start > date && b.bed_id && !next.has(b.bed_id)) next.set(b.bed_id, b.start);
    return { date, units: db.all<Row>('SELECT id,name,type,building,floor,capacity,rent,maintenance FROM units ORDER BY building,floor,name COLLATE NOCASE').map((u) => ({
      ...u, beds: beds.filter((d) => d.unit_id === u.id).map((d) => ({ id: d.id, number: d.number, stay: inBed.get(d.id) ?? null, next: next.get(d.id) ?? null })), without_bed: here.filter((b) => b.unit_id === u.id && !b.bed_id),
    })) };
  });
  app.get('/api/units/:id', { config: { access: 'units.read' } }, (req) => { const u = find(idOf(req.params)); return { ...u, beds: db.all('SELECT id,number FROM beds WHERE unit_id=? AND active=1 ORDER BY number', u.id!) }; });
  app.get('/api/places', { config: { access: 'units.read' } }, () => ({ types: db.all('SELECT id,name,kind FROM site_types ORDER BY kind DESC,sort'), buildings: db.all<Row>("SELECT DISTINCT building v FROM units WHERE building!='' ORDER BY v").map((x) => x.v), floors: db.all<Row>("SELECT DISTINCT floor v FROM units WHERE floor!='' ORDER BY v").map((x) => x.v) }));

  app.post('/api/units', { config: { access: 'units.write' } }, (req, reply) => {
    const b = parse(unitBody, req.body);
    const id = db.tx(() => {
      const r = db.run('INSERT INTO units(name,type,capacity,rent,maintenance,building,floor,type_id) VALUES(?,?,?,?,?,?,?,?)', b.name, b.type, b.capacity, b.rent, b.maintenance, sameSpelling(db, 'building', b.building), sameSpelling(db, 'floor', b.floor), b.type_id);
      setBeds(db, r.id, b.capacity);
      audit(db, actorOf(req), 'create', 'unit', r.id, null, b);
      return r.id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/units/:id', { config: { access: 'units.write' } }, (req) => {
    const id = idOf(req.params), b = parse(unitBody, req.body);
    return db.tx(() => {
      const before = find(id);
      if ((b.maintenance || b.capacity < before.capacity) && db.one("SELECT 1 x FROM bookings WHERE unit_id=? AND status='Confirmed'", id))
        fail('End or reassign confirmed bookings before maintenance or reducing capacity.');
      db.run('UPDATE units SET name=?,type=?,capacity=?,rent=?,maintenance=?,building=?,floor=?,type_id=? WHERE id=?', b.name, b.type, b.capacity, b.rent, b.maintenance, sameSpelling(db, 'building', b.building), sameSpelling(db, 'floor', b.floor), b.type_id, id);
      setBeds(db, id, b.capacity);
      audit(db, actorOf(req), 'update', 'unit', id, before, b);
      return { ok: true };
    });
  });
  app.delete('/api/units/:id', { config: { access: 'units.write' } }, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      const before = find(id);
      if (db.one('SELECT 1 x FROM bookings WHERE unit_id=?', id)) fail('This record is used by other records, so it cannot be deleted.', 409, 'in_use');
      db.run('DELETE FROM beds WHERE unit_id=?', id);
      db.run('DELETE FROM units WHERE id=?', id);
      audit(db, actorOf(req), 'delete', 'unit', id, before);
      return { ok: true };
    });
  });
};

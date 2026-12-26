import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { fail } from '../lib/errors.ts';
import { idOf, list, listQuery, parse, rupees, text, whole } from '../lib/input.ts';

const unitBody = z.object({
  name: text(60), type: z.enum(['Hostel', 'Flat'], 'Choose hostel room or flat.'), capacity: whole(1, 100), rent: rupees,
  maintenance: z.boolean().default(false).transform(Number),
});
export const OCCUPIED = `(SELECT count(*) FROM bookings b WHERE b.unit_id=u.id AND b.status='Confirmed' AND b.start<=? AND b.end>?)`;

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
  app.get('/api/units/:id', { config: { access: 'units.read' } }, (req) => find(idOf(req.params)));

  app.post('/api/units', { config: { access: 'units.write' } }, (req, reply) => {
    const b = parse(unitBody, req.body);
    const id = db.tx(() => {
      const r = db.run('INSERT INTO units(name,type,capacity,rent,maintenance) VALUES(?,?,?,?,?)', b.name, b.type, b.capacity, b.rent, b.maintenance);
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
      db.run('UPDATE units SET name=?,type=?,capacity=?,rent=?,maintenance=? WHERE id=?', b.name, b.type, b.capacity, b.rent, b.maintenance, id);
      audit(db, actorOf(req), 'update', 'unit', id, before, b);
      return { ok: true };
    });
  });
  app.delete('/api/units/:id', { config: { access: 'units.write' } }, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      const before = find(id);
      db.run('DELETE FROM units WHERE id=?', id);
      audit(db, actorOf(req), 'delete', 'unit', id, before);
      return { ok: true };
    });
  });
};

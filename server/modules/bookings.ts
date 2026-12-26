import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { fail } from '../lib/errors.ts';
import { day, idOf, list, listQuery, parse, whole } from '../lib/input.ts';

const STATUSES = ['Confirmed', 'Cancelled', 'Completed'] as const;
const bookingBody = z.object({ student_id: whole(1), unit_id: whole(1), start: day, end: day, status: z.enum(STATUSES, 'Choose a status.') });
type Booking = z.output<typeof bookingBody>;

/** Check-in is inclusive and check-out is exclusive. Call inside the transaction that saves the booking. */
function checkBooking(db: Db, b: Booking, id: number) {
  if (b.end <= b.start) fail('Check-out must be after check-in.');
  const unit = db.one<Row>('SELECT * FROM units WHERE id=?', b.unit_id);
  if (!unit || !db.one('SELECT 1 x FROM students WHERE id=?', b.student_id)) return fail('Select an existing unit and resident.');
  if (b.status !== 'Confirmed') return;
  if (unit.maintenance) fail('Unit is under maintenance.');
  if (db.one("SELECT 1 x FROM bookings WHERE student_id=? AND status='Confirmed' AND start<? AND end>? AND id!=?", b.student_id, b.end, b.start, id))
    fail('Resident already has a booking for these dates.');
  const others = db.all<{ start: string; end: string }>("SELECT start,end FROM bookings WHERE unit_id=? AND status='Confirmed' AND start<? AND end>? AND id!=?", b.unit_id, b.end, b.start, id);
  // Walk through arrivals and departures in date order; departures on a day free the space first.
  const events = [b, ...others].flatMap((x) => [[x.start, 1], [x.end, -1]] as [string, number][])
    .sort((x, y) => x[0].localeCompare(y[0]) || x[1] - y[1]);
  let people = 0;
  for (const [, change] of events) if ((people += change) > unit.capacity) fail('No space available for these dates.');
}

export const bookingRoutes: Module = (app, { db }) => {
  const find = (id: number) => db.one<Row>('SELECT * FROM bookings WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');

  app.get('/api/bookings', { config: { access: 'bookings.read' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(STATUSES).optional() }), req.query);
    return list(db, q, {
      select: 'b.*,s.name student_name,u.name unit_name', from: 'bookings b JOIN students s ON s.id=b.student_id JOIN units u ON u.id=b.unit_id',
      where: q.status ? ['b.status=?'] : [], args: q.status ? [q.status] : [], search: ['s.name', 'u.name'],
      sorts: { resident: 's.name COLLATE NOCASE', unit: 'u.name COLLATE NOCASE', start: 'b.start', end: 'b.end', status: 'b.status' },
      defaultSort: ['start', 'desc'], id: 'b.id',
    });
  });
  app.get('/api/bookings/:id', { config: { access: 'bookings.read' } }, (req) => find(idOf(req.params)));

  app.post('/api/bookings', { config: { access: 'bookings.write' } }, (req, reply) => {
    const b = parse(bookingBody, req.body);
    const id = db.tx(() => {
      checkBooking(db, b, 0);
      const r = db.run('INSERT INTO bookings(student_id,unit_id,start,end,status) VALUES(?,?,?,?,?)', b.student_id, b.unit_id, b.start, b.end, b.status);
      audit(db, actorOf(req), 'create', 'booking', r.id, null, b);
      return r.id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/bookings/:id', { config: { access: 'bookings.write' } }, (req) => {
    const id = idOf(req.params), b = parse(bookingBody, req.body);
    return db.tx(() => {
      const before = find(id);
      checkBooking(db, b, id);
      db.run('UPDATE bookings SET student_id=?,unit_id=?,start=?,end=?,status=? WHERE id=?', b.student_id, b.unit_id, b.start, b.end, b.status, id);
      audit(db, actorOf(req), 'update', 'booking', id, before, b);
      return { ok: true };
    });
  });
};

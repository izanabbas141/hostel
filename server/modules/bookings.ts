import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { fail } from '../lib/errors.ts';
import { day, idOf, list, listQuery, parse, whole } from '../lib/input.ts';

const STATUSES = ['Confirmed', 'Cancelled', 'Completed'] as const;
const bedId = z.union([z.literal('').transform(() => null), whole(1)]).nullish().transform((v) => v ?? null);
const bookingBody = z.object({ student_id: whole(1), unit_id: whole(1), bed_id: bedId, start: day, end: day, status: z.enum(STATUSES, 'Choose a status.') });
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

/** The bed that was asked for, or the lowest one that is free for the whole stay. Null when no single bed is. */
function pickBed(db: Db, b: Booking, id: number, keep: number | null = null) {
  if (b.bed_id) return db.one('SELECT 1 x FROM beds WHERE id=? AND unit_id=? AND active=1', b.bed_id, b.unit_id) ? b.bed_id : fail('That bed is not in this room.');
  if (b.status !== 'Confirmed') return keep;
  return db.one<{ id: number }>("SELECT d.id FROM beds d WHERE d.unit_id=? AND d.active=1 AND NOT EXISTS(SELECT 1 FROM bookings x WHERE x.bed_id=d.id AND x.id!=? AND x.status='Confirmed' AND x.start<? AND x.end>?) ORDER BY d.id=? DESC,d.number LIMIT 1", b.unit_id, id, b.end, b.start, keep ?? 0)?.id ?? null;
}

export const bookingRoutes: Module = (app, { db }) => {
  const find = (id: number) => db.one<Row>('SELECT * FROM bookings WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');

  app.get('/api/bookings', { config: { access: 'bookings.read' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(STATUSES).optional() }), req.query);
    return list(db, q, {
      select: 'b.*,s.name student_name,u.name unit_name,d.number bed', from: 'bookings b JOIN students s ON s.id=b.student_id JOIN units u ON u.id=b.unit_id LEFT JOIN beds d ON d.id=b.bed_id',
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
      const r = db.run('INSERT INTO bookings(student_id,unit_id,bed_id,start,end,status) VALUES(?,?,?,?,?,?)', b.student_id, b.unit_id, pickBed(db, b, 0), b.start, b.end, b.status);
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
      db.run('UPDATE bookings SET student_id=?,unit_id=?,bed_id=?,start=?,end=?,status=? WHERE id=?', b.student_id, b.unit_id, pickBed(db, b, id, before.unit_id === b.unit_id ? before.bed_id : null), b.start, b.end, b.status, id);
      audit(db, actorOf(req), 'update', 'booking', id, before, b);
      return { ok: true };
    });
  });
  /** Moves a resident on a date. The first stay ends there and a new one starts, so the room history stays true. */
  app.post('/api/bookings/:id/move', { config: { access: 'bookings.write' } }, (req) => {
    const id = idOf(req.params), b = parse(z.object({ unit_id: whole(1), bed_id: bedId, date: day }), req.body);
    return db.tx(() => {
      const old = find(id);
      if (old.status !== 'Confirmed') fail('Only a confirmed booking can be moved.');
      if (b.date >= old.end) fail('This is after the end of the stay.');
      const next: Booking = { student_id: old.student_id, unit_id: b.unit_id, bed_id: b.bed_id, start: b.date > old.start ? b.date : old.start, end: old.end, status: 'Confirmed' };
      let made = id;
      if (b.date <= old.start) {
        checkBooking(db, next, id);
        db.run('UPDATE bookings SET unit_id=?,bed_id=? WHERE id=?', b.unit_id, pickBed(db, next, id), id);
      } else {
        db.run('UPDATE bookings SET end=?,status=? WHERE id=?', b.date, b.date <= today() ? 'Completed' : 'Confirmed', id);
        checkBooking(db, next, 0);
        made = db.run('INSERT INTO bookings(student_id,unit_id,bed_id,start,end,status,moved_from) VALUES(?,?,?,?,?,?,?)', next.student_id, next.unit_id, pickBed(db, next, 0), next.start, next.end, 'Confirmed', id).id;
      }
      const now = find(made);
      audit(db, actorOf(req), 'move', 'booking', made, { unit_id: old.unit_id, bed_id: old.bed_id }, { unit_id: now.unit_id, bed_id: now.bed_id, start: now.start });
      return { ok: true, id: made };
    });
  });
  /** Sets the real last day. The space is free from that day. */
  app.post('/api/bookings/:id/end', { config: { access: 'bookings.write' } }, (req) => {
    const id = idOf(req.params), { date } = parse(z.object({ date: day }), req.body);
    return db.tx(() => {
      const old = find(id);
      if (old.status !== 'Confirmed') fail('This stay has already ended.');
      if (date <= old.start) fail('Check-out must be after check-in. Cancel the booking if they never came.');
      if (date > old.end) fail('This is after the booked end. Change the booking to extend the stay.');
      const status = date <= today() ? 'Completed' : 'Confirmed';
      db.run('UPDATE bookings SET end=?,status=? WHERE id=?', date, status, id);
      audit(db, actorOf(req), 'update', 'booking', id, { end: old.end, status: old.status }, { end: date, status });
      return { ok: true };
    });
  });
};

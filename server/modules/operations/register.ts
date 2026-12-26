import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { ROLLS } from '../../../shared/operations.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, text, whole } from '../../lib/input.ts';
import { now } from '../billing/core.ts';
import { past, person } from '../billing/payments.ts';

/** Everyone who sleeps here on a day. Needs the day twice. */
export const STAYING = "(SELECT b.student_id,min(b.unit_id) unit_id,min(b.bed_id) bed_id FROM bookings b WHERE b.status IN ('Confirmed','Completed') AND b.start<=? AND b.end>? GROUP BY b.student_id)";
export const onLeave = (db: Db, date: string) => new Set(db.all<{ id: number }>('SELECT DISTINCT student_id id FROM leaves WHERE cancelled_at IS NULL AND starts<=? AND ends>=?', date, date).map((x) => x.id));

export const registerRoutes: Module = (app, { db }) => {
  const manage = { config: { access: 'register.manage' } } as const;
  const which = z.object({ day: past.default(today()), roll: z.enum(ROLLS).default('Night') });
  app.get('/api/register', manage, (req) => {
    const q = parse(which, req.query), away = onLeave(db, q.day), out = new Set(db.all<{ id: number }>('SELECT student_id id FROM meal_optouts WHERE day=? AND meal=?', q.day, q.roll).map((x) => x.id));
    return { ...q, items: db.all<Row>(`SELECT s.id,s.name,u.name unit_name,u.building,u.floor,d.number bed,a.status,a.by_name FROM ${STAYING} g JOIN students s ON s.id=g.student_id JOIN units u ON u.id=g.unit_id LEFT JOIN beds d ON d.id=g.bed_id LEFT JOIN attendance a ON a.student_id=s.id AND a.day=? AND a.roll=?
      ORDER BY u.building,u.floor,u.name COLLATE NOCASE,d.number,s.name`, q.day, q.day, q.day, q.roll).map((s) => ({ ...s, on_leave: away.has(s.id), opted_out: out.has(s.id) })) };
  });
  const save = (body: unknown, statuses: readonly [string, ...string[]]) => parse(which.extend({ marks: z.array(z.object({ id: whole(1), status: z.enum(statuses) })).min(1, 'Mark at least one person.').max(1000) }), body);
  app.put('/api/register', { ...manage, bodyLimit: 100_000 }, (req) => {
    const b = save(req.body, ['Present', 'Absent', 'Leave']), by = person(req);
    return db.tx(() => {
      const here = new Set(db.all<{ student_id: number }>(`SELECT student_id FROM ${STAYING}`, b.day, b.day).map((x) => x.student_id));
      for (const m of b.marks) {
        if (!here.has(m.id)) fail('This list changed. Reload the page and mark it again.', 409, 'changed');
        db.run('INSERT INTO attendance VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET status=excluded.status,by_name=excluded.by_name,at=excluded.at', m.id, b.day, b.roll, m.status, by.name, now());
      }
      audit(db, actorOf(req), 'update', 'attendance', `${b.day} ${b.roll}`, null, { present: b.marks.filter((m) => m.status === 'Present').length, absent: b.marks.filter((m) => m.status === 'Absent').length, leave: b.marks.filter((m) => m.status === 'Leave').length });
      return { ok: true };
    });
  });
  app.get('/api/staff-register', manage, (req) => {
    const q = parse(z.object({ day: past.default(today()) }), req.query);
    return { ...q, items: db.all('SELECT s.id,s.name,s.job,s.duty,a.status,a.by_name FROM staff s LEFT JOIN staff_attendance a ON a.staff_id=s.id AND a.day=? WHERE s.joined_on<=? AND (s.left_on IS NULL OR s.left_on>=?) ORDER BY s.name COLLATE NOCASE', q.day, q.day, q.day) };
  });
  app.put('/api/staff-register', { ...manage, bodyLimit: 100_000 }, (req) => {
    const b = save(req.body, ['Present', 'Absent', 'Leave', 'Half day']), by = person(req);
    return db.tx(() => {
      for (const m of b.marks) db.run('INSERT INTO staff_attendance VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET status=excluded.status,by_name=excluded.by_name,at=excluded.at', m.id, b.day, m.status, by.name, now());
      audit(db, actorOf(req), 'update', 'staff attendance', b.day, null, { marked: b.marks.length, present: b.marks.filter((m) => m.status === 'Present').length });
      return { ok: true };
    });
  });

  app.get('/api/leaves', manage, (req) => list(db, parse(listQuery, req.query), { select: 'l.*,s.name student_name', from: 'leaves l JOIN students s ON s.id=l.student_id', search: ['s.name', 'l.reason'], sorts: { starts: 'l.starts' }, defaultSort: ['starts', 'desc'], id: 'l.id' }));
  app.post('/api/leaves', manage, (req, reply) => {
    const b = parse(z.object({ student_id: whole(1), starts: day, ends: day, reason: text(300) }), req.body);
    if (b.ends < b.starts) throw new AppError('Check the dates.', 400, 'invalid', { ends: 'This is before the first night.' });
    const id = db.tx(() => {
      if (!db.one('SELECT 1 x FROM students WHERE id=?', b.student_id)) fail('Choose an existing resident.');
      if (db.one('SELECT 1 x FROM leaves WHERE student_id=? AND cancelled_at IS NULL AND starts<=? AND ends>=?', b.student_id, b.ends, b.starts)) fail('This resident already has leave in these dates.', 409, 'duplicate');
      const { id } = db.run('INSERT INTO leaves(student_id,starts,ends,reason,by_name,created_at) VALUES(?,?,?,?,?,?)', b.student_id, b.starts, b.ends, b.reason, person(req).name, now());
      audit(db, actorOf(req), 'create', 'leave', id, null, b);
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.post('/api/leaves/:id/cancel', manage, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      if (!db.run('UPDATE leaves SET cancelled_at=? WHERE id=? AND cancelled_at IS NULL', now(), id).changes) fail('Record not found', 404, 'not_found');
      audit(db, actorOf(req), 'cancel', 'leave', id);
      return { ok: true };
    });
  });

  app.get('/api/visitors', manage, (req) => {
    const q = parse(listQuery.extend({ inside: z.enum(['yes']).optional() }), req.query);
    return list(db, q, { select: 'v.*,s.name student_name', from: 'visitors v LEFT JOIN students s ON s.id=v.student_id', where: q.inside ? ['v.left_at IS NULL'] : [], search: ['v.name', 'v.phone', 's.name', 'v.purpose'], sorts: { arrived: 'v.id' }, defaultSort: ['arrived', 'desc'], id: 'v.id' });
  });
  app.post('/api/visitors', manage, (req, reply) => {
    const b = parse(z.object({ name: text(120), phone: optionalText(40), student_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish().transform((v) => v ?? null), purpose: text(200) }), req.body);
    if (b.student_id && !db.one('SELECT 1 x FROM students WHERE id=?', b.student_id)) fail('Choose an existing resident.');
    return reply.code(201).send({ ok: true, id: db.run('INSERT INTO visitors(name,phone,student_id,purpose,arrived_at,by_name) VALUES(?,?,?,?,?,?)', b.name, b.phone, b.student_id, b.purpose, now(), person(req).name).id });
  });
  app.post('/api/visitors/:id/leave', manage, (req) => {
    if (!db.run('UPDATE visitors SET left_at=? WHERE id=? AND left_at IS NULL', now(), idOf(req.params)).changes) fail('This visitor has already left.', 404, 'not_found');
    return { ok: true };
  });
};

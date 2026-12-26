import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { AppError, fail } from '../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, text } from '../lib/input.ts';
import { limit } from '../lib/limits.ts';

const STATUSES = ['New', 'Contacted', 'Visit', 'Booked', 'Closed'] as const;
const inquiryBody = z.object({
  name: text(120), phone: text(40), email: optionalText(200), type: optionalText(40), room: optionalText(120), date: optionalText(20), visit: z.union([z.literal(''), day], 'Choose a day.').default(''),
  duration: optionalText(120), persons: z.union([z.string(), z.number()]).default('').transform((v) => String(v).trim().slice(0, 10)), message: optionalText(),
});

export const inquiryRoutes: Module = (app, { db }) => {
  app.post('/api/inquiries', { config: { access: 'public' } }, (req, reply) => {
    limit(db, `inquiry:${req.ip}`, 30);
    const b = parse(inquiryBody, req.body);
    if (b.visit && b.visit < today()) throw new AppError('Choose today or a later day.', 400, 'invalid', { visit: 'Choose today or a later day.' });
    db.run('INSERT INTO inquiries(details,created) VALUES(?,?)', JSON.stringify(b), new Date().toISOString());
    return reply.code(201).send({ ok: true });
  });
  app.get('/api/inquiries', { config: { access: 'inquiries.read' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(STATUSES).optional() }), req.query);
    const result = list<Row>(db, q, {
      select: 'i.*', from: 'inquiries i', where: q.status ? ['i.status=?'] : [], args: q.status ? [q.status] : [],
      search: ["json_extract(i.details,'$.name')", "json_extract(i.details,'$.phone')", "json_extract(i.details,'$.message')"],
      sorts: { created: 'i.id', status: 'i.status' }, defaultSort: ['created', 'desc'], id: 'i.id',
    });
    return { ...result, items: result.items.map((x) => ({ ...x, details: JSON.parse(x.details) })) };
  });
  app.put('/api/inquiries/:id', { config: { access: 'inquiries.write' } }, (req) => {
    const id = idOf(req.params), b = parse(z.object({ status: z.enum(STATUSES, 'Choose a status.'), visit_on: z.union([z.literal('').transform(() => null), day]).nullish(), note: optionalText(1000).optional() }), req.body);
    if (b.status === 'Visit' && !b.visit_on) throw new AppError('Choose the day of the visit.', 400, 'invalid', { visit_on: 'Choose the day of the visit.' });
    return db.tx(() => {
      const before = db.one<Row>('SELECT status,visit_on,note FROM inquiries WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
      const after = { status: b.status, visit_on: b.visit_on === undefined ? before.visit_on : b.visit_on, note: b.note ?? before.note };
      db.run('UPDATE inquiries SET status=?,visit_on=?,note=? WHERE id=?', after.status, after.visit_on, after.note, id);
      audit(db, actorOf(req), 'update', 'inquiry', id, before, after);
      return { ok: true };
    });
  });
  /** Makes a resident from an inquiry, so nothing is typed twice. */
  app.post('/api/inquiries/:id/convert', { config: { access: 'students.write' } }, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ name: text(120), phone: text(40), email: optionalText(200) }), req.body);
    const student = db.tx(() => {
      const i = db.one<Row>('SELECT * FROM inquiries WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
      if (i.student_id) return i.student_id as number;
      const { id: made } = db.run('INSERT INTO students(name,phone,email,notes) VALUES(?,?,?,?)', b.name, b.phone, b.email, i.note);
      db.run("UPDATE inquiries SET status='Booked',student_id=? WHERE id=?", made, id);
      audit(db, actorOf(req), 'create', 'resident', made, null, { ...b, from_inquiry: id });
      return made;
    });
    return reply.code(201).send({ ok: true, id: student });
  });
};

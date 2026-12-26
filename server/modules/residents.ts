import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { can } from '../../shared/permissions.ts';
import { profileOf } from './profiles.ts';
import { planOf } from './billing/plans.ts';
import { fail } from '../lib/errors.ts';
import { idOf, list, listQuery, optionalText, parse, text } from '../lib/input.ts';

const residentBody = z.object({ name: text(120), phone: text(40), email: z.union([z.literal(''), z.email('Enter a valid email address.')]).default(''), notes: optionalText() });

export const residentRoutes: Module = (app, { db }) => {
  const find = (id: number) => db.one<Row>('SELECT * FROM students WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');

  app.get('/api/students', { config: { access: 'students.read' } }, (req) => {
    const now = today();
    return list(db, parse(listQuery, req.query), {
      select: `s.*,(SELECT u.name FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.student_id=s.id AND b.status='Confirmed' AND b.start<='${now}' AND b.end>'${now}' LIMIT 1) unit_name`,
      from: 'students s', search: ['s.name', 's.phone', 's.email'],
      sorts: { name: 's.name COLLATE NOCASE', phone: 's.phone', added: 's.id' }, defaultSort: ['name', 'asc'], id: 's.id',
    });
  });
  app.get('/api/students/:id', { config: { access: 'students.read' } }, (req) => {
    const id = idOf(req.params), resident = find(id);
    return {
      ...resident, ...profileOf(db, id), ...(can(req.user!.role, 'users.manage') ? { portal: db.one<Row>("SELECT username FROM users WHERE student_id=?", id)?.username ?? null } : {}), documents: can(req.user!.role, 'documents.manage') ? db.all("SELECT id,label,added_name,added_at FROM uploads WHERE student_id=? AND area='document' ORDER BY id", id) : [], plan: can(req.user!.role, 'fees.read') ? planOf(db, id) : [],
      bookings: db.all('SELECT b.*,u.name unit_name,u.rent unit_rent,u.building,u.floor,d.number bed FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN beds d ON d.id=b.bed_id WHERE b.student_id=? ORDER BY b.start DESC', id),
    };
  });

  app.post('/api/students', { config: { access: 'students.write' } }, (req, reply) => {
    const b = parse(residentBody, req.body);
    const id = db.tx(() => {
      const r = db.run('INSERT INTO students(name,phone,email,notes) VALUES(?,?,?,?)', b.name, b.phone, b.email, b.notes);
      audit(db, actorOf(req), 'create', 'resident', r.id, null, b);
      return r.id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/students/:id', { config: { access: 'students.write' } }, (req) => {
    const id = idOf(req.params), b = parse(residentBody, req.body);
    return db.tx(() => {
      const before = find(id);
      db.run('UPDATE students SET name=?,phone=?,email=?,notes=? WHERE id=?', b.name, b.phone, b.email, b.notes, id);
      audit(db, actorOf(req), 'update', 'resident', id, before, b);
      return { ok: true };
    });
  });
  app.delete('/api/students/:id', { config: { access: 'students.write' } }, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      const before = find(id);
      db.run('DELETE FROM students WHERE id=?', id);
      audit(db, actorOf(req), 'delete', 'resident', id, before);
      return { ok: true };
    });
  });
};

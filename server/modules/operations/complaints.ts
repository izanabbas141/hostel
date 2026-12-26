import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { COMPLAINT_CATEGORIES } from '../../../shared/operations.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { idOf, list, listQuery, parse, text, whole } from '../../lib/input.ts';
import { now } from '../billing/core.ts';
import { key, person } from '../billing/payments.ts';
import { sentBefore } from '../money/core.ts';
import { addUpload, photoRoute } from '../uploads.ts';

const STATUSES = ['Open', 'In progress', 'Resolved'] as const, PRIORITIES = ['Low', 'Normal', 'Urgent'] as const;
export const complaintBody = z.object({ category: z.enum(COMPLAINT_CATEGORIES, 'Choose a category.'), details: text(1000), request_key: key });
/** Where a resident is staying today. */
export const roomOf = (db: Db, studentId: number) => db.one<Row>("SELECT b.id booking_id,b.end,u.id,u.name,u.building,u.floor,d.number bed FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN beds d ON d.id=b.bed_id WHERE b.student_id=? AND b.status='Confirmed' AND b.start<=? AND b.end>? LIMIT 1", studentId, today(), today());

export function raiseComplaint(db: Db, req: FastifyRequest, c: z.output<typeof complaintBody> & { student_id: number | null; unit_id: number | null; priority: string }) {
  return db.tx(() => {
    const old = sentBefore(db, 'complaints', c.request_key, (r) => r.details === c.details && r.student_id === c.student_id);
    if (old) return old.id as number;
    const by = person(req), { id } = db.run("INSERT INTO complaints(number,student_id,unit_id,category,details,priority,status,created_by,created_name,created_at,request_key) VALUES((SELECT coalesce(max(number),0)+1 FROM complaints),?,?,?,?,?,'Open',?,?,?,?)",
      c.student_id, c.unit_id, c.category, c.details, c.priority, by.id, by.name, now(), c.request_key);
    audit(db, actorOf(req), 'create', 'complaint', id, null, { category: c.category, details: c.details, priority: c.priority, resident: c.student_id });
    return id;
  });
}
export const addNote = (db: Db, id: number, textValue: string, staffOnly: boolean, by: { id: number; name: string }) =>
  db.run('INSERT INTO complaint_notes(complaint_id,text,staff_only,by_id,by_name,at) VALUES(?,?,?,?,?,?)', id, textValue, staffOnly ? 1 : 0, by.id, by.name, now());
export const complaintPhotos = (db: Db, id: number) => db.all("SELECT id,added_name FROM uploads WHERE area='complaint' AND complaint_id=? ORDER BY id", id);

export const complaintRoutes: Module = (app, { db, config }) => {
  const manage = { config: { access: 'complaints.manage' } } as const;
  const find = (id: number) => db.one<Row>('SELECT * FROM complaints WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const FROM = 'complaints c LEFT JOIN students s ON s.id=c.student_id LEFT JOIN units u ON u.id=c.unit_id LEFT JOIN staff t ON t.id=c.assigned_to', SELECT = 'c.*,s.name student_name,u.name unit_name,t.name assigned_name';
  app.get('/api/complaints', manage, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(['Not resolved', ...STATUSES]).optional(), priority: z.enum(PRIORITIES).optional(), category: z.enum(COMPLAINT_CATEGORIES).optional() }), req.query), where: string[] = [], args: string[] = [];
    if (q.status === 'Not resolved') where.push("c.status!='Resolved'"); else if (q.status) { where.push('c.status=?'); args.push(q.status); }
    if (q.priority) { where.push('c.priority=?'); args.push(q.priority); }
    if (q.category) { where.push('c.category=?'); args.push(q.category); }
    return list(db, q, { select: SELECT, from: FROM, where, args, search: ['c.details', 's.name', 'u.name', "printf('C-%06d',c.number)"],
      sorts: { number: 'c.number', priority: "CASE c.priority WHEN 'Urgent' THEN 3 WHEN 'Normal' THEN 2 ELSE 1 END", status: 'c.status' }, defaultSort: ['number', 'desc'], id: 'c.id' });
  });
  app.get('/api/complaints/:id', manage, (req) => {
    const id = idOf(req.params);
    find(id);
    return { ...db.one<Row>(`SELECT ${SELECT} FROM ${FROM} WHERE c.id=?`, id), notes: db.all('SELECT * FROM complaint_notes WHERE complaint_id=? ORDER BY id', id), photos: complaintPhotos(db, id),
      costs: db.all("SELECT e.id,e.number,e.description,e.total,e.status,e.reversed FROM complaint_costs k JOIN expenses e ON e.id=k.expense_id WHERE k.complaint_id=? ORDER BY e.id", id),
      cost: db.one<{ n: number }>("SELECT coalesce(sum(e.total),0) n FROM complaint_costs k JOIN expenses e ON e.id=k.expense_id WHERE k.complaint_id=? AND e.status='Approved' AND e.reversed=0", id)!.n };
  });
  app.post('/api/complaints', manage, (req, reply) => {
    const b = parse(complaintBody.extend({ student_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish(), unit_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish(), priority: z.enum(PRIORITIES, 'Choose a priority.') }), req.body);
    if (b.student_id && !db.one('SELECT 1 x FROM students WHERE id=?', b.student_id)) fail('Choose an existing resident.');
    if (b.unit_id && !db.one('SELECT 1 x FROM units WHERE id=?', b.unit_id)) fail('Choose an existing room.');
    const unit_id = b.unit_id ?? (b.student_id ? (roomOf(db, b.student_id)?.id as number | undefined) ?? null : null);
    return reply.code(201).send({ ok: true, id: raiseComplaint(db, req, { ...b, student_id: b.student_id ?? null, unit_id }) });
  });
  app.put('/api/complaints/:id', manage, (req) => {
    const id = idOf(req.params), b = parse(z.object({ status: z.enum(STATUSES, 'Choose a status.'), priority: z.enum(PRIORITIES, 'Choose a priority.'), assigned_to: z.union([z.literal('').transform(() => null), whole(1)]).nullish().transform((v) => v ?? null) }), req.body);
    return db.tx(() => {
      const c = find(id);
      if (b.assigned_to && !db.one('SELECT 1 x FROM staff WHERE id=?', b.assigned_to)) fail('Choose an existing staff member.');
      db.run('UPDATE complaints SET status=?,priority=?,assigned_to=?,resolved_at=? WHERE id=?', b.status, b.priority, b.assigned_to, b.status === 'Resolved' ? c.resolved_at ?? now() : null, id);
      if (b.status !== c.status) addNote(db, id, `Status changed from ${c.status} to ${b.status}.`, false, person(req));
      audit(db, actorOf(req), 'update', 'complaint', id, { status: c.status, priority: c.priority, assigned_to: c.assigned_to }, b);
      return { ok: true };
    });
  });
  app.post('/api/complaints/:id/notes', manage, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ text: text(1000), staff_only: z.boolean().default(false) }), req.body);
    db.tx(() => { find(id); addNote(db, id, b.text, b.staff_only, person(req)); });
    return reply.code(201).send({ ok: true });
  });
  app.post('/api/complaints/:id/photo', { ...manage, ...photoRoute }, async (req, reply) => {
    const complaint_id = idOf(req.params);
    find(complaint_id);
    return reply.code(201).send({ ok: true, id: await addUpload(db, config, req, { area: 'complaint', complaint_id }, 6) });
  });
  app.get('/api/staff-names', { config: { access: 'staff.read' } }, () => ({ items: db.all('SELECT id,name,job,phone,duty FROM staff WHERE left_on IS NULL OR left_on>=? ORDER BY name COLLATE NOCASE', today()) }));
};

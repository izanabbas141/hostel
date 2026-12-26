import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { day, idOf, list, listQuery, optionalText, parse, text, whole } from '../../lib/input.ts';
import { now } from '../billing/core.ts';
import { person } from '../billing/payments.ts';
import { roomOf } from './complaints.ts';
import { STAYING } from './register.ts';

/** Notices that one resident should see today. */
export function noticesFor(db: Db, studentId: number) {
  const room = roomOf(db, studentId);
  return db.all<Row>(`SELECT n.id,n.title,n.body,n.by_name,n.created_at,r.at read_at FROM notices n LEFT JOIN notice_reads r ON r.notice_id=n.id AND r.student_id=? WHERE n.withdrawn_at IS NULL AND (n.ends_on IS NULL OR n.ends_on>=?)
    AND (n.audience='Everyone' OR n.student_id=? OR (n.audience='Floor' AND ? AND n.building=? AND (n.floor='' OR n.floor=?))) ORDER BY n.id DESC LIMIT 100`, studentId, today(), studentId, room ? 1 : 0, room?.building ?? '', room?.floor ?? '');
}
/** Who a notice is for, counted now. */
const audienceSize = (db: Db, n: Row) => (n.audience === 'Resident' ? 1 : db.one<{ n: number }>(`SELECT count(*) n FROM ${STAYING} g JOIN units u ON u.id=g.unit_id WHERE ?='Everyone' OR (u.building=? AND (?='' OR u.floor=?))`, today(), today(), n.audience, n.building, n.floor, n.floor)!.n);

export const noticeRoutes: Module = (app, { db }) => {
  const manage = { config: { access: 'notices.manage' } } as const;
  app.get('/api/notices', manage, (req) => {
    const r = list<Row>(db, parse(listQuery, req.query), { select: 'n.*,s.name student_name,(SELECT count(*) FROM notice_reads x WHERE x.notice_id=n.id) reads', from: 'notices n LEFT JOIN students s ON s.id=n.student_id', search: ['n.title', 'n.body'], sorts: { created: 'n.id' }, defaultSort: ['created', 'desc'], id: 'n.id' });
    return { ...r, items: r.items.map((n) => ({ ...n, people: audienceSize(db, n), live: !n.withdrawn_at && (!n.ends_on || n.ends_on >= today()) })) };
  });
  app.post('/api/notices', manage, (req, reply) => {
    const b = parse(z.object({ title: text(120), body: text(2000), audience: z.enum(['Everyone', 'Floor', 'Resident'], 'Choose who it is for.'), building: optionalText(60), floor: optionalText(60), student_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish(), ends_on: z.union([z.literal('').transform(() => null), day]).nullish() }), req.body);
    if (b.audience === 'Floor' && !db.one("SELECT 1 x FROM units WHERE building=? AND (?='' OR floor=?) AND (building!='' OR floor!='')", b.building, b.floor, b.floor)) throw new AppError('No room has this building and floor.', 400, 'invalid', { floor: 'No room has this building and floor.' });
    if (b.audience === 'Resident' && !(b.student_id && db.one('SELECT 1 x FROM students WHERE id=?', b.student_id))) throw new AppError('Choose a resident.', 400, 'invalid', { student_id: 'Choose a resident.' });
    if (b.ends_on && b.ends_on < today()) throw new AppError('Check the date.', 400, 'invalid', { ends_on: 'This date has passed.' });
    const id = db.tx(() => {
      const { id } = db.run('INSERT INTO notices(title,body,audience,building,floor,student_id,ends_on,by_name,created_at) VALUES(?,?,?,?,?,?,?,?,?)', b.title, b.body, b.audience, b.audience === 'Floor' ? b.building : '', b.audience === 'Floor' ? b.floor : '', b.audience === 'Resident' ? b.student_id! : null, b.ends_on ?? null, person(req).name, now());
      audit(db, actorOf(req), 'create', 'notice', id, null, { title: b.title, audience: b.audience });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.post('/api/notices/:id/withdraw', manage, (req) => {
    const id = idOf(req.params);
    return db.tx(() => {
      if (!db.run('UPDATE notices SET withdrawn_at=? WHERE id=? AND withdrawn_at IS NULL', now(), id).changes) fail('Record not found', 404, 'not_found');
      audit(db, actorOf(req), 'cancel', 'notice', id);
      return { ok: true };
    });
  });
};

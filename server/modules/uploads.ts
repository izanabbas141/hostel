import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { Module } from '../app.ts';
import type { Config } from '../config.ts';
import type { Db, Row } from '../db/connection.ts';
import { can } from '../../shared/permissions.ts';
import { actorOf, audit, SYSTEM } from '../lib/audit.ts';
import { addDays, today } from '../lib/dates.ts';
import { fail } from '../lib/errors.ts';
import { deleteStored, MAX_UPLOAD, readImage, saveImage } from '../lib/files.ts';
import { idOf, parse } from '../lib/input.ts';
import { getSetting } from '../lib/settings.ts';
import { now } from './billing/core.ts';
import { person } from './billing/payments.ts';

export const photoRoute = { bodyLimit: MAX_UPLOAD } as const;
interface Target { area: 'document' | 'complaint' | 'proof'; student_id?: number; complaint_id?: number; proof_id?: number; label?: string }
const COLUMN = { document: 'student_id', complaint: 'complaint_id', proof: 'proof_id' } as const;

/** Checks, encrypts and records one photo. The caller has already checked that this person may add it. */
export async function addUpload(db: Db, config: Config, req: FastifyRequest, t: Target, most: number) {
  if (!Buffer.isBuffer(req.body)) return fail('Choose a photo to add.');
  const column = COLUMN[t.area], owner = t[column]!;
  if (db.one<{ n: number }>(`SELECT count(*) n FROM uploads WHERE area=? AND ${column}=?`, t.area, owner)!.n >= most) return fail(`At most ${most} photos can be added here.`);
  const saved = await saveImage(config, req.body), by = person(req);
  return db.tx(() => {
    const { id } = db.run('INSERT INTO uploads(area,student_id,complaint_id,proof_id,label,name,bytes,added_by,added_name,added_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      t.area, t.student_id ?? null, t.complaint_id ?? null, t.proof_id ?? null, t.label ?? '', saved.name, saved.bytes, by.id, by.name, now());
    audit(db, actorOf(req), 'create', `${t.area} photo`, id, null, { [column]: owner, label: t.label });
    return id;
  });
}

/** May this person see this photo? Residents see only what belongs to them. */
function allowed(db: Db, req: FastifyRequest, u: Row) {
  const { role, student_id } = req.user!;
  const owner = u.area === 'document' ? u.student_id : u.area === 'complaint' ? db.one<Row>('SELECT student_id FROM complaints WHERE id=?', u.complaint_id)!.student_id : db.one<Row>('SELECT student_id FROM payment_proofs WHERE id=?', u.proof_id)!.student_id;
  if (role === 'resident') return owner !== null && owner === student_id;
  return can(role, u.area === 'document' ? 'documents.manage' : u.area === 'complaint' ? 'complaints.manage' : 'fees.read');
}

export const uploadRoutes: Module = (app, { db, config }) => {
  const find = (req: FastifyRequest) => { const u = db.one<Row>('SELECT * FROM uploads WHERE id=?', idOf(req.params)); return u && allowed(db, req, u) ? u : fail('Record not found', 404, 'not_found'); };
  app.get('/api/uploads/:id', { config: { access: 'full' } }, (req, reply) => {
    const u = find(req);
    // Every look at an identity document is written down.
    if (u.area === 'document' && req.user!.role !== 'resident') audit(db, actorOf(req), 'view', 'document photo', u.id, null, { student_id: u.student_id, label: u.label });
    return reply.type('image/webp').send(readImage(config, u.name));
  });
  app.post('/api/students/:id/documents', { config: { access: 'documents.manage' }, ...photoRoute }, async (req, reply) => {
    const student_id = idOf(req.params), { label } = parse(z.object({ label: z.enum(['CNIC front', 'CNIC back', 'Photo', 'Student card', 'Agreement', 'Other'], 'Choose what this document is.') }), req.query);
    if (!db.one('SELECT 1 x FROM students WHERE id=?', student_id)) fail('Record not found', 404, 'not_found');
    return reply.code(201).send({ ok: true, id: await addUpload(db, config, req, { area: 'document', student_id, label }, 20) });
  });
  app.delete('/api/uploads/:id', { config: { access: 'documents.manage' } }, (req) => {
    const u = find(req);
    if (u.area !== 'document') fail('Only a resident\'s documents can be deleted.');
    db.tx(() => { db.run('DELETE FROM uploads WHERE id=?', u.id); audit(db, actorOf(req), 'delete', 'document photo', u.id, { student_id: u.student_id, label: u.label }); });
    deleteStored(config, u.name);
    return { ok: true };
  });
};

/** Deletes documents and CNIC numbers of residents who left longer ago than the owner's limit. */
export function deleteOldDocuments(db: Db, config: Config) {
  const months = getSetting(db, 'residents.keep_documents_months');
  if (months === null) return 0;
  const [y, m, d] = today().split('-').map(Number) as [number, number, number], first = new Date(Date.UTC(y, m - 1 - months, 1)), last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const limit = addDays(first.toISOString().slice(0, 10), Math.min(d, last) - 1);
  const gone = db.all<{ id: number }>("SELECT student_id id FROM bookings WHERE status IN ('Confirmed','Completed') GROUP BY student_id HAVING max(end)<?", limit), names: string[] = [];
  let people = 0;
  db.tx(() => {
    for (const { id } of gone) {
      const files = db.all<{ name: string }>("SELECT name FROM uploads WHERE area='document' AND student_id=?", id), cnic = db.run('UPDATE resident_profiles SET cnic_sealed=NULL,cnic_last4=NULL WHERE student_id=? AND cnic_sealed IS NOT NULL', id).changes;
      if (!files.length && !cnic) continue;
      db.run("DELETE FROM uploads WHERE area='document' AND student_id=?", id);
      audit(db, SYSTEM, 'delete', 'old documents', id, null, { photos: files.length, months });
      names.push(...files.map((f) => f.name)); people++;
    }
  });
  for (const n of names) deleteStored(config, n);
  return people;
}

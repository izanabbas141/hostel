import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { open, seal, subkey } from '../lib/crypto.ts';
import { AppError, fail } from '../lib/errors.ts';
import { day, idOf, optionalText, parse } from '../lib/input.ts';

const TEXT = ['guardian_name', 'guardian_relation', 'guardian_phone', 'emergency_name', 'emergency_phone', 'institution', 'home_address'] as const;
const noDate = z.union([z.literal('').transform(() => null), day]).nullish().transform((v) => v ?? null);
const EMPTY = { cnic_last4: null, ...Object.fromEntries(TEXT.map((k) => [k, ''])), agreement_start: null, agreement_end: null };
/** Never includes the sealed CNIC. */
export const profileOf = (db: Db, id: number): Row => db.one<Row>(`SELECT cnic_last4,${TEXT.join(',')},agreement_start,agreement_end FROM resident_profiles WHERE student_id=?`, id) ?? EMPTY;
export const saveProfile = (db: Db, id: number, p: Row) => {
  const keys = Object.keys(p);
  db.run('INSERT INTO resident_profiles(student_id) VALUES(?) ON CONFLICT DO NOTHING', id);
  db.run(`UPDATE resident_profiles SET ${keys.map((k) => `${k}=?`).join(',')} WHERE student_id=?`, ...keys.map((k) => p[k]), id);
};

export const profileRoutes: Module = (app, { db, config }) => {
  const key = subkey(config.appKey, 'cnic');
  const exists = (id: number) => { if (!db.one('SELECT 1 x FROM students WHERE id=?', id)) fail('Record not found', 404, 'not_found'); };
  const body = z.object({ guardian_name: optionalText(120), guardian_relation: optionalText(40), guardian_phone: optionalText(40), emergency_name: optionalText(120), emergency_phone: optionalText(40), institution: optionalText(160), home_address: optionalText(300), agreement_start: noDate, agreement_end: noDate });
  app.put('/api/students/:id/profile', { config: { access: 'students.write' } }, (req) => {
    const id = idOf(req.params), b = parse(body, req.body);
    if (b.agreement_start && b.agreement_end && b.agreement_end < b.agreement_start) throw new AppError('Check the dates.', 400, 'invalid', { agreement_end: 'This is before the start.' });
    return db.tx(() => {
      exists(id);
      const before = profileOf(db, id);
      saveProfile(db, id, b);
      audit(db, actorOf(req), 'update', 'resident profile', id, before, b);
      return { ok: true };
    });
  });
  app.put('/api/students/:id/cnic', { config: { access: 'documents.manage' } }, (req) => {
    const id = idOf(req.params), { cnic } = parse(z.object({ cnic: z.string().transform((v) => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^(\d{13})?$/, 'Enter the 13 digits of the CNIC.')) }), req.body);
    return db.tx(() => {
      exists(id);
      saveProfile(db, id, { cnic_sealed: cnic ? seal(key, Buffer.from(cnic)).toString('base64') : null, cnic_last4: cnic ? cnic.slice(-4) : null });
      audit(db, actorOf(req), cnic ? 'update' : 'delete', 'identity number', id);
      return { ok: true };
    });
  });
  /** A POST, because each look at the full number is written to the audit log. */
  app.post('/api/students/:id/cnic-view', { config: { access: 'documents.manage' } }, (req) => {
    const id = idOf(req.params), p = db.one<Row>('SELECT cnic_sealed FROM resident_profiles WHERE student_id=?', id);
    if (!p?.cnic_sealed) return fail('No CNIC is saved for this resident.', 404, 'not_found');
    const n = open(key, Buffer.from(p.cnic_sealed, 'base64')).toString();
    audit(db, actorOf(req), 'view', 'identity number', id);
    return { cnic: `${n.slice(0, 5)}-${n.slice(5, 12)}-${n.slice(12)}` };
  });
};

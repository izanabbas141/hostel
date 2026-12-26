/** The resident portal. The resident always comes from the session, never from the request. */
import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { MEALS, weekday } from '../../shared/operations.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { addDays, today } from '../lib/dates.ts';
import { AppError, fail } from '../lib/errors.ts';
import { day, idOf, optionalText, parse, text } from '../lib/input.ts';
import { getSetting } from '../lib/settings.ts';
import { account, now } from './billing/core.ts';
import { above, key, past, person } from './billing/payments.ts';
import { proofPhotos } from './billing/proofs.ts';
import { sentBefore } from './money/core.ts';
import { addNote, complaintBody, complaintPhotos, raiseComplaint, roomOf } from './operations/complaints.ts';
import { firstOpenDay, menuOf, setOptOut } from './operations/mess.ts';
import { noticesFor } from './operations/notices.ts';
import { profileOf, saveProfile } from './profiles.ts';
import { addUpload, photoRoute } from './uploads.ts';

export const portalRoutes: Module = (app, { db, config }) => {
  const read = { config: { access: 'own.read' } } as const, write = { config: { access: 'own.write' } } as const;
  const me = (req: FastifyRequest) => req.user!.student_id!;
  const missing = () => fail('Record not found', 404, 'not_found');
  const LIST = 'SELECT id,number,category,details,status,created_at,resolved_at FROM complaints';

  app.get('/api/me', read, (req) => {
    const id = me(req), s = db.one<Row>('SELECT name,phone,email FROM students WHERE id=?', id)!, room = roomOf(db, id);
    return {
      today: today(), ...s, profile: profileOf(db, id), room: room ? { name: room.name, building: room.building, floor: room.floor, bed: room.bed, until: room.end } : null, account: account(db, id),
      next_due: db.one<Row>("SELECT min(due_date) d FROM invoices WHERE student_id=? AND state='Issued' AND paid<total", id)!.d, how_to_pay: getSetting(db, 'fees.how_to_pay'),
      proofs_waiting: db.one<Row>("SELECT count(*) n FROM payment_proofs WHERE student_id=? AND status='Waiting'", id)!.n, unread: noticesFor(db, id).filter((n) => !n.read_at).length,
      menu: menuOf(db).filter((m) => m.day === weekday(today())), complaints: db.all(`${LIST} WHERE student_id=? AND status!='Resolved' ORDER BY id DESC LIMIT 5`, id),
    };
  });
  /** What a resident may change alone. The name, guardian and documents are changed by staff. */
  app.put('/api/me/profile', write, (req) => {
    const id = me(req), b = parse(z.object({ phone: text(40), email: z.union([z.literal(''), z.email('Enter a valid email address.')]).default(''), emergency_name: optionalText(120), emergency_phone: optionalText(40) }), req.body);
    return db.tx(() => {
      const before = { ...db.one<Row>('SELECT phone,email FROM students WHERE id=?', id)!, ...db.one<Row>('SELECT emergency_name,emergency_phone FROM resident_profiles WHERE student_id=?', id) };
      db.run('UPDATE students SET phone=?,email=? WHERE id=?', b.phone, b.email, id);
      saveProfile(db, id, { emergency_name: b.emergency_name, emergency_phone: b.emergency_phone });
      audit(db, actorOf(req), 'update', 'resident', id, before, b);
      return { ok: true };
    });
  });

  app.get('/api/me/payment-proofs', read, (req) => ({ items: db.all<Row>('SELECT id,amount,paid_on,method,reference,status,payment_id,note,created_at FROM payment_proofs WHERE student_id=? ORDER BY id DESC LIMIT 50', me(req)).map((p) => ({ ...p, photos: proofPhotos(db, p.id) })) }));
  app.post('/api/me/payment-proofs', write, (req, reply) => {
    const student = me(req), b = parse(z.object({ amount: above, paid_on: past, method: z.enum(['Bank transfer', 'JazzCash', 'Easypaisa'], 'Choose how you paid.'), reference: text(100), request_key: key }), req.body);
    const id = db.tx(() => {
      const old = sentBefore(db, 'payment_proofs', b.request_key, (r) => r.student_id === student && r.amount === b.amount);
      if (old) return old.id as number;
      if (db.one<Row>("SELECT count(*) n FROM payment_proofs WHERE student_id=? AND status='Waiting'", student)!.n >= 5) fail('Five payments are already waiting to be checked. Please wait for the office.');
      const { id } = db.run('INSERT INTO payment_proofs(student_id,amount,paid_on,method,reference,request_key,created_at) VALUES(?,?,?,?,?,?,?)', student, b.amount, b.paid_on, b.method, b.reference, b.request_key, now());
      audit(db, actorOf(req), 'create', 'payment proof', id, null, { amount: b.amount, paid_on: b.paid_on, method: b.method, reference: b.reference });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.post('/api/me/payment-proofs/:id/photo', { ...write, ...photoRoute }, async (req, reply) => {
    const proof_id = idOf(req.params);
    if (!db.one("SELECT 1 x FROM payment_proofs WHERE id=? AND student_id=? AND status='Waiting'", proof_id, me(req))) missing();
    return reply.code(201).send({ ok: true, id: await addUpload(db, config, req, { area: 'proof', proof_id }, 3) });
  });

  app.get('/api/me/complaints', read, (req) => ({ items: db.all<Row>(`${LIST} WHERE student_id=? ORDER BY id DESC LIMIT 100`, me(req)).map((c) => ({ ...c, photos: complaintPhotos(db, c.id), notes: db.all('SELECT id,text,by_name,at FROM complaint_notes WHERE complaint_id=? AND staff_only=0 ORDER BY id', c.id) })) }));
  app.post('/api/me/complaints', write, (req, reply) => {
    const student_id = me(req), b = parse(complaintBody, req.body);
    if (db.one<Row>("SELECT count(*) n FROM complaints WHERE student_id=? AND created_at>?", student_id, new Date(Date.now() - 86_400_000).toISOString())!.n >= 10) fail('Ten complaints were sent today. Please speak to the office.', 429, 'limited');
    return reply.code(201).send({ ok: true, id: raiseComplaint(db, req, { ...b, student_id, unit_id: (roomOf(db, student_id)?.id as number | undefined) ?? null, priority: 'Normal' }) });
  });
  const mine = (req: FastifyRequest) => db.one<Row>('SELECT * FROM complaints WHERE id=? AND student_id=?', idOf(req.params), me(req)) ?? missing();
  app.post('/api/me/complaints/:id/notes', write, (req, reply) => {
    const c = mine(req), b = parse(z.object({ text: text(1000) }), req.body);
    if (db.one<Row>('SELECT count(*) n FROM complaint_notes WHERE complaint_id=?', c.id)!.n >= 200) fail('This complaint has too many messages.');
    addNote(db, c.id, b.text, false, person(req));
    return reply.code(201).send({ ok: true });
  });
  app.post('/api/me/complaints/:id/photo', { ...write, ...photoRoute }, async (req, reply) => {
    const c = mine(req);
    return reply.code(201).send({ ok: true, id: await addUpload(db, config, req, { area: 'complaint', complaint_id: c.id }, 6) });
  });

  app.get('/api/me/menu', read, (req) => {
    const from = today(), last = addDays(from, 13);
    return { today: from, cutoff: getSetting(db, 'mess.cutoff'), first_open: firstOpenDay(db), last, items: menuOf(db), out: db.all('SELECT day,meal FROM meal_optouts WHERE student_id=? AND day BETWEEN ? AND ?', me(req), from, last) };
  });
  app.put('/api/me/meals', write, (req) => {
    const b = parse(z.object({ day, meal: z.enum(MEALS), eating: z.boolean() }), req.body), open = firstOpenDay(db);
    if (open === null) fail('The hostel has not opened meal choices yet.');
    if (b.day < open!) throw new AppError('It is too late to change this meal.', 409, 'closed');
    if (b.day > addDays(today(), 13)) fail('Choose a day in the next two weeks.');
    if (!roomOf(db, me(req))) fail('Only residents who are staying here can choose meals.');
    setOptOut(db, me(req), b.day, b.meal, !b.eating, person(req).name);
    return { ok: true };
  });

  app.get('/api/me/notices', read, (req) => ({ items: noticesFor(db, me(req)) }));
  app.post('/api/me/notices/:id/read', write, (req) => {
    const id = idOf(req.params);
    if (!noticesFor(db, me(req)).some((n) => n.id === id)) missing();
    db.run('INSERT INTO notice_reads VALUES(?,?,?) ON CONFLICT DO NOTHING', id, me(req), now());
    return { ok: true };
  });
};

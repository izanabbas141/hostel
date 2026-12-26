import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { idOf, list, listQuery, optionalText, parse } from '../../lib/input.ts';
import { addPayment, now } from './core.ts';
import { past, person } from './payments.ts';

export const proofPhotos = (db: Db, id: number) => db.all("SELECT id FROM uploads WHERE area='proof' AND proof_id=? ORDER BY id", id);
/** Says so when the same reference was already used, so one transfer is not counted twice. */
const SEEN = "(p.reference!='' AND (EXISTS(SELECT 1 FROM payments x WHERE x.reference=p.reference COLLATE NOCASE AND x.id IS NOT p.payment_id) OR EXISTS(SELECT 1 FROM payment_proofs y WHERE y.reference=p.reference COLLATE NOCASE AND y.id!=p.id AND y.status!='Rejected')))";

export const proofRoutes: Module = (app, { db }) => {
  app.get('/api/payment-proofs', { config: { access: 'fees.read' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(['Waiting', 'Approved', 'Rejected']).optional() }), req.query);
    const r = list<Row>(db, q, { select: `p.id,p.student_id,p.amount,p.paid_on,p.method,p.reference,p.status,p.payment_id,p.note,p.decided_name,p.created_at,s.name student_name,${SEEN} seen_before,(SELECT receipt_no FROM payments y WHERE y.id=p.payment_id) receipt_no`, from: 'payment_proofs p JOIN students s ON s.id=p.student_id',
      where: q.status ? ['p.status=?'] : [], args: q.status ? [q.status] : [], search: ['s.name', 'p.reference'], sorts: { created: 'p.id' }, defaultSort: ['created', 'desc'], id: 'p.id' });
    return { ...r, items: r.items.map((p) => ({ ...p, photos: proofPhotos(db, p.id) })) };
  });
  /** Approving records a real payment. Until then the amount counts nowhere. */
  app.post('/api/payment-proofs/:id/decision', { config: { access: 'fees.write' } }, (req) => {
    const id = idOf(req.params), b = parse(z.object({ approve: z.boolean(), note: optionalText(300), date: z.union([z.literal('').transform(() => null), past]).nullish() }), req.body);
    if (!b.approve && !b.note) throw new AppError('Say why.', 400, 'invalid', { note: 'Say why, so the resident knows what to do.' });
    return db.tx(() => {
      const p = db.one<Row>('SELECT * FROM payment_proofs WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
      if (p.status !== 'Waiting') fail('This payment proof was already decided.', 409, 'duplicate');
      const by = person(req), payment = b.approve ? addPayment(db, { student_id: p.student_id, amount: p.amount, date: b.date ?? (p.paid_on > today() ? today() : p.paid_on), method: p.method, reference: p.reference, key: `payment-proof-${id}` }, by) : null;
      db.run('UPDATE payment_proofs SET status=?,payment_id=?,note=?,decided_by=?,decided_name=?,decided_at=? WHERE id=?', b.approve ? 'Approved' : 'Rejected', payment, b.note, by.id, by.name, now(), id);
      audit(db, actorOf(req), b.approve ? 'approve' : 'reject', 'payment proof', id, null, { resident: p.student_id, amount: p.amount, note: b.note });
      return { ok: true, payment_id: payment };
    });
  });
};

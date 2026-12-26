import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { can } from '../../shared/permissions.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { AppError, fail } from '../lib/errors.ts';
import { idOf, list, listQuery, month, optionalText, parse, rupees, whole } from '../lib/input.ts';

const feeBody = z.object({ student_id: whole(1), month, amount: rupees, paid: rupees, reference: optionalText(200) });
const STATUS = "CASE WHEN f.paid>=f.amount THEN 'Paid' WHEN f.paid>0 THEN 'Partial' ELSE 'Unpaid' END";

/** The version 1 fee records. Stage 2 replaces them with invoices and individual payments. */
export const feeRoutes: Module = (app, { db }) => {
  const find = (id: number) => db.one<Row>('SELECT * FROM fees WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const check = (b: z.output<typeof feeBody>) => {
    if (b.paid > b.amount) throw new AppError('Paid amount cannot exceed fee.', 400, 'invalid', { paid: 'This is more than the fee.' });
  };

  app.get('/api/fees', { config: { access: 'fees.read' } }, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(['Paid', 'Partial', 'Unpaid']).optional(), month: month.optional() }), req.query);
    const where: string[] = [], args: string[] = [];
    if (q.status) { where.push(`${STATUS}=?`); args.push(q.status); }
    if (q.month) { where.push('f.month=?'); args.push(q.month); }
    return list(db, q, {
      select: `f.*,s.name student_name,f.amount-f.paid balance,${STATUS} status`, from: 'fees f JOIN students s ON s.id=f.student_id',
      where, args, search: ['s.name', 'f.reference', 'f.month'],
      sorts: { resident: 's.name COLLATE NOCASE', month: 'f.month', amount: 'f.amount', paid: 'f.paid', balance: 'f.amount-f.paid' },
      defaultSort: ['month', 'desc'], id: 'f.id',
    });
  });
  app.get('/api/fees/:id', { config: { access: 'fees.read' } }, (req) => find(idOf(req.params)));

  app.post('/api/fees', { config: { access: 'fees.write' } }, (req, reply) => {
    const b = parse(feeBody, req.body);
    check(b);
    const id = db.tx(() => {
      const r = db.run('INSERT INTO fees(student_id,month,amount,paid,reference) VALUES(?,?,?,?,?)', b.student_id, b.month, b.amount, b.paid, b.reference);
      audit(db, actorOf(req), 'create', 'fee', r.id, null, b);
      return r.id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/fees/:id', { config: { access: 'fees.write' } }, (req) => {
    const id = idOf(req.params), b = parse(feeBody, req.body);
    check(b);
    return db.tx(() => {
      const before = find(id);
      const lowers = b.amount < before.amount || b.paid < before.paid || b.student_id !== before.student_id || b.month !== before.month;
      if (lowers && !can(req.user!.role, 'fees.reduce'))
        fail('Only the owner can lower a fee or a received amount, or move it to another resident or month.', 403, 'forbidden');
      db.run('UPDATE fees SET student_id=?,month=?,amount=?,paid=?,reference=? WHERE id=?', b.student_id, b.month, b.amount, b.paid, b.reference, id);
      audit(db, actorOf(req), 'update', 'fee', id, before, b);
      return { ok: true };
    });
  });
};

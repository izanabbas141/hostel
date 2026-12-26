import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { fail } from '../lib/errors.ts';
import { idOf, list, listQuery, optionalText, parse, text } from '../lib/input.ts';
import { limit } from '../lib/limits.ts';

const STATUSES = ['New', 'Contacted', 'Closed'] as const;
const inquiryBody = z.object({
  name: text(120), phone: text(40), email: optionalText(200), type: optionalText(40), room: optionalText(120), date: optionalText(20),
  duration: optionalText(120), persons: z.union([z.string(), z.number()]).default('').transform((v) => String(v).trim().slice(0, 10)), message: optionalText(),
});

export const inquiryRoutes: Module = (app, { db }) => {
  app.post('/api/inquiries', { config: { access: 'public' } }, (req, reply) => {
    limit(db, `inquiry:${req.ip}`, 30);
    const b = parse(inquiryBody, req.body);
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
    const id = idOf(req.params), { status } = parse(z.object({ status: z.enum(STATUSES, 'Choose a status.') }), req.body);
    return db.tx(() => {
      const before = db.one<Row>('SELECT status FROM inquiries WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
      db.run('UPDATE inquiries SET status=? WHERE id=?', status, id);
      audit(db, actorOf(req), 'update', 'inquiry', id, before, { status });
      return { ok: true };
    });
  });
};

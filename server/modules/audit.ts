import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Row } from '../db/connection.ts';
import { list, listQuery, parse } from '../lib/input.ts';

export const auditRoutes: Module = (app, { db }) => {
  app.get('/api/audit', { config: { access: 'audit.read' } }, (req) => {
    const q = parse(listQuery.extend({ entity: z.string().max(40).optional() }), req.query);
    const result = list<Row>(db, q, {
      select: '*', from: 'audit_log', where: q.entity ? ['entity=?'] : [], args: q.entity ? [q.entity] : [],
      search: ['username', 'action', 'entity', 'entity_id', 'before', 'after'], sorts: { at: 'id' }, defaultSort: ['at', 'desc'], id: 'id',
    });
    const read = (v: string | null) => (v ? JSON.parse(v) : null);
    return { ...result, items: result.items.map((x) => ({ ...x, before: read(x.before), after: read(x.after) })) };
  });
};

import type { FastifyRequest } from 'fastify';
import type { Db, Row } from '../db/connection.ts';

const SECRET = /password|totp|secret|token|csrf|recovery|cnic/i;
const clean = (row: Row | null | undefined) =>
  row ? JSON.stringify(Object.fromEntries(Object.entries(row).filter(([k]) => !SECRET.test(k)))) : null;

export interface Actor { id: number | null; username: string; role: string; ip: string | null }
export const SYSTEM: Actor = { id: null, username: 'system', role: 'system', ip: null };
export const actorOf = (req: FastifyRequest): Actor =>
  req.user ? { id: req.user.id, username: req.user.username, role: req.user.role, ip: req.ip } : { ...SYSTEM, username: 'visitor', role: 'visitor', ip: req.ip };

/** Adds one line to the audit log. Call it inside the same transaction as the change. */
export function audit(db: Db, actor: Actor, action: string, entity: string, id: number | string | null, before?: Row | null, after?: Row | null) {
  db.run('INSERT INTO audit_log(at,user_id,username,role,action,entity,entity_id,before,after,ip) VALUES(?,?,?,?,?,?,?,?,?,?)',
    new Date().toISOString(), actor.id, actor.username, actor.role, action, entity, id === null ? null : String(id), clean(before), clean(after), actor.ip);
}

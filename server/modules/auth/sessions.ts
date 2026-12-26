import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/connection.ts';
import { randomToken, sha256 } from '../../lib/crypto.ts';
import { getSetting } from '../../lib/settings.ts';
import { requiresAuthenticator, type Role } from '../../../shared/permissions.ts';

export type Stage = 'code' | 'password' | 'enrol' | 'full';
export interface User {
  id: number; username: string; display_name: string; role: Role; student_id: number | null; password: string;
  must_change_password: number; active: number; totp_secret: string | null; totp_pending: string | null; totp_last_step: number;
}
export interface Session { id: number; token_hash: string; user_id: number; stage: Stage; csrf: string; last_seen_at: number; expires_at: number }

const MAX_AGE = 8 * 3_600_000;

/** What the person must still do before the dashboard opens. */
export const nextStage = (user: User, codePassed: boolean): Stage =>
  user.totp_secret && !codePassed ? 'code'
    : user.must_change_password ? 'password'
      : requiresAuthenticator(user.role) && !user.totp_secret ? 'enrol' : 'full';

export const cookieOptions = (config: Config) =>
  ({ httpOnly: true, sameSite: 'strict', path: '/', secure: config.secureCookies }) as const;

/** Always issues a new token, and drops the session the browser was holding. */
export function startSession(db: Db, config: Config, req: FastifyRequest, reply: FastifyReply, user: User, stage: Stage) {
  const token = randomToken(), csrf = randomToken(), now = Date.now();
  if (req.session) db.run('DELETE FROM sessions WHERE id=?', req.session.id);
  db.run('INSERT INTO sessions(token_hash,user_id,stage,csrf,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?)',
    sha256(token), user.id, stage, csrf, now, now, now + (stage === 'full' ? MAX_AGE : 15 * 60_000));
  void reply.setCookie('session', token, { ...cookieOptions(config), maxAge: MAX_AGE / 1000 });
  return { stage, csrf };
}
export const endSessions = (db: Db, userId: number) => db.run('DELETE FROM sessions WHERE user_id=?', userId).changes;

export function findSession(db: Db, token: string | undefined) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const now = Date.now(), idle = getSetting(db, 'security.idle_minutes') * 60_000;
  const session = db.one<Session>('SELECT * FROM sessions WHERE token_hash=?', sha256(token));
  if (!session) return null;
  const user = db.one<User>('SELECT * FROM users WHERE id=? AND active=1', session.user_id);
  if (!user || session.expires_at <= now || session.last_seen_at + idle <= now) {
    db.run('DELETE FROM sessions WHERE id=?', session.id);
    return null;
  }
  // Written at most twice a minute, so reading pages does not cause constant disk writes.
  if (now - session.last_seen_at > 30_000) db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', now, session.id);
  return { session, user };
}
export const sweepSessions = (db: Db) =>
  db.run('DELETE FROM sessions WHERE expires_at<? OR last_seen_at<?', Date.now(), Date.now() - getSetting(db, 'security.idle_minutes') * 60_000);

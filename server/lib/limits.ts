import type { Db } from '../db/connection.ts';
import { fail } from './errors.ts';

const WINDOW = 15 * 60_000;
/** Counts an attempt, and refuses it once the limit for the 15-minute window is passed. Survives restarts. */
export function limit(db: Db, key: string, max: number) {
  const now = Date.now();
  const row = db.one<{ hits: number }>(
    `INSERT INTO rate_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET
       hits=CASE WHEN until<? THEN 1 ELSE hits+1 END, until=CASE WHEN until<? THEN excluded.until ELSE until END
     RETURNING hits`, key, now + WINDOW, now, now)!;
  if (row.hits > max) fail('Too many attempts. Try again in 15 minutes.', 429, 'too_many');
}
export const clearLimit = (db: Db, key: string) => { db.run('DELETE FROM rate_limits WHERE key=?', key); };
export const sweepLimits = (db: Db) => { db.run('DELETE FROM rate_limits WHERE until<?', Date.now()); };

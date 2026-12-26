import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildApp } from '../app.ts';
import { ROOT, type Config } from '../config.ts';
import { openDb, type Db } from '../db/connection.ts';
import { migrate } from '../db/migrate.ts';
import { hashPassword, randomToken, sha256 } from '../lib/crypto.ts';
import type { Role } from '../../shared/permissions.ts';

export const GOOD_PASSWORD = 'copper-lantern-river-42';
export const tempDir = () => mkdtempSync(join(tmpdir(), 'hostel-test-'));

export function testConfig(dir: string, over: Partial<Config> = {}): Config {
  return {
    dataDir: dir, backupDir: resolve(dir, 'backups'), offsiteDir: null, distDir: resolve(ROOT, 'dist'), host: '127.0.0.1', port: 0,
    appKey: randomBytes(32), secureCookies: false, publicOrigin: null, trustProxy: false, ...over,
  };
}

/** A small browser stand-in: keeps cookies, sends Origin and the CSRF token. */
export class Client {
  readonly base: string;
  cookies = new Map<string, string>();
  csrf = '';
  extra: Record<string, string> = {};
  constructor(base: string) { this.base = base; }
  async raw(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(this.base + path, {
      method,
      headers: {
        Origin: this.base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), 'X-CSRF-Token': this.csrf,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...this.extra, ...headers,
      },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    for (const c of r.headers.getSetCookie()) {
      const [, name, value] = c.match(/^([^=]+)=([^;]*)/)!;
      if (value) this.cookies.set(name!, value); else this.cookies.delete(name!);
    }
    return r;
  }
  async call(path: string, method = 'GET', body?: unknown, expected = 200, headers: Record<string, string> = {}): Promise<any> {
    const r = await this.raw('/api' + path, method, body, headers), b: any = await r.json();
    assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(b)}`);
    if (b.csrf) this.csrf = b.csrf;
    return b;
  }
}

export interface Harness { db: Db; config: Config; base: string; app: Awaited<ReturnType<typeof buildApp>>; visitor(): Promise<Client>; as(role: Role, over?: { username?: string }): Promise<Client>; close(): Promise<void> }
export async function harness(over: Partial<Config> = {}): Promise<Harness> {
  const dir = tempDir(), config = testConfig(dir, over), db = openDb(dir);
  migrate(db);
  const app = await buildApp({ db, config });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  let n = 0;
  return {
    db, config, base, app,
    async visitor() { const c = new Client(base); await c.call('/session'); return c; },
    /** Signs in without the password step, which has its own tests. */
    async as(role, { username = `${role}${++n}` } = {}) {
      const student = role === 'resident' ? db.run("INSERT INTO students(name,phone) VALUES('Portal Resident','0')").id : null;
      const { id } = db.run('INSERT INTO users(username,role,student_id,password,created_at) VALUES(?,?,?,?,?)', username, role, student, 'x:' + '00'.repeat(64), new Date().toISOString());
      const c = new Client(base), token = randomToken(), now = Date.now();
      c.csrf = randomToken();
      c.cookies.set('session', token);
      db.run("INSERT INTO sessions(token_hash,user_id,stage,csrf,created_at,last_seen_at,expires_at) VALUES(?,?,'full',?,?,?,?)", sha256(token), id, c.csrf, now, now, now + 3_600_000);
      return c;
    },
    async close() { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
export async function addUser(db: Db, username: string, role: Role, password = GOOD_PASSWORD) {
  return db.run('INSERT INTO users(username,role,password,created_at) VALUES(?,?,?,?)', username, role, await hashPassword(password), new Date().toISOString()).id;
}

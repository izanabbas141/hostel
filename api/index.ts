import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from '../server/app.ts';
import { readConfig } from '../server/config.ts';
import { openDb } from '../server/db/connection.ts';
import { migrate, pendingMigrations } from '../server/db/migrate.ts';
import { hashPassword } from '../server/lib/crypto.ts';

if (process.env.VERCEL && !process.env.APP_KEY) {
  process.env.APP_KEY = randomBytes(32).toString('base64');
}

const config = readConfig();
const db = openDb(config.dataDir);
if (pendingMigrations(db).length) migrate(db);

if (!db.one("SELECT 1 x FROM users WHERE role='owner' AND active=1")) {
  const username = process.env.ADMIN_USERNAME?.trim() || 'owner';
  const password = process.env.ADMIN_PASSWORD || randomBytes(16).toString('base64url');
  db.run(
    'INSERT INTO users(username,display_name,role,password,created_at) VALUES(?,?,?,?,?)',
    username,
    'Owner',
    'owner',
    await hashPassword(password),
    new Date().toISOString(),
  );
}

const app = await buildApp({ db, config });
await app.ready();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  app.server.emit('request', req, res);
}

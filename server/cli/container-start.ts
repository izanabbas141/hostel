import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, readConfig, ROOT } from '../config.ts';
import { openDb } from '../db/connection.ts';
import { migrate, pendingMigrations } from '../db/migrate.ts';
import { hashPassword } from '../lib/crypto.ts';

loadEnv();

const dataDir = resolve(ROOT, process.env.DATA_DIR || 'data');
mkdirSync(dataDir, { recursive: true });

if (!process.env.APP_KEY) {
  const keyFile = resolve(dataDir, '.app_key');
  if (existsSync(keyFile)) {
    process.env.APP_KEY = readFileSync(keyFile, 'utf8').trim();
  } else {
    const key = randomBytes(32).toString('base64');
    writeFileSync(keyFile, `${key}\n`, { mode: 0o600 });
    process.env.APP_KEY = key;
    console.log(`Generated APP_KEY and saved to ${keyFile}`);
  }
}

const config = readConfig();
const db = openDb(config.dataDir);
try {
  if (pendingMigrations(db).length) {
    console.log('Running database migrations...');
    migrate(db);
  }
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
    console.log(`Created initial owner account: ${username}${process.env.ADMIN_PASSWORD ? '' : ` (temporary password: ${password})`}`);
  }
} finally {
  db.close();
}

await import('../main.ts');

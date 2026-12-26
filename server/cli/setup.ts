/**
 * Prepares the app: creates the encryption key, backs up and upgrades the database, and creates or
 * resets one account. Safe to run again; it only signs out the account it changes.
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { envFile, loadEnv, readConfig } from '../config.ts';
import { openDb, type Db } from '../db/connection.ts';
import { businessTotals, migrate, pendingMigrations } from '../db/migrate.ts';
import { audit, SYSTEM } from '../lib/audit.ts';
import { createBackup } from '../lib/backup.ts';
import { hashPassword } from '../lib/crypto.ts';
import { requireUnlocked } from '../lib/lock.ts';
import { passwordProblem } from '../lib/passwords.ts';
import { endSessions, type User } from '../modules/auth/sessions.ts';
import { ROLES, type Role } from '../../shared/permissions.ts';

function ask(question: string, hidden = false): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(question);
  return new Promise((ok) => {
    let text = '';
    if (hidden) stdin.setRawMode(true);
    stdin.setEncoding('utf8').resume();
    const read = (chunk: string) => {
      for (const c of chunk) {
        if (c === '\u0003') process.exit(1);
        if (c === '\r' || c === '\n') {
          stdin.off('data', read).pause();
          if (hidden) { stdin.setRawMode(false); stdout.write('\n'); }
          return ok(text);
        }
        text = c === '\u007f' || c === '\b' ? text.slice(0, -1) : text + c;
      }
    };
    stdin.on('data', read);
  });
}

function createKey() {
  if (process.env.APP_KEY) return;
  const file = envFile(), old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (/^\s*APP_KEY\s*=\s*\S/m.test(old)) return;
  const key = randomBytes(32).toString('base64');
  appendFileSync(file, `${old && !old.endsWith('\n') ? '\n' : ''}APP_KEY=${key}\n`, { mode: 0o600 });
  process.env.APP_KEY = key;
  console.log(`\nIMPORTANT: a new encryption key was saved in ${file}\nCopy the APP_KEY line somewhere safe, away from this computer. Backups cannot be opened without it.\n`);
}

async function saveAccount(db: Db) {
  let username = process.env.ADMIN_USERNAME?.trim(), password = process.env.ADMIN_PASSWORD;
  const hasOwner = Boolean(db.one("SELECT 1 x FROM users WHERE role='owner' AND active=1"));
  if (!username && !password) {
    if (hasOwner) return;
    if (!process.stdin.isTTY) throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD (at least 12 characters).');
    console.log('Create the owner account.');
    username = (await ask('Username: ')).trim();
    for (;;) {
      password = await ask('Password (at least 12 characters, not shown): ', true);
      const problem = passwordProblem(password, username);
      if (problem) { console.log(problem); continue; }
      if ((await ask('Type it again: ', true)) === password) break;
      console.log('The passwords were different. Try again.');
    }
  }
  if (!username || username.length > 100 || !password) throw new Error('Set both ADMIN_USERNAME and ADMIN_PASSWORD.');
  const problem = passwordProblem(password, username);
  if (problem) throw new Error(`ADMIN_PASSWORD: ${problem}`);
  const existing = db.one<User>('SELECT * FROM users WHERE username=?', username);
  const role = (process.env.ADMIN_ROLE || (hasOwner ? '' : 'owner')) as Role;
  if (!existing && (!ROLES.includes(role) || role === 'resident'))
    throw new Error('An owner already exists. Add people on the Users page, or set ADMIN_ROLE to owner, manager, accountant or warden.');
  const hash = await hashPassword(password);
  db.tx(() => {
    if (existing) {
      db.run('UPDATE users SET password=?,must_change_password=0,active=1 WHERE id=?', hash, existing.id);
      endSessions(db, existing.id);
      audit(db, SYSTEM, 'password_reset', 'user', existing.id);
    } else {
      const { id } = db.run('INSERT INTO users(username,role,password,created_at) VALUES(?,?,?,?)', username, role, hash, new Date().toISOString());
      audit(db, SYSTEM, 'create', 'user', id, null, { username, role });
    }
  });
  console.log(existing ? `Password changed for ${existing.username}. Only that account was signed out.` : `Account created: ${username} (${role}).`);
}

function resetAuthenticator(db: Db, username: string | undefined) {
  const user = db.one<User>('SELECT * FROM users WHERE username=?', username ?? '');
  if (!user) throw new Error('Give the username, for example: npm run setup -- --reset-authenticator admin');
  db.tx(() => {
    db.run('UPDATE users SET totp_secret=NULL,totp_pending=NULL WHERE id=?', user.id);
    db.run('DELETE FROM recovery_codes WHERE user_id=?', user.id);
    endSessions(db, user.id);
    audit(db, SYSTEM, 'authenticator_reset', 'user', user.id);
  });
  console.log(`Authenticator removed for ${user.username}. They can set up a new one at the next sign-in.`);
}

try {
  loadEnv();
  createKey();
  const config = readConfig();
  const db = openDb(config.dataDir);
  try {
    const pending = pendingMigrations(db);
    if (pending.length) {
      requireUnlocked(config.dataDir);
      const before = businessTotals(db);
      if (Object.keys(before).length) {
        const { file } = createBackup(db, config, 'before-upgrade');
        console.log(`Backup made and checked: ${file}`);
      }
      migrate(db, undefined, console.log);
      if (Object.keys(before).length) console.log('Totals before and after match:', JSON.stringify(businessTotals(db)));
    }
    const reset = process.argv.indexOf('--reset-authenticator');
    if (reset > 0) resetAuthenticator(db, process.argv[reset + 1]);
    else await saveAccount(db);
  } finally { db.close(); }
  console.log('Setup is complete. Start the website with npm run dev.');
  process.exit(0);
} catch (e) {
  console.error(`\nSetup stopped: ${(e as Error).message}\n`);
  process.exit(1);
}

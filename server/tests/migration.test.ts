import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { openDb } from '../db/connection.ts';
import { businessTotals, loadMigrations, migrate, pendingMigrations } from '../db/migrate.ts';
import { createBackup, restoreBackup } from '../lib/backup.ts';
import { verifyPassword } from '../lib/crypto.ts';
import { tempDir, testConfig } from './helpers.ts';

/** A version 1 database, with its exact tables and password format. */
function oldDatabase(dir: string) {
  const db = openDb(dir);
  db.raw.exec(loadMigrations()[0]!.sql);
  const hash = (p: string) => 'cafe:' + scryptSync(p, 'cafe', 64).toString('hex');
  db.run('INSERT INTO admins VALUES(1,?,?),(7,?,?)', 'admin', hash('old-owner-pass'), 'second', hash('old-second-pass'));
  db.run("INSERT INTO sessions VALUES('t',9999999999999)");
  db.run("INSERT INTO units VALUES(1,'A-101','Hostel',2,1600000,0)");
  db.run("INSERT INTO students VALUES(1,'A','0','',''),(2,'B','0','','')");
  db.run("INSERT INTO bookings VALUES(1,1,1,'2026-10-01','2027-10-01','Confirmed')");
  db.run("INSERT INTO fees VALUES(1,1,'2026-10',1600000,1600000,'x'),(2,2,'2026-10',1600000,1500000,'y'),(3,2,'2026-11',900000,0,'')");
  return db;
}

test('a version 1 database upgrades with the same totals, accounts and passwords', async () => {
  const dir = tempDir(), db = oldDatabase(dir), before = businessTotals(db);
  assert.deepEqual([before.billedPaisa, before.receivedPaisa, before.accounts], [4100000, 3100000, 2]);
  migrate(db);
  assert.partialDeepStrictEqual(businessTotals(db), before);
  assert.deepEqual(db.all('SELECT id,username,role FROM users').map((x) => ({ ...x })), [{ id: 1, username: 'admin', role: 'owner' }, { id: 7, username: 'second', role: 'owner' }]);
  assert.ok((await verifyPassword('old-owner-pass', db.one('SELECT password FROM users WHERE id=1')!.password)).ok);
  assert.equal(db.one('SELECT count(*) n FROM sessions')!.n, 0);
  // Each old fee is one invoice, with one opening payment only when something was received.
  const rows = db.all('SELECT i.id,i.number,i.total,i.paid,i.due_date,i.imported,p.method,p.reference,p.paid_on FROM invoices i LEFT JOIN allocations a ON a.invoice_id=i.id LEFT JOIN payments p ON p.id=a.payment_id ORDER BY i.id').map((x) => ({ ...x }));
  assert.deepEqual(rows, [
    { id: 1, number: 1, total: 1600000, paid: 1600000, due_date: null, imported: 1, method: 'Imported', reference: 'x', paid_on: null },
    { id: 2, number: 2, total: 1600000, paid: 1500000, due_date: null, imported: 1, method: 'Imported', reference: 'y', paid_on: null },
    { id: 3, number: 3, total: 900000, paid: 0, due_date: null, imported: 1, method: null, reference: null, paid_on: null }]);
  assert.equal(db.one('SELECT count(*) n FROM payments')!.n, 2);
  assert.throws(() => db.run('UPDATE fees_v1 SET paid=0'), /original version 1 records/);
  assert.equal(migrate(db), 0, 'a second run does nothing');
  db.close();
  rmSync(dir, { recursive: true });
});

test('a migration that loses money is rolled back completely', () => {
  const dir = tempDir(), db = oldDatabase(dir), bad = [...loadMigrations().slice(0, 6), { id: 7, name: 'bad', checksum: 'x', sql: 'CREATE TABLE extra(x); UPDATE fees SET paid=0 WHERE id=1;' }];
  assert.throws(() => migrate(db, bad), /changed receivedPaisa from 3100000 to 1500000.*rolled back/);
  assert.equal(businessTotals(db).receivedPaisa, 3100000);
  assert.equal(db.one("SELECT count(*) n FROM sqlite_master WHERE name='extra'")!.n, 0);
  assert.equal(db.one('SELECT max(id) n FROM schema_migrations')!.n, 6);
  db.close();
  rmSync(dir, { recursive: true });
});

test('edited migrations and newer databases are refused', () => {
  const dir = tempDir(), db = oldDatabase(dir), list = loadMigrations();
  migrate(db);
  assert.throws(() => pendingMigrations(db, list.map((m) => (m.id === 3 ? { ...m, checksum: 'edited' } : m))), /edited after it was applied/);
  assert.throws(() => pendingMigrations(db, list.slice(0, 4)), /newer version/);
  db.close();
  rmSync(dir, { recursive: true });
});

test('the audit log refuses edits and deletions', () => {
  const dir = tempDir(), db = openDb(dir);
  migrate(db);
  db.run("INSERT INTO audit_log(at,username,role,action,entity) VALUES('t','u','owner','create','unit')");
  assert.throws(() => db.run("UPDATE audit_log SET username='x'"), /cannot be changed/);
  assert.throws(() => db.run('DELETE FROM audit_log'), /cannot be changed/);
  db.close();
  rmSync(dir, { recursive: true });
});

test('a backup includes unsaved -wal data and restores to a clean folder with matching totals', () => {
  const dir = tempDir(), config = testConfig(dir), db = oldDatabase(dir);
  db.raw.exec('PRAGMA wal_autocheckpoint=0');
  migrate(db);
  db.run("INSERT INTO deposit_entries(number,student_id,kind,amount,entry_date,recorded_name,created_at) VALUES(1,1,'received',5000000,'2026-12-01','T','t')");
  db.run("INSERT INTO sessions VALUES(1,'h',1,'full','c',1,1,1)");
  const totals = businessTotals(db), made = createBackup(db, config, 'manual');
  assert.equal(made.offsite, 'not set');
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no readable snapshot is left behind');

  const target = resolve(dir, 'restored');
  assert.deepEqual(restoreBackup(config.appKey, made.file, target).totals, totals);
  const copy = openDb(target);
  assert.deepEqual(businessTotals(copy), totals);
  assert.equal(copy.one('SELECT count(*) n FROM sessions')!.n, 0, 'old sign-ins do not come back');
  copy.close();
  assert.throws(() => restoreBackup(config.appKey, made.file, target), /already contains a database/);
  assert.throws(() => restoreBackup(Buffer.alloc(32), made.file, resolve(dir, 'other')), /could not be opened/);
  assert.ok(!existsSync(resolve(dir, 'other', 'hostel.sqlite')));
  db.close();
  rmSync(dir, { recursive: true });
});

test('the off-server copy is made, and a missing folder is reported without losing the local backup', () => {
  const dir = tempDir(), offsite = tempDir(), db = openDb(dir);
  migrate(db);
  assert.equal(createBackup(db, testConfig(dir, { offsiteDir: offsite }), 'manual').offsite, 'copied');
  assert.equal(readdirSync(offsite).length, 1);
  const lost = createBackup(db, testConfig(dir, { offsiteDir: resolve(offsite, 'unplugged') }), 'manual');
  assert.equal(lost.offsite, 'failed');
  assert.ok(existsSync(lost.file));
  db.close();
  for (const d of [dir, offsite]) rmSync(d, { recursive: true });
});

test('a backup made before the billing upgrade still restores, and then upgrades', () => {
  const dir = tempDir(), config = testConfig(dir), db = oldDatabase(dir);
  migrate(db, loadMigrations().slice(0, 6));
  const made = createBackup(db, config, 'before-upgrade'), target = resolve(dir, 'restored');
  restoreBackup(config.appKey, made.file, target);
  const copy = openDb(target);
  assert.equal(migrate(copy), loadMigrations().length - 6);
  assert.deepEqual([businessTotals(copy).billedPaisa, businessTotals(copy).receivedPaisa, businessTotals(copy).allocatedPaisa], [4100000, 3100000, 3100000]);
  copy.close(); db.close();
  rmSync(dir, { recursive: true });
});

test('the check-out approval upgrade keeps earlier requests', () => {
  const dir = tempDir(), db = oldDatabase(dir);
  migrate(db, loadMigrations().slice(0, 7));
  db.run("INSERT INTO approvals(type,subject_id,student_id,amount,reason,status,requested_by,requested_at) VALUES('discount',2,2,500,'Hardship','Pending',1,'t'),('cancel_invoice',3,2,900000,'Mistake','Rejected',1,'t')");
  const rows = () => db.all('SELECT * FROM approvals ORDER BY id').map((x) => ({ ...x })), before = rows(), totals = businessTotals(db);
  migrate(db, loadMigrations().slice(0, 8));
  assert.deepEqual(rows(), before);
  assert.deepEqual(businessTotals(db), totals);
  assert.throws(() => db.run("INSERT INTO approvals(type,subject_id,student_id,amount,reason,status,requested_by,requested_at) VALUES('discount',2,2,500,'Again','Pending',1,'t')"), /UNIQUE/);
  db.close(); rmSync(dir, { recursive: true });
});

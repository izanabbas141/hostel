import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sha256 } from '../lib/crypto.ts';
import type { Db } from './connection.ts';

export interface Migration { id: number; name: string; sql: string; checksum: string }

export function loadMigrations(dir = resolve(import.meta.dirname, 'migrations')): Migration[] {
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((file, i) => {
    const id = Number(file.slice(0, 3));
    if (id !== i + 1) throw new Error(`Migration numbers must have no gaps: ${file}`);
    const sql = readFileSync(resolve(dir, file), 'utf8').replaceAll('\r\n', '\n');
    return { id, name: file.slice(4, -4), sql, checksum: sha256(sql) };
  });
}

export const hasTable = (db: Db, name: string) =>
  Boolean(db.one("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", name));

/** Record counts and money totals that a migration must not change. */
export function businessTotals(db: Db): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const table of ['units', 'students', 'bookings', 'fees', 'inquiries'])
    if (hasTable(db, table)) totals[table] = db.one<{ n: number }>(`SELECT count(*) n FROM ${table}`)!.n;
  // The same names are used before and after migration 007, so the two can be compared and old backups still restore.
  const one = (sql: string) => db.one<{ n: number }>(sql)!.n;
  if (hasTable(db, 'invoices'))
    Object.assign(totals, {
      fees: one('SELECT count(*) n FROM invoices'), billedPaisa: one("SELECT coalesce(sum(total),0) n FROM invoices WHERE state='Issued'"),
      receivedPaisa: one('SELECT coalesce(sum(amount),0) n FROM payments'), allocatedPaisa: one('SELECT coalesce(sum(amount),0) n FROM allocations'),
      payments: one('SELECT count(*) n FROM payments'), depositsPaisa: one('SELECT coalesce(sum(amount),0) n FROM deposit_entries'),
    });
  else if (hasTable(db, 'fees'))
    Object.assign(totals, { billedPaisa: one('SELECT coalesce(sum(amount),0) n FROM fees'), receivedPaisa: one('SELECT coalesce(sum(paid),0) n FROM fees') });
  if (hasTable(db, 'expenses')) Object.assign(totals, { expenses: one('SELECT count(*) n FROM expenses'), spentPaisa: one("SELECT coalesce(sum(total),0) n FROM expenses WHERE status='Approved'"), paidOutPaisa: one('SELECT coalesce(sum(amount),0) n FROM expense_payments') });
  if (hasTable(db, 'staff_advances')) totals.advancesPaisa = one('SELECT coalesce(sum(amount),0) n FROM staff_advances');
  const people = hasTable(db, 'users') ? 'users' : hasTable(db, 'admins') ? 'admins' : null;
  if (people) totals.accounts = db.one<{ n: number }>(`SELECT count(*) n FROM ${people}`)!.n;
  return totals;
}

export function pendingMigrations(db: Db, migrations = loadMigrations()) {
  const applied = hasTable(db, 'schema_migrations')
    ? db.all<{ id: number; name: string; checksum: string }>('SELECT id,name,checksum FROM schema_migrations ORDER BY id') : [];
  for (const row of applied) {
    const known = migrations.find((m) => m.id === row.id);
    if (!known) throw new Error(`This database was made by a newer version of the app (migration ${row.id}). Update the app first.`);
    if (known.checksum !== row.checksum) throw new Error(`Migration ${row.id} (${row.name}) was edited after it was applied. Restore the original file.`);
  }
  return migrations.filter((m) => !applied.some((a) => a.id === m.id));
}

/** Applies each pending migration in its own transaction. Any failed check rolls that migration back. */
export function migrate(db: Db, migrations = loadMigrations(), log: (line: string) => void = () => {}) {
  const pending = pendingMigrations(db, migrations);
  for (const m of pending) {
    db.tx(() => {
      const before = businessTotals(db);
      db.raw.exec(m.sql);
      const after = businessTotals(db);
      for (const [key, value] of Object.entries(before))
        if (after[key] !== value) throw new Error(`Migration ${m.id} changed ${key} from ${value} to ${after[key]}. It was rolled back.`);
      const broken = db.raw.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`Migration ${m.id} left ${broken.length} broken links. It was rolled back.`);
      db.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations(id INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)');
      db.raw.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(m.id, m.name, m.checksum, new Date().toISOString());
    });
    log(`Applied ${String(m.id).padStart(3, '0')} ${m.name}`);
  }
  return pending.length;
}

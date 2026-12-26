import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Config } from '../config.ts';
import { Db, dbFile, type Row } from '../db/connection.ts';
import { businessTotals, hasTable } from '../db/migrate.ts';
import { open, seal, sha256, subkey } from './crypto.ts';
import { today } from './dates.ts';
import { copyFiles, filesDir } from './files.ts';
import { getSetting } from './settings.ts';

const MAGIC = Buffer.from('VCHB1\n');
interface Manifest { createdAt: string; sha256: string; totals: Record<string, number> }

function sealBackup(config: Config, manifest: Manifest, database: Buffer) {
  const head = Buffer.from(JSON.stringify(manifest)), size = Buffer.alloc(4);
  size.writeUInt32BE(head.length);
  return Buffer.concat([MAGIC, seal(subkey(config.appKey, 'backup'), gzipSync(Buffer.concat([size, head, database])))]);
}
export function openBackup(appKey: Buffer, file: string): { manifest: Manifest; database: Buffer } {
  const bytes = readFileSync(file);
  if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not a hostel backup file.');
  let plain: Buffer;
  try { plain = gunzipSync(open(subkey(appKey, 'backup'), bytes.subarray(MAGIC.length))); }
  catch { throw new Error('This backup could not be opened. The APP_KEY is different from the one that made it, or the file is damaged.'); }
  const size = plain.readUInt32BE(0);
  const manifest = JSON.parse(plain.subarray(4, 4 + size).toString()) as Manifest, database = plain.subarray(4 + size);
  if (sha256(database) !== manifest.sha256) throw new Error('This backup is damaged: its checksum does not match.');
  return { manifest, database };
}

/** Opens a database copy and proves it is complete before anyone relies on it. */
function checkDatabase(file: string, expected: Record<string, number>) {
  const copy = new Db(file, { readOnly: true });
  try {
    if (copy.one<Row>('PRAGMA integrity_check')!.integrity_check !== 'ok') throw new Error('The database copy failed its integrity check.');
    const totals = businessTotals(copy);
    if (JSON.stringify(totals) !== JSON.stringify(expected)) throw new Error('The database copy does not have the same totals as the original.');
  } finally { copy.close(); }
}

/** Makes one encrypted, verified backup. The snapshot includes data still in the -wal file. */
export function createBackup(db: Db, config: Config, reason: string) {
  mkdirSync(config.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(config.backupDir, `hostel-${stamp}-${reason}.backup`);
  const temp = resolve(config.dataDir, `snapshot-${process.pid}.tmp`);
  rmSync(temp, { force: true });
  let offsite: 'copied' | 'not set' | 'failed' = 'not set', bytes = 0, error: string | null = null;
  const record = (ok: boolean) => {
    if (hasTable(db, 'backup_runs'))
      db.run('INSERT INTO backup_runs(at,day,reason,file,bytes,ok,offsite,error) VALUES(?,?,?,?,?,?,?,?)',
        new Date().toISOString(), today(), reason, ok ? basename(file) : null, bytes, ok ? 1 : 0, offsite, error);
  };
  try {
    db.raw.prepare('VACUUM INTO ?').run(temp);
    const totals = businessTotals(db), database = readFileSync(temp);
    checkDatabase(temp, totals);
    const sealed = sealBackup(config, { createdAt: new Date().toISOString(), sha256: sha256(database), totals }, database);
    writeFileSync(file + '.part', sealed);
    openBackup(config.appKey, file + '.part');
    renameSync(file + '.part', file);
    bytes = sealed.length;
    // Photos are already encrypted and never change, so they are kept once, beside the backups.
    copyFiles(db, filesDir(config.dataDir), filesDir(config.backupDir));
  } catch (e) {
    rmSync(file + '.part', { force: true });
    error = (e as Error).message;
    record(false);
    throw e;
  } finally {
    rmSync(temp, { force: true });
  }
  if (config.offsiteDir) {
    try {
      if (!existsSync(config.offsiteDir)) throw new Error('The off-server folder was not found.');
      copyFileSync(file, resolve(config.offsiteDir, basename(file)));
      openBackup(config.appKey, resolve(config.offsiteDir, basename(file)));
      copyFiles(db, filesDir(config.dataDir), filesDir(config.offsiteDir));
      offsite = 'copied';
    } catch (e) { offsite = 'failed'; error = (e as Error).message; }
  }
  record(true);
  return { file, bytes, offsite, error };
}

const DAILY = /^hostel-(\d{4}-\d{2}-\d{2})T[\w-]+-daily\.backup$/;
/** Removes old daily backups only. Manual and before-upgrade backups stay until someone deletes them. */
export function pruneBackups(dir: string, keepDays: number) {
  if (!existsSync(dir)) return;
  const daily = readdirSync(dir).filter((f) => DAILY.test(f)).sort();
  const oldest = new Date(Date.now() - keepDays * 86_400_000).toISOString().slice(0, 10);
  // Always keep the seven newest, even if the server was off for a long time.
  for (const f of daily.slice(0, -7)) if (f.match(DAILY)![1]! < oldest) rmSync(resolve(dir, f));
}

export function dailyBackup(db: Db, config: Config) {
  if (db.one("SELECT 1 x FROM backup_runs WHERE day=? AND ok=1 AND reason='daily' AND offsite!='failed'", today())) return null;
  // An off-server folder that is unplugged is retried hourly without making a new file each time.
  const made = db.one<{ file: string }>("SELECT file FROM backup_runs WHERE day=? AND ok=1 AND reason='daily' ORDER BY id DESC", today());
  if (made && config.offsiteDir && existsSync(resolve(config.backupDir, made.file))) {
    if (!existsSync(config.offsiteDir)) return null;
    copyFileSync(resolve(config.backupDir, made.file), resolve(config.offsiteDir, made.file));
    copyFiles(db, filesDir(config.dataDir), filesDir(config.offsiteDir));
    db.run("UPDATE backup_runs SET offsite='copied',error=NULL WHERE file=?", made.file);
    return null;
  }
  const result = createBackup(db, config, 'daily');
  const keep = getSetting(db, 'backup.keep_days');
  pruneBackups(config.backupDir, keep);
  if (result.offsite === 'copied') pruneBackups(config.offsiteDir!, keep);
  return result;
}

/** Writes a backup into an empty folder and proves the totals match. Sessions in the backup are ended. */
export function restoreBackup(appKey: Buffer, backupFile: string, targetDir: string) {
  const target = dbFile(targetDir);
  for (const f of [target, target + '-wal', target + '-shm'])
    if (existsSync(f)) throw new Error(`${dirname(target)} already contains a database. Restore into an empty folder.`);
  const { manifest, database } = openBackup(appKey, backupFile);
  mkdirSync(targetDir, { recursive: true });
  const part = target + '.part';
  try {
    writeFileSync(part, database);
    checkDatabase(part, manifest.totals);
    renameSync(part, target);
  } finally { rmSync(part, { force: true }); }
  const db = new Db(target);
  try {
    db.raw.exec('DELETE FROM sessions');
    return { ...manifest, photos: copyFiles(db, filesDir(dirname(resolve(backupFile))), filesDir(targetDir)) };
  } finally { db.close(); }
}

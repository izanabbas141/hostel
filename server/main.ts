import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { openDb } from './db/connection.ts';
import { pendingMigrations } from './db/migrate.ts';
import { dailyBackup } from './lib/backup.ts';
import { sweepLimits } from './lib/limits.ts';
import { takeLock } from './lib/lock.ts';
import { deleteOldChats } from './modules/assistant.ts';
import { deleteOldDocuments } from './modules/uploads.ts';
import { sweepSessions } from './modules/auth/sessions.ts';

try {
  const config = readConfig(), db = openDb(config.dataDir);
  if (pendingMigrations(db).length)
    throw new Error('The database needs to be set up or upgraded. Run "npm run setup". It makes a backup first.');
  if (!db.one("SELECT 1 x FROM users WHERE role='owner' AND active=1")) throw new Error('There is no owner account yet. Run "npm run setup".');
  const release = takeLock(config.dataDir);
  const app = await buildApp({ db, config });
  await app.listen({ host: config.host, port: config.port });
  console.log(`Hostel server: http://localhost:${config.port}`);

  const backup = () => {
    try {
      const made = dailyBackup(db, config);
      if (made) console.log(`Daily backup saved: ${made.file}${made.offsite === 'not set' ? ' (no off-server copy is set up)' : made.offsite === 'failed' ? ` (off-server copy failed: ${made.error})` : ''}`);
    } catch (e) { console.error('Daily backup failed:', (e as Error).message); }
    try {
      const people = deleteOldDocuments(db, config);
      if (people) console.log(`Deleted old documents of ${people} former residents, as set by the owner.`);
    } catch (e) { console.error('Deleting old documents failed:', (e as Error).message); }
    deleteOldChats(db);
  };
  setTimeout(backup, 5000).unref();
  setInterval(backup, 3_600_000).unref();
  setInterval(() => { sweepSessions(db); sweepLimits(db); }, 60_000).unref();

  let stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; await app.close(); db.close(); release(); process.exit(0); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.on(signal, () => void stop());
} catch (e) {
  console.error(`\nThe hostel server did not start.\n${(e as Error).message}\n`);
  process.exit(1);
}

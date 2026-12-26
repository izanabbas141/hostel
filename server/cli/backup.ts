/** Makes one encrypted backup now. Safe while the server is running. */
import { readConfig } from '../config.ts';
import { openDb } from '../db/connection.ts';
import { createBackup } from '../lib/backup.ts';

try {
  const config = readConfig(), db = openDb(config.dataDir);
  const { file, offsite, error } = createBackup(db, config, 'manual');
  db.close();
  console.log(`Backup made and checked: ${file}`);
  console.log({ copied: `Copied to ${config.offsiteDir}`, 'not set': 'No off-server copy: BACKUP_OFFSITE_DIR is not set.', failed: `The off-server copy failed: ${error}` }[offsite]);
  process.exit(offsite === 'failed' ? 1 : 0);
} catch (e) { console.error(`\nBackup failed: ${(e as Error).message}\n`); process.exit(1); }

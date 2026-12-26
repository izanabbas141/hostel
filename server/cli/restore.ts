/** Usage: npm run restore -- <backup file> <empty folder> */
import { resolve } from 'node:path';
import { loadEnv, parseKey, ROOT } from '../config.ts';
import { restoreBackup } from '../lib/backup.ts';

try {
  const [file, folder] = process.argv.slice(2);
  if (!file || !folder) throw new Error('Usage: npm run restore -- <backup file> <empty folder>');
  loadEnv();
  const target = resolve(ROOT, folder);
  const { createdAt, totals, photos } = restoreBackup(parseKey(process.env.APP_KEY), resolve(ROOT, file), target);
  console.log(`Restored the backup from ${createdAt} into ${target}\nChecked totals: ${JSON.stringify(totals)}`);
  if (photos.copied) console.log(`Bill photos restored: ${photos.copied}`);
  if (photos.missing) console.log(`WARNING: ${photos.missing} bill photos were not found in the "files" folder beside the backup. Copy that folder there and restore again.`);
  console.log('To use it: stop the server, rename the old data folder to keep it, and rename this folder to "data".');
} catch (e) { console.error(`\nRestore failed: ${(e as Error).message}\n`); process.exit(1); }

import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const file = (dataDir: string) => resolve(dataDir, 'server.lock');
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};
/** True when another process is using this data folder. A crashed server's lock goes stale after 30 seconds. */
export function isLocked(dataDir: string) {
  try {
    const pid = Number(readFileSync(file(dataDir), 'utf8'));
    return pid !== process.pid && alive(pid) && Date.now() - statSync(file(dataDir)).mtimeMs < 30_000;
  } catch { return false; }
}
export function requireUnlocked(dataDir: string) {
  if (isLocked(dataDir)) throw new Error('The hostel server is running on this data folder. Stop it first (Ctrl+C in its terminal).');
}
export function takeLock(dataDir: string) {
  requireUnlocked(dataDir);
  writeFileSync(file(dataDir), String(process.pid));
  const timer = setInterval(() => { try { utimesSync(file(dataDir), new Date(), new Date()); } catch { /* the folder is gone */ } }, 10_000);
  timer.unref();
  return () => { clearInterval(timer); rmSync(file(dataDir), { force: true }); };
}

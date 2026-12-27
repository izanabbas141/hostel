import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const dirRoot = resolve(import.meta.dirname, '..');
export const ROOT = existsSync(resolve(dirRoot, 'package.json')) ? dirRoot : process.cwd();

export interface Config {
  dataDir: string;
  backupDir: string;
  offsiteDir: string | null;
  distDir: string;
  host: string;
  port: number;
  appKey: Buffer;
  secureCookies: boolean;
  publicOrigin: string | null;
  trustProxy: string[] | false;
}

export const envFile = () => resolve(process.env.HOSTEL_ENV_FILE || resolve(ROOT, '.env'));

/** Values already set in the environment win over the .env file. */
export function loadEnv() {
  const file = envFile();
  if (existsSync(file)) process.loadEnvFile(file);
}

export function parseKey(value: string | undefined): Buffer {
  const key = Buffer.from(value ?? '', 'base64');
  if (key.length !== 32)
    throw new Error('APP_KEY is missing or invalid. Run "npm run setup" to create one, or copy your saved key into .env.');
  return key;
}

export function readConfig(): Config {
  loadEnv();
  const env = process.env;
  const dataDir = env.DATA_DIR ? resolve(ROOT, env.DATA_DIR) : env.VERCEL ? '/tmp/hostel-data' : resolve(ROOT, 'data');
  const publicOrigin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : null;
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a number from 1 to 65535.');
  return {
    dataDir,
    backupDir: resolve(ROOT, env.BACKUP_DIR || resolve(dataDir, 'backups')),
    offsiteDir: env.BACKUP_OFFSITE_DIR ? resolve(ROOT, env.BACKUP_OFFSITE_DIR) : null,
    distDir: resolve(ROOT, 'dist'),
    host: env.HOST || '127.0.0.1',
    port,
    appKey: parseKey(env.APP_KEY),
    secureCookies: env.COOKIE_SECURE === 'true' || Boolean(publicOrigin?.startsWith('https:')) || Boolean(env.VERCEL),
    publicOrigin,
    trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((x) => x.trim()).filter(Boolean) : env.VERCEL ? ['loopback', 'linklocal', 'uniquelocal'] : false,
  };
}

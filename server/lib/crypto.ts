import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual,
} from 'node:crypto';

export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('hex');

/** One stored key, separate working keys for each purpose. */
export const subkey = (appKey: Buffer, purpose: string) =>
  Buffer.from(hkdfSync('sha256', appKey, 'vip-cheema-hostel', purpose, 32));

export const sameText = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};
export const hmac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest('hex');

export function seal(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}
export function open(key: Buffer, sealed: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}

// Passwords. New hashes record their cost, so it can be raised later.
const COST = { N: 32768, r: 8, p: 3 };
const derive = (password: string, salt: string, cost: { N: number; r: number; p: number }) =>
  new Promise<Buffer>((ok, no) =>
    scrypt(password, salt, 64, { ...cost, maxmem: 128 * cost.N * cost.r * 2 }, (e, key) => (e ? no(e) : ok(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt}$${(await derive(password, salt, COST)).toString('hex')}`;
}
const DUMMY = `scrypt$${COST.N}$${COST.r}$${COST.p}$${'0'.repeat(32)}$${'0'.repeat(128)}`;

/** Checks a password. An unknown user costs the same time as a known one. */
export async function verifyPassword(password: string, stored: string | undefined) {
  const value = stored ?? DUMMY, parts = value.split('$');
  let salt: string, key: string, cost: { N: number; r: number; p: number };
  if (parts[0] === 'scrypt') {
    cost = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) };
    salt = parts[4]!; key = parts[5]!;
  } else {
    // Version 1 of this app stored "salt:hash" with Node's default cost.
    [salt, key] = value.split(':') as [string, string];
    cost = { N: 16384, r: 8, p: 1 };
  }
  const ok = timingSafeEqual(await derive(password, salt, cost), Buffer.from(key, 'hex'));
  return { ok: ok && stored !== undefined, outdated: !value.startsWith(`scrypt$${COST.N}$${COST.r}$${COST.p}$`) };
}

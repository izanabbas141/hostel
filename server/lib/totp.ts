import { createHmac, randomBytes } from 'node:crypto';
import { sameText } from './crypto.ts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes: Buffer) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? []).map((x) => ALPHABET[parseInt(x.padEnd(5, '0'), 2)]).join('');
}
export function fromBase32(text: string) {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}
export const newTotpSecret = () => base32(randomBytes(20));

/** RFC 6238: SHA-1, 30 seconds, 6 digits, which every authenticator app supports. */
export function totpAt(secret: string, step: number, digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac[19]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}
export const totpStep = (now = Date.now()) => Math.floor(now / 30000);

/** Returns the matching time step, or null. A step at or before `lastStep` was already used and is refused. */
export function checkTotp(secret: string, code: string, lastStep: number, now = Date.now()) {
  for (const step of [totpStep(now), totpStep(now) - 1, totpStep(now) + 1])
    if (step > lastStep && sameText(totpAt(secret, step), code)) return step;
  return null;
}
export const totpUri = (secret: string, issuer: string, account: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;

export const newRecoveryCodes = () =>
  Array.from({ length: 10 }, () => base32(randomBytes(10)).toLowerCase().replace(/(.{4})(?=.)/g, '$1-'));
export const tidyRecoveryCode = (code: string) => code.toLowerCase().replace(/[^a-z2-7]/g, '');

import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { hashPassword, open, seal, verifyPassword } from '../lib/crypto.ts';
import { isDate, today } from '../lib/dates.ts';
import { rupees } from '../lib/input.ts';
import { passwordProblem } from '../lib/passwords.ts';
import { base32, checkTotp, fromBase32, newRecoveryCodes, tidyRecoveryCode, totpAt, totpStep } from '../lib/totp.ts';
import { fillBrand } from '../../shared/brand.ts';

test('authenticator codes match the RFC 6238 examples', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  for (const [seconds, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [20000000000, '65353130']] as const)
    assert.equal(totpAt(secret, Math.floor(seconds / 30), 8), code);
});
test('an authenticator code works once, and only near its own time', () => {
  const secret = base32(randomBytes(20)), now = Date.now(), code = totpAt(secret, totpStep(now)), step = checkTotp(secret, code, 0, now);
  assert.equal(step, totpStep(now));
  assert.equal(checkTotp(secret, code, step!, now), null);
  assert.equal(checkTotp(secret, code, 0, now + 5 * 60_000), null);
});
test('base32 and recovery codes survive a round trip', () => {
  const bytes = randomBytes(20);
  assert.deepEqual(fromBase32(base32(bytes)), bytes);
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0]!, /^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/);
  assert.equal(tidyRecoveryCode(` ${codes[0]!.toUpperCase()} `), codes[0]!.replaceAll('-', ''));
});
test('passwords: new hashes, version 1 hashes and unknown users', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.deepEqual(await verifyPassword('correct horse battery', hash), { ok: true, outdated: false });
  assert.equal((await verifyPassword('correct horse batterz', hash)).ok, false);
  const old = 'abcd1234:' + scryptSync('from version one', 'abcd1234', 64).toString('hex');
  assert.deepEqual(await verifyPassword('from version one', old), { ok: true, outdated: true });
  assert.equal((await verifyPassword('anything at all', undefined)).ok, false);
});
test('easy passwords are refused and unusual ones are accepted', () => {
  for (const bad of ['short', 'password1234', 'P@ssw0rd!2026', 'admin1234567', '123456789012', '111111111111', 'aaaaaaaaaaaa', 'qwertyuiop12', 'CheemaHostel2026', 'saad.k-12345678', 'iloveyou!!!!'])
    assert.ok(passwordProblem(bad, 'saad.k'), bad);
  for (const good of ['copper-lantern-river-42', 'Mera naya ghar 7 Marla', 'xK9#vQ2$mL7p', 'Test-only-password-123!', 'میرا پاسورڈ بہت لمبا ہے'])
    assert.equal(passwordProblem(good, 'saad.k'), null, good);
});
test('rupees become whole paisa exactly', () => {
  const p = (v: unknown) => z.safeParse(rupees, v);
  for (const [input, paisa] of [['18000', 1800000], [18000, 1800000], ['0.29', 29], ['1.1', 110], [' 27000.50 ', 2700050], ['10000000', 1000000000]] as const)
    assert.equal(p(input).data, paisa);
  for (const bad of ['', '-1', '1.005', '1e5', 'NaN', '10000000.01', null, '18,000', true]) assert.equal(p(bad).success, false, String(bad));
});
test('dates use Pakistan time and must exist', () => {
  assert.equal(today(new Date('2026-12-31T18:59:00Z')), '2026-12-31');
  assert.equal(today(new Date('2026-12-31T19:00:00Z')), '2027-01-01');
  assert.ok(isDate('2028-02-29'));
  for (const bad of ['2026-02-29', '2026-13-01', '01-01-2026', '2026-1-1']) assert.equal(isDate(bad), false, bad);
});
test('sealed data cannot be read with another key or after a change', () => {
  const key = randomBytes(32), sealed = seal(key, Buffer.from('private'));
  assert.equal(open(key, sealed).toString(), 'private');
  assert.throws(() => open(randomBytes(32), sealed));
  sealed[sealed.length - 1]! ^= 1;
  assert.throws(() => open(key, sealed));
});
test('the name is escaped when it is put into the page', () => {
  assert.equal(fillBrand('<title>%BRAND_NAME%</title>', { name: 'A & "B" <script>$&', shortName: '' }), '<title>A &#38; &#34;B&#34; &#60;script&#62;$&#38;</title>');
});

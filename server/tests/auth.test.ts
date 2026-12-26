import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { totpAt, totpStep } from '../lib/totp.ts';
import { addUser, Client, GOOD_PASSWORD, harness, type Harness } from './helpers.ts';

let h: Harness;
before(async () => { h = await harness(); });
after(() => h.close());
const session = (c: Client) => h.db.one('SELECT s.*,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.csrf=?', c.csrf);

test('an owner must set up an authenticator before the dashboard opens, then use it to sign in', async () => {
  const id = await addUser(h.db, 'Owner.One', 'owner'), c = await h.visitor();
  assert.equal((await c.call('/login', 'POST', { username: 'owner.one', password: GOOD_PASSWORD })).stage, 'enrol');
  await c.call('/units', 'GET', undefined, 403);
  const first = c.cookies.get('session');

  const { secret, uri } = await c.call('/account/authenticator/start', 'POST', {});
  assert.match(uri, /^otpauth:\/\/totp\/VIP%20Cheema%20Brand:Owner\.One\?secret=/);
  await c.call('/account/authenticator/confirm', 'POST', { code: '000000' }, 400);
  const code = totpAt(secret, totpStep());
  const done = await c.call('/account/authenticator/confirm', 'POST', { code });
  assert.equal(done.stage, 'full');
  assert.equal(done.recoveryCodes.length, 10);
  assert.notEqual(c.cookies.get('session'), first, 'a new session is created');
  assert.equal(session(c)!.user_id, id, 'the session belongs to a person');
  await c.call('/units');
  assert.ok(!h.db.one('SELECT totp_secret s FROM users WHERE id=?', id)!.s.includes(secret), 'the secret is encrypted');

  const again = await h.visitor();
  assert.equal((await again.call('/login', 'POST', { username: 'Owner.One', password: GOOD_PASSWORD })).stage, 'code');
  await again.call('/units', 'GET', undefined, 403);
  await again.call('/account/password', 'POST', { current: GOOD_PASSWORD, password: 'other-copper-river-9' }, 403);
  await again.call('/login/code', 'POST', { code }, 400); // already used
  await again.call('/login/code', 'POST', { code: done.recoveryCodes[0].toUpperCase() });
  await again.call('/units');
  const third = await h.visitor();
  await third.call('/login', 'POST', { username: 'Owner.One', password: GOOD_PASSWORD });
  await third.call('/login/code', 'POST', { code: done.recoveryCodes[0] }, 400); // each code works once
  await third.call('/login/code', 'POST', { code: totpAt(secret, totpStep() + 1) });
  await third.call('/account/authenticator/remove', 'POST', { password: GOOD_PASSWORD }, 403);
});

test('a temporary or weak password must be replaced, and a change ends other sessions', async () => {
  const owner = await h.as('owner');
  const { id } = await owner.call('/users', 'POST', { username: 'warden.a', role: 'warden', password: GOOD_PASSWORD }, 201);
  const a = await h.visitor(), b = await h.visitor();
  for (const c of [a, b]) assert.equal((await c.call('/login', 'POST', { username: 'warden.a', password: GOOD_PASSWORD })).stage, 'password');
  await a.call('/units', 'GET', undefined, 403);
  await a.call('/account/password', 'POST', { current: 'wrong-password-here', password: 'brisk-violet-kettle-7' }, 400);
  await a.call('/account/password', 'POST', { current: GOOD_PASSWORD, password: 'password123456' }, 400);
  assert.equal((await a.call('/account/password', 'POST', { current: GOOD_PASSWORD, password: 'brisk-violet-kettle-7' })).stage, 'full');
  await a.call('/units');
  await b.call('/units', 'GET', undefined, 401);

  await owner.call(`/users/${id}`, 'PUT', { display_name: 'A', role: 'manager', active: true });
  await a.call('/units', 'GET', undefined, 401); // role change signs out
  await a.call('/session');
  await a.call('/login', 'POST', { username: 'warden.a', password: 'brisk-violet-kettle-7' });
  await owner.call(`/users/${id}`, 'PUT', { display_name: 'A', role: 'manager', active: false });
  await a.call('/units', 'GET', undefined, 401);
  await a.call('/session');
  await a.call('/login', 'POST', { username: 'warden.a', password: 'brisk-violet-kettle-7' }, 401); // turned off

  await addUser(h.db, 'weak', 'warden', 'password123456');
  const w = await h.visitor();
  assert.equal((await w.call('/login', 'POST', { username: 'weak', password: 'password123456' })).stage, 'password');
});

test('owners cannot lock themselves out, and one person signing out does not affect another', async () => {
  const owner = await h.as('owner', { username: 'self' }), other = await h.as('manager');
  const { id } = h.db.one("SELECT id FROM users WHERE username='self'")!;
  await owner.call(`/users/${id}`, 'PUT', { display_name: '', role: 'manager', active: true }, 400);
  await owner.call(`/users/${id}`, 'PUT', { display_name: '', role: 'owner', active: false }, 400);
  await owner.call('/logout', 'POST', {});
  await owner.call('/units', 'GET', undefined, 401);
  await other.call('/units');
});

test('idle and expired sessions end', async () => {
  const idle = await h.as('manager'), old = await h.as('manager');
  h.db.run('UPDATE sessions SET last_seen_at=? WHERE csrf=?', Date.now() - 31 * 60_000, idle.csrf);
  h.db.run('UPDATE sessions SET expires_at=? WHERE csrf=?', Date.now() - 1, old.csrf);
  await idle.call('/units', 'GET', undefined, 401);
  await old.call('/units', 'GET', undefined, 401);
});

test('writes need the same origin and a CSRF token, including public forms', async () => {
  const c = await h.as('manager'), body = { name: 'R', phone: '0' };
  await c.call('/students', 'POST', body, 403, { Origin: 'https://untrusted.example' });
  await c.call('/students', 'POST', body, 403, { Origin: 'null' });
  const none = await fetch(h.base + '/api/students', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': c.csrf, Cookie: `session=${c.cookies.get('session')}` }, body: JSON.stringify(body) });
  assert.equal(none.status, 403, 'a missing Origin is refused');
  await c.call('/students', 'POST', body, 403, { 'X-CSRF-Token': '' });
  await c.call('/students', 'POST', body, 403, { 'X-CSRF-Token': 'a'.repeat(64) });
  await c.call('/students', 'POST', body, 201);
  await new Client(h.base).call('/inquiries', 'POST', body, 403);
  await (await h.visitor()).call('/inquiries', 'POST', body, 201);
});

test('sign-in attempts are limited by account and by address', async () => {
  await addUser(h.db, 'target', 'warden');
  h.db.run('DELETE FROM rate_limits');
  const c = await h.visitor();
  for (let i = 0; i < 10; i++) await c.call('/login', 'POST', { username: 'target', password: 'nope' }, 401);
  await c.call('/login', 'POST', { username: 'TARGET', password: GOOD_PASSWORD }, 429);
  for (let i = 0; i < 19; i++) await c.call('/login', 'POST', { username: `guess${i}`, password: 'nope' }, 401);
  await c.call('/login', 'POST', { username: 'someone', password: 'nope' }, 429);
  assert.ok(h.db.one("SELECT 1 x FROM audit_log WHERE action='sign_in_failed' AND username='target'"));
  h.db.run('DELETE FROM rate_limits');
});

test('forwarded addresses are ignored unless the proxy is trusted', async () => {
  const seen = async (x: Harness) => {
    const c = await x.visitor();
    c.extra = { 'X-Forwarded-For': '203.0.113.9' };
    await c.call('/inquiries', 'POST', { name: 'V', phone: '0' }, 201);
    return x.db.all('SELECT key FROM rate_limits').map((r) => r.key);
  };
  assert.deepEqual(await seen(h), ['inquiry:127.0.0.1']);
  const proxied = await harness({ trustProxy: ['127.0.0.1'] });
  try { assert.deepEqual(await seen(proxied), ['inquiry:203.0.113.9']); } finally { await proxied.close(); }
});

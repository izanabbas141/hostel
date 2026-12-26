import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../config.ts';
import { harness, type Harness } from './helpers.ts';

let h: Harness;
before(async () => { h = await harness(); });
after(() => h.close());

test('lists are paged, searched and sorted by allowed names only', async () => {
  const c = await h.as('owner');
  h.db.tx(() => { for (let i = 1; i <= 60; i++) h.db.run('INSERT INTO students(name,phone) VALUES(?,?)', `Person ${String(i).padStart(2, '0')}`, `03${i}`); });
  h.db.run("INSERT INTO students(name,phone) VALUES('100% _real_','1')");
  const p = await c.call('/students?page=2&pageSize=25');
  assert.deepEqual([p.total, p.items.length, p.page], [61, 25, 2]);
  assert.equal((await c.call('/students?q=Person%2007')).total, 1);
  assert.equal((await c.call('/students?q=%25')).total, 1, 'a percent sign is a character, not a wildcard');
  assert.equal((await c.call('/students?sort=name&dir=desc')).items[0].name, 'Person 60');
  for (const bad of ['sort=password', 'sort=constructor', 'sort=name;DROP', 'pageSize=5000', 'page=0', 'dir=up']) await c.call(`/students?${bad}`, 'GET', undefined, 400);
});

test('two people booking the last bed at the same moment: only one succeeds', async () => {
  const a = await h.as('owner'), b = await h.as('manager');
  const unit = await a.call('/units', 'POST', { name: 'Last bed', type: 'Hostel', capacity: 1, rent: 1 }, 201);
  const [s1, s2] = h.db.all('SELECT id FROM students LIMIT 2') as { id: number }[];
  const book = (c: typeof a, id: number) => c.raw('/api/bookings', 'POST', { student_id: id, unit_id: unit.id, start: '2027-01-01', end: '2027-02-01', status: 'Confirmed' }).then((r) => r.status);
  assert.deepEqual((await Promise.all([book(a, s1!.id), book(b, s2!.id)])).sort(), [201, 400]);
});

test('malformed requests get a clear 4xx answer, never a 500', async () => {
  const c = await h.as('owner');
  for (const [body, status] of [['null', 400], ['[]', 400], ['{bad', 400], [JSON.stringify({ name: 'x'.repeat(30_000) }), 413]] as const)
    assert.equal((await c.raw('/api/students', 'POST', body)).status, status, body.slice(0, 10));
  assert.equal((await c.raw('/api/students', 'POST', 'a=1', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await c.raw('/%E0%A4%A')).status, 400);
  assert.equal((await c.raw('/api/unknown')).status, 404);
  assert.equal((await c.raw('/missing.js')).status, 404);
  assert.equal((await c.raw('/..%2f..%2fpackage.json')).status >= 400, true);
  await c.call('/units/1%20OR%201=1', 'GET', undefined, 404);
});

test('security headers are sent, and HSTS only over HTTPS', async () => {
  const c = await h.visitor(), page = await c.raw('/'), api = await c.raw('/api/site');
  for (const r of [page, api]) {
    assert.match(r.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.ok(r.headers.get('referrer-policy') && r.headers.get('permissions-policy'));
    assert.equal(r.headers.get('strict-transport-security'), null);
  }
  assert.doesNotMatch(page.headers.get('content-security-policy')!, /unsafe/);
  assert.equal(api.headers.get('cache-control'), 'no-store');
  const secure = await harness({ publicOrigin: 'https://hostel.test', secureCookies: true });
  try {
    const r = await fetch(secure.base + '/api/session');
    assert.match(r.headers.get('strict-transport-security')!, /max-age=31536000/);
    assert.match(r.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Strict/);
  } finally { await secure.close(); }
});

test('settings: the name changes in one place, and unset contact details stay unset', { skip: !existsSync(resolve(ROOT, 'dist/index.html')) && 'run npm run build first' }, async () => {
  const c = await h.as('owner'), site = await c.call('/site');
  assert.equal(site['brand.name'], 'VIP Cheema Brand Boys Hostels and Flats');
  assert.equal(site['contact.phone'], null);
  assert.ok(!('security.idle_minutes' in site));
  assert.match(await (await c.raw('/')).text(), /<title>VIP Cheema Brand Boys Hostels and Flats/);
  await c.call('/settings', 'PUT', { 'brand.name': 'New Name', 'contact.phone': '+92 300 0000000' });
  assert.match(await (await c.raw('/admin')).text(), /<title>New Name/);
  assert.ok((await c.call('/settings', 'PUT', { 'contact.maps_url': 'javascript:alert(1)' }, 400)).fields['contact.maps_url']);
  await c.call('/settings', 'PUT', { 'brand.name': '' }, 400);
  await c.call('/settings', 'PUT', { 'contact.phone': '' });
  assert.equal((await c.call('/site'))['contact.phone'], null);
  const script = readdirSync(resolve(ROOT, 'dist/assets')).find((f) => f.endsWith('.js'))!, asset = await fetch(`${h.base}/assets/${script}`, { headers: { 'Accept-Encoding': 'br' } });
  assert.match(asset.headers.get('cache-control')!, /max-age=31536000, immutable/);
});

test('the old name is gone from the project', () => {
  const files = ['index.html', 'README.md', ...['src', 'server', 'shared'].flatMap((d) => (readdirSync(resolve(ROOT, d), { recursive: true }) as string[]).map((f) => `${d}/${f}`))]
    .filter((f) => /\.(tsx?|css|html|md|sql|mjs)$/.test(f) && !f.includes('http.test'));
  assert.ok(files.length > 30);
  for (const f of files) assert.doesNotMatch(readFileSync(resolve(ROOT, f), 'utf8'), /Cheema Boys Hostels? (&|and)/i, f);
});

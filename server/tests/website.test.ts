import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { ROOT } from '../config.ts';
import { openDb } from '../db/connection.ts';
import { businessTotals, loadMigrations, migrate } from '../db/migrate.ts';
import { createBackup } from '../lib/backup.ts';
import { addDays, today } from '../lib/dates.ts';
import { tempDir, harness, type Client, type Harness } from './helpers.ts';

let h: Harness, owner: Client, visitor: Client;
const T = today(), noBuild = !existsSync(resolve(ROOT, 'dist/app.html')) && 'run npm run build first';
before(async () => { h = await harness(); owner = await h.as('owner'); visitor = await h.visitor(); });
after(() => h.close());
const photo = (c: Client, body: Buffer, caption = 'Demo room') => fetch(`${h.base}/api/website/photos?caption=${encodeURIComponent(caption)}`, { method: 'POST', body: new Uint8Array(body), headers: { Origin: h.base, 'Content-Type': 'image/jpeg', 'X-CSRF-Token': c.csrf, Cookie: `session=${c.cookies.get('session')}` } });

test('migration 011 keeps every record and publishes nothing by itself', () => {
  const dir = tempDir(), db = openDb(dir), list = loadMigrations();
  migrate(db, list.slice(0, 10));
  db.run("INSERT INTO units(name,type,capacity,rent) VALUES('A','Hostel',2,100)");
  const was = db.all('SELECT * FROM units'), totals = businessTotals(db);
  migrate(db);
  assert.deepEqual(db.all('SELECT * FROM units ORDER BY id').map((u) => ({ ...u })), was.map((u) => ({ ...u, type_id: null })));
  assert.partialDeepStrictEqual(businessTotals(db), totals);
  assert.deepEqual([db.one('SELECT count(*) n FROM site_types WHERE published=1')!.n, db.one('SELECT count(*) n FROM site_items WHERE published=1')!.n], [0, 0]);
  db.close(); rmSync(dir, { recursive: true });
});

test('visitors see only what the owner has published, and never a hidden price', async () => {
  let site = await visitor.call('/site');
  assert.deepEqual([site.types, site.items, site.photos, site['contact.phone']], [[], [], [], null]);
  assert.deepEqual(site.free, { hostel: null, flat: null });
  const { types } = await owner.call('/website'), single = types.find((x: any) => x.name === 'Single Room'), body = { kind: 'Hostel', name: 'Single Room', features: 'Bed\n\n Table ', price: 4321.5 };
  await owner.call(`/website/types/${single.id}`, 'PUT', { ...body, show_price: false, published: true });
  site = await visitor.call('/site');
  assert.deepEqual([site.types.length, site.types[0].price, site.types[0].features], [1, null, ['Bed', 'Table']]);
  assert.doesNotMatch(JSON.stringify(site), /4321|432150/);
  await owner.call(`/website/types/${single.id}`, 'PUT', { ...body, show_price: true, published: true });
  assert.equal((await visitor.call('/site')).types[0].price, 432150);
  assert.ok((await owner.call('/website/types', 'POST', { kind: 'Flat', name: 'X', show_price: true, published: true }, 400)).fields.price);
  await owner.call('/website/items', 'POST', { kind: 'rule', title: 'Demo rule', published: true }, 201);
  assert.ok((await owner.call('/website/items', 'POST', { kind: 'faq', title: 'Demo question', published: true }, 400)).fields.body);
  const draft = await owner.call('/website/items', 'POST', { kind: 'faq', title: 'Draft question', published: false }, 201);
  assert.deepEqual((await visitor.call('/site')).items.map((x: any) => x.title), ['Demo rule']);
  await owner.call(`/website/items/${draft.id}`, 'DELETE');
  await (await h.as('manager')).call('/website', 'GET', undefined, 403);
});

test('free places are counted from the real bookings', async () => {
  const [single] = (await owner.call('/website')).types.filter((x: any) => x.name === 'Single Room');
  const unit = (over: object) => owner.call('/units', 'POST', { type: 'Hostel', capacity: 2, rent: 100, ...over }, 201);
  const a = await unit({ name: 'W1', type_id: single.id }); await unit({ name: 'W2', capacity: 3 }); await unit({ name: 'W3', capacity: 9, maintenance: true, type_id: single.id }); await unit({ name: 'F1', type: 'Flat', capacity: 1 });
  const s = await owner.call('/students', 'POST', { name: 'Web Guest', phone: '0300 7654321' }, 201);
  await owner.call('/bookings', 'POST', { student_id: s.id, unit_id: a.id, start: T, end: addDays(T, 10), status: 'Confirmed' }, 201);
  const site = await visitor.call('/site');
  assert.deepEqual([site.free, site.types[0].free], [{ hostel: 4, flat: 1 }, 1]);
  assert.doesNotMatch(JSON.stringify(site), /Web Guest|W1/);
  await owner.call('/settings', 'PUT', { 'site.show_availability': false });
  const hidden = await visitor.call('/site');
  assert.deepEqual([hidden.free, hidden.types[0].free], [null, null]);
  await owner.call('/settings', 'PUT', { 'site.show_availability': true });
  await owner.call(`/website/types/${(await owner.call('/website/types', 'POST', { kind: 'Hostel', name: 'Gone' }, 201)).id}`, 'DELETE');
});

test('website photos are re-encoded in small sizes, cached, backed up and really deleted', async () => {
  const jpeg = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#357' } }).withExif({ IFD0: { Artist: 'HIDDEN-NAME' } }).jpeg().toBuffer();
  assert.equal((await photo(await h.as('manager'), jpeg)).status, 403);
  assert.equal((await photo(owner, Buffer.from('<svg/>'))).status, 400);
  assert.equal((await photo(owner, await sharp({ create: { width: 200, height: 200, channels: 3, background: '#357' } }).jpeg().toBuffer())).status, 400);
  const made: any = await (await photo(owner, jpeg)).json(), [p] = (await visitor.call('/site')).photos;
  assert.deepEqual([p.id, p.widths, p.width, p.height], [made.id, [480, 960, 1600], 1600, 800]);
  for (const [file, format] of [['480.avif', 'heif'], ['960.webp', 'webp']] as const) {
    const r = await visitor.raw(`/api/photos/${p.id}/${file}`), image = Buffer.from(await r.arrayBuffer()), meta = await sharp(image).metadata();
    assert.deepEqual([r.status, meta.format, meta.width, meta.exif, r.headers.get('cache-control')], [200, format, Number(file.slice(0, 3)), undefined, 'public, max-age=31536000, immutable']);
  }
  for (const bad of ['481.avif', '480.png', '..%2f480.avif']) assert.equal((await visitor.raw(`/api/photos/${p.id}/${bad}`)).status, 404);
  await owner.call(`/website/photos/${p.id}`, 'PUT', { caption: 'Main <b>', hero: true });
  createBackup(h.db, h.config, 'manual');
  const saved = resolve(h.config.backupDir, 'files');
  assert.equal(readdirSync(saved).length, 6);
  if (!noBuild) assert.match(await (await visitor.raw('/')).text(), new RegExp(`rel="preload" as="image" type="image/avif"[^>]+/api/photos/${p.id}/480.avif 480w`));
  await owner.call(`/website/photos/${p.id}`, 'DELETE');
  assert.equal(readdirSync(saved).length + readdirSync(resolve(h.config.dataDir, 'files')).length, 0);
  assert.equal((await visitor.raw(`/api/photos/${p.id}/480.avif`)).status, 404);
});

test('the content is written into the page safely, and only into the public page', { skip: noBuild }, async () => {
  await owner.call('/settings', 'PUT', { 'site.about': '</script><script>alert(1)</script> $& text' });
  const page = await (await visitor.raw('/')).text(), written = page.match(/id="site">(.*?)<\/script>/s)![1]!;
  assert.doesNotMatch(page, /<script>alert/);
  assert.equal(JSON.parse(written)['site.about'], '</script><script>alert(1)</script> $& text');
  await owner.call('/settings', 'PUT', { 'site.about': '' });
  for (const path of ['/admin', '/admin/residents', '/portal']) { const r = await visitor.raw(path); assert.equal(r.status, 200); assert.doesNotMatch(await r.text(), /%SITE%|id="site"|%BRAND/); }
  for (const bad of ['https://evil.example/maps/embed?x', 'https://www.google.com/maps/embed?"onload', 'javascript:1']) await owner.call('/settings', 'PUT', { 'site.map_embed': bad }, 400);
});

test('a visitor downloads under 100 KB of script, and none of the dashboard', { skip: noBuild }, () => {
  const dist = resolve(ROOT, 'dist'), seen = new Set<string>(), add = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of readFileSync(resolve(dist, 'assets', f), 'utf8').matchAll(/(?:from|import)\s*"\.\/([\w.-]+\.js)"/g)) add(m[1]!);
  };
  for (const m of readFileSync(resolve(dist, 'index.html'), 'utf8').matchAll(/\/assets\/([\w.-]+\.js)/g)) add(m[1]!);
  const code = [...seen].map((f) => readFileSync(resolve(dist, 'assets', f)));
  const size = code.reduce((n, b) => n + gzipSync(b).length, 0);
  assert.ok(seen.size > 0 && size < 100_000, `${size} bytes`);
  assert.ok(!code.some((b) => b.includes('Month-close') || b.includes('Audit log')));
});

test('a visit request needs a real day that is not in the past', async () => {
  await visitor.call('/inquiries', 'POST', { name: 'A', phone: '0300 0000000', visit: addDays(T, -1) }, 400);
  await visitor.call('/inquiries', 'POST', { name: 'A', phone: '0300 0000000', visit: 'soon' }, 400);
  await visitor.call('/inquiries', 'POST', { name: 'Visit Person', phone: '0300 0000000', visit: T }, 201);
  assert.equal((await owner.call('/inquiries?q=Visit%20Person')).items[0].details.visit, T);
});

test('quick search finds records, and each role finds only its own kinds', async () => {
  const s = h.db.one("SELECT id FROM students WHERE name='Web Guest'")!.id;
  await owner.call('/payments', 'POST', { student_id: s, amount: 700, date: T, method: 'JazzCash', reference: 'TX-998877', request_key: 'search-test-key-0001' }, 201);
  const no = h.db.one('SELECT max(receipt_no) n FROM payments')!.n, find = async (c: Client, q: string) => (await c.call(`/search?q=${encodeURIComponent(q)}`)).items.map((x: any) => `${x.kind}:${x.title}`);
  assert.deepEqual(await find(owner, 'web g'), ['Resident:Web Guest']);
  assert.deepEqual(await find(owner, '03007654'), ['Resident:Web Guest'], 'spaces in the phone number do not matter');
  assert.deepEqual(await find(owner, 'w1'), ['Room:W1']);
  assert.deepEqual(await find(owner, `R-${String(no).padStart(6, '0')}`), ['Receipt:Web Guest']);
  assert.deepEqual(await find(owner, '998877'), ['Receipt:Web Guest']);
  assert.deepEqual(await find(owner, '%'), []);
  assert.deepEqual(await find(owner, ''), []);
  const warden = await h.as('warden');
  assert.deepEqual([await find(warden, '998877'), await find(warden, 'web g')], [[], ['Resident:Web Guest']]);
  await (await h.as('resident')).call('/search?q=web', 'GET', undefined, 403);
});

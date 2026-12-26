import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { businessTotals, loadMigrations, migrate } from '../db/migrate.ts';
import { openDb } from '../db/connection.ts';
import { addDays, lastDay, previousMonth, today } from '../lib/dates.ts';
import { figures } from '../modules/money/core.ts';
import { deleteOldDocuments } from '../modules/uploads.ts';
import { harness, tempDir, type Client, type Harness } from './helpers.ts';

let n = 0, h: Harness, owner: Client, manager: Client, accountant: Client, warden: Client, photo: Buffer;
const key = () => `ops-key-${String(++n).padStart(10, '0')}`, T = today(), day = (d: number) => addDays(T, d);
before(async () => {
  h = await harness();
  [owner, manager, accountant, warden] = await Promise.all([h.as('owner'), h.as('manager'), h.as('accountant'), h.as('warden')]);
  photo = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#357' } }).jpeg().toBuffer();
});
after(() => h.close());

const unit = async (name: string, capacity: number, over = {}) => (await owner.call('/units', 'POST', { name, type: 'Hostel', capacity, rent: 100, ...over }, 201)).id as number;
const person = async (name: string) => (await owner.call('/students', 'POST', { name, phone: '0300' }, 201)).id as number;
const book = (student_id: number, unit_id: number, over = {}, status = 201, c = owner) => c.call('/bookings', 'POST', { student_id, unit_id, start: day(-30), end: day(60), status: 'Confirmed', ...over }, status);
const bedOf = (id: number) => h.db.one('SELECT d.number n FROM bookings b JOIN beds d ON d.id=b.bed_id WHERE b.id=?', id)?.n ?? null;
/** A signed-in resident with a bed. */
async function resident(name: string, over = {}) {
  const c = await h.as('resident'), id = h.db.one('SELECT student_id s FROM users ORDER BY id DESC LIMIT 1')!.s as number, u = await unit(`Room of ${name}`, 1, over);
  await owner.call(`/students/${id}`, 'PUT', { name, phone: '0300' });
  const b = await book(id, u);
  return { c, id, unit: u, booking: b.id as number };
}
const send = (c: Client, path: string, body: Buffer = photo, method = 'POST') => fetch(`${h.base}/api${path}`, { method, body: new Uint8Array(body), headers: { Origin: h.base, 'Content-Type': 'image/jpeg', 'X-CSRF-Token': c.csrf, Cookie: `session=${c.cookies.get('session')}` } });

test('migration 010 gives current bookings beds and changes nothing else', () => {
  const dir = tempDir(), db = openDb(dir), list = loadMigrations();
  migrate(db, list.slice(0, 9));
  db.run("INSERT INTO units(id,name,type,capacity,rent) VALUES(1,'A','Hostel',2,100),(2,'B','Flat',1,100)");
  for (let i = 1; i <= 5; i++) db.run('INSERT INTO students(id,name,phone) VALUES(?,?,?)', i, `S${i}`, '0');
  // 1 and 2 swap over in one bed while 3 stays all through. 5 crosses both short stays, so no single bed fits.
  db.run(`INSERT INTO bookings(id,student_id,unit_id,start,end,status) VALUES(1,1,1,'2026-01-01','2026-06-01','Confirmed'),(2,2,1,'2026-06-01','2026-12-01','Confirmed'),(3,3,1,'2026-01-01','2026-03-01','Confirmed'),
    (4,4,2,'2026-01-01','2026-06-01','Cancelled'),(5,5,1,'2026-03-01','2026-09-01','Confirmed'),(6,4,1,'2025-01-01','2025-06-01','Completed')`);
  const rows = () => db.all('SELECT id,student_id,unit_id,start,end,status FROM bookings ORDER BY id').map((x) => ({ ...x })), was = rows(), totals = businessTotals(db);
  migrate(db);
  assert.deepEqual(rows(), was);
  assert.partialDeepStrictEqual(businessTotals(db), totals);
  assert.deepEqual(db.all('SELECT b.id,d.number bed FROM bookings b LEFT JOIN beds d ON d.id=b.bed_id ORDER BY b.id').map((x) => x.bed), [1, 1, 2, null, 2, 1]);
  assert.deepEqual(db.all('SELECT unit_id,count(*) n FROM beds GROUP BY unit_id').map((x) => x.n), [2, 1]);
  db.close(); rmSync(dir, { recursive: true });
});

test('case 6: two people book the last bed at the same moment and only one gets it', async () => {
  const u = await unit('Last bed', 2), [a, b, c] = [await person('First'), await person('Racer one'), await person('Racer two')];
  await book(a, u);
  const beds = (await owner.call(`/units/${u}`)).beds, bed_id = beds[1].id;
  for (const over of [{}, { bed_id }]) {
    const r = await Promise.all([owner, manager].map((x, i) => x.raw('/api/bookings', 'POST', { student_id: [b, c][i], unit_id: u, start: day(0), end: day(30), status: 'Confirmed', ...over })));
    assert.deepEqual(r.map((x) => x.status).sort(), [201, 400]);
    assert.equal(h.db.one("SELECT count(*) n FROM bookings WHERE unit_id=? AND status='Confirmed'", u)!.n, 2);
    h.db.run("UPDATE bookings SET status='Cancelled' WHERE unit_id=? AND student_id!=?", u, a);
  }
  // The database refuses too, even if the server's own check were wrong.
  assert.throws(() => h.db.run("INSERT INTO bookings(student_id,unit_id,bed_id,start,end,status) VALUES(?,?,?,?,?,'Confirmed')", b, u, beds[0].id, day(0), day(5)), /already taken/);
});

test('beds follow the room, moves keep history, and the occupancy map agrees', async () => {
  const u = await unit('Beds', 2, { building: 'Main', floor: 'Ground' }), v = await unit('Other', 1, { building: 'main', floor: 'First' }), [a, b] = [await person('Mover'), await person('Stayer')];
  const first = (await book(a, u)).id, second = (await book(b, u)).id;
  assert.deepEqual([bedOf(first), bedOf(second)], [1, 2]);
  await owner.call(`/units/${u}`, 'PUT', { name: 'Beds', type: 'Hostel', capacity: 3, rent: 100, building: 'Main', floor: 'Ground' });
  assert.deepEqual([bedOf(first), bedOf(second)], [1, 2], 'adding a bed moves nobody');
  await owner.call(`/units/${u}`, 'PUT', { name: 'Beds', type: 'Hostel', capacity: 1, rent: 100 }, 400);
  const taken = h.db.one('SELECT bed_id FROM bookings WHERE id=?', second)!.bed_id;
  await manager.call(`/bookings/${first}/move`, 'POST', { unit_id: u, bed_id: taken, date: T }, 409);
  await warden.call(`/bookings/${first}/move`, 'POST', { unit_id: v, date: T }, 403);
  const moved = (await manager.call(`/bookings/${first}/move`, 'POST', { unit_id: v, date: T })).id;
  const history = (await owner.call(`/students/${a}`)).bookings.map((x: any) => [x.unit_name, x.start, x.end, x.status]);
  assert.deepEqual(history.sort((x: string[], y: string[]) => x[1]!.localeCompare(y[1]!)), [['Beds', day(-30), T, 'Completed'], ['Other', T, day(60), 'Confirmed']]);
  const map = await warden.call('/occupancy'), room = (id: number) => map.units.find((x: any) => x.id === id);
  assert.deepEqual(room(u).beds.map((x: any) => x.stay?.student_name ?? null), [null, 'Stayer', null]);
  assert.deepEqual([room(v).beds[0].stay.id, room(v).building], [moved, 'Main'], 'the same building is one building');
  await manager.call(`/bookings/${moved}/end`, 'POST', { date: day(3) });
  assert.deepEqual([h.db.one('SELECT end,status FROM bookings WHERE id=?', moved)].map((x) => [x!.end, x!.status]), [[day(3), 'Confirmed']]);
  await manager.call(`/bookings/${moved}/end`, 'POST', { date: day(9) }, 400);
});

test('a resident record keeps the CNIC encrypted, shows four digits and logs each full view', async () => {
  const id = await person('Private Person'), cnic = '35202-1234567-9';
  await owner.call(`/students/${id}/profile`, 'PUT', { guardian_name: 'Guardian', guardian_phone: '0301', institution: 'Test College', agreement_start: T, agreement_end: day(-1) }, 400);
  await owner.call(`/students/${id}/profile`, 'PUT', { guardian_name: 'Guardian', guardian_phone: '0301', institution: 'Test College', agreement_start: T, agreement_end: day(100) });
  await owner.call(`/students/${id}/cnic`, 'PUT', { cnic: '123' }, 400);
  await manager.call(`/students/${id}/cnic`, 'PUT', { cnic });
  const seen = await warden.call(`/students/${id}`);
  assert.deepEqual([seen.cnic_last4, seen.guardian_name, seen.documents], ['5679', 'Guardian', []]);
  assert.ok(!/3520212345679|1234567/.test(JSON.stringify([seen, h.db.all('SELECT * FROM resident_profiles'), h.db.all('SELECT * FROM audit_log')])));
  await warden.call(`/students/${id}/cnic-view`, 'POST', {}, 403);
  await accountant.call(`/students/${id}/cnic-view`, 'POST', {}, 403);
  assert.equal((await manager.call(`/students/${id}/cnic-view`, 'POST', {})).cnic, cnic);
  assert.equal(h.db.one("SELECT count(*) n FROM audit_log WHERE action='view' AND entity='identity number' AND entity_id=?", String(id))!.n, 1);
});

test('documents are encrypted, guarded, logged, and deleted after the time the owner sets', async () => {
  const id = await person('Left Long Ago'), other = await person('Left Lately'), u = await unit('Old room', 2);
  await owner.call(`/bookings`, 'POST', { student_id: id, unit_id: u, start: day(-800), end: day(-500), status: 'Completed' }, 201);
  await owner.call(`/bookings`, 'POST', { student_id: other, unit_id: u, start: day(-800), end: day(-20), status: 'Completed' }, 201);
  assert.equal((await send(manager, `/students/${id}/documents?label=Secret`)).status, 400);
  assert.equal((await send(manager, `/students/${id}/documents?label=CNIC%20front`, Buffer.from('not a photo'))).status, 400);
  const made: any[] = [];
  for (const s of [id, other]) { const r = await send(manager, `/students/${s}/documents?label=CNIC%20front`); assert.equal(r.status, 201); made.push(await r.json()); await owner.call(`/students/${s}/cnic`, 'PUT', { cnic: '1111122222223' }); }
  const file = (i: number) => resolve(h.config.dataDir, 'files', h.db.one('SELECT name FROM uploads WHERE id=?', made[i].id)!.name as string), first = file(0), second = file(1);
  assert.ok(!readFileSync(first).includes('WEBP'), 'encrypted on disk');
  assert.equal((await manager.raw(`/api/uploads/${made[0].id}`)).headers.get('content-type'), 'image/webp');
  for (const c of [warden, accountant, await h.as('resident')]) await c.call(`/uploads/${made[0].id}`, 'GET', undefined, 404);
  assert.equal(h.db.one("SELECT count(*) n FROM audit_log WHERE action='view' AND entity='document photo'")!.n, 1);
  assert.equal(deleteOldDocuments(h.db, h.config), 0, 'nothing is deleted while the owner has set no limit');
  await owner.call('/settings', 'PUT', { 'residents.keep_documents_months': 12 });
  assert.equal(deleteOldDocuments(h.db, h.config), 1);
  assert.deepEqual([existsSync(first), existsSync(second)], [false, true]);
  assert.deepEqual([id, other].map((s) => h.db.one('SELECT cnic_last4 c FROM resident_profiles WHERE student_id=?', s)!.c), [null, '2223']);
  assert.equal(h.db.one("SELECT username FROM audit_log WHERE entity='old documents'")!.username.toLowerCase(), 'system');
  assert.equal(deleteOldDocuments(h.db, h.config), 0);
  await manager.call(`/uploads/${made[1].id}`, 'DELETE');
  assert.equal(existsSync(second), false);
});

test('an inquiry goes from new to a resident without typing twice, and only once', async () => {
  const v = await h.visitor();
  await v.call('/inquiries', 'POST', { name: 'Walk In', phone: '0333', email: '', message: 'Room?' }, 201);
  const i = (await warden.call('/inquiries?q=Walk')).items[0];
  await warden.call(`/inquiries/${i.id}`, 'PUT', { status: 'Visit' }, 400);
  await warden.call(`/inquiries/${i.id}`, 'PUT', { status: 'Visit', visit_on: T, note: 'Comes at five' });
  assert.ok((await warden.call('/dashboard')).visits.some((x: any) => x.name === 'Walk In'));
  await warden.call(`/inquiries/${i.id}/convert`, 'POST', { name: 'Walk In', phone: '0333' }, 403);
  const [a, b] = await Promise.all([owner, manager].map((c) => c.call(`/inquiries/${i.id}/convert`, 'POST', { name: 'Walk In', phone: '0333' }, 201)));
  assert.equal(a.id, b.id);
  assert.equal(h.db.one("SELECT count(*) n FROM students WHERE name='Walk In'")!.n, 1);
  assert.equal((await owner.call('/inquiries?q=Walk')).items[0].status, 'Booked');
});

test('a payment proof counts nowhere until staff approve it, and then exactly once', async () => {
  const r = await resident('Proof Sender'), stranger = await resident('Proof Stranger');
  await owner.call(`/students/${r.id}/plan`, 'POST', { kind: 'rent', amount: 100, starts_on: '2020-01-01' }, 201);
  const p = await owner.call(`/invoice-runs/preview?month=${T.slice(0, 7)}`);
  await owner.call('/invoice-runs', 'POST', { month: T.slice(0, 7), due_date: lastDay(T.slice(0, 7)), expected_count: p.ready.length, expected_total: p.total }, 201);
  const due = async () => (await r.c.call('/me')).account.due as number, before = await due(), received = businessTotals(h.db).receivedPaisa!;
  assert.ok(before > 0);
  const body = { amount: 50, paid_on: T, method: 'Easypaisa', reference: 'EP-1', request_key: key() };
  const [a, b] = await Promise.all([r.c.call('/me/payment-proofs', 'POST', body, 201), r.c.call('/me/payment-proofs', 'POST', body, 201)]);
  assert.equal(a.id, b.id, 'pressing send twice makes one proof');
  assert.deepEqual([await due(), businessTotals(h.db).receivedPaisa], [before, received], 'waiting proofs are not money');
  const up: any = await (await send(r.c, `/me/payment-proofs/${a.id}/photo`)).json();
  assert.equal((await send(stranger.c, `/me/payment-proofs/${a.id}/photo`)).status, 404);
  assert.equal((await r.c.raw(`/api/uploads/${up.id}`)).status, 200);
  await stranger.c.call(`/uploads/${up.id}`, 'GET', undefined, 404);
  await warden.call('/payment-proofs', 'GET', undefined, 403);
  await r.c.call(`/payment-proofs/${a.id}/decision`, 'POST', { approve: true }, 403);
  const both = await Promise.all([accountant, manager].map((c) => c.raw(`/api/payment-proofs/${a.id}/decision`, 'POST', { approve: true })));
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  assert.deepEqual([await due(), businessTotals(h.db).receivedPaisa], [before - 5000, received + 5000]);
  assert.equal((await r.c.call('/me/payments')).items.length, 1);
  assert.equal((await stranger.c.call('/me/payment-proofs')).items.length, 0);
  // The same reference again is pointed out, and a refusal needs a reason and moves no money.
  const again = await r.c.call('/me/payment-proofs', 'POST', { ...body, request_key: key() }, 201);
  assert.equal((await accountant.call('/payment-proofs?status=Waiting')).items[0].seen_before, 1);
  await accountant.call(`/payment-proofs/${again.id}/decision`, 'POST', { approve: false }, 400);
  await accountant.call(`/payment-proofs/${again.id}/decision`, 'POST', { approve: false, note: 'Same transfer' });
  assert.equal(await due(), before - 5000);
  assert.equal((await r.c.call('/me/payment-proofs')).items[0].note, 'Same transfer');
  for (let i = 0; i < 5; i++) await r.c.call('/me/payment-proofs', 'POST', { ...body, reference: `X${i}`, request_key: key() }, 201);
  await r.c.call('/me/payment-proofs', 'POST', { ...body, reference: 'X9', request_key: key() }, 400);
});

test('complaints: raised in the portal, handled by staff, private notes stay private, costs are linked', async () => {
  const r = await resident('Complainer'), stranger = await resident('Nosy');
  const body = { category: 'Water', details: 'No water since morning', request_key: key() }, { id } = await r.c.call('/me/complaints', 'POST', body, 201);
  assert.equal((await r.c.call('/me/complaints', 'POST', body, 201)).id, id);
  await r.c.call('/me/complaints', 'POST', { ...body, category: 'Ghosts', request_key: key() }, 400);
  const shot: any = await (await send(r.c, `/me/complaints/${id}/photo`)).json();
  for (const [path, method, b] of [[`/me/complaints/${id}/notes`, 'POST', { text: 'x' }], [`/uploads/${shot.id}`, 'GET', undefined]] as const) await stranger.c.call(path, method, b, 404);
  await accountant.call(`/uploads/${shot.id}`, 'GET', undefined, 404);
  const staff = await owner.call('/staff', 'POST', { name: 'Plumber', job: 'Maintenance', joined_on: '2025-01-01', salary: 300 }, 201);
  await warden.call(`/complaints/${id}`, 'PUT', { status: 'In progress', priority: 'Urgent', assigned_to: staff.id });
  await warden.call(`/complaints/${id}/notes`, 'POST', { text: 'He broke it himself', staff_only: true }, 201);
  await warden.call(`/complaints/${id}/notes`, 'POST', { text: 'Plumber comes at six' }, 201);
  const mine = (await r.c.call('/me/complaints')).items[0], text = JSON.stringify(mine);
  assert.ok(text.includes('Plumber comes at six') && !text.includes('broke it'));
  assert.equal(mine.status, 'In progress');
  assert.equal((await owner.call('/dashboard')).complaints.urgent, 1);
  const category_id = h.db.one("SELECT id FROM expense_categories WHERE name='Maintenance'")!.id;
  await owner.call('/expenses', 'POST', { spent_on: T, description: 'New pipe', lines: [{ category_id, amount: 700 }], complaint_id: id, request_key: key() }, 201);
  await manager.call('/expenses', 'POST', { spent_on: T, description: 'Not approved yet', lines: [{ category_id, amount: 99 }], complaint_id: id, request_key: key() }, 201);
  const full = await warden.call(`/complaints/${id}`);
  assert.deepEqual([full.cost, full.costs.length, full.unit_name, full.assigned_name], [70000, 2, 'Room of Complainer', 'Plumber']);
  await warden.call(`/complaints/${id}`, 'PUT', { status: 'Resolved', priority: 'Urgent', assigned_to: '' });
  assert.ok(h.db.one('SELECT resolved_at r FROM complaints WHERE id=?', id)!.r);
  assert.equal((await stranger.c.call('/me/complaints')).items.length, 0);
});

test('the register lists who stays here, remembers marks, and knows leave', async () => {
  const r = await resident('Sleeper'), away = await resident('Traveller');
  await warden.call('/leaves', 'POST', { student_id: away.id, starts: day(-1), ends: day(-2), reason: 'Home' }, 400);
  const leave = await warden.call('/leaves', 'POST', { student_id: away.id, starts: day(-1), ends: day(1), reason: 'Home' }, 201);
  await warden.call('/leaves', 'POST', { student_id: away.id, starts: T, ends: day(4), reason: 'Again' }, 409);
  const roll = await warden.call(`/register?day=${T}&roll=Night`), row = (id: number) => roll.items.find((x: any) => x.id === id);
  assert.deepEqual([row(r.id).on_leave, row(away.id).on_leave, row(r.id).status], [false, true, null]);
  await warden.call('/register', 'PUT', { day: T, roll: 'Night', marks: [{ id: r.id, status: 'Absent' }, { id: away.id, status: 'Leave' }] });
  assert.equal((await owner.call('/dashboard')).absent.n, 1);
  await warden.call('/register', 'PUT', { day: T, roll: 'Night', marks: [{ id: r.id, status: 'Present' }] });
  assert.equal(h.db.one("SELECT status FROM attendance WHERE student_id=? AND day=? AND roll='Night'", r.id, T)!.status, 'Present');
  await warden.call('/register', 'PUT', { day: day(1), roll: 'Night', marks: [{ id: r.id, status: 'Present' }] }, 400);
  await warden.call('/register', 'PUT', { day: T, roll: 'Night', marks: [{ id: await person('Not here'), status: 'Present' }] }, 409);
  await warden.call(`/leaves/${leave.id}/cancel`, 'POST', {});
  const v = await warden.call('/visitors', 'POST', { name: 'Uncle', phone: '', student_id: r.id, purpose: 'Visit' }, 201);
  assert.equal((await warden.call('/visitors?inside=yes')).total, 1);
  await warden.call(`/visitors/${v.id}/leave`, 'POST', {});
  await warden.call(`/visitors/${v.id}/leave`, 'POST', {}, 404);
  const staff = (await warden.call('/staff-register')).items;
  assert.ok(staff.length && !JSON.stringify(staff).includes('salary'));
  await warden.call('/staff-register', 'PUT', { day: T, marks: [{ id: staff[0].id, status: 'Half day' }] });
});

test('meals: menu, a cut-off time that is enforced, and counts for the kitchen', async () => {
  const r = await resident('Eater');
  await r.c.call('/me/meals', 'PUT', { day: day(3), meal: 'Lunch', eating: false }, 400);
  await owner.call('/settings', 'PUT', { 'mess.cutoff': '25:00' }, 400);
  await owner.call('/settings', 'PUT', { 'mess.cutoff': '00:00' });
  await warden.call('/menu', 'PUT', { day: 1, meals: { Breakfast: 'Paratha', Lunch: 'Daal', Dinner: '' } });
  assert.deepEqual((await r.c.call('/me/menu')).items.map((m: any) => m.items), ['Paratha', 'Daal']);
  await r.c.call('/me/meals', 'PUT', { day: day(1), meal: 'Lunch', eating: false }, 409);
  await r.c.call('/me/meals', 'PUT', { day: day(14), meal: 'Lunch', eating: false }, 400);
  const count = async () => (await warden.call(`/meal-counts?date=${day(2)}`)).meals.find((m: any) => m.meal === 'Lunch'), before = await count();
  for (let i = 0; i < 2; i++) await r.c.call('/me/meals', 'PUT', { day: day(2), meal: 'Lunch', eating: false });
  const now = await count();
  assert.deepEqual([now.eating, now.out], [before.eating - 1, ['Eater']]);
  await r.c.call('/me/meals', 'PUT', { day: day(2), meal: 'Lunch', eating: true });
  assert.equal((await count()).eating, before.eating);
  await warden.call('/meal-optouts', 'PUT', { student_id: r.id, date: day(1), meals: ['Dinner'] });
  assert.deepEqual((await r.c.call('/me/menu')).out.map((x: any) => [x.day, x.meal]), [[day(1), 'Dinner']]);
});

test('kitchen stock adds up in thousandths, never goes below zero, and warns when low', async () => {
  const { id } = await warden.call('/stock', 'POST', { name: 'Rice', unit: 'kg', low_at: '5' }, 201), item = async () => (await warden.call('/stock')).items.find((x: any) => x.id === id);
  await warden.call('/stock', 'POST', { name: 'rice', unit: 'kg', low_at: 1 }, 409);
  const move = (kind: string, quantity: string, status = 201, request_key = key()) => warden.call(`/stock/${id}/moves`, 'POST', { kind, quantity, request_key }, status);
  const k = key();
  await move('Bought', '10.1', 201, k); await move('Bought', '10.1', 201, k);
  await move('Used', '0.2'); await move('Used', '4.655');
  assert.deepEqual([(await item()).in_stock, (await item()).low], [5245, false]);
  await move('Used', '5.246', 400); await move('Used', '0', 400); await move('Used', '1.2345', 400);
  await move('Counted', '5');
  assert.deepEqual([(await item()).in_stock, (await item()).low], [5000, true]);
  assert.deepEqual((await owner.call('/dashboard')).lowStock, ['Rice']);
  assert.equal((await warden.call(`/stock/${id}/moves`)).items[0].quantity, -245);
  assert.throws(() => h.db.run('UPDATE stock_moves SET quantity=1'), /cannot be changed/);
});

test('notices reach the right people and show who has read them', async () => {
  const ground = await resident('Ground Person', { building: 'Annex', floor: 'Ground' }), top = await resident('Top Person', { building: 'Annex', floor: 'Top' });
  const post = (over: object, status = 201) => warden.call('/notices', 'POST', { title: 'T', body: 'B', ...over }, status);
  await post({ audience: 'Floor', building: 'Annex', floor: 'Roof' }, 400);
  await post({ audience: 'Resident' }, 400);
  await post({ audience: 'Everyone', title: 'All' }); await post({ audience: 'Floor', building: 'Annex', floor: 'Ground', title: 'Ground only' });
  await post({ audience: 'Floor', building: 'Annex', floor: '', title: 'Whole annex' });
  const personal = (await post({ audience: 'Resident', student_id: top.id, title: 'For you' })).id;
  const titles = async (c: Client) => (await c.call('/me/notices')).items.map((x: any) => x.title);
  assert.deepEqual([await titles(ground.c), await titles(top.c)], [['Whole annex', 'Ground only', 'All'], ['For you', 'Whole annex', 'All']]);
  await ground.c.call(`/me/notices/${personal}/read`, 'POST', {}, 404);
  await top.c.call(`/me/notices/${personal}/read`, 'POST', {}); await top.c.call(`/me/notices/${personal}/read`, 'POST', {});
  const list = (await owner.call('/notices')).items;
  assert.deepEqual(list.slice(0, 3).map((x: any) => [x.reads, x.people]), [[1, 1], [0, 2], [0, 1]]);
  assert.equal((await top.c.call('/me')).unread, 2);
  await warden.call(`/notices/${personal}/withdraw`, 'POST', {});
  assert.deepEqual(await titles(top.c), ['Whole annex', 'All']);
});

test('a resident changes only their own contact details', async () => {
  const r = await resident('Self Editor'), other = await person('Other Person');
  await r.c.call('/me/profile', 'PUT', { phone: '0345', email: 'a@b.pk', emergency_name: 'Sister', emergency_phone: '0346', name: 'Hacker', student_id: other, guardian_name: 'X' });
  const s = await owner.call(`/students/${r.id}`);
  assert.deepEqual([s.name, s.phone, s.emergency_name, s.guardian_name], ['Self Editor', '0345', 'Sister', '']);
  assert.equal(h.db.one('SELECT phone FROM students WHERE id=?', other)!.phone, '0300');
  for (const path of [`/students/${other}`, `/students/${r.id}`, '/dashboard', '/complaints', '/register']) await r.c.call(path, 'GET', undefined, 403);
  const me = await r.c.call('/me');
  assert.deepEqual([me.room.name, me.how_to_pay], ['Room of Self Editor', null]);
});

test('advances: limits, taken from salary without moving cash, on the payslip, and the books still balance', async () => {
  const x = await harness(), month = T.slice(0, 7);
  try {
    const o = await x.as('owner'), a = await x.as('accountant'), m = await x.as('manager');
    const { id } = await o.call('/staff', 'POST', { name: 'Guard', job: 'Guard', joined_on: '2025-01-01', salary: 1000, duty: 'Night gate' }, 201);
    const lend = (c: Client, amount: number, status = 201, request_key = key()) => c.call(`/staff/${id}/advances`, 'POST', { amount, date: T, method: 'Cash', request_key }, status);
    await lend(a, 1001, 403); await lend(m, 1, 403);
    const k = key();
    await lend(a, 600, 201, k); await lend(a, 600, 201, k);
    await a.call(`/staff/${id}/pay`, 'POST', { month, amount: 500, from_advance: 601, date: T, method: 'Cash', request_key: key() }, 400);
    await a.call(`/staff/${id}/pay`, 'POST', { month, amount: 500, from_advance: 400, date: T, method: 'Cash', request_key: key() }, 201);
    const row = (await a.call(`/staff?month=${month}`)).items[0];
    assert.deepEqual([row.billed, row.paid, row.advance], [100000, 90000, 20000]);
    const slip = await a.call(`/payslips/${row.expense_id}`);
    assert.deepEqual(slip.payments.map((p: any) => p.amount), [50000, 40000]);
    assert.equal(x.db.one("SELECT sum(amount) n FROM money_moves WHERE source IN ('expense','advance')")!.n, -110000, '600 lent and 500 paid');
    assert.throws(() => x.db.run('INSERT INTO staff_advances(staff_id,amount,day,method,recorded_by,recorded_name,created_at) VALUES(?,-20001,?,?,1,?,?)', id, T, 'Cash', 'x', 'x'), /more than the advance/);
    const f: any = figures(x.db, `${month}-01`, lastDay(month));
    assert.deepEqual([f.spending[0].amount, f.paid, f.advances], [100000, 90000, -20000]);
    assert.equal(f.receivedNet + f.deposits + f.counts + f.advances, f.accountsChange);
    const flow = await o.call(`/reports/cash-flow?from=${previousMonth(month)}-01&to=${lastDay(month)}`);
    assert.ok(JSON.stringify(flow).includes('dvance'));
  } finally { await x.close(); }
});

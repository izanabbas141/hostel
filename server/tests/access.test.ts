import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROLES, type Role } from '../../shared/permissions.ts';
import { harness, type Client, type Harness } from './helpers.ts';

let h: Harness;
before(async () => { h = await harness(); });
after(() => h.close());

// Written out from the approved permission table, not read from the code it checks.
const O: Role[] = ['owner'], OM: Role[] = ['owner', 'manager'], OMW: Role[] = ['owner', 'manager', 'warden'];
const OMA: Role[] = ['owner', 'manager', 'accountant'], STAFF: Role[] = ['owner', 'manager', 'accountant', 'warden'];
const EXPECTED: Record<string, Role[]> = {
  'GET /api/dashboard': STAFF,
  'GET /api/units': STAFF, 'GET /api/units/:id': STAFF, 'POST /api/units': OM, 'PUT /api/units/:id': OM, 'DELETE /api/units/:id': OM,
  'GET /api/students': STAFF, 'GET /api/students/:id': STAFF, 'POST /api/students': OM, 'PUT /api/students/:id': OM, 'DELETE /api/students/:id': OM,
  'GET /api/bookings': STAFF, 'GET /api/bookings/:id': STAFF, 'POST /api/bookings': OM, 'PUT /api/bookings/:id': OM,
  'GET /api/fees': STAFF, 'GET /api/fees/:id': STAFF, 'POST /api/fees': OMA, 'PUT /api/fees/:id': OMA,
  'GET /api/inquiries': OMW, 'PUT /api/inquiries/:id': OMW,
  'GET /api/users': O, 'POST /api/users': O, 'PUT /api/users/:id': O, 'POST /api/users/:id/password': O, 'POST /api/users/:id/authenticator-reset': O,
  'GET /api/settings': O, 'PUT /api/settings': O, 'GET /api/audit': O, 'GET /api/backups': O, 'POST /api/backups': O,
};

test('every role is checked against every restricted endpoint', async () => {
  const restricted = h.app.apiRoutes.filter((r) => !['public', 'partial', 'full'].includes(r.access));
  assert.deepEqual(restricted.map((r) => `${r.method} ${r.url}`).sort(), Object.keys(EXPECTED).sort(), 'a new endpoint must be added to this table');
  assert.deepEqual(h.app.apiRoutes.filter((r) => r.access === 'public').map((r) => `${r.method} ${r.url}`).sort(),
    ['GET /api/session', 'GET /api/site', 'POST /api/inquiries', 'POST /api/login']);
  let checked = 0;
  for (const role of [...ROLES, 'visitor'] as const) {
    const c: Client = role === 'visitor' ? await h.visitor() : await h.as(role);
    for (const { method, url } of restricted) {
      const r = await c.raw(url.replace(':id', '999999'), method, method === 'GET' ? undefined : {});
      const allowed = role !== 'visitor' && EXPECTED[`${method} ${url}`]!.includes(role);
      if (allowed) assert.ok(![401, 403].includes(r.status) && r.status < 500, `${role} ${method} ${url} gave ${r.status}`);
      else assert.equal(r.status, role === 'visitor' ? 401 : 403, `${role} ${method} ${url}`);
      checked++;
    }
  }
  assert.equal(checked, restricted.length * 6);
});

test('only the owner can lower a fee, a received amount, or move a record', async () => {
  const owner = await h.as('owner'), s = await owner.call('/students', 'POST', { name: 'F', phone: '0' }, 201), other = await owner.call('/students', 'POST', { name: 'G', phone: '0' }, 201);
  const fee = { student_id: s.id, month: '2026-10', amount: 18000, paid: 5000, reference: '' };
  for (const role of ['manager', 'accountant'] as const) {
    const c = await h.as(role), { id } = await c.call('/fees', 'POST', { ...fee, month: role === 'manager' ? '2026-10' : '2026-11' }, 201);
    const base = { ...fee, month: role === 'manager' ? '2026-10' : '2026-11' };
    await c.call(`/fees/${id}`, 'PUT', { ...base, paid: 6000 });
    await c.call(`/fees/${id}`, 'PUT', { ...base, paid: 5999.99 }, 403);
    await c.call(`/fees/${id}`, 'PUT', { ...base, paid: 6000, amount: 17000 }, 403);
    await c.call(`/fees/${id}`, 'PUT', { ...base, paid: 6000, student_id: other.id }, 403);
    await owner.call(`/fees/${id}`, 'PUT', { ...base, paid: 5000 });
  }
});

test('changes record who, what, before and after, without secrets', async () => {
  const c = await h.as('manager', { username: 'recorder' }), { id } = await c.call('/units', 'POST', { name: 'Z-1', type: 'Flat', capacity: 1, rent: 50000 }, 201);
  await c.call(`/units/${id}`, 'PUT', { name: 'Z-1', type: 'Flat', capacity: 1, rent: 55000 });
  const row = h.db.one("SELECT * FROM audit_log WHERE entity='unit' AND entity_id=? AND action='update'", String(id))!;
  assert.deepEqual([row.username, row.role, JSON.parse(row.before).rent, JSON.parse(row.after).rent], ['recorder', 'manager', 5000000, 5500000]);
  const owner = await h.as('owner');
  await owner.call('/users', 'POST', { username: 'secret.check', role: 'warden', password: 'violet-kettle-marble-3' }, 201);
  assert.ok(!JSON.stringify(h.db.all('SELECT before,after FROM audit_log')).includes('violet-kettle'));
  assert.ok((await owner.call('/audit?q=recorder')).total >= 2);
  const users = await owner.call('/users');
  assert.ok(!/scrypt|totp_secret"|"password"/.test(JSON.stringify(users)));
});

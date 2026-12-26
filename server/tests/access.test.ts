import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROLES, type Role } from '../../shared/permissions.ts';
import { harness, type Client, type Harness } from './helpers.ts';

let h: Harness;
before(async () => { h = await harness(); });
after(() => h.close());

// Written out from the approved permission table, not read from the code it checks.
const R: Role[] = ['resident'], O: Role[] = ['owner'], OM: Role[] = ['owner', 'manager'], OMW: Role[] = ['owner', 'manager', 'warden'];
const OMA: Role[] = ['owner', 'manager', 'accountant'], OA: Role[] = ['owner', 'accountant'], STAFF: Role[] = ['owner', 'manager', 'accountant', 'warden'];
const EXPECTED: Record<string, Role[]> = {
  'GET /api/dashboard': STAFF,
  'GET /api/units': STAFF, 'GET /api/units/:id': STAFF, 'POST /api/units': OM, 'PUT /api/units/:id': OM, 'DELETE /api/units/:id': OM,
  'GET /api/students': STAFF, 'GET /api/students/:id': STAFF, 'POST /api/students': OM, 'PUT /api/students/:id': OM, 'DELETE /api/students/:id': OM,
  'GET /api/bookings': STAFF, 'GET /api/bookings/:id': STAFF, 'POST /api/bookings': OM, 'PUT /api/bookings/:id': OM,
  'POST /api/students/:id/plan': OMA, 'POST /api/plan-items/:id/prices': OMA, 'POST /api/plan-items/:id/end': OMA, 'PUT /api/plan-items/:id/readings': OMA,
  'GET /api/invoices': OMA, 'GET /api/invoices/:id': OMA, 'GET /api/invoice-runs/preview': OMA, 'POST /api/invoice-runs': OMA, 'POST /api/invoices/:id/issue': OMA,
  'POST /api/invoices/:id/charges': OMA, 'PUT /api/invoices/:id/due-date': OMA, 'POST /api/invoices/:id/discard': OMA, 'GET /api/late-fees': OMA, 'POST /api/late-fees': OMA,
  'GET /api/payments': OMA, 'GET /api/payments/:id': OMA, 'POST /api/payments': OMA, 'GET /api/students/:id/account': OMA,
  'POST /api/deposits': OMA, 'GET /api/deposits/:id': OMA, 'GET /api/students/:id/settlement': OMA, 'POST /api/students/:id/settlement': OMA, 'GET /api/settlements/:id': OMA,
  'GET /api/approvals': OMA, 'POST /api/approvals': OMA, 'POST /api/approvals/:id/decision': O,
  'GET /api/dues': STAFF, 'GET /api/dues/:id/reminders': STAFF,
  'GET /api/me/account': R, 'GET /api/me/invoices': R, 'GET /api/me/invoices/:id': R, 'GET /api/me/payments': R, 'GET /api/me/payments/:id': R,
  'GET /api/expense-options': STAFF, 'GET /api/expenses': STAFF, 'GET /api/expenses/:id': STAFF, 'POST /api/expenses': STAFF, 'POST /api/expenses/:id/photo': STAFF, 'GET /api/files/:id': STAFF,
  'POST /api/expenses/:id/decision': OM, 'POST /api/expenses/:id/payments': OMA, 'POST /api/expenses/:id/reverse': OMA, 'POST /api/expense-categories': O, 'PUT /api/expense-categories/:id': O,
  'GET /api/recurring-bills': OMA, 'POST /api/recurring-bills': OMA, 'PUT /api/recurring-bills/:id': OMA,
  'GET /api/staff': OA, 'POST /api/staff': O, 'PUT /api/staff/:id': O, 'POST /api/staff/:id/salary': O, 'POST /api/staff/:id/pay': OA,
  'GET /api/budgets': OMA, 'PUT /api/budgets': O, 'POST /api/budgets/copy': O,
  'GET /api/accounts': OMA, 'GET /api/account-moves': OMA, 'POST /api/transfers': OMA, 'GET /api/cash-counts': OMA, 'POST /api/cash-counts': OMA, 'POST /api/accounts/opening': O, 'GET /api/month-closes': OMA, 'POST /api/month-closes': O,
  'GET /api/reports/income': OMA, 'GET /api/reports/cash-flow': OMA, 'GET /api/reports/budget': OMA, 'GET /api/reports/collections': OMA, 'GET /api/reports/occupancy': OMA, 'GET /api/reports/vendors': OMA, 'GET /api/reports/statement': OMA, 'GET /api/reports/salaries': OA,
  'GET /api/inquiries': OMW, 'PUT /api/inquiries/:id': OMW,
  'GET /api/occupancy': STAFF, 'GET /api/places': STAFF, 'POST /api/bookings/:id/move': OM, 'POST /api/bookings/:id/end': OM, 'POST /api/inquiries/:id/convert': OM,
  'PUT /api/students/:id/profile': OM, 'PUT /api/students/:id/cnic': OM, 'POST /api/students/:id/cnic-view': OM, 'POST /api/students/:id/documents': OM, 'DELETE /api/uploads/:id': OM,
  'POST /api/staff/:id/advances': OA, 'GET /api/payslips/:id': OA, 'GET /api/staff-names': STAFF,
  'GET /api/complaints': OMW, 'GET /api/complaints/:id': OMW, 'POST /api/complaints': OMW, 'PUT /api/complaints/:id': OMW, 'POST /api/complaints/:id/notes': OMW, 'POST /api/complaints/:id/photo': OMW,
  'GET /api/register': OMW, 'PUT /api/register': OMW, 'GET /api/staff-register': OMW, 'PUT /api/staff-register': OMW, 'GET /api/leaves': OMW, 'POST /api/leaves': OMW, 'POST /api/leaves/:id/cancel': OMW,
  'GET /api/visitors': OMW, 'POST /api/visitors': OMW, 'POST /api/visitors/:id/leave': OMW,
  'GET /api/menu': OMW, 'PUT /api/menu': OMW, 'GET /api/meal-counts': OMW, 'PUT /api/meal-optouts': OMW, 'GET /api/stock': OMW, 'POST /api/stock': OMW, 'PUT /api/stock/:id': OMW, 'GET /api/stock/:id/moves': OMW, 'POST /api/stock/:id/moves': OMW,
  'GET /api/notices': OMW, 'POST /api/notices': OMW, 'POST /api/notices/:id/withdraw': OMW,
  'GET /api/payment-proofs': OMA, 'POST /api/payment-proofs/:id/decision': OMA,
  'GET /api/me': R, 'PUT /api/me/profile': R, 'GET /api/me/payment-proofs': R, 'POST /api/me/payment-proofs': R, 'POST /api/me/payment-proofs/:id/photo': R,
  'GET /api/me/complaints': R, 'POST /api/me/complaints': R, 'POST /api/me/complaints/:id/notes': R, 'POST /api/me/complaints/:id/photo': R,
  'GET /api/me/menu': R, 'PUT /api/me/meals': R, 'GET /api/me/notices': R, 'POST /api/me/notices/:id/read': R,
  'GET /api/assistant/reviews': O, 'POST /api/assistant/reviews/:id': O, 'GET /api/assistant/examples': O, 'DELETE /api/assistant/examples/:id': O,
  'GET /api/search': STAFF, 'GET /api/website': O, 'POST /api/website/types': O, 'PUT /api/website/types/:id': O, 'DELETE /api/website/types/:id': O, 'POST /api/website/items': O, 'PUT /api/website/items/:id': O, 'DELETE /api/website/items/:id': O, 'POST /api/website/photos': O, 'PUT /api/website/photos/:id': O, 'DELETE /api/website/photos/:id': O,
  'GET /api/users': O, 'POST /api/users': O, 'PUT /api/users/:id': O, 'POST /api/users/:id/password': O, 'POST /api/users/:id/authenticator-reset': O,
  'GET /api/settings': O, 'PUT /api/settings': O, 'GET /api/audit': O, 'GET /api/backups': O, 'POST /api/backups': O,
};

test('every role is checked against every restricted endpoint', async () => {
  const restricted = h.app.apiRoutes.filter((r) => !['public', 'partial', 'full'].includes(r.access));
  assert.deepEqual(restricted.map((r) => `${r.method} ${r.url}`).sort(), Object.keys(EXPECTED).sort(), 'a new endpoint must be added to this table');
  assert.deepEqual(h.app.apiRoutes.filter((r) => r.access === 'public').map((r) => `${r.method} ${r.url}`).sort(),
    ['DELETE /api/assistant', 'GET /api/assistant', 'GET /api/photos/:id/:file', 'GET /api/session', 'GET /api/site', 'POST /api/assistant', 'POST /api/assistant/:id/unhelpful', 'POST /api/inquiries', 'POST /api/login']);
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

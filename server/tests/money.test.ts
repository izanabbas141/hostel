import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { createBackup, restoreBackup } from '../lib/backup.ts';
import { addDays, lastDay, previousMonth, today } from '../lib/dates.ts';
import { figures } from '../modules/money/core.ts';
import { csvText } from '../modules/money/reports.ts';
import { harness, type Client, type Harness } from './helpers.ts';

let n = 0;
const key = () => `money-key-${String(++n).padStart(8, '0')}`, MONTH = today().slice(0, 7), LAST = previousMonth(MONTH);
interface Kit { h: Harness; owner: Client; manager: Client; accountant: Client; warden: Client; cat: (name: string) => number }
async function kit(): Promise<Kit> {
  const h = await harness();
  return { h, owner: await h.as('owner'), manager: await h.as('manager'), accountant: await h.as('accountant'), warden: await h.as('warden'), cat: (name) => h.db.one('SELECT id FROM expense_categories WHERE name=?', name)!.id };
}
const bill = (category_id: number, amount: number, over = {}) => ({ spent_on: today(), description: 'Demo bill', lines: [{ category_id, amount }], request_key: key(), ...over });
const cash = (date = today()) => ({ paid: { method: 'Cash', date } });
let k: Kit;
before(async () => { k = await kit(); });
after(() => k.h.close());

test('cases 3 and 4: spending, net, an overspent budget, and a deposit that is not income', async () => {
  const x = await kit();
  try {
    const s = await x.owner.call('/students', 'POST', { name: 'Payer', phone: '0' }, 201), u = await x.owner.call('/units', 'POST', { name: 'R', type: 'Hostel', capacity: 1, rent: 1 }, 201);
    await x.owner.call('/bookings', 'POST', { student_id: s.id, unit_id: u.id, start: `${MONTH}-01`, end: addDays(lastDay(MONTH), 1), status: 'Confirmed' }, 201);
    await x.owner.call(`/students/${s.id}/plan`, 'POST', { kind: 'rent', amount: 500000, starts_on: '2020-01-01' }, 201);
    const p = await x.owner.call(`/invoice-runs/preview?month=${MONTH}`);
    await x.owner.call('/invoice-runs', 'POST', { month: MONTH, due_date: lastDay(MONTH), expected_count: 1, expected_total: p.total }, 201);
    await x.owner.call('/payments', 'POST', { student_id: s.id, amount: 500000, date: today(), method: 'Cash', request_key: key() }, 201);
    for (const [name, amount] of [['Groceries and mess', 180000], ['Electricity', 60000], ['Maintenance', 25000], ['Gas', 10000]] as const) await x.owner.call('/expenses', 'POST', bill(x.cat(name), amount, cash()), 201);
    const staff = await x.owner.call('/staff', 'POST', { name: 'Cook', job: 'Cook', joined_on: '2020-01-01', salary: 90000 }, 201);
    await x.accountant.call(`/staff/${staff.id}/pay`, 'POST', { month: MONTH, amount: 90000, date: today(), method: 'Cash', request_key: key() }, 201);
    await x.owner.call('/budgets', 'PUT', { month: MONTH, category_id: x.cat('Groceries and mess'), amount: 160000 });

    const range = `from=${MONTH}-01&to=${lastDay(MONTH)}`, totals = async () => (await x.manager.call(`/reports/income?${range}`)).sections.map((sec: any) => sec.total.amount);
    assert.deepEqual(await totals(), [50000000, 36500000, 13500000, 13500000]);
    const groceries = (await x.manager.call(`/budgets?month=${MONTH}`)).items.find((i: any) => i.name === 'Groceries and mess');
    assert.deepEqual([groceries.used, groceries.budget - groceries.spent, groceries.state], [112.5, -2000000, 'Over budget']);

    await x.owner.call('/deposits', 'POST', { student_id: s.id, amount: 50000, date: today(), method: 'Cash', request_key: key() }, 201);
    assert.deepEqual(await totals(), [50000000, 36500000, 13500000, 13500000], 'the deposit is not income');
    const flow = (await x.manager.call(`/reports/cash-flow?${range}`)).sections[0];
    assert.equal(flow.rows.find((r: any) => r.label === 'Change in the period').Cash, 18500000);
    assert.equal(flow.total.Cash, 18500000);
  } finally { await x.h.close(); }
});

test('budgets warn at exactly 80% and above 100%, and last month can be copied', async () => {
  const { owner, manager, cat } = k, id = cat('Internet');
  await owner.call('/budgets', 'PUT', { month: LAST, category_id: id, amount: 1000 });
  await owner.call('/budgets', 'PUT', { month: LAST, category_id: cat('Water'), amount: 500 });
  await manager.call('/budgets', 'PUT', { month: MONTH, category_id: id, amount: 1 }, 403);
  await owner.call('/budgets', 'PUT', { month: MONTH, category_id: cat('Water'), amount: 700 });
  assert.equal((await owner.call('/budgets/copy', 'POST', { month: MONTH }, 201)).copied, 1, 'an existing budget is kept');
  const state = async () => (await manager.call(`/budgets?month=${MONTH}`)).items.find((i: any) => i.id === id).state;
  const spend = (amount: number) => owner.call('/expenses', 'POST', bill(id, amount), 201);
  await spend(799.99); assert.equal(await state(), 'Within budget');
  await spend(0.01); assert.equal(await state(), 'Nearly used');
  await spend(199.99); assert.equal(await state(), 'Nearly used');
  await spend(0.01); assert.equal(await state(), 'Fully used');
  await spend(0.01); assert.equal(await state(), 'Over budget');
});

test('who may enter and approve expenses, and up to what amount', async () => {
  const { owner, manager, accountant, warden, cat, h } = k, id = cat('Cleaning'), other = await h.as('manager');
  const enter = async (c: Client, amount: number, over = {}) => (await c.call('/expenses', 'POST', bill(id, amount, over), 201)).id as number;
  const decide = (c: Client, e: number, status = 200, approve = true) => c.call(`/expenses/${e}/decision`, 'POST', { approve, note: approve ? '' : 'No' }, status);
  assert.equal((await owner.call('/expenses', 'POST', bill(id, 5), 201)).status, 'Approved');

  const a = await enter(accountant, 5000);
  await decide(manager, a, 403); // no limit is set yet
  await owner.call('/settings', 'PUT', { 'expenses.manager_limit': 500000 });
  await decide(accountant, a, 403); await decide(warden, a, 403);
  await decide(manager, a);
  await decide(owner, a, 409);
  await decide(manager, await enter(accountant, 5000.01), 403);
  const own = await enter(manager, 10);
  await decide(manager, own, 403); // nobody approves their own request
  await decide(other, own);

  const w = await enter(warden, 20, cash()), mine = (await warden.call('/expenses')).items;
  assert.deepEqual(mine.map((e: any) => e.id), [w], 'a warden sees only their own');
  await warden.call(`/expenses/${a}`, 'GET', undefined, 404);
  await warden.call(`/expenses/${w}/payments`, 'POST', {}, 403);
  assert.equal(h.db.one('SELECT count(*) n FROM expense_payments WHERE expense_id=?', w)!.n, 0, 'no money moves before approval');
  await decide(owner, w);
  assert.deepEqual(h.db.all('SELECT amount,method FROM expense_payments WHERE expense_id=?', w).map((p) => ({ ...p })), [{ amount: 2000, method: 'Cash' }], 'approval records it');
  const r = await enter(warden, 30, cash());
  await owner.call(`/expenses/${r}/decision`, 'POST', { approve: false }, 400);
  await decide(owner, r, 200, false);
  assert.equal(h.db.one('SELECT count(*) n FROM expense_payments WHERE expense_id=?', r)!.n, 0);
});

test('a split bill, part payments, a double click and an overpayment', async () => {
  const { owner, accountant, cat, h } = k;
  const body = { spent_on: today(), description: 'Split', vendor: 'Demo Store', due_date: addDays(today(), 5), request_key: key(), lines: [{ category_id: cat('Gas'), amount: 300 }, { category_id: cat('Furniture'), amount: 700 }] };
  const [e, again] = [await owner.call('/expenses', 'POST', body, 201), await owner.call('/expenses', 'POST', body, 201)];
  assert.equal(e.id, again.id);
  const pay = { amount: 400, date: today(), method: 'Bank transfer', request_key: key() };
  await accountant.call(`/expenses/${e.id}/payments`, 'POST', pay, 201); await accountant.call(`/expenses/${e.id}/payments`, 'POST', pay, 201);
  await accountant.call(`/expenses/${e.id}/payments`, 'POST', { ...pay, amount: 600.01, request_key: key() }, 409);
  const d = await accountant.call(`/expenses/${e.id}`);
  assert.deepEqual([d.total, d.paid, d.state, d.vendor_name, d.lines.length], [100000, 40000, 'Partly paid', 'Demo Store', 2]);
  assert.equal((await accountant.call(`/expenses?category=${cat('Furniture')}&month=${MONTH}`)).items[0].part, 70000);
  await accountant.call('/expenses', 'POST', { ...body, vendor: 'DEMO STORE', request_key: key() }, 201);
  assert.equal(h.db.one("SELECT count(*) n FROM vendors WHERE name='demo store'")!.n, 1);
  await accountant.call('/expenses', 'POST', bill(cat('Salaries'), 5), 400);
  await accountant.call('/expenses', 'POST', bill(cat('Gas'), 5, { spent_on: addDays(today(), 1) }), 400);
});

test('an expense is corrected by a linked reversal that returns the money', async () => {
  const { owner, accountant, cat, h } = k, e = (await owner.call('/expenses', 'POST', bill(cat('Taxes'), 900, cash()), 201)).id;
  const spent = () => h.db.one("SELECT coalesce(sum(l.amount),0) n FROM expense_lines l JOIN expenses e ON e.id=l.expense_id WHERE e.status='Approved' AND l.category_id=?", cat('Taxes'))!.n;
  const r = await accountant.call(`/expenses/${e}/reverse`, 'POST', { reason: 'Entered twice' }, 201);
  assert.deepEqual([r.status, spent()], ['Pending', 90000]);
  await accountant.call(`/expenses/${e}/reverse`, 'POST', { reason: 'Again' }, 409);
  await k.manager.call(`/expenses/${r.id}/decision`, 'POST', { approve: true }, 403);
  await owner.call(`/expenses/${r.id}/decision`, 'POST', { approve: true });
  assert.equal(spent(), 0);
  assert.equal(h.db.one('SELECT sum(amount) n FROM expense_payments WHERE expense_id IN (?,?)', e, r.id)!.n, 0);
  assert.deepEqual([(await owner.call(`/expenses/${e}`)).state, (await owner.call(`/expenses/${r.id}`)).state], ['Reversed', 'Reversal']);
  await owner.call(`/expenses/${r.id}/reverse`, 'POST', { reason: 'x' }, 400);
  for (const sql of ['UPDATE expenses SET total=1', 'DELETE FROM expenses', 'UPDATE expense_lines SET amount=1', 'DELETE FROM expense_payments', "UPDATE expenses SET status='Rejected'"]) assert.throws(() => h.db.run(sql), /cannot be|already decided/, sql);
});

test('monthly bills are entered once for each month', async () => {
  const { accountant, owner, cat } = k;
  const { id } = await accountant.call('/recurring-bills', 'POST', { label: 'Demo internet', category_id: cat('Internet'), vendor: 'Demo ISP', amount: '', due_day: 10, first_month: MONTH }, 201);
  const body = bill(cat('Internet'), 50, { recurring_id: id, recurring_month: MONTH }), first = await accountant.call('/expenses', 'POST', body, 201);
  await accountant.call('/expenses', 'POST', { ...body, request_key: key() }, 409);
  assert.equal((await accountant.call('/recurring-bills')).items[0].expense_id, first.id);
  await owner.call(`/expenses/${first.id}/decision`, 'POST', { approve: false, note: 'Wrong amount' });
  await accountant.call('/expenses', 'POST', { ...body, request_key: key() }, 201);
  await accountant.call('/expenses', 'POST', { ...body, recurring_month: LAST, request_key: key() }, 400);
});

test('salaries: hidden from managers, never more than agreed, and paid in parts', async () => {
  const { owner, manager, accountant, h } = k;
  const { id } = await owner.call('/staff', 'POST', { name: 'Private Person', job: 'Guard', joined_on: `${LAST}-01`, salary: 30000 }, 201);
  await owner.call(`/staff/${id}/salary`, 'POST', { amount: 32000, starts_on: `${MONTH}-01` }, 201);
  await accountant.call(`/staff/${id}/salary`, 'POST', { amount: 99000, starts_on: today() }, 403);
  const pay = (c: Client, amount: number, over = {}, status = 201) => c.call(`/staff/${id}/pay`, 'POST', { month: LAST, amount, date: today(), method: 'Cash', request_key: key(), ...over }, status);
  await pay(accountant, 30000.01, {}, 400);
  await pay(accountant, 40000, { total: 40000, note: 'Bonus' }, 403);
  await pay(accountant, 10000);
  await pay(accountant, 20000);
  await pay(accountant, 1, {}, 400);
  await pay(accountant, 1, { month: previousMonth(LAST) }, 400);
  const e = h.db.one('SELECT * FROM expenses WHERE staff_id=?', id)!;
  assert.deepEqual([e.total, e.paid, e.spent_on], [3000000, 3000000, lastDay(LAST)]);
  await pay(owner, 35000, { month: MONTH, total: 35000 }, 400);
  await pay(owner, 35000, { month: MONTH, total: 35000, note: 'Bonus' });

  await manager.call('/staff', 'GET', undefined, 403); await manager.call(`/staff/${id}/pay`, 'POST', {}, 403);
  await manager.call(`/expenses/${e.id}`, 'GET', undefined, 404); await manager.call(`/expenses/${e.id}/payments`, 'POST', { amount: 1, date: today(), method: 'Cash', request_key: key() }, 404);
  const range = `from=${LAST}-01&to=${today()}`;
  await manager.call(`/reports/salaries?${range}`, 'GET', undefined, 403);
  for (const path of ['/expenses?pageSize=100', '/account-moves?pageSize=100', `/reports/vendors?${range}`, `/reports/income?${range}`, '/dashboard']) assert.ok(!JSON.stringify(await manager.call(path)).includes('Private Person'), path);
  const moves = (await manager.call('/account-moves?pageSize=100')).items;
  assert.ok(moves.some((m: any) => m.source === 'expense' && m.detail === 'Demo bill'), 'each movement says what it was for');
  assert.deepEqual(moves.filter((m: any) => m.kind === 'salaries').map((m: any) => m.amount), [-6500000], 'one total for the day');
});

test('accounts: opening balance, transfers, and a cash count with a reason', async () => {
  const x = await kit();
  try {
    const balances = async () => Object.fromEntries((await x.manager.call('/accounts')).accounts.map((a: any) => [a.method, a.balance]));
    await x.accountant.call('/cash-counts', 'POST', { counted: 1, request_key: key() }, 400);
    await x.accountant.call('/accounts/opening', 'POST', { method: 'Cash', amount: 1000, date: today() }, 403);
    await x.owner.call('/expenses', 'POST', bill(x.cat('Gas'), 50, { spent_on: addDays(today(), -3), ...cash(addDays(today(), -3)) }), 201);
    await x.owner.call('/accounts/opening', 'POST', { method: 'Cash', amount: 1000, date: today() });
    assert.equal((await balances()).Cash, 100000, 'the opening balance already includes earlier days');
    const move = { from: 'Cash', to: 'Bank transfer', amount: 300, date: today(), request_key: key() };
    await x.accountant.call('/transfers', 'POST', move, 201); await x.accountant.call('/transfers', 'POST', move, 201);
    await x.accountant.call('/transfers', 'POST', { ...move, to: 'Cash', request_key: key() }, 400);
    assert.deepEqual(await balances(), { Cash: 70000, 'Bank transfer': 30000, JazzCash: 0, Easypaisa: 0 });
    const f = figures(x.h.db, today(), today());
    assert.deepEqual([f.received, f.paid, f.receivedNet, f.accountsChange], [0, 0, 0, 0], 'a transfer is neither income nor spending');
    await x.accountant.call('/cash-counts', 'POST', { counted: 690, request_key: key() }, 400);
    assert.equal((await x.accountant.call('/cash-counts', 'POST', { counted: 690, reason: 'Change given', request_key: key() }, 201)).difference, -1000);
    assert.equal((await balances()).Cash, 69000);
    assert.equal((await x.accountant.call('/cash-counts', 'POST', { counted: 690, request_key: key() }, 201)).difference, 0);
    for (const sql of ['DELETE FROM transfers', 'UPDATE transfers SET amount=1', 'DELETE FROM cash_counts', 'UPDATE cash_counts SET counted=1']) assert.throws(() => x.h.db.run(sql), /cannot be/, sql);
  } finally { await x.h.close(); }
});

test('a closed month cannot change, and corrections go into the open month', async () => {
  const x = await kit();
  try {
    const s = await x.owner.call('/students', 'POST', { name: 'Closing', phone: '0' }, 201), u = await x.owner.call('/units', 'POST', { name: 'C', type: 'Hostel', capacity: 2, rent: 1 }, 201), date = `${LAST}-10`;
    await x.owner.call('/bookings', 'POST', { student_id: s.id, unit_id: u.id, start: `${LAST}-01`, end: `${MONTH}-01`, status: 'Confirmed' }, 201);
    await x.owner.call(`/students/${s.id}/plan`, 'POST', { kind: 'rent', amount: 1000, starts_on: '2020-01-01' }, 201);
    const waiting = await x.accountant.call('/expenses', 'POST', bill(x.cat('Gas'), 70, { spent_on: date }), 201);
    const close = (over = {}, status = 201) => x.owner.call('/month-closes', 'POST', { month: LAST, ...over }, status);
    await x.accountant.call('/month-closes', 'POST', { month: LAST }, 403);
    await close({ month: MONTH }, 400);
    assert.match(JSON.stringify(await close({}, 409)), /1 expenses waiting/);
    await x.owner.call(`/expenses/${waiting.id}/decision`, 'POST', { approve: true });
    assert.equal((await close({}, 409)).code, 'unbilled');
    const p = await x.owner.call(`/invoice-runs/preview?month=${LAST}`);
    await x.owner.call('/invoice-runs', 'POST', { month: LAST, due_date: date, expected_count: 1, expected_total: p.total }, 201);
    await close();
    await close({}, 409);

    const invoice = x.h.db.one('SELECT id FROM invoices')!.id as number, blocked = [
      ['/expenses', bill(x.cat('Gas'), 5, { spent_on: date })], ['/expenses', bill(x.cat('Gas'), 5, cash(date))], [`/expenses/${waiting.id}/payments`, { amount: 5, date, method: 'Cash', request_key: key() }],
      ['/payments', { student_id: s.id, amount: 5, date, method: 'Cash', request_key: key() }], ['/deposits', { student_id: s.id, amount: 5, date, method: 'Cash', request_key: key() }],
      ['/transfers', { from: 'Cash', to: 'JazzCash', amount: 5, date, request_key: key() }], ['/approvals', { type: 'cancel_invoice', subject_id: invoice, reason: 'x' }],
    ] as const;
    for (const [path, body] of blocked) assert.match(JSON.stringify(await x.owner.call(path, 'POST', body, 409)), /month is closed/, path);
    await x.owner.call('/budgets', 'PUT', { month: LAST, category_id: x.cat('Gas'), amount: 5 }, 409);
    assert.throws(() => x.h.db.run('DELETE FROM month_closes'), /cannot be opened/);

    await x.owner.call(`/invoices/${invoice}/charges`, 'POST', { label: 'Late', amount: 50 }, 201);
    await x.owner.call('/approvals', 'POST', { type: 'discount', subject_id: invoice, amount: 20, reason: 'x' }, 201);
    await x.owner.call(`/expenses/${waiting.id}/reverse`, 'POST', { reason: 'Wrong' }, 201);
    const f = (m: string) => { const y = figures(x.h.db, `${m}-01`, lastDay(m)); return [y.billed.reduce((a, b) => a + b.amount, 0), y.spending.reduce((a, b) => a + b.amount, 0)]; };
    assert.deepEqual([f(LAST), f(MONTH)], [[100000, 7000], [3000, -7000]]);
    assert.equal((await x.owner.call('/month-closes')).items[0].unchanged, true);
  } finally { await x.h.close(); }
});

test('bill photos are checked, stripped, encrypted, private, and included in backups', async () => {
  const { owner, warden, h, cat } = k, png = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#a33' } }).withExif({ IFD0: { Artist: 'HIDDEN-NAME' } }).jpeg().toBuffer();
  const { id } = await owner.call('/expenses', 'POST', bill(cat('Other'), 5), 201), mine = await warden.call('/expenses', 'POST', bill(cat('Other'), 6), 201);
  const send = (c: Client, e: number, body: Buffer, type = 'image/jpeg') => fetch(`${h.base}/api/expenses/${e}/photo`, { method: 'POST', body: new Uint8Array(body), headers: { Origin: h.base, 'Content-Type': type, 'X-CSRF-Token': c.csrf, Cookie: `session=${c.cookies.get('session')}` } });
  assert.equal((await send(owner, id, Buffer.from('<script>alert(1)</script>'))).status, 400);
  assert.equal((await send(owner, id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), 'image/png')).status, 400, 'the real type is checked');
  // Only the announced size is sent: the server refuses before the photo itself arrives.
  const tooBig = await new Promise<number>((done, reject) => {
    const r = request(`${h.base}/api/expenses/${id}/photo`, { method: 'POST', headers: { Origin: h.base, 'Content-Type': 'image/jpeg', 'Content-Length': 10_000_001, 'X-CSRF-Token': owner.csrf, Cookie: `session=${owner.cookies.get('session')}` } }, (x) => { done(x.statusCode!); r.destroy(); });
    r.on('error', reject); r.flushHeaders();
  });
  assert.equal(tooBig, 413);
  assert.equal((await send(warden, id, png)).status, 404);
  assert.equal((await send(warden, mine.id, png)).status, 201);
  const made: any = await (await send(owner, id, png)).json(), r = await owner.raw(`/api/files/${made.id}`), image = Buffer.from(await r.arrayBuffer()), meta = await sharp(image).metadata();
  assert.deepEqual([r.headers.get('content-type'), meta.format, meta.width, meta.exif], ['image/webp', 'webp', 1800, undefined]);
  await warden.call(`/files/${made.id}`, 'GET', undefined, 404);
  const name = h.db.one('SELECT name FROM files WHERE id=?', made.id)!.name as string, stored = readFileSync(resolve(h.config.dataDir, 'files', name));
  assert.ok(!stored.includes('WEBP') && !stored.includes('HIDDEN-NAME'), 'encrypted on disk');

  const backup = createBackup(h.db, h.config, 'manual'), target = resolve(h.config.dataDir, 'restored');
  assert.ok(existsSync(resolve(h.config.backupDir, 'files', name)));
  assert.deepEqual(restoreBackup(h.config.appKey, backup.file, target).photos, { copied: 2, missing: 0 });
  assert.deepEqual(readFileSync(resolve(target, 'files', name)), stored);
  assert.equal(readdirSync(resolve(target, 'files')).length, 2);
  rmSync(target, { recursive: true });
});

test('reports: received figures always explain the change in the accounts, and the statement matches the balance', async () => {
  const { owner, accountant, cat, h } = k;
  const s = await owner.call('/students', 'POST', { name: '=cmd|x', phone: '0' }, 201);
  await accountant.call('/payments', 'POST', { student_id: s.id, amount: 700, date: today(), method: 'JazzCash', request_key: key() }, 201);
  h.db.run("INSERT INTO invoices(number,student_id,month,state,issued_on,created_at) VALUES(1,?,?,'Issued',?,?)", s.id, MONTH, today(), new Date().toISOString());
  h.db.run("INSERT INTO invoice_lines(invoice_id,kind,label,amount,created_at) VALUES((SELECT id FROM invoices WHERE number=1),'rent','Rent',50000,?)", new Date().toISOString());
  await accountant.call('/deposits', 'POST', { student_id: s.id, amount: 100, date: today(), method: 'Cash', request_key: key() }, 201);
  await owner.call(`/students/${s.id}/settlement`, 'POST', { reason: 'Leaving', method: 'Cash', request_key: key(), deductions: [{ label: 'Key', amount: 25 }] }, 201);
  await accountant.call('/transfers', 'POST', { from: 'Cash', to: 'JazzCash', amount: 5, date: today(), request_key: key() }, 201);
  const f = figures(h.db, '2020-01-01', today());
  assert.equal(f.receivedNet + f.deposits + f.counts, f.accountsChange);
  assert.equal(f.kept, 2500);
  const range = `from=${MONTH}-01&to=${today()}`, st = await accountant.call(`/reports/statement?${range}&student=${s.id}`), a = await accountant.call(`/students/${s.id}/account`);
  assert.equal(st.sections[0].total.balance, a.due - a.credit);
  assert.equal(st.sections[1].total.amount, 0);
  await accountant.call(`/reports/statement?${range}`, 'GET', undefined, 400);
  for (const name of ['income', 'cash-flow', 'budget', 'collections', 'occupancy', 'vendors', 'salaries']) assert.ok((await accountant.call(`/reports/${name}?${range}`)).sections.length, name);
  const r = await accountant.raw(`/api/reports/statement?${range}&student=${s.id}&format=csv`), csv = await r.text();
  assert.match(r.headers.get('content-disposition')!, /attachment; filename="statement-/);
  assert.match(csv, /Statement for =cmd\|x/);
  assert.match(csv, /,-?\d+(\.\d+)?\r\n/);
  for (const [bad, safe] of [['=1+1', "'=1+1"], ['+92', "'+92"], ['-1', "'-1"], ['@x', "'@x"], ['\t=1', "'\t=1"], ['a,"b"', '"a,""b"""'], ['=a,b', '"\'=a,b"'], ['fine', 'fine']]) assert.equal(csvText(bad), safe);
  await owner.call('/expenses', 'POST', bill(cat('Other'), 5, { vendor: '=HYPERLINK("x")', description: '+SUM(A1)' }), 201);
  const vendorCsv = await (await accountant.raw(`/api/reports/vendors?${range}&format=csv`)).text();
  assert.ok(vendorCsv.includes('"\'=HYPERLINK(""x"")"') && vendorCsv.includes("'+SUM(A1)") && !/(^|,)=/m.test(vendorCsv));
});

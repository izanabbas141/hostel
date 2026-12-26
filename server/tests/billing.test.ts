import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { businessTotals } from '../db/migrate.ts';
import { addDays, today } from '../lib/dates.ts';
import { reminder, whatsappNumber } from '../lib/reminders.ts';
import { prorate, roundTo } from '../modules/billing/core.ts';
import { harness, type Client, type Harness } from './helpers.ts';

let h: Harness, owner: Client, accountant: Client, n = 0;
before(async () => { h = await harness(); owner = await h.as('owner'); accountant = await h.as('accountant'); });
after(() => h.close());

const MONTH = today().slice(0, 7), DUE = addDays(today(), 10), key = () => `request-key-${String(++n).padStart(8, '0')}`;
const last = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 1)).toISOString().slice(0, 10);
interface PlanItem { kind: string; amount: number; label?: string; billing?: string; prorate?: boolean; starts_on?: string }

/** A resident staying for the given dates, with a plan. */
async function resident(name: string, plan: PlanItem[], start = `${MONTH}-01`, end = last(MONTH)) {
  const s = await owner.call('/students', 'POST', { name, phone: '0300 1234567' }, 201), u = await owner.call('/units', 'POST', { name: `Room ${name}`, type: 'Hostel', capacity: 1, rent: 1 }, 201);
  await owner.call('/bookings', 'POST', { student_id: s.id, unit_id: u.id, start, end, status: 'Confirmed' }, 201);
  const items: number[] = [];
  for (const p of plan) items.push((await owner.call(`/students/${s.id}/plan`, 'POST', { starts_on: '2020-01-01', ...p }, 201)).id);
  return { id: s.id as number, items };
}
async function run(c: Client, month = MONTH, due = DUE, draft = false) {
  const p = await c.call(`/invoice-runs/preview?month=${month}`);
  return { p, r: await c.call('/invoice-runs', 'POST', { month, due_date: due, draft, expected_count: p.ready.length, expected_total: p.total }, 201) };
}
const invoiceFor = async (id: number) => (await accountant.call(`/invoices?student=${id}`)).items[0];
const pay = (c: Client, student_id: number, amount: number, over = {}, status = 201) => c.call('/payments', 'POST', { student_id, amount, date: today(), method: 'Cash', request_key: key(), ...over }, status);

test('case 1, billing: charges, part payment, late fee, full payment and a reversal', async () => {
  const r = await resident('Case One', [{ kind: 'rent', amount: 18000 }, { kind: 'mess', amount: 9000 }, { kind: 'electricity', amount: 1500 }, { kind: 'discount', amount: 1500 }]);
  await run(accountant);
  let i = await invoiceFor(r.id);
  assert.deepEqual([i.total, i.status], [2700000, 'Issued']);

  const first = await pay(accountant, r.id, 10000);
  i = await invoiceFor(r.id);
  assert.deepEqual([i.balance, i.status], [1700000, 'Partly paid']);

  await owner.call('/settings', 'PUT', { 'fees.late_fee': 50000 });
  await owner.call(`/invoices/${i.id}/due-date`, 'PUT', { due_date: addDays(today(), -3) });
  assert.equal((await invoiceFor(r.id)).status, 'Overdue');
  assert.equal((await accountant.call('/late-fees', 'POST', { invoice_ids: [i.id] }, 201)).added, 1);
  assert.equal((await accountant.call('/late-fees', 'POST', { invoice_ids: [i.id] }, 201)).added, 0, 'a late fee is added once');
  assert.equal((await invoiceFor(r.id)).balance, 1750000);

  await pay(accountant, r.id, 17500);
  i = await invoiceFor(r.id);
  assert.deepEqual([i.balance, i.status], [0, 'Paid']);

  assert.equal((await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: first.id, reason: 'Wrong resident' }, 201)).status, 'Approved');
  assert.equal((await invoiceFor(r.id)).balance, 1000000);
  const all = (await accountant.call(`/payments?student=${r.id}&sort=receipt`)).items;
  assert.deepEqual(all.map((p: any) => [p.kind, p.amount]), [['payment', 1000000], ['payment', 1750000], ['reversal', -1000000]]);
  assert.equal(all[2].reverses_no, all[0].receipt_no);
  await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: first.id, reason: 'Again' }, 409);
});

test('case 2, proration: 18,000 for 10 days of a 30-day month is 6,000', async () => {
  assert.equal(prorate(1800000, 10, 30), 600000);
  assert.equal(prorate(1800000, 10, 31), 580645);
  assert.deepEqual([roundTo(580645, 10), roundTo(580645, 100), roundTo(580645, null)], [581000, 580000, 580645]);
  const r = await resident('Case Two', [{ kind: 'rent', amount: 18000, prorate: true }, { kind: 'parking', amount: 1000 }], '2026-09-21', '2026-10-01');
  await run(accountant, '2026-09', '2026-09-30');
  const i = await accountant.call(`/invoices/${(await invoiceFor(r.id)).id}`);
  assert.deepEqual(i.lines.map((l: any) => [l.kind, l.amount, l.detail]), [['rent', 600000, '10 of 30 days'], ['parking', 100000, '']]);
});

test('case 4, deposit: held separately, never counted as a fee payment', async () => {
  const r = await resident('Case Four', []), before = businessTotals(h.db);
  await accountant.call('/deposits', 'POST', { student_id: r.id, amount: 50000, date: today(), method: 'Cash', request_key: key() }, 201);
  const now = businessTotals(h.db);
  assert.deepEqual([now.receivedPaisa, now.billedPaisa], [before.receivedPaisa, before.billedPaisa]);
  assert.deepEqual(await accountant.call(`/students/${r.id}/account`).then((a) => [a.deposit, a.credit, a.due]), [5000000, 0, 0]);
});

test('case 5, double action: one payment, one deposit and one set of invoices', async () => {
  const r = await resident('Case Five', [{ kind: 'rent', amount: 100 }]), k = key(), body = { student_id: r.id, amount: 60, date: today(), method: 'Cash', request_key: k };
  const preview = await accountant.call(`/invoice-runs/preview?month=${MONTH}`), order = { month: MONTH, due_date: DUE, expected_count: preview.ready.length, expected_total: preview.total };
  const runs = await Promise.all([accountant.call('/invoice-runs', 'POST', order, 201), owner.call('/invoice-runs', 'POST', order, 201)]);
  assert.deepEqual(runs.map((x) => x.created).sort(), [0, 1]);
  const [a, b] = await Promise.all([accountant.call('/payments', 'POST', body, 201), accountant.call('/payments', 'POST', body, 201)]);
  assert.equal(a.id, b.id);
  assert.equal((await accountant.call(`/payments?student=${r.id}`)).total, 1);
  assert.equal((await invoiceFor(r.id)).balance, 4000);
  await accountant.call('/payments', 'POST', { ...body, amount: 61 }, 409);
  await accountant.call('/payments', 'POST', { ...body, request_key: undefined }, 400);
});

test('invoices: preview, missing readings, drafts, price changes and stale previews', async () => {
  const r = await resident('Metered', [{ kind: 'electricity', amount: 55.5, billing: 'metered' }, { kind: 'rent', amount: 1000 }]);
  const none = await resident('No Plan', []);
  let p = await accountant.call(`/invoice-runs/preview?month=${MONTH}`);
  assert.deepEqual(p.waiting.map((w: any) => w.name).filter((x: string) => ['Metered', 'No Plan'].includes(x)), ['Metered', 'No Plan']);
  await accountant.call(`/plan-items/${r.items[0]}/readings`, 'PUT', { month: MONTH, previous: '1200', current: '1100' }, 400);
  await accountant.call(`/plan-items/${r.items[0]}/readings`, 'PUT', { month: MONTH, previous: '1200', current: '1220.5' });
  p = await accountant.call(`/invoice-runs/preview?month=${MONTH}`);
  const built = p.ready.find((x: any) => x.student_id === r.id);
  assert.deepEqual([built.lines[0].amount, built.total], [113775, 213775], '20.5 units at 55.50');
  await accountant.call('/invoice-runs', 'POST', { month: MONTH, due_date: DUE, expected_count: p.ready.length, expected_total: p.total + 1 }, 409);
  await run(accountant, MONTH, DUE, true);
  const draft = await invoiceFor(r.id);
  assert.deepEqual([draft.status, draft.number], ['Draft', null]);
  assert.ok(!(await accountant.call('/dues?q=Metered')).total, 'a draft is not owed yet');
  await accountant.call(`/plan-items/${r.items[0]}/readings`, 'PUT', { month: MONTH, previous: 0, current: 1 }, 409);

  // A later price does not touch this invoice, and the new month uses the new price.
  const next = last(MONTH);
  await accountant.call(`/plan-items/${r.items[1]}/prices`, 'POST', { amount: 1200, starts_on: next }, 201);
  await accountant.call(`/plan-items/${r.items[1]}/prices`, 'POST', { amount: 1300, starts_on: next }, 400);
  await accountant.call(`/invoices/${draft.id}/issue`, 'POST', { due_date: DUE });
  assert.equal((await invoiceFor(r.id)).total, 213775);
  assert.ok((await invoiceFor(r.id)).number > 0);
  const discarded = await resident('Discard', [{ kind: 'rent', amount: 5 }]);
  await run(accountant, MONTH, DUE, true);
  await accountant.call(`/invoices/${(await invoiceFor(discarded.id)).id}/discard`, 'POST', {});
  assert.ok((await accountant.call(`/invoice-runs/preview?month=${MONTH}`)).ready.some((x: any) => x.student_id === discarded.id), 'a discarded draft can be made again');
  assert.ok(none.id);
});

test('one payment covers several months, the rest becomes credit, and the next invoice uses it', async () => {
  const r = await resident('Credit', [{ kind: 'rent', amount: 1000 }], '2026-07-01', '2026-10-01');
  await run(accountant, '2026-07', '2026-07-10'); await run(accountant, '2026-08', '2026-08-10');
  const p = await pay(accountant, r.id, 2600);
  assert.deepEqual(p.invoices.map((i: any) => [i.month, i.amount]), [['2026-07', 100000], ['2026-08', 100000]]);
  assert.equal(p.credit, 60000);
  await run(accountant, '2026-09', '2026-09-10');
  assert.deepEqual(await accountant.call(`/students/${r.id}/account`).then((a) => [a.due, a.credit]), [40000, 0]);
  await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: p.id, reason: 'Bounced' }, 201);
  assert.deepEqual(await accountant.call(`/students/${r.id}/account`).then((a) => [a.due, a.credit]), [300000, 0]);
});

test('staff ask, the owner decides, and nobody else can', async () => {
  const r = await resident('Approval', [{ kind: 'rent', amount: 1000 }]);
  await run(accountant);
  const i = await invoiceFor(r.id), ask = { type: 'discount', subject_id: i.id, amount: 200, reason: 'Hardship' };
  await accountant.call('/approvals', 'POST', { ...ask, reason: '' }, 400);
  await accountant.call('/approvals', 'POST', { ...ask, amount: 1000.01 }, 400);
  assert.equal((await accountant.call('/approvals', 'POST', ask, 201)).status, 'Pending');
  await accountant.call('/approvals', 'POST', ask, 409);
  assert.equal((await invoiceFor(r.id)).total, 100000, 'nothing changes while it waits');
  const { id } = (await owner.call('/approvals?status=Pending')).items[0];
  await accountant.call(`/approvals/${id}/decision`, 'POST', { approve: true }, 403);
  await owner.call(`/approvals/${id}/decision`, 'POST', { approve: false }, 400);
  await owner.call(`/approvals/${id}/decision`, 'POST', { approve: true });
  await owner.call(`/approvals/${id}/decision`, 'POST', { approve: true }, 409);
  assert.equal((await invoiceFor(r.id)).total, 80000);
  await accountant.call(`/students/${r.id}/plan`, 'POST', { kind: 'discount', amount: 5, starts_on: today() }, 403);

  const p = await pay(accountant, r.id, 100);
  await owner.call('/approvals', 'POST', { type: 'cancel_invoice', subject_id: i.id, reason: 'Mistake' }, 400);
  await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: p.id, reason: 'Mistake' }, 201);
  await owner.call('/approvals', 'POST', { type: 'cancel_invoice', subject_id: i.id, reason: 'Mistake' }, 201);
  assert.equal((await accountant.call(`/students/${r.id}/account`)).due, 0);
});

/** Leaves with a deposit of 10,000 and unpaid rent of 3,000. */
async function leaver(name: string) {
  const r = await resident(name, [{ kind: 'rent', amount: 3000 }]);
  await run(accountant);
  await accountant.call('/deposits', 'POST', { student_id: r.id, amount: 10000, date: today(), method: 'Cash', request_key: key() }, 201);
  return r.id;
}
const checkout = (over = {}) => ({ reason: 'End of stay', method: 'Cash', request_key: key(), deductions: [{ label: 'Broken chair', amount: 1500 }], ...over });
const accountOf = async (id: number) => { const a = await accountant.call(`/students/${id}/account`); return [a.due, a.credit, a.deposit]; };
const waiting = async (id: number) => (await owner.call('/approvals?status=Pending&pageSize=100')).items.find((x: any) => x.type === 'check_out' && x.student_id === id);

for (const role of ['manager', 'accountant'] as const) test(`check-out: the ${role} only prepares it, and the owner makes it final`, async () => {
  const staff = await h.as(role), id = await leaver(`Leaving ${role}`), path = `/students/${id}/settlement`, body = checkout({ date: addDays(today(), -2) });
  const count = (table: string) => h.db.one(`SELECT count(*) n FROM ${table}`)!.n as number, before = [count('payments'), count('deposit_entries'), count('settlements')];
  await staff.call(path, 'POST', { ...body, deductions: [{ label: 'Too much', amount: 7000.01 }] }, 400);
  await staff.call(path, 'POST', { ...body, reason: '' }, 400);
  assert.deepEqual(await staff.call(path, 'POST', body, 201), { ok: true, status: 'Pending', settlement_id: null });
  assert.equal((await staff.call(path, 'POST', body, 201)).status, 'Pending', 'a double click prepares it once');
  await staff.call(path, 'POST', checkout(), 409);
  assert.deepEqual([count('payments'), count('deposit_entries'), count('settlements')], before, 'no money moved');
  assert.deepEqual(await accountOf(id), [300000, 0, 1000000]);

  const a = await waiting(id), shown = JSON.parse(a.checkout);
  assert.deepEqual([a.amount, shown.deposit, shown.dues, shown.refund, shown.items], [550000, 1000000, 300000, 550000, [{ label: 'Broken chair', amount: 150000 }]]);
  for (const c of [staff, await h.as('manager'), await h.as('accountant'), await h.as('warden'), await h.as('resident')]) await c.call(`/approvals/${a.id}/decision`, 'POST', { approve: true }, 403);
  await staff.call('/approvals', 'POST', { type: 'check_out', subject_id: a.subject_id, reason: 'x' }, 400);
  assert.equal(count('settlements'), before[2]);

  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: true });
  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: true }, 409);
  const done = await staff.call(path, 'POST', body, 201), slip = await staff.call(`/settlements/${done.settlement_id}`);
  assert.deepEqual([slip.deposit, slip.dues, slip.deductions, slip.refund, slip.still_due, slip.settled_on], [1000000, 300000, 150000, 550000, 0, today()], 'dated the day the owner approved');
  assert.match(slip.prepared_name, new RegExp(role)); assert.match(slip.recorded_name, /owner/);
  assert.deepEqual(await accountOf(id), [0, 0, 0]);
  assert.equal((await invoiceFor(id)).status, 'Paid');
  assert.equal(count('settlements'), before[2]! + 1);
  const [fromDeposit] = (await accountant.call(`/payments?student=${id}`)).items;
  await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: fromDeposit.id, reason: 'x' }, 400);
  assert.deepEqual(h.db.all("SELECT action,role FROM audit_log WHERE entity='check_out' AND entity_id=? ORDER BY id", String(a.subject_id)).map((x) => ({ ...x })), [{ action: 'request', role }, { action: 'approve', role: 'owner' }]);
});

test('check-out: a rejected one moves nothing and can be prepared again', async () => {
  const id = await leaver('Rejected'), path = `/students/${id}/settlement`;
  await accountant.call(path, 'POST', checkout(), 201);
  const a = await waiting(id);
  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: false }, 400);
  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: false, note: 'The chair was already broken' });
  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: true }, 409);
  assert.deepEqual(await accountOf(id), [300000, 0, 1000000]);
  await accountant.call(path, 'POST', checkout({ deductions: [] }), 201);
  assert.equal((await waiting(id)).amount, 700000);
});

test('check-out: the owner cannot approve figures that changed after they were prepared', async () => {
  const id = await leaver('Changed'), path = `/students/${id}/settlement`;
  await accountant.call(path, 'POST', checkout(), 201);
  const a = await waiting(id);
  await pay(accountant, id, 1000);
  const r = await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: true }, 409);
  assert.match(JSON.stringify(r), /changed after the check-out was prepared/);
  assert.equal((await waiting(id)).status, 'Pending', 'the failed approval was undone');
  assert.deepEqual(await accountOf(id), [200000, 0, 1000000]);
  await owner.call(`/approvals/${a.id}/decision`, 'POST', { approve: false, note: 'Prepare again' });
  await accountant.call(path, 'POST', checkout(), 201);
  await owner.call(`/approvals/${(await waiting(id)).id}/decision`, 'POST', { approve: true });
  assert.deepEqual(await accountOf(id), [0, 0, 0]);
});

test('check-out: the owner can do it alone with a reason, and credit is refunded too', async () => {
  const c = await resident('Leaving With Credit', []), p = await pay(accountant, c.id, 500), path = `/students/${c.id}/settlement`, date = addDays(today(), -1);
  await owner.call(path, 'POST', checkout({ deductions: [], reason: ' ' }), 400);
  const r = await owner.call(path, 'POST', checkout({ deductions: [], date }), 201);
  assert.equal(r.status, 'Approved');
  assert.equal((await owner.call(`/settlements/${r.settlement_id}`)).settled_on, date);
  assert.deepEqual(await accountOf(c.id), [0, 0, 0]);
  await owner.call('/approvals', 'POST', { type: 'reverse_payment', subject_id: p.id, reason: 'x' }, 400);
});

test('check-out: the database itself refuses one without the owner', async () => {
  const id = await leaver('Direct'), manager = h.db.one("SELECT id FROM users WHERE role='manager'")!.id as number;
  await accountant.call(`/students/${id}/settlement`, 'POST', checkout(), 201);
  const c = h.db.one('SELECT * FROM checkouts WHERE student_id=?', id)!;
  const settle = (checkoutId: number | null, refund = c.refund) => h.db.run("INSERT INTO settlements(student_id,settled_on,deposit,credit,dues,deductions,refund,still_due,method,reference,recorded_name,request_key,created_at,checkout_id) VALUES(?,?,?,?,?,?,?,?,'Cash','','x',?,'t',?)",
    id, today(), c.deposit, c.credit, c.dues, c.deductions, refund, c.still_due, key(), checkoutId);
  assert.throws(() => settle(null), /owner must approve/);
  assert.throws(() => settle(c.id), /owner must approve/, 'still waiting');
  assert.throws(() => h.db.run("INSERT INTO deposit_entries(number,student_id,kind,amount,entry_date,recorded_name,created_at) VALUES((SELECT max(number)+1 FROM deposit_entries),?,'refund',-100,?,'x','t')", id, today()), /only paid out by a check-out/);
  assert.throws(() => h.db.run('UPDATE checkouts SET refund=1'), /cannot be changed/);
  assert.throws(() => h.db.tx(() => { h.db.run("UPDATE approvals SET status='Approved',decided_by=? WHERE type='check_out' AND subject_id=?", manager, c.id); settle(c.id); }), /owner must approve/, 'approved by someone who is not an owner');
  assert.throws(() => h.db.tx(() => { h.db.run("UPDATE approvals SET status='Approved',decided_by=(SELECT id FROM users WHERE role='owner') WHERE type='check_out' AND subject_id=?", c.id); settle(c.id, c.refund + 1); }), /owner must approve/, 'a different refund');
  assert.deepEqual(await accountOf(id), [300000, 0, 1000000]);
});

test('imported invoices keep an empty due date and never get a late fee', async () => {
  const other = await harness();
  try {
    const c = await other.as('owner'), s = await c.call('/students', 'POST', { name: 'Imported', phone: '0' }, 201);
    other.db.run("INSERT INTO invoices(id,number,student_id,month,state,imported,created_at) VALUES(1,1,?,'2026-10','Issued',1,'t')", s.id);
    other.db.run("INSERT INTO invoice_lines(invoice_id,kind,label,amount,created_at) VALUES(1,'custom','Monthly fee',100000,'t')");
    await c.call('/settings', 'PUT', { 'fees.late_fee': 50000, 'fees.due_day': 5, 'fees.grace_days': 0 });
    assert.deepEqual((await c.call('/late-fees')).items, []);
    assert.equal((await c.call('/late-fees', 'POST', { invoice_ids: [1] }, 201)).added, 0);
    const i = await c.call('/invoices/1');
    assert.deepEqual([i.due_date, i.balance, i.status], [null, 100000, 'Issued']);
  } finally { await other.close(); }
});

test('dues are split by age, grace days count, and the parts add up', async () => {
  const other = await harness();
  try {
    const c = await other.as('owner'), warden = await other.as('warden');
    const s = await c.call('/students', 'POST', { name: 'Ages', phone: '0300 1234567' }, 201);
    [[null, 1], [0, 2], [-4, 4], [-30, 8], [-31, 16], [-60, 32], [-61, 64]].forEach(([days, amount], k) => {
      other.db.run("INSERT INTO invoices(number,student_id,month,state,due_date,created_at) VALUES(?,?,?,'Issued',?,'t')", k + 1, s.id, `2025-0${k + 1}`, days === null ? null : addDays(today(), days!));
      other.db.run("INSERT INTO invoice_lines(invoice_id,kind,label,amount,created_at) VALUES(?,'rent','Rent',?,'t')", k + 1, amount!);
    });
    const ages = async () => { const t = (await warden.call('/dues')).totals; return [t.no_date, t.current, t.d30, t.d60, t.d61, t.balance]; };
    assert.deepEqual(await ages(), [1, 2, 12, 48, 64, 127]);
    await c.call('/settings', 'PUT', { 'fees.grace_days': 5 });
    assert.deepEqual(await ages(), [1, 6, 8, 48, 64, 127]);
    const r = await warden.call(`/dues/${s.id}/reminders`);
    assert.equal(r.whatsapp, '923001234567');
    for (const t of Object.values(r.texts) as string[]) assert.ok(t.includes('PKR 1.27') && t.includes('Ages') && t.includes('VIP Cheema Brand Boys Hostels and Flats'), t);
    await warden.call('/invoices', 'GET', undefined, 403);
    assert.equal((await warden.call('/dashboard')).fees, undefined);
  } finally { await other.close(); }
});

test('reminders: three languages from the same facts, and careful phone numbers', () => {
  const f = { hostel: 'H', name: 'Ali', balance: 1700000, months: ['2026-11', '2026-12'], due: '2026-12-10', late: true };
  assert.equal(reminder(f, 'en'), 'Assalam o Alaikum Ali,\nYour unpaid balance at H is PKR 17,000 for November 2026 and December 2026.\nIt was due on 10 December 2026.\nPlease pay it, or tell us if you have already paid. Thank you.');
  assert.match(reminder(f, 'roman'), /baqi fees PKR 17,000 hai.*\n.*10 December 2026 thi/);
  assert.match(reminder(f, 'ur'), /نومبر 2026 اور دسمبر 2026.*PKR 17,000/);
  assert.doesNotMatch(reminder({ ...f, due: null }, 'en'), /due on/);
  for (const [phone, link] of [['0300-1234567', '923001234567'], ['+92 300 1234567', '923001234567'], ['00923001234567', '923001234567'], ['3001234567', '923001234567'], ['+44 7700 900123', '447700900123'], ['12345', null], ['051 1234567', null]] as const)
    assert.equal(whatsappNumber(phone), link, phone);
});

test('case 7, access: a resident sees only their own invoices and receipts', async () => {
  const mine = await h.as('resident'), id = h.db.one("SELECT max(student_id) id FROM users WHERE role='resident'")!.id as number;
  const paid = await pay(accountant, id, 10), theirs = (await accountant.call('/payments?q=Case')).items[0], invoice = (await accountant.call('/invoices?q=Case')).items[0];
  assert.deepEqual((await mine.call('/me/payments')).items.map((p: any) => p.id), [paid.id]);
  await mine.call(`/me/payments/${paid.id}`);
  await mine.call(`/me/payments/${theirs.id}`, 'GET', undefined, 404);
  await mine.call(`/me/invoices/${invoice.id}`, 'GET', undefined, 404);
  await mine.call(`/me/invoices?student=${invoice.student_id}`).then((r) => assert.equal(r.total, 0));
  await mine.call(`/invoices/${invoice.id}`, 'GET', undefined, 403);
  await mine.call('/me/account?student_id=1').then((a) => assert.equal(a.credit, 1000));
});

test('payments cannot be edited or deleted, receipt numbers have no gaps, and all totals agree', async () => {
  for (const sql of ['UPDATE payments SET amount=1', 'DELETE FROM payments', 'DELETE FROM allocations', 'UPDATE invoice_lines SET amount=1', 'DELETE FROM invoices', 'UPDATE deposit_entries SET amount=1', 'DELETE FROM settlements'])
    assert.throws(() => h.db.run(sql), /cannot be/, sql);
  await pay(accountant, 1, 10, { date: addDays(today(), 1) }, 400);
  await pay(accountant, 999999, 10, {}, 400);
  await pay(accountant, 1, 0, {}, 400);
  const r = h.db.one('SELECT count(*) n,max(receipt_no) top,min(receipt_no) low FROM payments')!;
  assert.deepEqual([r.top, r.low], [r.n, 1]);
  assert.equal(h.db.one('SELECT count(*) n FROM invoices i WHERE total!=(SELECT coalesce(sum(amount),0) FROM invoice_lines WHERE invoice_id=i.id) OR paid!=(SELECT coalesce(sum(amount),0) FROM allocations WHERE invoice_id=i.id)')!.n, 0);
});

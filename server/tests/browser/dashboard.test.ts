/** Drives the real pages in an installed browser. Set BROWSER_CHANNEL=chrome to use Chrome instead of Edge. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { chromium, type Browser, type Page } from 'playwright-core';
import { ROOT } from '../../config.ts';
import { totpAt, totpStep } from '../../lib/totp.ts';
import { addDays, previousMonth, today } from '../../lib/dates.ts';
import { addUser, GOOD_PASSWORD, harness, type Harness } from '../helpers.ts';

const shots = resolve(process.env.SHOTS_DIR || resolve(ROOT, 'previews'));
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const WIDTHS = [360, 390, 768, 1024, 1440];
let h: Harness, browser: Browser, page: Page;
const problems: string[] = [];

before(async () => {
  mkdirSync(shots, { recursive: true });
  h = await harness();
  await addUser(h.db, 'demo.owner', 'owner');
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // The public photos are on another site until stage 5, so the test does not depend on the internet.
  await page.route(/unsplash|google\.com/, (r) => r.abort());
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|40[01] /.test(m.text())) problems.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => problems.push(e.message));
});
after(async () => { await browser?.close(); await h?.close(); });

async function accessible(where: string) {
  await page.evaluate(axe);
  const found = await page.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }))
    .violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(' ')).slice(0, 4).join(' | ')}`));
  assert.deepEqual(found, [], `accessibility problems on ${where}`);
}
async function fits(where: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `${where} scrolls sideways by ${over}px at ${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
const shot = async (name: string) => {
  await page.screenshot({ path: resolve(shots, `${name}-desktop.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: resolve(shots, `${name}-mobile.png`), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
};
const save = async (name = 'Save') => { await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); };

test('the owner signs in, protects the account and runs the records', { timeout: 180_000 }, async () => {
  await page.goto(h.base + '/admin');
  await page.getByLabel('Username').fill('demo.owner');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Incorrect username or password').waitFor();
  await accessible('sign in'); await fits('sign in'); await shot('sign-in');
  await page.getByLabel('Password').fill(GOOD_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('img', { name: /QR code/ }).waitFor();
  await page.getByText('Cannot scan it?').click();
  const secret = (await page.locator('.secret').innerText()).replace(/\s/g, '');
  await accessible('authenticator setup'); await fits('authenticator setup');
  await page.getByLabel(/6-digit code/).fill(totpAt(secret, totpStep()));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.locator('.codes li').first().waitFor();
  assert.equal(await page.locator('.codes li').count(), 10);
  await page.getByLabel('I have saved these codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { name: 'Hello, demo.owner' }).waitFor();
  await accessible('empty home');

  await page.getByRole('link', { name: 'Rooms and flats' }).click();
  for (const [name, type, capacity, rent] of [['Demo 101', 'Hostel', '3', '18000'], ['Demo 102', 'Hostel', '2', '20000.50'], ['Demo Flat 1', 'Flat', '1', '45000']] as const) {
    await page.getByRole('button', { name: 'Add room or flat' }).click();
    await page.getByLabel('Room or flat number').fill(name);
    await page.getByRole('dialog').getByLabel('Type', { exact: true }).selectOption(type);
    await page.getByLabel('Residents it can hold').fill(capacity);
    await page.getByLabel('Monthly rate').fill(rent);
    await save();
  }
  await page.getByText('PKR 20,000.50').waitFor();
  await accessible('rooms'); await fits('rooms'); await shot('rooms');

  // A mistake is explained beside its field, and unsaved work is not thrown away.
  await page.getByRole('button', { name: 'Add room or flat' }).click();
  await page.getByLabel('Room or flat number').fill('Demo 103');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('This is required.').waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('Your changes are not saved.').waitFor();
  await accessible('form with an error');
  await page.getByRole('button', { name: 'Discard them' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  await page.getByRole('link', { name: 'Residents', exact: true }).click();
  for (const name of ['Demo Resident One', 'Demo Resident Two']) {
    await page.getByRole('button', { name: 'Add resident' }).click();
    await page.getByLabel('Full name').fill(name);
    await page.getByLabel('Phone', { exact: true }).fill('0300 0000000');
    await save();
  }
  await page.getByLabel('Search by name, phone or email').fill('two');
  await page.getByText('1 record').waitFor();

  await page.getByRole('link', { name: 'Bookings' }).click();
  await page.getByRole('button', { name: 'Add booking' }).click();
  await page.getByRole('dialog').getByLabel('Resident', { exact: true }).selectOption({ label: 'Demo Resident One, 0300 0000000' });
  await page.getByLabel('Room or flat', { exact: true }).selectOption({ label: 'Demo 101, 3 of 3 free today' });
  await page.getByLabel('Check-in').fill(today());
  await page.getByLabel('Check-out').fill(addDays(today(), 5));
  await save();
});

/** Page sizes of a PDF in millimetres, as the browser would send them to a printer. */
async function printed() {
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  return [...pdf.matchAll(/\/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])].map((n) => Math.round((n * 25.4) / 72)));
}

test('fees: plan, invoice, one-screen payment, printing, dues, approval and check-out', { timeout: 240_000 }, async () => {
  const dialog = page.getByRole('dialog');
  await page.addInitScript(() => { (window as any).printCalls = 0; window.print = () => { (window as any).printCalls++; }; });
  await page.goto(h.base + '/admin');
  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await page.getByRole('link', { name: 'Create monthly invoices' }).click();
  await page.getByText('1 resident not ready').waitFor();
  await accessible('create invoices, waiting'); await fits('create invoices, waiting');
  await page.getByRole('link', { name: 'Open fee plan' }).click();
  await page.getByText('No fee plan yet').waitFor();
  await page.getByRole('button', { name: 'Add to plan' }).click();
  assert.equal(await dialog.getByLabel(/^Price/).inputValue(), '18000', 'the room rate is suggested');
  await accessible('fee plan form');
  await save();
  await page.getByText('Added to the plan.').waitFor();

  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await page.getByRole('link', { name: 'Create monthly invoices' }).click();
  await page.getByText(/Ready: 1 invoice/).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Issue 1 invoice' }).isDisabled(), 'a due date is needed first');
  await page.getByLabel(/^Due date/).fill(addDays(today(), 3));
  await accessible('create invoices'); await fits('create invoices'); await shot('create-invoices');
  await page.getByRole('button', { name: 'Issue 1 invoice' }).click();
  await page.getByRole('link', { name: 'INV-000001' }).click();
  await page.getByRole('heading', { name: 'INV-000001' }).waitFor();
  await page.getByRole('button', { name: 'Add a charge' }).click();
  await dialog.getByLabel('What is it for?').fill('Demo laundry');
  await dialog.getByLabel('Amount').fill('7000');
  await save();
  await page.getByText('Charge added.').waitFor();
  await accessible('invoice'); await fits('invoice'); await shot('invoice');
  const total = h.db.one<any>('SELECT total FROM invoices WHERE id=1')!.total as number;

  // Recording a cash payment takes one screen: find the resident, enter the amount, save and print.
  await page.getByRole('link', { name: 'Payments', exact: true }).click();
  await page.getByRole('link', { name: 'Record payment' }).click();
  await page.getByRole('button', { name: 'Save and print' }).click();
  await page.getByText('This is required.').first().waitFor();
  await page.getByLabel('Resident', { exact: true }).selectOption({ label: 'Demo Resident One, 0300 0000000' });
  await page.getByLabel('Amount received').fill('5000');
  await page.getByText('will still be due').waitFor();
  assert.equal(await page.getByText('This is required.').count(), 0, 'the error goes away once the field is filled');
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('link', { name: 'Home' }).click();
  assert.equal(await page.getByLabel('Amount received').inputValue(), '5000', 'an unsaved payment is not lost by a stray click');
  await accessible('record payment'); await fits('record payment'); await shot('record-payment');
  await page.getByRole('button', { name: 'Save and print' }).dblclick();
  await page.getByRole('heading', { name: 'Payment receipt' }).waitFor();
  await page.waitForFunction(() => (window as any).printCalls === 1);
  assert.equal(h.db.one<any>('SELECT count(*) n FROM payments')!.n, 1, 'a double click records one payment');
  assert.equal(h.db.one<any>('SELECT total-paid b FROM invoices WHERE id=1')!.b, total - 500_000);
  await accessible('receipt'); await fits('receipt'); await shot('receipt-thermal');
  let sizes = await printed();
  assert.equal(sizes.length, 1, 'a thermal receipt is one page'); assert.equal(sizes[0]![0], 80);
  await page.getByLabel('Paper').selectOption('a4');
  sizes = await printed();
  assert.deepEqual(sizes, [[210, 297]], 'an A4 receipt is one page');
  await shot('receipt-a4');
  await page.goto(h.base + '/admin/print/invoice/1');
  await page.getByRole('heading', { name: 'Invoice' }).waitFor();
  assert.deepEqual(await printed(), [[210, 297]]);
  await accessible('printed invoice'); await shot('invoice-a4');

  await page.goto(h.base + '/admin/dues');
  await page.getByRole('button', { name: 'Prepare a reminder for Demo Resident One' }).waitFor();
  await accessible('dues'); await fits('dues'); await shot('dues');
  await page.getByRole('button', { name: 'Prepare a reminder for Demo Resident One' }).click();
  await dialog.getByLabel('Language').selectOption('ur');
  await page.waitForFunction(() => /السلام/.test((document.getElementById('reminder') as HTMLTextAreaElement).value));
  assert.match((await dialog.getByRole('link', { name: 'Open in WhatsApp' }).getAttribute('href'))!, /^https:\/\/wa\.me\/923000000000\?text=/);
  await accessible('reminder'); await shot('reminder-urdu');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();

  // A discount and a reversal by the owner need a reason and take effect at once.
  await page.getByRole('link', { name: 'Payments', exact: true }).click();
  await page.getByRole('button', { name: 'Reverse R-000001' }).click();
  await dialog.getByLabel('Reason').fill('Demo wrong resident');
  await save('Reverse payment');
  await page.getByText('Payment reversed.').waitFor();
  await page.getByText('Reverses R-000001').waitFor();
  await accessible('payments'); await fits('payments'); await shot('payments');
  await page.getByRole('link', { name: 'Approvals', exact: true }).click();
  await page.getByText('Demo wrong resident').waitFor();
  await accessible('approvals'); await fits('approvals');

  await page.getByRole('link', { name: 'Residents', exact: true }).click();
  await page.getByRole('link', { name: 'Demo Resident One' }).click();
  await page.getByRole('button', { name: 'Receive deposit' }).click();
  await dialog.getByLabel('Amount').fill('50000');
  await save();
  await page.getByText('Deposit saved.').waitFor();
  await page.getByRole('link', { name: 'D-000001' }).waitFor();
  await accessible('resident'); await fits('resident'); await shot('resident');
  // A manager can only prepare the check-out. The owner reviews the figures and makes it final.
  const manager = await h.as('manager', { username: 'demo.manager' }), context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), owners = page;
  await context.addCookies([{ name: 'session', value: manager.cookies.get('session')!, url: h.base }]);
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(h.base + '/admin/residents/1');
  await page.getByRole('link', { name: 'Prepare check-out' }).click();
  await page.getByRole('button', { name: 'Add a deduction' }).click();
  await page.getByLabel('Deduction for').fill('Demo broken lock');
  assert.equal(await page.getByLabel('Date', { exact: true }).count(), 0, 'the date is the day the owner approves');
  assert.ok(await page.getByRole('button', { name: 'Send to the owner for approval' }).isDisabled(), 'a reason is needed');
  await page.getByLabel('Reason').fill('Demo end of stay');
  await page.getByLabel('Amount').fill('1500');
  await accessible('settlement'); await fits('settlement'); await shot('settlement');
  await page.getByRole('button', { name: 'Send to the owner for approval' }).click();
  await page.getByText('Nothing has been paid out yet').waitFor();
  await accessible('check-out sent'); await fits('check-out sent');
  await page.getByRole('link', { name: 'Open approvals' }).click();
  await page.getByText('Demo end of stay').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Approve' }).count(), 0, 'the manager cannot approve it');
  assert.equal(h.db.one<any>('SELECT count(*) n FROM settlements')!.n, 0);
  await context.close(); page = owners;

  await page.goto(h.base + '/admin');
  await page.getByText('1 request waiting for your approval').waitFor();
  await page.goto(h.base + '/admin/residents/1');
  await page.getByText('A check-out prepared by demo.manager is waiting').waitFor();
  await accessible('resident with a waiting check-out');
  await page.getByRole('link', { name: 'Review it' }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await dialog.getByText('Deduction: Demo broken lock').waitFor();
  await accessible('approve check-out'); await fits('approve check-out'); await shot('approve-check-out');
  await save('Approve');
  await page.getByRole('heading', { name: 'Check-out settlement' }).waitFor();
  const s = h.db.one<any>('SELECT * FROM settlements')!;
  assert.deepEqual([s.deposit, s.dues, s.deductions, s.refund], [5_000_000, total, 150_000, 5_000_000 - total - 150_000]);
  await accessible('settlement slip'); await shot('settlement-slip');
  await page.getByRole('link', { name: 'Back' }).click();
});

test('money out: bills, photos, approval, budgets, accounts, salaries, month close and reports', { timeout: 300_000 }, async () => {
  const dialog = page.getByRole('dialog'), visit = (path: string) => page.goto(h.base + '/admin' + path), month = today().slice(0, 7), last = previousMonth(month), owner = await h.as('owner', { username: 'demo.helper' });
  const ids = new Map((await owner.call('/expense-options')).categories.map((c: any) => [c.name, c.id]));
  const check = async (name: string, picture = false) => { await accessible(name); await fits(name); if (picture) await shot(name.replaceAll(' ', '-')); };

  await visit('/accounts');
  assert.ok(await page.getByRole('button', { name: 'Count cash' }).isDisabled(), 'an opening balance comes first');
  await page.getByRole('button', { name: 'Set opening balance for Cash' }).click();
  await dialog.getByLabel('Balance', { exact: true }).fill('500000'); await dialog.getByLabel('At the start of').fill(`${last}-01`);
  await accessible('opening balance form'); await save();
  await page.getByText('Opening balance saved.').waitFor();

  // One bill, split over two categories, with a photo.
  await visit('/expenses'); await page.getByText('No expenses yet.').waitFor(); await check('empty expenses');
  await page.getByRole('link', { name: 'Add expense' }).click();
  await page.getByRole('button', { name: 'Save expense' }).click();
  assert.equal(await page.getByText('This is required.').count(), 2);
  await page.getByLabel('What was it for?').fill('Demo weekly shopping'); await page.getByLabel(/^Vendor/).fill('Demo Store');
  await page.getByLabel('Category').selectOption({ label: 'Groceries and mess' }); await page.getByLabel('Amount', { exact: true }).fill('30000');
  await page.getByRole('button', { name: 'Split into another category' }).click();
  await page.getByLabel('Category').nth(1).selectOption({ label: 'Cleaning' }); await page.getByLabel('Amount', { exact: true }).nth(1).fill('4000');
  await page.getByRole('heading', { name: 'Amount: PKR 34,000' }).waitFor();
  const photo = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#dfe6ee' } }).composite([{ input: Buffer.from('<svg width="900" height="1200"><text x="90" y="200" font-size="70" font-family="Arial">DEMO BILL</text><text x="90" y="340" font-size="50" font-family="Arial">Rice, flour, soap</text></svg>') }]).jpeg().toBuffer();
  await page.getByLabel(/^Photo of the bill/).setInputFiles({ name: 'large.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(10_400_000) });
  await page.getByText('This photo is 10.4 MB').waitFor(); await accessible('photo too large');
  await page.getByLabel(/^Photo of the bill/).setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: photo });
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('link', { name: 'Home' }).click();
  assert.equal(await page.getByLabel('What was it for?').inputValue(), 'Demo weekly shopping', 'an unsaved bill is not lost by a stray click');
  await check('add expense', true);
  await page.getByRole('button', { name: 'Save expense' }).dblclick();
  await page.getByRole('heading', { name: /^E-000001/ }).waitFor();
  await page.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>('.photos img'); return i?.complete && i.naturalWidth > 0; });
  assert.equal(h.db.one<any>('SELECT count(*) n FROM expenses')!.n, 1, 'a double click saves one expense');
  await check('expense', true);

  // The figures from the brief, plus a monthly bill entered from its template.
  for (const [name, amount] of [['Groceries and mess', 150000], ['Electricity', 60000], ['Maintenance', 25000], ['Gas', 10000]] as const)
    await owner.call('/expenses', 'POST', { spent_on: today(), description: `Demo ${name.toLowerCase()}`, lines: [{ category_id: ids.get(name), amount }], request_key: `browser-key-${amount}`, ...(name === 'Electricity' ? { due_date: addDays(today(), 2) } : { paid: { method: 'Cash', date: today() } }) }, 201);
  for (const [name, amount] of [['Groceries and mess', 160000], ['Salaries', 90000], ['Electricity', 70000], ['Maintenance', 40000]] as const) await owner.call('/budgets', 'PUT', { month: last, category_id: ids.get(name), amount });
  await visit('/expenses/monthly');
  await page.getByRole('button', { name: 'Add monthly bill' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Demo internet'); await dialog.getByLabel('Category').selectOption({ label: 'Internet' }); await dialog.getByLabel(/^Usual amount/).fill('8000'); await dialog.getByLabel('Due day of the month').fill('28');
  await accessible('monthly bill form'); await save();
  await page.getByRole('link', { name: 'Enter bill' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value.startsWith('Demo internet')));
  await page.getByRole('button', { name: 'Save expense' }).click();
  await page.getByRole('heading', { name: /Demo internet/ }).waitFor();
  await page.getByRole('button', { name: 'Pay this bill' }).click();
  assert.equal(await dialog.getByLabel('Amount').inputValue(), '8000');
  await save('Record payment'); await page.getByText('Payment recorded.').waitFor();
  await visit('/expenses/monthly'); await page.getByRole('link', { name: /^E-0000/ }).waitFor(); await check('monthly bills', true);

  await visit('/staff');
  await page.getByRole('button', { name: 'Add staff member' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Demo Cook'); await dialog.getByLabel('Job').fill('Cook'); await dialog.getByLabel('Joined on').fill(`${month}-01`); await dialog.getByLabel('Monthly salary').fill('90000');
  await save(); await page.getByRole('button', { name: 'Pay Demo Cook' }).click();
  await accessible('pay salary form'); await save('Record payment');
  await page.getByText('Salary payment recorded.').waitFor(); await check('staff', true);

  await visit('/budgets');
  await page.getByRole('button', { name: "Copy last month's budgets" }).click(); await page.getByText('4 budgets copied.').waitFor();
  await page.getByText('112.5%').first().waitFor(); await page.getByText('Over budget').first().waitFor();
  await check('budgets', true);
  await page.locator('.spend').getByRole('link', { name: /Groceries/ }).click();
  await page.getByText(/^Showing Groceries and mess for/).waitFor(); await page.getByText('PKR 30,000 in this category').waitFor();
  await check('expenses', true);

  // A manager's bill waits for the owner, who sees it on the home page.
  const manager = await h.as('manager', { username: 'demo.manager2' }), waiting = await manager.call('/expenses', 'POST', { spent_on: today(), description: 'Demo new lock', lines: [{ category_id: ids.get('Security'), amount: 1200 }], request_key: 'browser-key-waiting', paid: { method: 'Cash', date: today() } }, 201);
  await visit(''); await page.getByRole('heading', { name: 'Where is the money going?' }).waitFor();
  await page.getByText('1 expense waiting for your approval').waitFor(); await page.getByRole('link', { name: 'Decide' }).click();
  await page.getByRole('link', { name: 'Decide' }).click(); await page.getByRole('button', { name: 'Approve' }).click();
  await accessible('approve expense'); await save('Approve'); await page.getByText('Approved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Reverse this expense' }).click(); await dialog.getByLabel('Reason').fill('Demo entered twice'); await save('Reverse expense');
  await page.getByText('Reversed by').waitFor(); await accessible('reversed expense');
  assert.equal(h.db.one<any>('SELECT sum(amount) n FROM expense_payments p JOIN expenses e ON e.id=p.expense_id WHERE e.id=? OR e.reverses_id=?', waiting.id, waiting.id)!.n, 0);

  await visit('/accounts');
  await page.getByRole('button', { name: 'Move money' }).click(); await dialog.getByLabel('Amount').fill('50000'); await save(); await page.getByText('Money moved.').waitFor();
  const held = (await owner.call('/accounts')).accounts.find((a: any) => a.method === 'Cash').balance / 100;
  await page.getByRole('button', { name: 'Count cash' }).click(); await dialog.getByLabel('Cash counted').fill(String(held - 200));
  await dialog.getByRole('button', { name: 'Save count' }).click(); await dialog.getByText(/reason/i).last().waitFor();
  await dialog.getByLabel(/^Reason/).fill('Demo missing change'); await accessible('cash count form'); await save('Save count');
  await page.getByText(/Count saved. Difference/).waitFor(); await check('accounts', true);

  for (const [name, title] of [['income', 'Income and expenses'], ['cash-flow', 'Cash flow by account'], ['budget', 'Budget and actual spending'], ['collections', 'Fees collected and outstanding'], ['occupancy', 'Occupancy and cost per resident'], ['vendors', 'Vendor history'], ['salaries', 'Salary history'], ['statement', 'Resident statement']] as const) {
    await visit(`/reports?report=${name}${name === 'statement' ? '&student=1' : ''}`); await page.getByRole('heading', { name: 'How to read this' }).waitFor();
    assert.equal(await page.getByLabel('Report', { exact: true }).locator('option:checked').innerText(), title);
    await check(`report ${name}`, true);
    assert.ok((await printed()).every(([w, l]) => w === 210 && l === 297), 'reports print on A4');
  }
  const file = page.waitForEvent('download'); await page.getByRole('link', { name: 'Download CSV' }).click(); assert.match((await file).suggestedFilename(), /\.csv$/);

  await visit('/accounts/close'); await page.getByRole('heading', { name: 'Close a month' }).waitFor(); await page.getByLabel('First month to close').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.getByRole('link', { name: 'Budgets' }).count(), 0, 'the phone menu starts closed');
  await page.getByRole('button', { name: 'Menu' }).click(); await accessible('phone menu');
  await page.screenshot({ path: resolve(shots, 'phone-menu-mobile.png') });
  await page.getByRole('link', { name: 'Budgets' }).click(); await page.getByRole('heading', { name: 'Budgets' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Budgets' }).count(), 0, 'and closes after choosing a page');
  await page.goBack(); await page.setViewportSize({ width: 1440, height: 900 }); await page.getByLabel('First month to close').waitFor();
  await check('close month', true);
  await page.getByRole('button', { name: /^Close / }).click(); await accessible('close month question'); await save('Close the month');
  await page.getByText('Month closed.').waitFor(); await page.getByText('Unchanged since closing').waitFor(); await accessible('closed months');
  await owner.call('/expenses', 'POST', { spent_on: `${last}-10`, description: 'Too late', lines: [{ category_id: ids.get('Gas'), amount: 1 }], request_key: 'browser-key-too-late' }, 409);
});

test('a website inquiry reaches the dashboard', { timeout: 120_000 }, async () => {
  await page.goto(h.base + '/');
  assert.equal(await page.title(), 'VIP Cheema Brand Boys Hostels and Flats, Islamabad');
  const text = await page.locator('body').innerText();
  assert.doesNotMatch(text, /XXX|example\.com|Placeholder|Replace these|★/, 'no placeholder content');
  await page.getByLabel('Full Name').fill('Demo Visitor');
  await page.getByLabel('Phone Number').fill('0300 0000000');
  await page.getByRole('button', { name: /Check Availability/ }).click();
  await page.getByText('Your inquiry has been received').waitFor();
  await fits('public home');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.goto(h.base + '/admin');
  await page.getByText('1 new inquiry waiting for a reply').waitFor();
  await page.getByText('Demo Resident One is due to leave Demo 101').waitFor();
  await accessible('home'); await fits('home'); await shot('home');
  await page.getByRole('link', { name: 'Open inquiries' }).click();
  await page.getByLabel('Status for Demo Visitor').selectOption('Contacted');
  await page.getByText('Status saved.').waitFor();
  await accessible('inquiries'); await fits('inquiries');
});

test('owner pages work, and a warden sees only what the role allows', { timeout: 120_000 }, async () => {
  await page.getByRole('link', { name: 'Users' }).click();
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByLabel('Username').fill('demo.warden');
  await page.getByLabel('Role').selectOption('warden');
  await page.getByLabel('Temporary password').fill('password1234');
  await page.getByRole('dialog').getByRole('button', { name: 'Add user' }).click();
  await page.getByText('too easy to guess').waitFor();
  await page.getByLabel('Temporary password').fill(GOOD_PASSWORD);
  await save('Add user');
  await accessible('users'); await fits('users'); await shot('users');

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel(/^Address/).fill('Demo address');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.getByText('Settings saved.').waitFor();
  await accessible('settings'); await fits('settings'); await shot('settings');
  await page.getByRole('link', { name: 'Backups' }).click();
  await page.getByRole('button', { name: 'Back up now' }).click();
  await page.getByText('Backup saved and checked.').waitFor();
  await accessible('backups'); await fits('backups');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByText('Demo address').waitFor();
  await accessible('audit log'); await fits('audit log'); await shot('audit-log');
  await page.getByRole('link', { name: /demo.owner/ }).click();
  await page.getByRole('heading', { name: 'My account' }).waitFor();
  await accessible('account'); await fits('account');
  await page.getByRole('button', { name: 'Sign out' }).click();

  await page.getByLabel('Username').fill('demo.warden');
  await page.getByLabel('Password').fill(GOOD_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Current password').fill(GOOD_PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill('brisk-violet-kettle-7');
  await page.getByLabel('New password again').fill('brisk-violet-kettle-7');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.getByRole('heading', { name: 'Hello, demo.warden' }).waitFor();
  assert.equal(await page.getByRole('link', { name: /Users|Settings|Backups|Audit log/ }).count(), 0);
  assert.equal(await page.getByRole('link', { name: /Invoices|Payments|Approvals/ }).count(), 0);
  await page.getByRole('link', { name: 'Dues', exact: true }).click();
  await page.getByText('Nobody owes anything.').waitFor();
  await page.goto(h.base + '/admin/print/receipt/1');
  await page.getByText('your role cannot open it').waitFor();
  await page.goto(h.base + '/admin/users');
  await page.getByText('your role cannot open it').waitFor();
});

test('no script errors or blocked content on any page', () => assert.deepEqual(problems, []));

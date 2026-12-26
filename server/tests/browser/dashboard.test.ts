/** Drives the real pages in an installed browser. Set BROWSER_CHANNEL=chrome to use Chrome instead of Edge. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { ROOT } from '../../config.ts';
import { totpAt, totpStep } from '../../lib/totp.ts';
import { addDays, today } from '../../lib/dates.ts';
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

  await page.getByRole('link', { name: 'Residents' }).click();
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

  await page.getByRole('link', { name: 'Fees' }).click();
  await page.getByRole('button', { name: 'Add monthly fee' }).click();
  await page.getByLabel('Resident', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Month', { exact: true }).fill(today().slice(0, 7));
  await page.getByLabel('Total fee').fill('27000');
  await page.getByLabel('Total received so far').fill('10000');
  await save();
  await page.getByText('Partly paid', { exact: true }).last().waitFor();
  assert.ok(await page.getByText('PKR 17,000').isVisible());
  await accessible('fees'); await fits('fees'); await shot('fees');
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
  await page.getByRole('link', { name: 'Fees' }).click();
  await page.getByText('PKR 27,000').waitFor();
  assert.equal(await page.getByRole('button', { name: /Add|Edit/ }).count(), 0);
  await page.goto(h.base + '/admin/users');
  await page.getByText('your role cannot open it').waitFor();
});

test('no script errors or blocked content on any page', () => assert.deepEqual(problems, []));

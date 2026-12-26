/** Beds, residents, daily work and the resident portal, in a real browser. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { addDays, today } from '../../lib/dates.ts';
import { GOOD_PASSWORD } from '../helpers.ts';
import { openBrowser } from './kit.ts';

let k: Awaited<ReturnType<typeof openBrowser>>, photo: Buffer;
let people = 1;
const T = today(), NEW_PASSWORD = 'violet-kettle-marble-3';
/** Signs in by session cookie, so the authenticator step is not repeated here. */
async function enter(role: 'owner' | 'warden' | 'manager') {
  const c = await k.h.as(role, { username: `demo.${role}${++people}` });
  await k.page.context().clearCookies();
  await k.page.context().addCookies([{ name: 'session', value: c.cookies.get('session')!, url: k.h.base }]);
  await k.page.goto(k.h.base + '/admin');
  await k.page.getByRole('heading', { name: /^Hello/ }).waitFor();
  return c;
}
const nav = (name: string) => k.page.locator('#menu').getByRole('link', { name, exact: true }).click();
const check = async (name: string) => { await k.accessible(name); await k.fits(name); await k.shot(name.replaceAll(' ', '-')); };
before(async () => { k = await openBrowser(); photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#cfd8e3' } }).jpeg().toBuffer(); });
after(() => k?.close());

test('rooms with beds, an inquiry that becomes a resident, documents and a move', { timeout: 240_000 }, async () => {
  const { page, dialog, save } = k, owner = await enter('owner');
  for (const [name, building, floor, capacity] of [['Demo 101', 'Demo block', 'Ground', 3], ['Demo 102', 'Demo block', 'Ground', 2], ['Demo 201', 'Demo block', 'First', 2]] as const) await owner.call('/units', 'POST', { name, building, floor, type: 'Hostel', capacity, rent: 18000 }, 201);
  const v = await k.h.visitor();
  await v.call('/inquiries', 'POST', { name: 'Demo Resident', phone: '0300 0000000', type: 'Hostel room', message: 'From next week' }, 201);
  await nav('Inquiries');
  await page.getByRole('button', { name: 'Update inquiry from Demo Resident' }).click();
  await dialog.getByLabel('Status', { exact: true }).selectOption('Visit');
  await dialog.getByLabel('Day of the visit').fill(T);
  await k.accessible('inquiry form'); await save();
  await page.getByText('Visit planned', { exact: true }).first().waitFor({ state: 'attached' });
  await check('inquiries');
  await page.getByRole('button', { name: 'Make resident: Demo Resident' }).click();
  await save('Add resident and choose a bed');
  await dialog.getByLabel('Room or flat', { exact: true }).selectOption({ label: 'Demo 101, Demo block, Ground, 3 of 3 free today' });
  await dialog.getByLabel('Check-out').fill(addDays(T, 90));
  await dialog.getByLabel(/^Bed/).selectOption({ label: 'Bed 2, free' });
  await k.accessible('booking form with beds'); await save();
  await nav('Bed map');
  await page.getByText('1 of 7 beds taken.').waitFor();
  await check('bed map');
  await page.getByRole('link', { name: 'Demo Resident', exact: true }).click();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await dialog.getByLabel(/^Guardian \(/).fill('Demo Guardian'); await dialog.getByLabel(/^Emergency contact/).fill('Demo Sister'); await dialog.getByLabel(/^Emergency phone/).fill('0301 0000000');
  await save();
  await page.getByRole('button', { name: 'Add CNIC' }).click();
  await dialog.getByLabel(/^CNIC number/).fill('00000-1234567-8'); await save();
  await page.getByText('Ends in 5678').waitFor();
  await page.getByRole('button', { name: 'Show full number' }).click();
  await page.getByText('00000-1234567-8').waitFor();
  await page.getByLabel('Add this document').setInputFiles({ name: 'cnic.jpg', mimeType: 'image/jpeg', buffer: photo });
  await page.getByText('Document saved.').waitFor();
  await page.getByRole('button', { name: 'Create portal account' }).click();
  await dialog.getByLabel('Username').fill('demo.resident'); await dialog.getByLabel('Temporary password').fill(GOOD_PASSWORD); await save('Create account');
  await page.getByText('signs in as').waitFor();
  await check('resident record');
  await page.getByRole('button', { name: 'Move room' }).click();
  await dialog.getByLabel('Room or flat', { exact: true }).selectOption({ label: 'Demo 201, Demo block, First, 2 of 2 free today' });
  await save('Move');
  await page.getByText('In Demo 201, bed 1, until').waitFor();
});

test('a resident uses the portal in English and Urdu', { timeout: 240_000 }, async () => {
  const { page, dialog, save, h } = k, staff = await h.as('owner'), id = h.db.one("SELECT id FROM students WHERE name='Demo Resident'")!.id;
  await staff.call(`/students/${id}/plan`, 'POST', { kind: 'rent', amount: 18000, starts_on: `${T.slice(0, 7)}-01`, prorate: false }, 201);
  const p = await staff.call(`/invoice-runs/preview?month=${T.slice(0, 7)}`);
  await staff.call('/invoice-runs', 'POST', { month: T.slice(0, 7), due_date: addDays(T, 5), expected_count: 1, expected_total: p.total }, 201);
  await staff.call('/settings', 'PUT', { 'mess.cutoff': '20:00', 'fees.how_to_pay': 'Demo bank account 0000. Ask the office before you pay.' });
  for (let day = 1; day <= 7; day++) await staff.call('/menu', 'PUT', { day, meals: { Breakfast: 'Demo paratha and tea', Lunch: 'Demo daal and rice', Dinner: 'Demo vegetables and roti' } });
  await staff.call('/notices', 'POST', { title: 'Demo notice', body: 'Water is off on Friday from 10 to 12.', audience: 'Everyone' }, 201);

  await page.context().clearCookies();
  await page.goto(h.base + '/admin');
  await page.getByLabel('Username').fill('demo.resident'); await page.getByLabel('Password').fill(GOOD_PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Current password').fill(GOOD_PASSWORD); await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD); await page.getByLabel('New password again').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.waitForURL('**/portal');
  await page.getByRole('heading', { name: 'Hello, Demo Resident' }).waitFor();
  await page.getByText('PKR 18,000').waitFor();
  await check('portal home');
  await page.getByRole('link', { name: 'Send payment proof' }).click();
  await page.getByLabel('Amount you paid').fill('8000'); await page.getByLabel('How did you pay?').selectOption('Easypaisa'); await page.getByLabel('Transaction number').fill('DEMO-1');
  await page.getByLabel(/Screenshot or photo/).setInputFiles({ name: 'proof.jpg', mimeType: 'image/jpeg', buffer: photo });
  await k.accessible('proof form'); await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Sent. The office will check it.').waitFor();
  await check('portal fees');
  await page.getByRole('link', { name: 'Complaints' }).click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await dialog.getByLabel('What is it about?').selectOption('Water'); await dialog.getByLabel('What is wrong?').fill('The tap in the washroom leaks.'); await save('Send');
  await page.getByLabel('Add a photo').setInputFiles({ name: 'tap.jpg', mimeType: 'image/jpeg', buffer: photo });
  await page.getByAltText('Complaint, photo 1').waitFor();
  await check('portal complaints');
  await page.getByRole('link', { name: 'Meals' }).click();
  await page.locator('.day').nth(3).getByLabel('Lunch').click();
  await page.getByText('Not eating').waitFor();
  await check('portal meals');
  await page.getByRole('link', { name: 'Notices' }).click();
  await page.getByRole('button', { name: 'Demo notice' }).click();
  await page.getByText('Water is off on Friday').waitFor();
  await check('portal notices');

  await page.getByRole('button', { name: 'اردو' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dir + document.documentElement.lang), 'rtlur');
  for (const [name, link] of [['portal home urdu', 'ہوم'], ['portal fees urdu', 'فیس'], ['portal meals urdu', 'کھانا'], ['portal details urdu', 'میری معلومات']] as const) { await page.getByRole('navigation').getByRole('link', { name: link, exact: true }).click(); await page.waitForLoadState('networkidle'); await check(name); }
  await page.getByRole('button', { name: 'English' }).click();
  // Staff pages stay closed.
  await page.goto(h.base + '/admin/residents'); await page.waitForURL('**/portal');
});

test('staff approve the proof, handle the complaint and keep the register, mess and notices', { timeout: 240_000 }, async () => {
  const { page, dialog, save } = k, owner = await enter('owner');
  await page.getByText('1 payment proof from residents to check').waitFor();
  await page.getByRole('link', { name: 'Check them' }).click();
  await page.getByRole('button', { name: 'Approve PKR 8,000 from Demo Resident' }).waitFor();
  await check('payment proofs');
  await page.getByRole('button', { name: 'Approve PKR 8,000 from Demo Resident' }).click();
  await k.accessible('approve proof'); await save('Approve and record payment');
  await page.getByText('Payment recorded.').waitFor();
  assert.equal(k.h.db.one("SELECT sum(amount) n FROM payments")!.n, 800000);
  await owner.call('/staff', 'POST', { name: 'Demo Plumber', job: 'Maintenance', duty: 'Weekdays', joined_on: '2025-01-01', salary: 30000 }, 201);
  await nav('Complaints'); await page.getByRole('link', { name: /The tap in the washroom/ }).waitFor(); await check('complaints');
  await page.getByRole('link', { name: /The tap in the washroom/ }).click();
  await page.getByRole('button', { name: 'Update' }).click();
  await dialog.getByLabel('Status').selectOption('In progress'); await dialog.getByLabel(/Given to/).selectOption({ label: 'Demo Plumber, Maintenance' }); await save();
  await page.getByText('Status changed from Open to In progress.').waitFor(); await check('complaint');
  await nav('Daily register');
  await page.getByRole('button', { name: 'Mark everyone else present' }).click();
  await check('daily register');
  await page.getByRole('button', { name: 'Save register' }).click(); await page.getByText('Register saved.').waitFor();
  for (const tab of ['Staff', 'Leave', 'Visitors']) { await page.locator('.tabs').getByRole('link', { name: tab }).click(); await page.waitForLoadState('networkidle'); await k.accessible(`register ${tab}`); await k.fits(`register ${tab}`); }
  await page.getByRole('button', { name: 'Add visitor' }).click(); await dialog.getByLabel('Visitor name').fill('Demo Uncle'); await dialog.getByLabel('Purpose').fill('Family visit'); await save(); await check('visitors');
  await nav('Mess'); await page.getByText('Demo daal and rice').first().waitFor(); await check('menu');
  await page.getByRole('link', { name: 'Meal numbers' }).click(); await page.getByText('How many will eat?').waitFor(); await check('meal numbers');
  await page.getByRole('link', { name: 'Kitchen stock' }).click(); await page.getByRole('button', { name: 'Add item' }).click(); await dialog.getByLabel('Item').fill('Demo rice'); await dialog.getByLabel(/Warn when/).fill('5'); await save();
  await page.getByRole('button', { name: 'Record Demo rice' }).click(); await dialog.getByLabel('What happened?').selectOption('Bought'); await dialog.getByLabel('Quantity in kg').fill('4.5'); await save();
  await page.getByText('4.5 kg').waitFor(); await check('kitchen stock');
  await nav('Notices'); await page.getByText('1 of 1').waitFor(); await check('notices');
  await page.getByRole('button', { name: 'Write a notice' }).click(); await k.accessible('notice form'); await page.keyboard.press('Escape');
  await nav('Staff'); await page.getByRole('button', { name: 'Give Demo Plumber an advance' }).click(); await dialog.getByLabel('Amount').fill('5000'); await save('Record advance');
  await page.getByRole('button', { name: 'Pay Demo Plumber' }).click(); assert.equal(await dialog.getByLabel('Amount paid now').inputValue(), '25000'); await save('Record payment');
  await check('staff');
  await page.getByRole('link', { name: 'Payslip of Demo Plumber' }).click(); await page.getByText('Taken from the advance').waitFor(); await check('payslip');
});

test('a guided check-out from the last day to the deposit', { timeout: 120_000 }, async () => {
  const { page, save } = k, owner = await enter('owner'), id = k.h.db.one("SELECT id FROM students WHERE name='Demo Resident'")!.id;
  await owner.call('/deposits', 'POST', { student_id: id, amount: 20000, date: T, method: 'Cash', request_key: 'browser-ops-deposit-1' }, 201);
  await page.goto(`${k.h.base}/admin/residents/${id}`);
  await page.getByRole('link', { name: 'Check-out', exact: true }).click();
  await page.getByRole('button', { name: 'Set the last day' }).click();
  await page.getByRole('dialog').getByLabel('Check-out day').fill(addDays(T, 1)); await save('Save last day');
  await page.getByText(`PKR 20,000 deposit is held.`).waitFor();
  await check('check-out');
  await page.getByRole('link', { name: 'Settle the deposit' }).click();
  await page.getByRole('heading', { name: /Check-out settlement for Demo Resident/ }).waitFor();
});

test('no script errors on any of these pages', () => assert.deepEqual(k.problems, []));

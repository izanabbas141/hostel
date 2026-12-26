/** The chat panel on the website, in the resident portal and in the dashboard, in a real browser. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addDays, today } from '../../lib/dates.ts';
import type { Client } from '../helpers.ts';
import { openBrowser, WIDTHS } from './kit.ts';

let k: Awaited<ReturnType<typeof openBrowser>>, owner: Client;
before(async () => { k = await openBrowser(); owner = await k.h.as('owner', { username: 'demo.chat' }); });
after(() => k?.close());
const T = today(), use = async (c: Client) => { await k.page.context().clearCookies(); await k.page.context().addCookies([{ name: 'session', value: c.cookies.get('session')!, url: k.h.base }]); };
const chat = () => k.page.getByRole('dialog', { name: /Assistant|معاون/ });
const ask = async (q: string, expected: string | RegExp) => { const before = await chat().locator('.chat-answer').count(); await chat().getByLabel(/Your question|آپ کا سوال/).fill(q); await chat().getByLabel(/Your question|آپ کا سوال/).press('Enter'); await chat().locator('.chat-answer').nth(before).filter({ hasText: expected }).waitFor(); };
const look = async (name: string) => { await k.accessible(name); await k.fits(name); await k.page.setViewportSize({ width: 390, height: 844 }); await k.page.screenshot({ path: `${process.env.SHOTS_DIR || 'previews'}/${name}-mobile.png` }); await k.page.setViewportSize({ width: 1440, height: 900 }); await k.page.screenshot({ path: `${process.env.SHOTS_DIR || 'previews'}/${name}-desktop.png` }); };

test('a visitor asks, books a visit from the chat, and deletes the chat', { timeout: 120_000 }, async () => {
  const { page } = k, loaded: string[] = [];
  page.on('request', (r) => { if (/Assistant-/.test(r.url())) loaded.push(r.url()); });
  await page.goto(k.h.base + '/');
  await page.getByRole('heading', { level: 1 }).waitFor();
  assert.deepEqual(loaded, [], 'the chat code is not downloaded before it is opened');
  await page.getByRole('button', { name: 'Ask a question' }).click();
  await chat().getByText('Automated, not a person').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Your question');
  await look('assistant-website-start');
  await chat().getByRole('button', { name: 'What is the rent?' }).click();
  await chat().getByText('The prices are not published. Please ask the office.').waitFor();
  await ask('How much do I owe?', /sign in/);
  await chat().getByLabel('Your question').fill('x'); await chat().getByLabel('Your question').fill('');
  await page.getByRole('button', { name: 'Not helpful' }).click(); await chat().getByText('Thank you. The owner can check this question.').waitFor();
  await page.route('**/api/assistant', async (r) => (r.request().method() === 'POST' ? r.continue({ postData: JSON.stringify({ message: 'I want to visit tomorrow', intent: 'visit_booking' }) }) : r.continue()));
  await ask('I want to visit tomorrow', /filled in this request/);
  await page.unroute('**/api/assistant');
  assert.equal(await chat().getByLabel('Day of the visit').inputValue(), addDays(T, 1));
  await chat().getByRole('button', { name: 'Send this request' }).click(); await chat().getByText('Please fill in every box.').waitFor();
  assert.equal(k.h.db.one('SELECT count(*) n FROM inquiries')!.n, 0, 'nothing is sent before the person confirms');
  await chat().getByLabel('Your name').fill('Demo Visitor'); await chat().getByLabel('Phone number').fill('0300 2222222');
  await look('assistant-visit');
  await chat().getByRole('button', { name: 'Send this request' }).click(); await chat().getByText('Sent. The office will call you').waitFor();
  assert.equal(JSON.parse(k.h.db.one('SELECT details FROM inquiries')!.details as string).visit, addDays(T, 1));
  await chat().getByRole('button', { name: 'Delete this chat' }).click(); await chat().getByRole('button', { name: 'Yes, delete' }).click(); await chat().getByText('The chat is deleted.').waitFor();
  assert.equal(k.h.db.one('SELECT count(*) n FROM chat_messages')!.n, 0);
  await page.keyboard.press('Escape'); await chat().waitFor({ state: 'detached' });
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /Ask a question/);
});

test('a resident sees the same balance in the chat as in the portal, in English and Urdu', { timeout: 120_000 }, async () => {
  const { page } = k, c = await k.h.as('resident', { username: 'demo.resident' }), { student_id } = k.h.db.one<{ student_id: number }>("SELECT student_id FROM users WHERE username='demo.resident'")!;
  k.h.db.run("UPDATE students SET name='Demo Resident' WHERE id=?", student_id);
  const unit = await owner.call('/units', 'POST', { name: 'Demo 12', type: 'Hostel', capacity: 1, rent: 21500 }, 201), month = T.slice(0, 7);
  await owner.call('/bookings', 'POST', { student_id, unit_id: unit.id, start: T, end: addDays(T, 90), status: 'Confirmed' }, 201);
  await owner.call(`/students/${student_id}/plan`, 'POST', { kind: 'rent', amount: 21500, prorate: false, starts_on: '2020-01-01' }, 201);
  const p = await owner.call(`/invoice-runs/preview?month=${month}`);
  await owner.call('/invoice-runs', 'POST', { month, due_date: addDays(T, 5), draft: false, expected_count: p.ready.length, expected_total: p.total }, 201);
  await use(c); await page.goto(k.h.base + '/portal');
  await page.getByText('PKR 21,500').first().waitFor();
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await ask('How much do I owe?', 'PKR 21,500'); await ask('Meri fees kitni baqi hai?', 'PKR 21,500'); await ask("Show Ali's dues", /only show your own account|not sure/);
  await look('assistant-portal');
  await chat().getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'اردو' }).click();
  await page.getByRole('button', { name: 'پوچھیں', exact: true }).click();
  await ask('میری فیس کتنی باقی ہے؟', '21,500');
  await look('assistant-portal-urdu');
  await chat().getByRole('button', { name: 'بند کریں' }).click(); await page.getByRole('button', { name: 'English' }).click();
  await page.reload(); await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await chat().getByText('How much do I owe?', { exact: true }).waitFor(); // the chat is still there
});

test('the owner asks about dues in the dashboard and reviews a question, in light and dark', { timeout: 120_000 }, async () => {
  const { page, dialog } = k;
  await use(owner); await page.goto(k.h.base + '/admin/dues');
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await chat().getByRole('button', { name: 'Who has not paid?' }).click(); await chat().getByText(/Demo Resident.{1,5}PKR 21,500/).waitFor();
  await ask('zxqv blorp', /not sure what you mean/);
  await look('assistant-dashboard');
  await page.emulateMedia({ colorScheme: 'dark' }); await look('assistant-dashboard-dark'); await page.emulateMedia({ colorScheme: 'light' });
  await chat().getByRole('button', { name: 'Close' }).click();
  await page.goto(k.h.base + '/admin/assistant');
  await page.getByRole('button', { name: 'Keep as an example: zxqv blorp' }).waitFor();
  await look('assistant-review');
  await page.getByRole('button', { name: 'Keep as an example: zxqv blorp' }).click();
  await dialog.getByLabel('Question').fill('Demo question about something else'); await dialog.getByLabel('What was it about?').selectOption('out_of_scope'); await k.accessible('review form'); await k.save();
  await page.getByRole('button', { name: 'Delete example: Demo question about something else' }).waitFor();
  await page.goto(k.h.base + '/admin/settings'); await page.getByLabel(/^Assistant on the website/).selectOption('false'); await page.getByRole('button', { name: 'Save settings' }).click(); await page.getByText('Settings saved.').waitFor();
  await page.goto(k.h.base + '/'); await page.getByRole('heading', { level: 1 }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Ask a question' }).count(), 0);
  for (const width of WIDTHS) { await page.setViewportSize({ width, height: 800 }); }
  assert.deepEqual(k.problems, []);
});

/** The public website, the owner's Website page, quick search and the dark theme, in a real browser. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { addDays, today } from '../../lib/dates.ts';
import { showFirstWebsite } from '../../cli/first-website.ts';
import { openBrowser, WIDTHS } from './kit.ts';

let k: Awaited<ReturnType<typeof openBrowser>>;
before(async () => { k = await openBrowser(); });
after(() => k?.close());
/** Drawn, not a photo of any real place. */
const picture = (wall: string, floor: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1350"><rect width="1800" height="1350" fill="${wall}"/><rect y="950" width="1800" height="400" fill="${floor}"/><rect x="1150" y="200" width="420" height="420" fill="#dcecf7" stroke="#fff" stroke-width="24"/><path d="M1360 200v420M1150 410h420" stroke="#fff" stroke-width="14"/><rect x="180" y="760" width="820" height="260" rx="24" fill="#f7f4ee"/><rect x="180" y="860" width="820" height="200" rx="16" fill="#1d5c9e"/><rect x="220" y="700" width="230" height="110" rx="30" fill="#fff"/><rect x="1180" y="800" width="400" height="30" fill="#7a5535"/><path d="M1210 830v230M1550 830v230" stroke="#7a5535" stroke-width="24"/><text x="900" y="1290" font-size="52" text-anchor="middle" fill="#fff" font-family="Arial">DEMO PICTURE</text></svg>`)).jpeg().toBuffer();
const check = async (name: string) => { await k.accessible(name); await k.fits(name); await k.shot(name.replaceAll(' ', '-')); };
const card = (name: string) => k.page.locator('.lines > li').filter({ has: k.page.getByRole('button', { name: `Edit ${name}`, exact: true }) });

test('before the owner adds anything the page is honest and complete', { timeout: 120_000 }, async () => {
  const { page } = k;
  await page.goto(k.h.base + '/');
  await page.getByRole('heading', { level: 1, name: 'Your Home Away From Home' }).waitFor();
  assert.deepEqual(await page.getByRole('heading', { level: 2 }).allInnerTexts(), ['Designed around the way you live.', 'Simple things. Done well.', 'Spaces Worth Coming Home To', 'Let\'s find the right stay.', 'Find us in Islamabad.', 'Explore', 'Contact', 'Sign in'], 'empty sections are hidden');
  assert.equal(await page.locator('main .sample').count(), await page.locator('main img').count(), 'every picture that is not the hostel says so');
  await check('website empty');
  await page.getByRole('button', { name: 'Send visit request' }).click();
  await page.getByText('Please enter your name.').waitFor();
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).name), 'name');
  await k.accessible('visit form with errors');
});

test('the owner fills the website without code, and a visitor uses it', { timeout: 300_000 }, async () => {
  const { page, dialog, save } = k, c = await k.h.as('owner', { username: 'demo.website' });
  await page.context().addCookies([{ name: 'session', value: c.cookies.get('session')!, url: k.h.base }]);
  await page.goto(k.h.base + '/admin/website');
  await page.getByText('16 entries hidden.').waitFor();
  for (const [name, price] of [['Single Room', '28000'], ['Shared Room', ''], ['1-Bed Flat', '60000']] as const) {
    await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
    if (price) { await dialog.getByLabel(/^Price for one month/).fill(price); await dialog.getByLabel('Show the price on the website').check(); }
    await dialog.getByLabel('Show on the website').check(); await save();
    await card(name).getByText('On the website').waitFor();
  }
  for (const name of ['High-speed Wi-Fi', 'Furnished rooms', 'Parking', 'Study areas', 'Regular cleaning']) { await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click(); await dialog.getByLabel('Show on the website').check(); await save(); await card(name).getByText('On the website').waitFor(); }
  for (const [button, label, title, body] of [['Add rule', 'Rule', 'Demo rule: gates close at a set time', 'The office gives the time when you move in.'], ['Add question', 'Question', 'Demo question: can I see the room first?', 'Demo answer: yes, book a visit below.'], ['Add question', 'Question', 'Demo question: is there a deposit?', 'Demo answer: the office will tell you.']] as const) {
    await page.getByRole('button', { name: button }).click(); await dialog.getByLabel(label, { exact: true }).fill(title); await dialog.getByRole('textbox', { name: /^(More detail|Answer)/ }).fill(body); await k.accessible('website form'); await save();
  }
  for (const [i, [caption, wall, floor]] of ([['Demo front room', '#c9d5de', '#8b6b4d'], ['Demo single room', '#d8d3c6', '#6f5a45'], ['Demo study area', '#cfdccf', '#75614a'], ['Demo dining area', '#dfd0c8', '#5f6b75']] as const).entries()) {
    await page.getByLabel('What the photo shows').fill(caption);
    await page.getByLabel('Photo file').setInputFiles({ name: 'demo.jpg', mimeType: 'image/jpeg', buffer: await picture(wall, floor) });
    await page.getByRole('button', { name: 'Add photo' }).click(); await card(caption).waitFor({ timeout: 30_000 });
    if (i > 1) continue;
    await page.getByRole('button', { name: `Edit ${caption}` }).click();
    if (i) await dialog.getByLabel(/^Room or flat type/).selectOption({ label: 'Single Room' }); else await dialog.getByLabel('Main photo at the top of the page').check();
    await save();
  }
  await page.getByLabel(/^Headline/).fill('A quiet place to live and study in Islamabad'); await page.getByLabel(/^About the hostel/).fill('Demo text. The owner writes a few honest sentences about the hostel here.');
  await page.getByRole('button', { name: 'Save words' }).click(); await page.getByText('Website words saved.').waitFor();
  await check('website editor');

  const { types } = await c.call('/website'), id = (n: string) => types.find((x: any) => x.name === n).id;
  for (const [name, type, capacity, t] of [['Demo 101', 'Hostel', 1, 'Single Room'], ['Demo 102', 'Hostel', 3, 'Shared Room'], ['Demo F1', 'Flat', 1, '1-Bed Flat']] as const) await c.call('/units', 'POST', { name, type, capacity, rent: 100, type_id: id(t) }, 201);
  const s = await c.call('/students', 'POST', { name: 'Demo Resident One', phone: '0300 1111111' }, 201);
  await c.call('/bookings', 'POST', { student_id: s.id, unit_id: (await c.call('/units?q=F1')).items[0].id, start: today(), end: addDays(today(), 60), status: 'Confirmed' }, 201);
  await c.call('/settings', 'PUT', { 'contact.phone': '+92 300 0000000', 'contact.whatsapp': '923000000000', 'contact.address': 'Demo address, Islamabad' });
  await page.goto(k.h.base + '/');
  await page.getByText('PKR 28,000').first().waitFor();
  await page.getByRole('button', { name: 'Stop the slides' }).click();
  assert.match(await page.locator('.board').innerText(), /4 beds free[\s\S]+Full\./);
  const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).origin));
  assert.deepEqual([...new Set(loaded)], [k.h.base], 'nothing comes from another site');
  // Scroll through, so photos lower on the page load before the screenshot.
  for (const img of await page.locator('main img').all()) { await img.scrollIntoViewIfNeeded(); await img.evaluate((x: HTMLImageElement) => x.decode()); }
  await page.evaluate(() => scrollTo(0, 0));
  await check('website');
  await page.getByRole('button', { name: 'Demo study area' }).click(); await dialog.waitFor(); await k.accessible('photo viewer');
  await page.keyboard.press('ArrowRight'); await page.getByRole('dialog', { name: 'Demo dining area' }).waitFor(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  await page.getByText('Demo question: is there a deposit?').click(); await page.getByText('the office will tell you').waitFor();
  await page.getByRole('link', { name: 'Book now: Shared Room' }).first().click();
  assert.equal(await page.getByLabel('What are you looking for?').inputValue(), 'Shared Room');
  await page.getByRole('button', { name: 'اردو' }).click();
  assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]), ['ur', 'rtl']);
  await check('website urdu');
  await page.getByRole('button', { name: 'English' }).click();
  await page.getByLabel('Your name').fill('Demo Visitor'); await page.getByLabel('Phone number').fill('0300 2222222'); await page.getByLabel('Day you would like to visit').fill(addDays(today(), 1));
  await page.getByRole('button', { name: 'Send visit request' }).click(); await page.getByRole('heading', { name: 'Thank you. We have your request.' }).waitFor(); await k.accessible('visit request sent');
  assert.deepEqual((await c.call('/inquiries')).items[0].details.room, 'Shared Room');
});

test('Ctrl+K finds a resident with the keyboard alone', { timeout: 60_000 }, async () => {
  const { page, dialog } = k;
  await page.goto(k.h.base + '/admin'); await page.getByRole('heading', { name: /^Hello/ }).waitFor();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('demo');
  await dialog.getByRole('option').nth(3).waitFor();
  await k.accessible('quick search'); await k.shot('quick-search');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  await page.getByRole('heading', { level: 1, name: 'Demo Resident One' }).waitFor();
  assert.equal(await dialog.count(), 0);
});

test('the dark theme is readable on every page of the dashboard', { timeout: 240_000 }, async () => {
  const { page } = k;
  await page.goto(k.h.base + '/admin/account');
  await page.getByLabel('Colours').selectOption('dark');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(13, 24, 36)');
  const paths = await page.locator('#menu a').evaluateAll((a) => a.map((x) => x.getAttribute('href')!));
  assert.ok(paths.length > 20);
  for (const path of [...paths, '/admin/account', '/admin/payments/new', '/admin/expenses/new']) {
    await page.goto(k.h.base + path); await page.waitForLoadState('networkidle');
    await k.accessible(`dark ${path}`);
  }
  for (const [path, name] of [['/admin', 'dark-home'], ['/admin/beds', 'dark-beds'], ['/admin/website', 'dark-website-editor']] as const) { await page.goto(k.h.base + path); await page.waitForLoadState('networkidle'); await k.shot(name); }
  await page.setViewportSize({ width: WIDTHS[0]!, height: 800 }); await k.accessible('dark on a phone'); await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload(); assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'the choice stays');
  await page.goto(k.h.base + '/admin/account'); await page.getByLabel('Colours').selectOption('system');
  await page.emulateMedia({ colorScheme: 'dark' }); assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(13, 24, 36)');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.deepEqual(k.problems, []);
});

test('the words of the first website can be shown, and the owner stays in charge', { timeout: 240_000 }, async () => {
  const b = await openBrowser();
  try {
    const { page, h } = b;
    h.db.run("UPDATE site_types SET price=100 WHERE name='Studio Flat'");
    assert.equal(showFirstWebsite(h.db), 5 + 12 + 14, 'the type the owner had started on is left alone');
    assert.equal(showFirstWebsite(h.db), 0, 'a second run changes nothing');
    h.db.run('UPDATE site_types SET price=NULL'); assert.equal(showFirstWebsite(h.db), 1);
    const errors: string[] = []; page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/api/auth')) errors.push(r.url()); });
    await page.goto(h.base + '/'); await page.getByRole('heading', { level: 1 }).waitFor();
    // The slides move by themselves, and stop when asked.
    await page.getByRole('heading', { level: 1, name: 'Comfort Designed For You' }).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Stop the slides' }).click();
    await page.getByRole('button', { name: 'Slide 1', exact: true }).click(); await page.getByRole('heading', { level: 1, name: 'Your Home Away From Home' }).waitFor();
    for (const id of ['about', 'hostels', 'flats', 'facilities', 'gallery', 'booking', 'questions', 'location', 'contact']) assert.equal(await page.locator('#' + id).count(), 1, id);
    assert.equal(await page.locator('.facility-grid li').count(), 12); assert.equal(await page.locator('.faq details').count(), 14);
    assert.doesNotMatch(await page.locator('body').innerText(), /XXX|example\.com|Placeholder|Replace |★|undefined/);
    for (const img of await page.locator('main img').all()) { await img.scrollIntoViewIfNeeded(); await img.evaluate((x: HTMLImageElement) => x.decode()); }
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(900);
    await b.accessible('full website'); await b.fits('full website'); await b.shot('website-full');
    await page.getByRole('button', { name: 'Flats', exact: true }).click(); assert.equal(await page.locator('section:has(.filters) .card').count(), 3);
    await page.locator('.faq summary').first().click(); await page.getByText('Single, shared and premium rooms.').waitFor();
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => scrollTo(0, 0));
    await page.getByRole('button', { name: 'Open the menu' }).click(); await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Resident sign in' }).waitFor(); await b.accessible('website menu');
    await page.screenshot({ path: 'previews/website-menu-mobile.png' });
    await page.getByRole('button', { name: 'اردو' }).click(); await page.keyboard.press('Escape'); await b.accessible('full website urdu'); await b.fits('full website urdu'); await b.shot('website-full-urdu');
    assert.deepEqual([errors, b.problems], [[], []]);
  } finally { await b.close(); }
});

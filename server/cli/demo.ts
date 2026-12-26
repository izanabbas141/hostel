/**
 * Fills an EMPTY practice folder with invented records, so that every page has something to show.
 * It refuses the real data folder, a public server, and any database that already holds a record.
 *   npm run demo            fills data-demo
 *   npm run demo:start      opens it on http://localhost:3002
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildApp } from '../app.ts';
import { envFile, loadEnv, readConfig, ROOT } from '../config.ts';
import { openDb } from '../db/connection.ts';
import { migrate } from '../db/migrate.ts';
import { hashPassword, randomToken, sha256 } from '../lib/crypto.ts';
import { addDays, lastDay, previousMonth, today } from '../lib/dates.ts';
import { ROLES, type Role } from '../../shared/permissions.ts';

/** Words that fit no real person. Every name starts with Demo. */
const NAMES = ['Ahmed', 'Bilal', 'Danish', 'Ehsan', 'Faisal', 'Hamza', 'Imran', 'Junaid', 'Kamran', 'Noman', 'Omer', 'Rizwan', 'Saad', 'Usman'];

export function refuse(dir: string, env = process.env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production.';
  if (env.PUBLIC_ORIGIN) return 'PUBLIC_ORIGIN is set, so this is a public server.';
  if (resolve(dir) === resolve(ROOT, 'data')) return 'This is the folder with the real records.';
  if (existsSync(resolve(dir, 'hostel.sqlite'))) {
    const db = openDb(dir);
    try {
      const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'").map((t) => t.name);
      for (const t of ['users', 'students', 'units', 'bookings', 'fees', 'fees_v1', 'payments', 'invoices', 'expenses', 'inquiries', 'complaints']) if (tables.includes(t) && db.one(`SELECT 1 x FROM ${t} LIMIT 1`)) return `${resolve(dir, 'hostel.sqlite')} already holds records. Delete the practice folder first, or choose another.`;
    } finally { db.close(); }
  }
  return null;
}

export async function fillDemo(dir: string, appKey: Buffer) {
  mkdirSync(dir, { recursive: true });
  const db = openDb(dir), T = today(), M = T.slice(0, 7), LAST = previousMonth(M), months = [previousMonth(LAST), LAST, M], accounts: Record<string, string> = {}, sessions = new Map<string, { cookie: string; csrf: string }>();
  migrate(db);
  const app = await buildApp({ db, config: { dataDir: dir, backupDir: resolve(dir, 'backups'), offsiteDir: null, distDir: resolve(ROOT, 'dist'), host: '127.0.0.1', port: 0, appKey, secureCookies: false, publicOrigin: null, trustProxy: false } });
  /** Everything goes through the app's own addresses, so demo records follow the same rules as real ones. */
  const act = async (who: string, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, type = 'application/json'): Promise<any> => {
    const s = sessions.get(who)!, r = await app.inject({ method, url: '/api' + path, headers: { host: 'demo', origin: 'http://demo', cookie: s.cookie, 'x-csrf-token': s.csrf, ...(body === undefined ? {} : { 'content-type': type }) }, ...(body === undefined ? {} : { payload: Buffer.isBuffer(body) ? body : JSON.stringify(body) }) });
    if (r.statusCode >= 300) throw new Error(`${who} ${method} ${path}: ${r.body}`);
    return r.json();
  };
  const account = async (username: string, role: Role, name: string, student: number | null = null) => {
    accounts[username] = randomBytes(9).toString('base64url');
    const { id } = db.run('INSERT INTO users(username,display_name,role,student_id,password,created_at) VALUES(?,?,?,?,?,?)', username, name, role, student, await hashPassword(accounts[username]!), new Date().toISOString());
    const token = randomToken(), csrf = randomToken(), now = Date.now();
    db.run("INSERT INTO sessions(token_hash,user_id,stage,csrf,created_at,last_seen_at,expires_at) VALUES(?,?,'full',?,?,?,?)", sha256(token), id, csrf, now, now, now + 600_000);
    sessions.set(username, { cookie: `session=${token}`, csrf });
  };
  const key = () => randomBytes(16).toString('hex'), day = (month: string, d: number) => { const x = `${month}-${String(d).padStart(2, '0')}`; return x > T ? T : x; };
  try {
    for (const role of ROLES) if (role !== 'resident') await account(`demo.${role}`, role, `Demo ${role[0]!.toUpperCase()}${role.slice(1)}`);
    const O = 'demo.owner', A = 'demo.accountant', W = 'demo.warden';
    await act(O, 'PUT', '/settings', { 'contact.phone': '+92 300 0000000', 'contact.whatsapp': '923000000000', 'contact.address': 'Demo address, Islamabad', 'fees.due_day': 10, 'fees.grace_days': 3, 'fees.late_fee': 50000, 'fees.rounding': 1, 'fees.how_to_pay': 'DEMO ONLY. Do not send money.\nDemo Bank, account 0000', 'expenses.manager_limit': 2000000, 'mess.cutoff': '20:00', 'site.headline': 'Demo website: nothing here is real' });
    const { types } = await act(O, 'GET', '/website');
    for (const [name, price] of [['Single Room', 28000], ['Shared Room', 18000], ['Studio Flat', 55000]] as const) { const t = types.find((x: any) => x.name === name); if (t) await act(O, 'PUT', `/website/types/${t.id}`, { kind: t.kind, name, description: t.description, features: t.features, price, show_price: true, published: true }); }
    const typeId = (n: string) => types.find((x: any) => x.name === n)?.id ?? '';
    for (const [kind, title, body] of [['rule', 'Demo rule: the gate closes at 11 pm', ''], ['faq', 'Demo question: can I see the room first?', 'Demo answer: yes, book a visit.'], ['facility', 'Demo facility: study room', '']] as const) await act(O, 'POST', '/website/items', { kind, title, body, published: true });
    for (const [caption, wall] of [['Demo front room', '#c9d5de'], ['Demo study area', '#cfdccf']] as const) await act(O, 'POST', `/website/photos?caption=${encodeURIComponent(caption)}`, await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="${wall}"/><rect y="850" width="1600" height="350" fill="#8b6b4d"/><rect x="160" y="620" width="760" height="300" rx="20" fill="#1d5c9e"/><text x="800" y="1130" font-size="56" text-anchor="middle" fill="#fff" font-family="Arial">DEMO PICTURE</text></svg>`)).jpeg().toBuffer(), 'image/jpeg');

    const beds: [unit: number, rent: number][] = [];
    for (const [name, building, floor, type, capacity, rent, t] of [['101', 'Main', 'Ground', 'Hostel', 1, 28000, 'Single Room'], ['102', 'Main', 'Ground', 'Hostel', 3, 18000, 'Shared Room'], ['201', 'Main', 'First', 'Hostel', 4, 18000, 'Shared Room'], ['202', 'Main', 'First', 'Hostel', 4, 18000, 'Shared Room'], ['203', 'Main', 'First', 'Hostel', 2, 20000, ''], ['Flat 1', 'Annex', 'Ground', 'Flat', 1, 55000, 'Studio Flat'], ['Flat 2', 'Annex', 'First', 'Flat', 1, 55000, 'Studio Flat']] as const) {
      const { id } = await act(O, 'POST', '/units', { name, building, floor, type, capacity, rent, type_id: t ? typeId(t) : '', maintenance: name === '203' });
      if (name !== '203' && name !== 'Flat 2') for (let i = 0; i < capacity; i++) beds.push([id, rent]);
    }
    const people: number[] = [];
    for (const [i, name] of NAMES.entries()) {
      if (i >= beds.length) break;
      const { id } = await act(O, 'POST', '/students', { name: `Demo ${name}`, phone: `0300 00000${String(i + 10)}` }), [unit, rent] = beds[i]!;
      people.push(id);
      await act(O, 'POST', '/bookings', { student_id: id, unit_id: unit, start: `${months[0]}-01`, end: i === 3 ? addDays(T, 5) : addDays(T, 120), status: 'Confirmed' });
      await act(A, 'POST', `/students/${id}/plan`, { kind: 'rent', amount: rent, starts_on: `${months[0]}-01` });
      if (i % 2) await act(A, 'POST', `/students/${id}/plan`, { kind: 'mess', amount: 9000, starts_on: `${months[0]}-01` });
      await act(A, 'POST', '/deposits', { student_id: id, amount: 10000, date: `${months[0]}-01`, method: 'Cash', request_key: key() });
    }
    await act(O, 'POST', '/accounts/opening', { method: 'Cash', amount: 50000, date: `${months[0]}-01` });
    for (const month of months) {
      const p = await act(A, 'GET', `/invoice-runs/preview?month=${month}`);
      await act(A, 'POST', '/invoice-runs', { month, due_date: `${month}-10`, expected_count: p.ready.length, expected_total: p.total });
      for (const [i, x] of p.ready.entries()) if (month !== M ? i % 5 !== 4 : i % 3 === 0) await act(A, 'POST', '/payments', { student_id: x.student_id, amount: x.total / 100 - (i === 6 ? 5000 : 0), date: day(month, 3 + (i % 9)), method: i % 3 ? 'Cash' : 'JazzCash', request_key: key() });
    }
    const { items: categories } = await act(O, 'GET', `/budgets?month=${M}`), cat = (n: string) => categories.find((c: any) => c.name === n)?.category_id ?? categories.find((c: any) => c.name === n)?.id;
    for (const month of months) {
      for (const [name, amount] of [['Groceries and mess', 90000], ['Electricity', 45000], ['Maintenance', 15000], ['Internet', 8000]] as const) await act(O, 'PUT', '/budgets', { month, category_id: cat(name), amount });
      for (const [name, vendor, amount, d] of [['Groceries and mess', 'Demo Store', 62000, 6], ['Groceries and mess', 'Demo Vegetables', 17500, 14], ['Electricity', 'Demo Power Company', 41000, 9], ['Internet', 'Demo ISP', 8000, 5], ['Maintenance', 'Demo Plumber', month === M ? 16500 : 6000, 11]] as const) await act(O, 'POST', '/expenses', { spent_on: day(month, d), description: `Demo ${name.toLowerCase()} bill`, vendor, lines: [{ category_id: cat(name), amount }], request_key: key(), paid: { method: 'Cash', date: day(month, d) } });
    }
    await act(W, 'POST', '/expenses', { spent_on: T, description: 'Demo: new tap for room 201', vendor: 'Demo Hardware', lines: [{ category_id: cat('Maintenance'), amount: 1800 }], request_key: key(), due_date: T });
    for (const [name, job, salary] of [['Demo Cook', 'Cook', 35000], ['Demo Guard', 'Guard', 30000]] as const) await act(O, 'POST', '/staff', { name, job, joined_on: `${months[0]}-01`, salary });
    for (let d = 1; d <= 7; d++) await act(W, 'PUT', '/menu', { day: d, meals: { Breakfast: 'Demo paratha and tea', Lunch: d % 2 ? 'Demo daal and rice' : 'Demo chicken and roti', Dinner: 'Demo vegetables and roti' } });
    await act(W, 'POST', '/notices', { title: 'Demo notice: water', body: 'Water is off on Friday from 10 to 12.', audience: 'Everyone' });
    await act(W, 'POST', '/stock', { name: 'Demo rice', unit: 'kg', low_at: 10 });
    await account('demo.resident', 'resident', '', people[4]!);
    await act('demo.resident', 'POST', '/me/complaints', { category: 'Electricity', details: 'Demo: the fan in our room is noisy.', request_key: key() });
    db.run('INSERT INTO inquiries(details,created) VALUES(?,?)', JSON.stringify({ name: 'Demo Visitor', phone: '0300 0000099', email: '', type: 'Hostel room', room: 'Single Room', visit: addDays(T, 2), message: 'Demo request' }), new Date().toISOString());
    db.run('DELETE FROM sessions');
    return { accounts, residents: people.length, months: [months[0], lastDay(M)] };
  } finally { await app.close(); db.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    if (!process.env.DATA_DIR) process.env.DATA_DIR = 'data-demo';
    loadEnv();
    const { dataDir, appKey } = readConfig(), no = refuse(dataDir);
    if (no) throw new Error(`Demo records were not added. ${no}`);
    const { accounts, residents } = await fillDemo(dataDir, appKey);
    console.log(`\nPractice records for ${residents} invented residents are in ${dataDir}.\nYour real records were not touched.\n\nAccounts, with new random passwords. They are shown only now:`);
    for (const [name, password] of Object.entries(accounts)) console.log(`  ${name.padEnd(18)} ${password}`);
    console.log('\nThe owner and the accountant set up an authenticator app at the first sign-in.\nStart it with: npm run demo:start\n');
  } catch (e) { console.error(`\n${(e as Error).message}\n${/APP_KEY/.test((e as Error).message) ? `Checked file: ${envFile()}\n` : ''}`); process.exit(1); }
}

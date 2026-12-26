/** The version 1 test, run against the real commands and a real server process. */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../config.ts';
import { Client, tempDir } from './helpers.ts';
import { totpAt, totpStep } from '../lib/totp.ts';

test('setup, sign-in, records, capacity, fees, history and restart', { timeout: 60_000 }, async () => {
  const dir = tempDir(), node = [process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']] as const;
  const env: NodeJS.ProcessEnv = { ...process.env, HOSTEL_ENV_FILE: join(dir, 'test.env'), DATA_DIR: dir, PORT: '3099', APP_KEY: '', ADMIN_USERNAME: 'test-admin', ADMIN_PASSWORD: 'Test-only-password-123!' };
  delete env.APP_KEY;
  const setup = (over: NodeJS.ProcessEnv = {}) => spawnSync(node[0], [...node[1], 'server/cli/setup.ts'], { cwd: ROOT, env: { ...env, ...over }, encoding: 'utf8' });
  let child: ChildProcess | undefined;
  const start = async () => {
    child = spawn(node[0], [...node[1], 'server/main.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((ok, no) => { child!.stdout!.once('data', () => ok()); child!.once('exit', () => no(Error('Server exited'))); });
  };
  const stop = () => new Promise<void>((ok) => { child!.once('exit', () => ok()); child!.kill(); });
  try {
    assert.notEqual(setup({ ADMIN_PASSWORD: 'password1234' }).status, 0, 'an easy password is refused');
    const first = setup();
    assert.equal(first.status, 0, first.stderr);
    await start();
    const c = new Client('http://127.0.0.1:3099');
    await c.call('/units', 'GET', undefined, 401);
    await c.call('/session');
    await c.call('/login', 'POST', { username: 'test-admin', password: 'wrong' }, 401);
    await c.call('/login', 'POST', { username: 'test-admin', password: env.ADMIN_PASSWORD });
    const { secret } = await c.call('/account/authenticator/start', 'POST', {});
    await c.call('/account/authenticator/confirm', 'POST', { code: totpAt(secret, totpStep()) });

    await c.call('/students', 'POST', { name: 'Resident A', phone: '03001234567' }, 403, { Origin: 'https://untrusted.example' });
    for (const name of ['Resident A', 'Resident B']) await c.call('/students', 'POST', { name, phone: '03001234567' }, 201);
    const unit = { name: 'A-101', type: 'Hostel', capacity: 1, rent: 18000, maintenance: false };
    await c.call('/units', 'POST', unit, 201);
    const booking = { student_id: 1, unit_id: 1, start: '2026-10-01', end: '2026-11-01', status: 'Confirmed' };
    await c.call('/bookings', 'POST', booking, 201);
    await c.call('/bookings', 'POST', { ...booking, student_id: 2 }, 400);
    await c.call('/bookings', 'POST', { ...booking, student_id: 2, start: '2026-11-01', end: '2026-12-01' }, 201);
    await c.call('/units/1', 'PUT', { ...unit, maintenance: true }, 400);
    await c.call('/bookings/1', 'PUT', { ...booking, status: 'Cancelled' });
    await c.call('/bookings', 'POST', { ...booking, student_id: 2 }, 201);
    const pay = { student_id: 1, amount: 5000, date: '2026-10-05', method: 'Cash', reference: 'Receipt 1', request_key: 'k'.repeat(20) };
    await c.call('/students/1/plan', 'POST', { kind: 'rent', amount: 18000, starts_on: '2026-10-01', prorate: true }, 201);
    await c.call('/payments', 'POST', pay, 201);
    await c.call('/payments', 'POST', { ...pay, amount: -1, request_key: 'j'.repeat(20) }, 400);
    await c.call('/students/1', 'DELETE', {}, 409);
    await c.call('/inquiries', 'POST', { name: 'Visitor', phone: '03000000000', message: 'Studio flat' }, 201);
    assert.equal((await c.call('/payments')).items[0].amount, 500000);
    assert.equal((await c.call('/students/1/account')).credit, 500000);
    assert.equal((await c.call('/inquiries')).total, 1);

    const second = spawnSync(node[0], [...node[1], 'server/main.ts'], { cwd: ROOT, env: { ...env, PORT: '3100' }, encoding: 'utf8' });
    assert.match(second.stderr, /is running on this data folder/, 'only one server may use a data folder');
    // Resetting one account does not sign out anyone else.
    assert.equal(setup({ ADMIN_USERNAME: 'helper', ADMIN_ROLE: 'manager' }).status, 0);
    assert.equal(setup({ ADMIN_USERNAME: 'helper' }).status, 0);
    await c.call('/units');

    await stop();
    await start();
    assert.equal((await c.call('/bookings')).total, 3);
    await c.call('/logout', 'POST', {});
    await c.call('/units', 'GET', undefined, 401);
  } finally {
    if (child?.exitCode === null && !child.killed) await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

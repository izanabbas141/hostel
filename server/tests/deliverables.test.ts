import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fillDemo, refuse } from '../cli/demo.ts';
import { makeDocs } from '../cli/docs.ts';
import { ROOT } from '../config.ts';
import { openDb } from '../db/connection.ts';
import { verifyPassword } from '../lib/crypto.ts';
import { tempDir } from './helpers.ts';

test('the permission table, address list and database diagram match the code', async () => {
  for (const [name, body] of Object.entries(await makeDocs())) assert.equal(readFileSync(resolve(ROOT, 'docs', name), 'utf8').replaceAll('\r\n', '\n'), body, `docs/${name} is old. Run npm run docs`);
});

test('demo records go only into an empty practice folder, never into real records or a public server', async () => {
  const dir = tempDir();
  try {
    assert.match(refuse(resolve(ROOT, 'data'), {})!, /real records/);
    assert.match(refuse(dir, { NODE_ENV: 'production' })!, /production/);
    assert.match(refuse(dir, { PUBLIC_ORIGIN: 'https://x.example' })!, /public server/);
    assert.equal(refuse(dir, {}), null);
    const { accounts, residents } = await fillDemo(dir, randomBytes(32));
    assert.match(refuse(dir, {})!, /already holds records/);
    const db = openDb(dir);
    try {
      assert.equal(new Set(Object.values(accounts)).size, 5, 'every account has its own random password');
      for (const [name, password] of Object.entries(accounts)) assert.ok(await verifyPassword(password, db.one<{ password: string }>('SELECT password FROM users WHERE username=?', name)!.password));
      assert.equal(db.one("SELECT count(*) n FROM students WHERE name LIKE 'Demo %'")!.n, residents);
      assert.equal(db.one('SELECT count(*) n FROM sessions')!.n, 0);
      assert.ok((db.one('SELECT count(*) n FROM payments')!.n as number) > 20);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

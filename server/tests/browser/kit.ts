/** The shared parts of the browser tests. Set BROWSER_CHANNEL=chrome to use Chrome instead of Edge. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT } from '../../config.ts';
import { addUser, harness } from '../helpers.ts';

export const shots = resolve(process.env.SHOTS_DIR || resolve(ROOT, 'previews'));
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
export const WIDTHS = [360, 390, 768, 1024, 1440];

export async function openBrowser() {
  mkdirSync(shots, { recursive: true });
  const h = await harness(), problems: string[] = [];
  await addUser(h.db, 'demo.owner', 'owner');
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' }), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // The map is the only thing from another site, so the tests do not depend on the internet.
  await page.route(/google\.com/, (r) => r.abort());
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|40[01] /.test(m.text())) problems.push(`${m.text().slice(0, 200)} ${m.location().url}`); });
  page.on('pageerror', (e) => problems.push(e.message));
  const dialog = page.getByRole('dialog');
  return {
    h, browser, page, problems, dialog,
    async accessible(where: string) {
      await page.evaluate(axe);
      const found = await page.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }))
        .violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(' ')).slice(0, 4).join(' | ')}`));
      assert.deepEqual(found, [], `accessibility problems on ${where}`);
    },
    async fits(where: string) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(over <= 0, `${where} scrolls sideways by ${over}px at ${width}px`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    },
    async shot(name: string) {
      await page.screenshot({ path: resolve(shots, `${name}-desktop.png`), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: resolve(shots, `${name}-mobile.png`), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 900 });
    },
    async save(name = 'Save') { await dialog.getByRole('button', { name, exact: true }).click(); await dialog.waitFor({ state: 'detached', timeout: 15_000 }).catch(async (e) => { throw new Error(`${(await dialog.innerText()).slice(0, 600)}
${e.message}`); }); },
    async close() { await browser.close(); await h.close(); },
  };
}

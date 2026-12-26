import { z } from 'zod';
import type { Module } from '../app.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { AppError } from '../lib/errors.ts';
import { getSetting, publicSettings, SETTING_KEYS, SETTINGS, type SettingKey } from '../lib/settings.ts';
import { parse } from '../lib/input.ts';

export const settingsRoutes: Module = (app, { db }) => {
  app.get('/api/site', { config: { access: 'public' } }, () => publicSettings(db));
  app.get('/api/print-settings', { config: { access: 'full' } }, () => ({ thermal_mm: getSetting(db, 'print.thermal_mm') }));
  app.get('/api/settings', { config: { access: 'settings.manage' } }, () => Object.fromEntries(SETTING_KEYS.map((k) => [k, getSetting(db, k)])));

  /** Saves only the settings that are sent. An empty value makes an optional setting unset again. */
  app.put('/api/settings', { config: { access: 'settings.manage' } }, (req) => {
    const body = parse(z.record(z.string(), z.unknown()), req.body), fields: Record<string, string> = {};
    const changes: [SettingKey, unknown][] = [];
    for (const [key, raw] of Object.entries(body)) {
      if (!Object.hasOwn(SETTINGS, key)) { fields[key] = 'Unknown setting.'; continue; }
      const k = key as SettingKey, value = raw === '' ? null : raw;
      if (value === null && SETTINGS[k].initial === null) { changes.push([k, null]); continue; }
      const r = SETTINGS[k].schema.safeParse(value);
      if (r.success) changes.push([k, r.data]); else fields[key] = value === null ? 'This is required.' : r.error.issues[0]!.message;
    }
    if (Object.keys(fields).length) throw new AppError('Check the marked settings.', 400, 'invalid', fields);
    return db.tx(() => {
      for (const [key, value] of changes) {
        const before = getSetting(db, key);
        if (before === value) continue;
        if (value === null) db.run('DELETE FROM settings WHERE key=?', key);
        else db.run('INSERT INTO settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by',
          key, JSON.stringify(value), new Date().toISOString(), req.user!.id);
        audit(db, actorOf(req), 'update', 'setting', key, { value: before }, { value: value as string });
      }
      return { ok: true };
    });
  });
};

import { z } from 'zod';
import type { Db } from '../db/connection.ts';
import { DEFAULT_BRAND } from '../../shared/brand.ts';

const text = (max: number) => z.string().trim().min(1).max(max);
/** Every setting: what it accepts and its starting value. `null` means the owner has not set it yet. */
export const SETTINGS = {
  'brand.name': { schema: text(120), initial: DEFAULT_BRAND.name as string, isPublic: true },
  'brand.short_name': { schema: text(40), initial: DEFAULT_BRAND.shortName as string, isPublic: true },
  'contact.phone': { schema: z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Enter a phone number, such as +92 300 0000000.'), initial: null, isPublic: true },
  'contact.whatsapp': { schema: z.string().trim().regex(/^\d{10,15}$/, 'Enter digits only with the country code, such as 923000000000.'), initial: null, isPublic: true },
  'contact.email': { schema: z.email('Enter an email address.'), initial: null, isPublic: true },
  'contact.address': { schema: text(300), initial: null, isPublic: true },
  'contact.maps_url': { schema: z.url({ protocol: /^https$/, error: 'Enter a link that starts with https://' }), initial: null, isPublic: true },
  'security.idle_minutes': { schema: z.number().int().min(5).max(480), initial: 30, isPublic: false },
  'backup.keep_days': { schema: z.number().int().min(7).max(3650), initial: 30, isPublic: false },
} as const;
export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> =
  z.infer<(typeof SETTINGS)[K]['schema']> | (null extends (typeof SETTINGS)[K]['initial'] ? null : never);
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function getSetting<K extends SettingKey>(db: Db, key: K): SettingValue<K> {
  const row = db.one<{ value: string }>('SELECT value FROM settings WHERE key=?', key);
  return (row ? JSON.parse(row.value) : SETTINGS[key].initial) as SettingValue<K>;
}
export const publicSettings = (db: Db) =>
  Object.fromEntries(SETTING_KEYS.filter((k) => SETTINGS[k].isPublic).map((k) => [k, getSetting(db, k)]));
export const getBrand = (db: Db) => ({ name: getSetting(db, 'brand.name'), shortName: getSetting(db, 'brand.short_name') });

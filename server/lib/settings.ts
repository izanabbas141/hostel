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
  /** The first words on the home page. */
  'site.headline': { schema: text(90), initial: null, isPublic: true },
  'site.about': { schema: text(1200), initial: null, isPublic: true },
  'site.show_availability': { schema: z.boolean(), initial: true as boolean, isPublic: false },
  /** The map that was already on the website. */
  'site.map_embed': { schema: z.string().trim().regex(/^https:\/\/www\.google\.com\/maps\/embed\?[^"'<>\s]+$/, 'In Google Maps choose Share, then "Embed a map", and copy the address that starts with https://www.google.com/maps/embed'), isPublic: true,
    initial: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2218.349439540703!2d73.15527750914691!3d33.6561835384319!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x38dfebc61a5368b9%3A0x781b6e7f9729d6bb!2sCheema%20boys%20hostel!5e1!3m2!1sen!2s!4v1790877646636!5m2!1sen!2s' as string },
  'fees.due_day': { schema: z.number('Enter a day from 1 to 28.').int().min(1, 'Enter a day from 1 to 28.').max(28, 'Enter a day from 1 to 28.'), initial: null, isPublic: false },
  'fees.grace_days': { schema: z.number('Enter a number of days.').int().min(0).max(60, 'Enter 60 days or less.'), initial: null, isPublic: false },
  /** Stored in paisa. */
  'fees.late_fee': { schema: z.number('Enter an amount.').int().min(1, 'Enter an amount above zero.').max(10_000_000, 'This amount is too large.'), initial: null, isPublic: false },
  /** Worked-out amounts are rounded to this many rupees. */
  'fees.rounding': { schema: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(50), z.literal(100)], 'Choose a rounding step.'), initial: null, isPublic: false },
  /** The largest bill, in paisa, that a manager may approve for someone else. */
  'expenses.manager_limit': { schema: z.number('Enter an amount.').int().min(1, 'Enter an amount above zero.').max(1_000_000_000, 'This amount is too large.'), initial: null, isPublic: false },
  /** Shown to signed-in residents: account titles and numbers. */
  'fees.how_to_pay': { schema: text(600), initial: null, isPublic: false },
  /** On the day before the meal, Pakistan time. */
  'mess.cutoff': { schema: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 20:00.'), initial: null, isPublic: false },
  /** Months after a resident leaves. Unset means documents are kept until someone deletes them. */
  'residents.keep_documents_months': { schema: z.number('Enter a number of months.').int().min(1, 'Enter 1 month or more.').max(120, 'Enter 120 months or less.'), initial: null, isPublic: false },
  'assistant.enabled': { schema: z.boolean(), initial: true as boolean, isPublic: true },
  'assistant.keep_days': { schema: z.number('Enter a number of days.').int().min(1, 'Enter 1 day or more.').max(365, 'Enter 365 days or less.'), initial: 30 as number, isPublic: false },
  /** Step B: a language model on this computer may reword answers. Off, and useless without ASSISTANT_WORDING_URL. */
  'assistant.wording': { schema: z.boolean(), initial: false as boolean, isPublic: false },
  'print.thermal_mm': { schema: z.union([z.literal(58), z.literal(80)], 'Choose a paper width.'), initial: 80 as number, isPublic: false },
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

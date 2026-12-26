export interface ReminderFacts { hostel: string; name: string; balance: number; months: string[]; due: string | null; late: boolean }
export const LANGUAGES = ['en', 'ur', 'roman'] as const;
export type Language = (typeof LANGUAGES)[number];

const amount = (paisa: number) => `PKR ${(paisa / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
// Keeps Latin names and numbers in the right order inside Urdu text.
const ltr = (s: string) => `\u2066${s}\u2069`;
const months = (list: string[], locale: string, and: string) => {
  const names = list.map((m) => new Date(m + '-01').toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }));
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(locale === 'en-GB' ? ', ' : '، ')} ${and} ${names.at(-1)}`;
};
const date = (d: string, locale: string) => new Date(d).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Every number, date and name comes from the records. Staff read the text and send it themselves. */
export function reminder(f: ReminderFacts, language: Language) {
  if (language === 'ur') {
    const ur = 'ur-PK-u-nu-latn';
    return [`السلام علیکم ${ltr(f.name)}،`, `${ltr(f.hostel)} میں آپ کی ${months(f.months, ur, 'اور')} کی بقایا فیس ${ltr(amount(f.balance))} ہے۔`,
      ...(f.due ? [`ادائیگی کی آخری تاریخ ${date(f.due, ur)} ${f.late ? 'تھی' : 'ہے'}۔`] : []), 'براہِ مہربانی ادائیگی کر دیں۔ اگر آپ ادائیگی کر چکے ہیں تو ہمیں بتا دیں۔ شکریہ۔'].join('\n');
  }
  if (language === 'roman')
    return [`Assalam o Alaikum ${f.name},`, `${f.hostel} mein aap ki ${months(f.months, 'en-GB', 'aur')} ki baqi fees ${amount(f.balance)} hai.`,
      ...(f.due ? [`Adaigi ki aakhri tareekh ${date(f.due, 'en-GB')} ${f.late ? 'thi' : 'hai'}.`] : []), 'Meharbani kar ke adaigi kar dein. Agar aap ada kar chuke hain to hamein bata dein. Shukriya.'].join('\n');
  return [`Assalam o Alaikum ${f.name},`, `Your unpaid balance at ${f.hostel} is ${amount(f.balance)} for ${months(f.months, 'en-GB', 'and')}.`,
    ...(f.due ? [`It ${f.late ? 'was' : 'is'} due on ${date(f.due, 'en-GB')}.`] : []), 'Please pay it, or tell us if you have already paid. Thank you.'].join('\n');
}

/** Turns a Pakistani or international number into the form WhatsApp links need. Null when it is not clear. */
export function whatsappNumber(phone: string) {
  const d = phone.replace(/[^\d+]/g, '');
  if (/^03\d{9}$/.test(d)) return '92' + d.slice(1);
  if (/^3\d{9}$/.test(d)) return '92' + d;
  const international = d.replace(/^\+|^00/, '');
  if (/^923\d{9}$/.test(international)) return international;
  return /^(\+|00)[1-9]\d{8,14}$/.test(d) ? international : null;
}

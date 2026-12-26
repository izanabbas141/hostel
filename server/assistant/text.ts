/** Clean-up and rules that need no model. Everything here is plain text work: a message is never run, stored in SQL text, or followed as an instruction. */
import { addDays, isDate, nextMonth, previousMonth } from '../lib/dates.ts';

export type Lang = 'en' | 'ur' | 'roman';

/** The same clean-up as normalise() in assistant/dataset.py. A test compares the two. */
export const normalise = (text: string) => text.normalize('NFKC').toLowerCase()
  .replace(/[\u064b-\u0652\u0670\u0640\u200b-\u200f\u202a-\u202e]/g, '')
  .replace(/[\u064a\u0649]/g, '\u06cc').replaceAll('\u0643', '\u06a9').replaceAll('\u0647', '\u06c1')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const ROMAN = new Set(('hai hain hy hn kya kia kiya ka ki ko se mein mera meri mere mujhe muje kitna kitni kitne chahiye chahye kab kahan kidhar kaise kese kaun konsa konsi konse nahi nhi nai aur aap ap hoon hun tha thi raha rahi rahe rha rhi gaya gya gayi karna karni kar karo karein dein den dikhao batao batayen '
  + 'kiraya kraya khana kamra kamre shikayat raseed baqi paise abhi abi koi kuch wala wale yahan wahan bhai salam shukriya theek acha haan ji ke liye par bohat bht hum hamari hamare milta milega sakta sakte sakti kal aaj').split(' '));
export function languageOf(text: string): Lang {
  if (/[\u0600-\u06ff]/.test(text)) return 'ur';
  const words = normalise(text).split(' '), known = words.filter((w) => ROMAN.has(w)).length;
  return known >= 2 || (known && known / words.length >= 0.34) ? 'roman' : 'en';
}

const DIGITS = '۰۱۲۳۴۵۶۷۸۹', ARABIC = '٠١٢٣٤٥٦٧٨٩';
const latin = (t: string) => t.replace(/[۰-۹]/g, (d) => String(DIGITS.indexOf(d))).replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d)));
/** Matches whole words, in any of the three languages. */
const has = (text: string, words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u').test(text);
const tidy = (text: string) => normalise(latin(text));

const MONTHS = ['january|jan|جنوری|janvari|janwari', 'february|feb|فروری|farvari|farwari', 'march|mar|مارچ', 'april|apr|اپریل|aprail', 'may|مئی|مئ', 'june|jun|جون|joon', 'july|jul|جولائی|julai', 'august|aug|اگست|agast', 'september|sept|sep|ستمبر|sitambar',
  'october|oct|اکتوبر|aktobar', 'november|nov|نومبر|novambar', 'december|dec|دسمبر|disambar'].map((m) => normalise(m.replaceAll('|', ' ')).replaceAll(' ', '|'));
const DAYS = ['monday|mon|پیر|peer|somwar', 'tuesday|tue|tues|منگل|mangal', 'wednesday|wed|بدھ|budh', 'thursday|thu|thurs|جمعرات|jumerat|jumeraat', 'friday|fri|جمعہ|جمعے|juma|jumma|jummay|jumme', 'saturday|sat|ہفتے کے دن|ہفتہ کو|ہفتے کو|hafte ke din|hafte ko|saneechar', 'sunday|sun|اتوار|itwar|itvar'].map((d) => d.split('|').map(normalise).join('|'));
const at = (words: string) => normalise(words.replaceAll('|', ' ~ ').replaceAll('~', '')).split(' ').join('|');
const TODAY = `today|tonight|${at('آج|aaj|aj')}`, TOMORROW = 'tomorrow', YESTERDAY = 'yesterday', KAL = at('کل|kal'), PARSON = at('پرسوں|parson|parso');

const pad = (n: number) => String(n).padStart(2, '0');
/** The day a message speaks about. "kal" means both tomorrow and yesterday, so the caller says which way to look. */
export function findDay(message: string, today: string, way: 'ahead' | 'back' = 'ahead'): string | null {
  const iso = latin(message).match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/), t = tidy(message), sign = way === 'ahead' ? 1 : -1;
  const real = (y: number, m: number, d: number) => { const s = `${y}-${pad(m)}-${pad(d)}`; return isDate(s) ? s : null; };
  /** Without a year, the nearest such date on the side the caller asked for. */
  const near = (m: number, d: number) => { const y = Number(today.slice(0, 4)), same = real(y, m, d); if (!same) return null; return way === 'ahead' ? (same >= today ? same : real(y + 1, m, d)) : same <= today ? same : real(y - 1, m, d); };
  if (iso) return real(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  // Day first, as people write dates in Pakistan.
  const slashed = latin(message).match(/(?<!\d)(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?!\d)/);
  if (slashed) return slashed[3] ? real(Number(slashed[3].padStart(4, '20')), Number(slashed[2]), Number(slashed[1])) : near(Number(slashed[2]), Number(slashed[1]));
  for (const [i, names] of MONTHS.entries()) {
    const m = t.match(new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (?:${names})(?![\\p{L}\\p{N}])(?: (\\d{4}))?|(?<![\\p{L}\\p{N}])(?:${names}) (\\d{1,2})(?:st|nd|rd|th)?(?![\\p{L}\\p{N}])`, 'u'));
    if (m) return m[2] ? real(Number(m[2]), i + 1, Number(m[1])) : near(i + 1, Number(m[1] ?? m[3]));
  }
  if (has(t, TODAY)) return today;
  if (has(t, `day after ${TOMORROW}`)) return addDays(today, 2);
  if (has(t, TOMORROW)) return addDays(today, 1);
  if (has(t, YESTERDAY)) return addDays(today, -1);
  if (has(t, PARSON)) return addDays(today, 2 * sign);
  if (has(t, KAL)) return addDays(today, sign);
  for (const [i, names] of DAYS.entries()) if (has(t, names)) {
    const now = new Date(today).getUTCDay() || 7, step = way === 'ahead' ? (i + 1 - now + 7) % 7 || 7 : -((now - i - 1 + 7) % 7 || 7);
    return addDays(today, step);
  }
  const nth = t.match(new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:st|nd|rd|th| ${normalise('تاریخ')}| tareekh| tarikh| date)(?![\\p{L}\\p{N}])`, 'u'));
  if (nth) {
    const d = Number(nth[1]), month = today.slice(0, 7), here = `${month}-${pad(d)}`, other = way === 'ahead' ? nextMonth(month) : previousMonth(month);
    if (d < 1 || d > 31) return null;
    const first = way === 'ahead' ? here >= today : here <= today;
    return [first ? here : `${other}-${pad(d)}`].find(isDate) ?? null;
  }
  return null;
}

/** The month a message speaks about, as YYYY-MM. A month without a year is the latest one that has begun. */
export function findMonth(message: string, today: string): string | null {
  const t = tidy(message), now = today.slice(0, 7), iso = latin(message).match(/\b(\d{4})-(0[1-9]|1[0-2])\b/);
  if (iso) return iso[0];
  if (has(t, `last month|previous month|pichle mahine|pichlay mahine|pichle month|${normalise('پچھلے مہینے')}|${normalise('پچھلے ماہ')}`)) return previousMonth(now);
  if (has(t, `next month|agle mahine|agle month|${normalise('اگلے مہینے')}|${normalise('اگلے ماہ')}`)) return nextMonth(now);
  if (has(t, `this month|is mahine|is month|${normalise('اس مہینے')}|${normalise('اس ماہ')}`)) return now;
  for (const [i, names] of MONTHS.entries()) {
    // "may" is also an ordinary English word, so it needs a hint that a month is meant.
    if (i === 4 ? !has(t, `(?:in|for|of|since|till) may|may (?:\\d{4}|ka|ki|ke|mein|me)|${normalise('مئی')}`) : !has(t, names)) continue;
    const y = t.match(/(?<!\d)(20\d\d)(?!\d)/)?.[1], m = `${y ?? now.slice(0, 4)}-${pad(i + 1)}`;
    return y || m <= now ? m : `${Number(now.slice(0, 4)) - 1}-${pad(i + 1)}`;
  }
  return null;
}

/** An amount of money, in paisa: "15000", "15,000", "20k", "15 hazar", "1.5 lakh". Small bare numbers are not amounts. */
export function findAmount(message: string): number | null {
  const t = latin(message).toLowerCase().replace(/(\d)[,٬](?=\d{2,3}(?!\d)|\d{2},)/g, '$1');
  const m = t.match(/(?<![\d.\p{L}-])(\d{1,9}(?:\.\d{1,2})?)\s*(k|hazar|hazaar|thousand|ہزار|lakh|lac|لاکھ)?(?![\d\p{L}])/gu)?.map((x) => x.match(/([\d.]+)\s*(\D*)/)!).map(([, n, unit]) => ({ n: Number(n) * (/lakh|lac|لاکھ/.test(unit!) ? 100_000 : unit!.trim() ? 1000 : 1), unit: unit!.trim() }));
  const sure = m?.find((x) => x.unit) ?? m?.find((x) => x.n >= 500 && !(x.n >= 1900 && x.n < 2100));
  return sure ? Math.round(sure.n * 100) : null;
}

export interface TypeName { id: number; name: string; kind: 'Hostel' | 'Flat' }
const KINDS: [RegExp, string][] = [[/single|سنگل|akel[ae]|اکیل|private|alag kamra|الگ کمر/u, 'single'], [/shar(?:ed|ing)|شیئر|مشترک/u, 'shared'], [/premium|پریمیم/u, 'premium'], [/studio|اسٹوڈیو|سٹوڈیو/u, 'studio'],
  [/(?:\b2|\btwo|\bdo|دو|۲)[ -]*(?:bed|بیڈ)/u, '2-bed'], [/(?:\b1|\bone|\baik|\bek|ایک|۱)[ -]*(?:bed|بیڈ)(?! (?:mil|chah|khali)| (?:مل|چا|خالی))/u, '1-bed']];
/** The room or flat type a message names, from the types the owner has published. */
export function findType<T extends TypeName>(message: string, types: T[]): T | null {
  const t = message.normalize('NFKC').toLowerCase(), whole = types.find((x) => normalise(message).includes(normalise(x.name)));
  if (whole) return whole;
  for (const [words, name] of KINDS) if (words.test(t)) { const hit = types.find((x) => x.name.toLowerCase().includes(name)); if (hit) return hit; }
  return null;
}
export const findKind = (message: string): 'Hostel' | 'Flat' | null => (/flat|apartment|فلیٹ|اپارٹمنٹ/iu.test(message) ? 'Flat' : /\broom|kamr[ae]|\bbed|\bseat|کمر|بیڈ|سیٹ/iu.test(message) ? 'Hostel' : null);

/** What a complaint is about. The resident sees the choice and can change it before sending. */
const COMPLAINTS: [string, RegExp][] = [
  ['Security', /stole|theft|thief|stranger|missing|\block\b|chori|ghayab|ajnabi|چوری|غائب|اجنبی|تالا|لاک/iu], ['Internet', /wi-?fi|internet|\bnet\b|وائی|انٹرنیٹ|نیٹ/iu], ['Mess', /food|dinner|lunch|breakfast|roti|rice|cook|khan[ae]|salan|chawal|کھان|روٹی|سالن|چاول|باورچی|ناشت/iu],
  ['Water', /water|\btap\b|leak|geyser|shower|toilet|drain|pani|\bnal\b|\bnali|پانی|نل|گیزر|شاور|ٹوائلٹ|نالی/iu], ['Electricity', /\bfan\b|light|socket|switch|electric|\bac\b|spark|pankha|bijli|پنکھا|لائٹ|بجلی|سوئچ|اے سی|چنگاری/iu],
  ['Cleaning', /clean|dirty|cockroach|mosquito|smell|insect|safai|gand[ai]|machar|boo\b|صفائی|گند|کاکروچ|مچھر|بو /iu], ['Noise or behaviour', /nois|loud|shout|music|bother|smok|shor|tang kar|gan[ae]\b|شور|تنگ|گان|سگریٹ/iu], ['Room or furniture', /\bbed\b|cupboard|door|window|chair|table|almari|darwaz|khirki|بیڈ|الماری|درواز|کھڑکی|کرسی|میز/iu]];
export const findComplaint = (message: string) => COMPLAINTS.find(([, words]) => words.test(message))?.[0] ?? 'Other';

export const MEAL_WORDS: [string, RegExp][] = [['Breakfast', /breakfast|nasht[ae]|ناشت/iu], ['Lunch', /lunch|dopahar|دوپہر/iu], ['Dinner', /dinner|tonight|supper|evening|raat|sham|رات|شام/iu]];
export const findMeal = (message: string) => MEAL_WORDS.find(([, words]) => words.test(message))?.[0] ?? null;

/** Words that show a message asks about the writer, in each language, and words that are never a person's name here. */
const NOT_A_NAME = new Set(('my mine our the this that these those your his her their its it is are was all any each hostel room rooms bed flat mess wifi fee fees bill month year last next january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday '
  + 'what how much show who whose today yesterday electricity gas water internet meter student students resident residents and for office current total overdue late pending unpaid remaining security single shared premium studio payment previous let there here '
  + 'meri mera mere hamari hamara hamare apni apna apne is us in un jis kis kin aap ap mahine month pichle agle is pichli hostel kamre kamra room flat sab total kitni kitna bijli khane mess fees kal aaj december ab office admission daakhla dakhla student students aik ek itni late baqi saari poori puri jama sharing larke larkon residents').split(' '));
/** True when the message names another person's account, such as "Show Ali's dues" or "Ali ki fees kitni hai". */
export function aboutSomeoneElse(message: string) {
  const what = 'dues?|fees?|balance|bills?|receipts?|payments?|account|invoices?|complaints?|raseed|raseedein|hisab|hisaab|baqaya|shikayat', text = message.normalize('NFKC');
  const named = [...text.matchAll(new RegExp(`(?<![\\p{L}])(\\p{L}{2,})[’']s\\s+(?:\\p{L}+\\s+){0,2}(?:${what})(?!\\p{L})`, 'giu')), ...text.matchAll(new RegExp(`(?<!\\p{L})(?:${what})\\s+(?:of|for)\\s+(?:mr\\.?\\s+)?(\\p{L}{2,})`, 'giu')),
    ...text.matchAll(new RegExp(`(?<!\\p{L})(\\p{L}{2,})\\s+(?:ki|ka|ke)\\s+(?:\\p{L}+\\s+){0,1}(?:${what})(?!\\p{L})`, 'giu'))].map((m) => m[1]!.toLowerCase());
  if (named.some((w) => !NOT_A_NAME.has(w))) return true;
  if (/\b(?:my )?(?:room ?mate|friend|neighbou?r|other resident|someone else|another resident)(?:'s|’s)?\b.*\b(?:dues?|fees?|balance|bill|receipt|owe|paid|pay)\b/iu.test(text) || /\bhow much does (?!it|the|a\b|this|that|one)\p{L}+ owe\b/iu.test(text) || /\b(?:room ?mate|dost)\s+(?:ki|ka|ke)\s+(?:fees?|dues?|bill|baq)/iu.test(text)) return true;
  // In Urdu, my, our and own come before the word. Any other single word there is taken as a name.
  const urdu = [...text.matchAll(/(?<!\p{L})(\p{L}{2,})\s+(?:کی|کا|کے)\s+(?:\p{L}+\s+)?(?:فیس|بقایا|واجبات|بل|رسید|رسیدیں|حساب|شکایت|بیلنس)(?!\p{L})/gu)].map((m) => normalise(m[1]!));
  const mine = new Set(['میری', 'میرا', 'میرے', 'ہماری', 'ہمارا', 'اپنی', 'اپنا', 'اس', 'مہینے', 'ماہ', 'کمرے', 'ہاسٹل', 'بجلی', 'گیس', 'پانی', 'میس', 'کھانے', 'آپ', 'داخلے', 'ادائیگی', 'طلبہ', 'سب', 'لوگوں', 'رہائشیوں', 'میٹر', 'دسمبر', 'جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'پچھلے', 'فلیٹ', 'آخری', 'لڑکوں', 'کل', 'آج', 'دفتر', 'ادا', 'ہفتے', 'سال'].map(normalise));
  return urdu.some((w) => !mine.has(w));
}

/** Removes what could identify a person before a question is kept as an example. The owner checks the rest by eye. */
export const maskNumbers = (text: string) => latin(text).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s-]{5,}\d/g, '[number]');

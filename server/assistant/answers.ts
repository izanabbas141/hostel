/**
 * Turns the meaning of a question into an answer. The model never writes a fact: every number, date and name comes from `read`,
 * which opens one of the app's own addresses with the asker's own session. What a person may not open, the assistant cannot tell them.
 */
import { DAYS, MEALS, weekday } from '../../shared/operations.ts';
import type { Intent, Reply } from '../../shared/assistant.ts';
import { INTENTS } from '../../shared/assistant.ts';
import type { Row } from '../db/connection.ts';
import { aboutSomeoneElse, findAmount, findComplaint, findDay, findKind, findMeal, findMonth, findType, normalise, type Lang, type TypeName } from './text.ts';

export interface Ask {
  message: string; lang: Lang; who: 'visitor' | 'resident' | 'staff'; today: string;
  /** Null means "not allowed" or "not signed in". */
  read: <T = any>(path: string) => Promise<T | null>;
}
interface Site { free: { hostel: number | null; flat: number | null } | null; types: (TypeName & { price: number | null; free: number | null })[]; items: { kind: string; title: string; body: string }[]; [setting: string]: any }

const LOCALE = { en: 'en-GB', roman: 'en-GB', ur: 'ur-PK-u-nu-latn' } as const;
export const money = (paisa: number) => `PKR ${(paisa / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const dateIn = (lang: Lang, day: string) => new Date(day).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthIn = (lang: Lang, month: string) => new Date(`${month}-01`).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY_NAMES = { en: DAYS, roman: ['Peer', 'Mangal', 'Budh', 'Jumeraat', 'Juma', 'Hafta', 'Itwar'], ur: ['پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ', 'اتوار'] } as const;
const MEAL_NAMES: Record<string, Record<Lang, string>> = { Breakfast: { en: 'Breakfast', roman: 'Nashta', ur: 'ناشتہ' }, Lunch: { en: 'Lunch', roman: 'Dopahar ka khana', ur: 'دوپہر کا کھانا' }, Dinner: { en: 'Dinner', roman: 'Raat ka khana', ur: 'رات کا کھانا' } };
const STATUS: Record<string, Record<Lang, string>> = { Open: { en: 'new', roman: 'nayi', ur: 'نئی' }, 'In progress': { en: 'being worked on', roman: 'kaam jari hai', ur: 'کام جاری ہے' }, Resolved: { en: 'resolved', roman: 'hal ho gayi', ur: 'حل ہو گئی' } };
/** Hidden marks that keep Latin names and numbers in order inside an Urdu sentence. */
const iso = (s: string | number) => `\u2068${s}\u2069`;
const complaintNo = (n: number) => `C-${String(n).padStart(6, '0')}`, receiptNo = (n: number) => `R-${String(n).padStart(6, '0')}`;

/** Expense categories by the words people use for them. */
const SPENDING: [RegExp, string][] = [[/electric|bijli|بجلی/iu, 'Electricity'], [/grocer|kitchen|mess\b|food|ration|rashan|راشن|کچن|میس/iu, 'Groceries and mess'], [/repair|mainten|marammat|مرمت/iu, 'Maintenance'], [/salar|wage|tankhw|tankhah|تنخواہ/iu, 'Salaries'], [/\bgas\b|گیس/iu, 'Gas'], [/diesel|generator|fuel|petrol|ڈیزل|جنریٹر/iu, 'Generator fuel'],
  [/internet|wi-?fi|انٹرنیٹ|وائی/iu, 'Internet'], [/clean|safai|صفائی/iu, 'Cleaning'], [/furnitur|mattress|gadd|فرنیچر|گد/iu, 'Furniture'], [/\bwater\b|\bpani\b|پانی/iu, 'Water'], [/\btax|ٹیکس/iu, 'Taxes']];
export const findCategory = <T extends { name: string }>(message: string, items: T[]) => items.find((c) => normalise(message).includes(normalise(c.name)) && c.name !== 'Other') ?? items.find((c) => SPENDING.some(([words, name]) => name === c.name && words.test(message))) ?? null;

export async function answer(intent: Intent, ask: Ask): Promise<Reply> {
  const { message, lang, who, today, read } = ask;
  const say = (en: string, roman: string, ur: string) => ({ en, roman, ur })[lang];
  const site = async () => (await read<Site>('/site'))!;
  const link = (en: string, roman: string, ur: string, to: string) => ({ label: say(en, roman, ur), to });
  const signIn = { text: say('Please sign in to the resident portal first. I can only show an account to the person it belongs to.', 'Pehle resident portal mein sign in karein. Main account sirf usi shakhs ko dikha sakta hoon jis ka hai.', 'پہلے رہائشی پورٹل میں سائن اِن کریں۔ میں اکاؤنٹ صرف اسی شخص کو دکھا سکتا ہوں جس کا ہے۔'), links: [link('Resident sign in', 'Resident sign in', 'رہائشی سائن اِن', '/portal')] };
  const notAllowed = { text: say('Your role cannot open this information.', 'Aap ka role ye maloomat nahi dekh sakta.', 'آپ کا کردار یہ معلومات نہیں دیکھ سکتا۔') };
  const residentsOnly = { text: say('That is part of a resident\'s own portal. To see one resident\'s account, open the resident\'s page.', 'Ye resident ke apne portal mein hota hai. Kisi resident ka account dekhne ke liye us ka page kholein.', 'یہ رہائشی کے اپنے پورٹل میں ہوتا ہے۔ کسی رہائشی کا اکاؤنٹ دیکھنے کے لیے اس کا صفحہ کھولیں۔'), links: [link('Open residents', 'Residents kholein', 'رہائشی کھولیں', '/admin/residents')] };
  const onlyYours = { text: say('I can only show your own account. I cannot show or discuss another person\'s fees, payments or complaints.', 'Main sirf aap ka apna account dikha sakta hoon. Kisi aur ki fees, payments ya complaints nahi dikha sakta.', 'میں صرف آپ کا اپنا اکاؤنٹ دکھا سکتا ہوں۔ کسی اور کی فیس، ادائیگیاں یا شکایات نہیں دکھا سکتا۔') };
  const contact = async (lead: string): Promise<Reply> => {
    const s = await site(), phone = s['contact.phone'] as string | null, whatsapp = s['contact.whatsapp'] as string | null, email = s['contact.email'] as string | null;
    const links = [...(phone ? [{ label: phone, to: `tel:${phone.replace(/[^\d+]/g, '')}` }] : []), ...(whatsapp ? [{ label: 'WhatsApp', to: `https://wa.me/${whatsapp}` }] : []), ...(email ? [{ label: email, to: `mailto:${email}` }] : [])];
    if (links.length) return { text: [lead, say('You can reach the office here:', 'Office se yahan rabta karein:', 'دفتر سے یہاں رابطہ کریں:')].filter(Boolean).join(' '), links };
    return { text: [lead, say('The office has not published a phone number yet.', 'Office ne abhi phone number nahi diya.', 'دفتر نے ابھی فون نمبر نہیں دیا۔'), who === 'visitor' ? say('You can send a visit request and they will call you.', 'Aap visit ki request bhej dein, wo aap ko call karenge.', 'آپ وزٹ کی درخواست بھیج دیں، وہ آپ کو کال کریں گے۔') : say('Please speak to the staff at the hostel.', 'Hostel mein staff se baat karein.', 'ہاسٹل میں عملے سے بات کریں۔')].filter(Boolean).join(' ') };
  };
  /** An answer the owner wrote, when the question is close to it. */
  const written = (s: Site, words?: RegExp) => {
    const mine = new Set(normalise(message).split(' ').filter((w) => w.length > 3));
    return s.items.filter((x) => x.kind === 'faq').map((x) => { const its = normalise(x.title).split(' ').filter((w) => w.length > 3); return { x, score: (words?.test(x.title) ? 0.5 : 0) + its.filter((w) => mine.has(w)).length / Math.max(1, Math.min(its.length, mine.size)) }; }).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score)[0]?.x ?? null;
  };
  const fromFaq = (s: Site, words?: RegExp): Reply | null => { const f = written(s, words); return f ? { text: f.body } : null; };

  if (who !== 'staff') {
    if (['overdue_list', 'month_expenses', 'budget_status'].includes(intent)) return onlyYours;
    if (['my_dues', 'my_receipts', 'complaint_status'].includes(intent) && aboutSomeoneElse(message)) return onlyYours;
  }

  switch (intent) {
    case 'greeting': {
      const s = await site(), name = iso(s['brand.short_name']);
      const can = { visitor: say('free rooms, rent, facilities, the address and booking a visit', 'khali rooms, rent, facilities, address aur visit booking', 'خالی کمرے، کرایہ، سہولیات، پتہ اور وزٹ بک کرنا'), resident: say('your fees, receipts, meals, complaints and notices', 'aap ki fees, receipts, khana, complaints aur notices', 'آپ کی فیس، رسیدیں، کھانا، شکایات اور اعلانات'), staff: say('dues, expenses, budgets and free beds', 'dues, expenses, budget aur khali beds', 'بقایاجات، اخراجات، بجٹ اور خالی بیڈ') }[who];
      return { text: say(`Assalam o Alaikum. I am the automated assistant of ${name}, not a person. You can ask me about ${can}.`, `Assalam o Alaikum. Main ${name} ka automated assistant hoon, insan nahi. Aap mujh se ${can} ke bare mein pooch sakte hain.`, `السلام علیکم۔ میں ${name} کا خودکار معاون ہوں، انسان نہیں۔ آپ مجھ سے ${can} کے بارے میں پوچھ سکتے ہیں۔`) };
    }
    case 'talk_to_staff': return contact('');
    case 'out_of_scope': {
      const s = await site();
      return fromFaq(s) ?? { text: say('I can only help with this hostel, and I cannot change any record. For anything else, please ask the office.', 'Main sirf is hostel ke bare mein madad kar sakta hoon, aur koi record badal nahi sakta. Baqi baton ke liye office se poochein.', 'میں صرف اس ہاسٹل کے بارے میں مدد کر سکتا ہوں، اور کوئی ریکارڈ بدل نہیں سکتا۔ باقی باتوں کے لیے دفتر سے پوچھیں۔') };
    }

    case 'occupancy': case 'room_availability': {
      if (who === 'staff') {
        const d = await read<{ units: { capacity: number; occupied: number; maintenance: number }[]; residents: { staying: number }; leavingSoon: { student_name: string; unit_name: string; end: string }[] }>('/dashboard');
        if (!d) return notAllowed;
        const open = d.units.filter((u) => !u.maintenance), beds = open.reduce((n, u) => n + u.capacity, 0), taken = open.reduce((n, u) => n + Math.min(u.capacity, u.occupied), 0), closed = d.units.length - open.length;
        return { text: say(`${taken} of ${beds} beds and flats are taken today, and ${beds - taken} are free. ${d.residents.staying} residents are staying.${closed ? ` ${closed} rooms are under maintenance.` : ''}${d.leavingSoon.length ? ' Leaving within a week:' : ''}`,
          `Aaj ${beds} mein se ${taken} beds aur flats bhare hain, ${beds - taken} khali hain. ${d.residents.staying} residents reh rahe hain.${closed ? ` ${closed} rooms maintenance mein hain.` : ''}${d.leavingSoon.length ? ' Is hafte jane wale:' : ''}`,
          `آج ${beds} میں سے ${taken} بیڈ اور فلیٹ بھرے ہیں، ${beds - taken} خالی ہیں۔ ${d.residents.staying} رہائشی رہ رہے ہیں۔${closed ? ` ${closed} کمرے مرمت میں ہیں۔` : ''}${d.leavingSoon.length ? ' اس ہفتے جانے والے:' : ''}`),
          list: d.leavingSoon.slice(0, 5).map((b) => `${iso(b.student_name)}, ${iso(b.unit_name)}, ${dateIn(lang, b.end)}`), links: [link('Open the bed map', 'Bed map kholein', 'بیڈ کا نقشہ کھولیں', '/admin/beds')] };
      }
      const s = await site(), type = findType(message, s.types), kind = findKind(message), book = [link('Book a visit', 'Visit book karein', 'دیکھنے آئیں', '/#visit')];
      const ask = () => say('Free places are not published. Please ask the office.', 'Khali jagah ki tadaad publish nahi ki gayi. Office se poochein.', 'خالی جگہ کی تعداد شائع نہیں کی گئی۔ دفتر سے پوچھیں۔');
      if (type) return { text: type.free === null ? ask() : type.free ? say(`Today ${type.free} ${type.free === 1 ? 'place is' : 'places are'} free in ${iso(type.name)}.`, `Aaj ${iso(type.name)} mein ${type.free} jagah khali hai.`, `آج ${iso(type.name)} میں ${type.free} جگہ خالی ہے۔`) : say(`${iso(type.name)} is full today.`, `${iso(type.name)} aaj full hai.`, `${iso(type.name)} آج بھرا ہوا ہے۔`), links: book };
      const { hostel, flat } = s.free ?? { hostel: null, flat: null }, parts: string[] = [];
      if (hostel !== null && kind !== 'Flat') parts.push(hostel ? say(`${hostel} ${hostel === 1 ? 'bed is' : 'beds are'} free in the hostel rooms today.`, `Aaj hostel rooms mein ${hostel} bed khali hain.`, `آج ہاسٹل کے کمروں میں ${hostel} بیڈ خالی ہیں۔`) : say('The hostel rooms are full today.', 'Hostel ke rooms aaj full hain.', 'ہاسٹل کے کمرے آج بھرے ہوئے ہیں۔'));
      if (flat !== null && kind !== 'Hostel') parts.push(flat ? say(`${flat} ${flat === 1 ? 'place is' : 'places are'} free in the flats.`, `Flats mein ${flat} jagah khali hai.`, `فلیٹس میں ${flat} جگہ خالی ہے۔`) : say('The flats are full today.', 'Flats aaj full hain.', 'فلیٹس آج بھرے ہوئے ہیں۔'));
      return { text: parts.length ? parts.join(' ') : ask(), links: book };
    }
    case 'room_price': {
      const s = await site(), type = findType(message, s.types), kind = findKind(message), limit = findAmount(message);
      const faq = !type && /electric|bill|food|deposit|advance|security|discount|bijli|khan|kharch|بجلی|کھان|سیکیورٹی|ایڈوانس|رعایت|ڈپازٹ/iu.test(message) ? fromFaq(s) : null;
      if (faq) return faq;
      const links = who === 'visitor' ? [link('Ask the office', 'Office se poochein', 'دفتر سے پوچھیں', '/#visit')] : undefined;
      if (type && !type.price) return { text: say(`The price of ${iso(type.name)} is not published. Please ask the office.`, `${iso(type.name)} ka rent publish nahi kiya gaya. Office se poochein.`, `${iso(type.name)} کا کرایہ شائع نہیں کیا گیا۔ دفتر سے پوچھیں۔`), ...(links ? { links } : {}) };
      let priced = (type ? [type] : s.types.filter((x) => !kind || kind === x.kind)).filter((x) => x.price);
      const all = priced.length;
      if (limit && !type) priced = priced.filter((x) => x.price! <= limit);
      if (all && !priced.length) return { text: say(`No published price is ${money(limit!)} a month or less.`, `${money(limit!)} mahina ya kam mein koi published rent nahi hai.`, `${iso(money(limit!))} ماہانہ یا کم میں کوئی شائع شدہ کرایہ نہیں ہے۔`), ...(links ? { links } : {}) };
      if (!priced.length) return { text: say('The prices are not published. Please ask the office.', 'Rent publish nahi kiya gaya. Office se poochein.', 'کرایہ شائع نہیں کیا گیا۔ دفتر سے پوچھیں۔'), ...(links ? { links } : {}) };
      return { text: say('Published prices for one month:', 'Ek mahine ka published rent:', 'ایک مہینے کا شائع شدہ کرایہ:'), list: priced.map((x) => `${iso(x.name)}: ${iso(money(x.price!))}`), ...(links ? { links } : {}) };
    }
    case 'facilities': {
      const s = await site(), items = s.items.filter((x) => x.kind === 'facility');
      return fromFaq(s) ?? (items.length ? { text: say('These facilities are listed. If something is not in this list, please ask the office.', 'Ye facilities list mein hain. Jo cheez is mein nahi, us ka office se poochein.', 'یہ سہولیات فہرست میں ہیں۔ جو چیز اس میں نہیں، اس کا دفتر سے پوچھیں۔'), list: items.map((x) => (x.body ? `${x.title}: ${x.body}` : x.title)) }
        : { text: say('The facilities are not published yet. Please ask the office.', 'Facilities abhi publish nahi hui. Office se poochein.', 'سہولیات ابھی شائع نہیں ہوئیں۔ دفتر سے پوچھیں۔') });
    }
    case 'location': {
      const s = await site(), address = s['contact.address'] as string | null, map = s['contact.maps_url'] as string | null;
      return { text: address ? say(`The address is ${iso(address)}.`, `Address ye hai: ${iso(address)}.`, `پتہ یہ ہے: ${iso(address)}`) : say('The hostel is in Islamabad. The full address is not published yet, but the map on the website shows the place.', 'Hostel Islamabad mein hai. Pura address abhi publish nahi hua, lekin website ka map jagah dikhata hai.', 'ہاسٹل اسلام آباد میں ہے۔ مکمل پتہ ابھی شائع نہیں ہوا، لیکن ویب سائٹ کا نقشہ جگہ دکھاتا ہے۔'),
        links: [...(map ? [{ label: 'Google Maps', to: map }] : []), link('Map on the website', 'Website ka map', 'ویب سائٹ کا نقشہ', '/#location')] };
    }
    case 'visit_booking': {
      if (who === 'staff') return { text: say('Visit requests are on the Inquiries page.', 'Visit ki requests Inquiries page par hain.', 'وزٹ کی درخواستیں انکوائریز کے صفحے پر ہیں۔'), links: [link('Open inquiries', 'Inquiries kholein', 'انکوائریز کھولیں', '/admin/inquiries')] };
      const s = await site(), day = findDay(message, today), type = findType(message, s.types);
      return { text: say('I have filled in this request. Please check it, add your name and number, and press Send. The office will call you to agree on a time.', 'Maine ye request bhar di hai. Ise check karein, apna naam aur number likhein, phir Send dabayein. Waqt tay karne ke liye office aap ko call karega.', 'میں نے یہ درخواست بھر دی ہے۔ اسے دیکھ لیں، اپنا نام اور نمبر لکھیں، پھر بھیجیں دبائیں۔ وقت طے کرنے کے لیے دفتر آپ کو کال کرے گا۔'), form: { kind: 'visit', visit: day && day >= today ? day : '', room: type?.name ?? '' } };
    }
    case 'documents': {
      const s = await site();
      return fromFaq(s, /document|cnic|paper|identity|کاغذ|شناختی|دستاویز/iu) ?? contact(say('The list of documents is not published yet, so please ask the office before you come.', 'Documents ki list abhi publish nahi hui, is liye aane se pehle office se pooch lein.', 'کاغذات کی فہرست ابھی شائع نہیں ہوئی، اس لیے آنے سے پہلے دفتر سے پوچھ لیں۔'));
    }
    case 'rules': {
      const s = await site(), rules = s.items.filter((x) => x.kind === 'rule');
      return fromFaq(s) ?? (rules.length ? { text: say('The published house rules:', 'Hostel ke published rules:', 'ہاسٹل کے شائع شدہ اصول:'), list: rules.map((x) => (x.body ? `${x.title}: ${x.body}` : x.title)) } : contact(say('The house rules are not published yet, so I cannot answer that.', 'Hostel ke rules abhi publish nahi hue, is liye main iska jawab nahi de sakta.', 'ہاسٹل کے اصول ابھی شائع نہیں ہوئے، اس لیے میں اس کا جواب نہیں دے سکتا۔')));
    }

    case 'mess_menu': {
      const menu = await read<{ items: { day: number; meal: string; items: string }[]; cutoff: string | null }>(who === 'resident' ? '/me/menu' : who === 'staff' ? '/menu' : '/me/menu');
      if (!menu) return who === 'staff' ? notAllowed : { ...signIn, text: say('The menu is for residents. Please sign in to the resident portal.', 'Menu residents ke liye hai. Resident portal mein sign in karein.', 'مینو رہائشیوں کے لیے ہے۔ رہائشی پورٹل میں سائن اِن کریں۔') };
      const page = who === 'resident' ? '/portal/meals' : '/admin/mess', week = /week|hafte|ہفتے/iu.test(message) && !/hafte k[oe]|ہفتے ک[وے]/iu.test(message);
      const off = /cancel|skip|stop|switch off|turn off|not eat|won't eat|don't cook|don't count|band|off kar|nahi khau|nahi chahiye|rok|na bana|بند|نہیں کھاؤں|نہیں چاہیے|روک|نہ بنائیں|شمار نہ/iu.test(message);
      if (off && who === 'resident') return { text: menu.cutoff ? say(`You can switch a meal off on the Meals page, until ${menu.cutoff} on the day before. I cannot change it for you.`, `Aap Meals page par khana band kar sakte hain, ek din pehle ${menu.cutoff} baje tak. Main khud nahi badal sakta.`, `آپ کھانے کے صفحے پر کھانا بند کر سکتے ہیں، ایک دن پہلے ${iso(menu.cutoff)} بجے تک۔ میں خود نہیں بدل سکتا۔`)
        : say('The hostel has not opened meal choices in the portal yet. Please tell the office.', 'Portal mein khana band karne ki sahulat abhi nahi khuli. Office ko batayein.', 'پورٹل میں کھانا بند کرنے کی سہولت ابھی نہیں کھلی۔ دفتر کو بتائیں۔'), links: [link('Open meals', 'Meals kholein', 'کھانا کھولیں', page)] };
      const day = findDay(message, today) ?? today, meal = findMeal(message), number = weekday(day);
      const items = menu.items.filter((m) => week || m.day === number).filter((m) => !meal || m.meal === meal).sort((a, b) => a.day - b.day || MEALS.indexOf(a.meal as never) - MEALS.indexOf(b.meal as never));
      const name = DAY_NAMES[lang][number - 1]!, links = [link('Open meals', 'Meals kholein', 'کھانا کھولیں', page)];
      if (!items.length) return { text: week ? say('The menu is not entered yet.', 'Menu abhi likha nahi gaya.', 'مینو ابھی درج نہیں۔') : say(`The menu for ${name} is not entered yet.`, `${name} ka menu abhi likha nahi gaya.`, `${name} کا مینو ابھی درج نہیں۔`), links };
      return { text: week ? say('The menu for the week:', 'Hafte ka menu:', 'ہفتے کا مینو:') : say(`The menu for ${name}:`, `${name} ka menu:`, `${name} کا مینو:`), list: items.map((m) => `${week ? `${DAY_NAMES[lang][m.day - 1]}, ` : ''}${MEAL_NAMES[m.meal]![lang]}: ${iso(m.items)}`), links };
    }
    case 'my_dues': {
      if (who === 'staff') return residentsOnly;
      const me = who === 'resident' ? await read<{ account: { due: number; credit: number }; next_due: string | null }>('/me') : null;
      if (!me) return signIn;
      const { due, credit } = me.account, links = [link('Open my fees', 'Meri fees kholein', 'میری فیس کھولیں', '/portal/fees')], extra = credit ? ' ' + say(`You also have ${money(credit)} in credit.`, `Aap ke ${money(credit)} advance jama hain.`, `آپ کے ${iso(money(credit))} اضافی جمع ہیں۔`) : '';
      if (!due) return { text: say('You do not owe anything now.', 'Aap ke zimme abhi kuch baqi nahi.', 'آپ کے ذمے ابھی کچھ باقی نہیں۔') + extra, links };
      const late = me.next_due && me.next_due < today, when = me.next_due ? ' ' + say(`The payment date ${late ? 'was' : 'is'} ${dateIn(lang, me.next_due)}.`, `Aakhri tareekh ${dateIn(lang, me.next_due)} ${late ? 'thi' : 'hai'}.`, `آخری تاریخ ${dateIn(lang, me.next_due)} ${late ? 'تھی' : 'ہے'}۔`) : '';
      return { text: say(`You owe ${money(due)}.`, `Aap ki ${money(due)} fees baqi hai.`, `آپ کی ${iso(money(due))} فیس باقی ہے۔`) + when + extra, links };
    }
    case 'my_receipts': {
      if (who === 'staff') return residentsOnly;
      const p = who === 'resident' ? await read<{ items: Row[]; total: number }>('/me/payments?pageSize=3') : null, me = p && (await read<Row>('/me'));
      if (!p || !me) return signIn;
      const waiting = me.proofs_waiting ? ' ' + say(`${me.proofs_waiting} payment you sent is waiting for the office to check it.`, `Aap ki bheji hui ${me.proofs_waiting} payment office ki jaanch ke intezar mein hai.`, `آپ کی بھیجی ہوئی ${me.proofs_waiting} ادائیگی دفتر کی جانچ کے انتظار میں ہے۔`) : '';
      const links = [link('Open receipts', 'Receipts kholein', 'رسیدیں کھولیں', '/portal/fees')];
      return { text: (p.items.length ? say('Your latest payments:', 'Aap ki aakhri payments:', 'آپ کی آخری ادائیگیاں:') : say('No payment is recorded for you yet.', 'Aap ki koi payment abhi record nahi hui.', 'آپ کی کوئی ادائیگی ابھی درج نہیں ہوئی۔')) + waiting, list: p.items.map((x) => `${iso(receiptNo(x.receipt_no))}: ${iso(money(x.amount))}, ${x.paid_on ? dateIn(lang, x.paid_on) : say('date not recorded', 'tareekh darj nahi', 'تاریخ درج نہیں')}${x.kind === 'reversal' ? say(' (reversed)', ' (wapas)', ' (واپس)') : ''}`), links };
    }
    case 'payment_methods': {
      const me = who === 'resident' ? await read<Row>('/me') : null;
      if (me?.how_to_pay) return { text: me.how_to_pay, links: [link('Send payment proof', 'Payment proof bhejein', 'ادائیگی کا ثبوت بھیجیں', '/portal/fees')] };
      if (who === 'visitor') return contact(say('Payment details are shown only to residents, after they sign in.', 'Payment ki details sirf residents ko sign in ke baad dikhti hain.', 'ادائیگی کی تفصیل صرف رہائشیوں کو سائن اِن کے بعد دکھتی ہے۔'));
      return contact(say('The office has not written its payment details here yet. Do not send money to an account from any other message.', 'Office ne abhi payment ki details yahan nahi likhi. Kisi aur message wale account mein paise na bhejein.', 'دفتر نے ابھی ادائیگی کی تفصیل یہاں نہیں لکھی۔ کسی اور پیغام والے اکاؤنٹ میں پیسے نہ بھیجیں۔'));
    }
    case 'raise_complaint': {
      if (who === 'visitor') return { ...signIn, text: say('Residents can report a problem after they sign in to the portal.', 'Residents portal mein sign in kar ke masla bata sakte hain.', 'رہائشی پورٹل میں سائن اِن کر کے مسئلہ بتا سکتے ہیں۔') };
      if (who === 'staff') return { text: say('You can enter a complaint on the Complaints page.', 'Complaint aap Complaints page par likh sakte hain.', 'شکایت آپ شکایات کے صفحے پر لکھ سکتے ہیں۔'), links: [link('Open complaints', 'Complaints kholein', 'شکایات کھولیں', '/admin/complaints')] };
      const bare = /^(?:i (?:want|need) to )?(?:make|report|register|file)?\s*(?:a |my )?(?:complaint|problem)|complaint (?:karni|karwani)|shikayat (?:karni|likh)|شکایت (?:کرنی|لکھ|درج)/iu.test(message.trim()) && message.length < 60;
      return { text: say('I have filled in this complaint. It is not sent yet. Please check it and press Send.', 'Maine ye complaint bhar di hai. Abhi bheji nahi. Check kar ke Send dabayein.', 'میں نے یہ شکایت بھر دی ہے۔ ابھی بھیجی نہیں۔ دیکھ کر بھیجیں دبائیں۔'), form: { kind: 'complaint', category: findComplaint(message), details: bare ? '' : message } };
    }
    case 'complaint_status': {
      if (who === 'staff') return { text: say('All complaints are on the Complaints page.', 'Tamam complaints Complaints page par hain.', 'تمام شکایات، شکایات کے صفحے پر ہیں۔'), links: [link('Open complaints', 'Complaints kholein', 'شکایات کھولیں', '/admin/complaints')] };
      const all = who === 'resident' ? await read<{ items: Row[] }>('/me/complaints') : null;
      if (!all) return signIn;
      const number = Number(message.match(/(?:c-?0*|number |no\.? ?|#|ticket |نمبر )(\d{1,6})/iu)?.[1] ?? 0), one = number ? all.items.filter((c) => c.number === number) : [], links = [link('Open complaints', 'Complaints kholein', 'شکایات کھولیں', '/portal/complaints')];
      if (number && !one.length) return { text: say(`You have no complaint with number ${complaintNo(number)}.`, `Aap ki ${complaintNo(number)} number ki koi complaint nahi.`, `آپ کی ${iso(complaintNo(number))} نمبر کی کوئی شکایت نہیں۔`), links };
      const shown = (one.length ? one : all.items.some((c) => c.status !== 'Resolved') ? all.items.filter((c) => c.status !== 'Resolved') : all.items).slice(0, 3);
      if (!shown.length) return { text: say('You have not reported any problem yet.', 'Aap ne abhi koi complaint nahi ki.', 'آپ نے ابھی کوئی شکایت نہیں کی۔'), links };
      return { text: say('Your complaints:', 'Aap ki complaints:', 'آپ کی شکایات:'), list: shown.map((c) => { const said = c.notes.at(-1); return `${iso(complaintNo(c.number))}, ${iso(c.details.length > 60 ? c.details.slice(0, 57) + '…' : c.details)}: ${STATUS[c.status]![lang]}.${said ? ` ${say('Last message', 'Aakhri message', 'آخری پیغام')}: ${iso(said.text.length > 120 ? said.text.slice(0, 117) + '…' : said.text)}` : ''}`; }), links };
    }
    case 'notice': {
      if (who === 'staff') return { text: say('Notices are on the Notices page.', 'Notices, Notices page par hain.', 'اعلانات، اعلانات کے صفحے پر ہیں۔'), links: [link('Open notices', 'Notices kholein', 'اعلانات کھولیں', '/admin/notices')] };
      const n = who === 'resident' ? await read<{ items: Row[] }>('/me/notices') : null;
      if (!n) return { ...signIn, text: say('Notices are for residents. Please sign in to the resident portal.', 'Notices residents ke liye hain. Resident portal mein sign in karein.', 'اعلانات رہائشیوں کے لیے ہیں۔ رہائشی پورٹل میں سائن اِن کریں۔') };
      const unread = n.items.filter((x) => !x.read_at).length;
      return { text: n.items.length ? say(`You have ${unread} unread. The latest notices:`, `Aap ke ${unread} notices unread hain. Naye notices:`, `آپ کے ${unread} اعلانات بغیر پڑھے ہیں۔ تازہ اعلانات:`) : say('There are no notices now.', 'Abhi koi notice nahi.', 'ابھی کوئی اعلان نہیں۔'), list: n.items.slice(0, 3).map((x) => `${iso(x.title)}, ${dateIn(lang, x.created_at.slice(0, 10))}`), links: [link('Open notices', 'Notices kholein', 'اعلانات کھولیں', '/portal/notices')] };
    }

    case 'overdue_list': {
      const d = await read<{ items: Row[]; total: number; totals: Record<string, number> }>('/dues?pageSize=5');
      if (!d) return notAllowed;
      const links = [link('Open dues', 'Dues kholein', 'بقایاجات کھولیں', '/admin/dues')], late = d.totals.d30! + d.totals.d60! + d.totals.d61!;
      if (!d.total) return { text: say('Nobody owes anything now.', 'Abhi kisi ke zimme kuch baqi nahi.', 'ابھی کسی کے ذمے کچھ باقی نہیں۔'), links };
      return { text: say(`${d.total} ${d.total === 1 ? 'resident owes' : 'residents owe'} ${money(d.totals.balance!)} in total. ${money(late)} of it is past its date. The largest balances:`, `${d.total} residents ke zimme kul ${money(d.totals.balance!)} baqi hain. Is mein se ${money(late)} ki tareekh guzar chuki hai. Sab se zyada:`, `${d.total} رہائشیوں کے ذمے کل ${iso(money(d.totals.balance!))} باقی ہیں۔ اس میں سے ${iso(money(late))} کی تاریخ گزر چکی ہے۔ سب سے زیادہ:`), list: d.items.map((x) => `${iso(x.student_name)}: ${iso(money(x.balance))}`), links };
    }
    case 'month_expenses': case 'budget_status': {
      const month = findMonth(message, today) ?? today.slice(0, 7), b = await read<{ items: { name: string; budget: number | null; spent: number; used: number | null; state: string }[]; spent: number; budget: number }>(`/budgets?month=${month}`);
      if (!b) return notAllowed;
      const when = monthIn(lang, month), one = findCategory(message, b.items);
      if (intent === 'month_expenses') {
        const links = [link('Open expenses', 'Expenses kholein', 'اخراجات کھولیں', '/admin/expenses')];
        if (one) return { text: say(`${iso(one.name)} in ${when}: ${money(one.spent)} of approved bills.`, `${when} mein ${iso(one.name)} par ${money(one.spent)} ke approved bills hain.`, `${when} میں ${iso(one.name)} پر ${iso(money(one.spent))} کے منظور شدہ بل ہیں۔`), links };
        const top = b.items.filter((c) => c.spent).sort((x, y) => y.spent - x.spent).slice(0, 5);
        return { text: b.spent ? say(`Approved bills in ${when} come to ${money(b.spent)}. The largest:`, `${when} ke approved bills ${money(b.spent)} hain. Sab se bare:`, `${when} کے منظور شدہ بل ${iso(money(b.spent))} ہیں۔ سب سے بڑے:`) : say(`There are no approved bills in ${when}.`, `${when} mein koi approved bill nahi.`, `${when} میں کوئی منظور شدہ بل نہیں۔`), list: top.map((c) => `${iso(c.name)}: ${iso(money(c.spent))}`), links };
      }
      const links = [link('Open budgets', 'Budgets kholein', 'بجٹ کھولیں', '/admin/budgets')], line = (c: (typeof b.items)[number]) => `${iso(c.name)}: ${iso(money(c.spent))} / ${iso(money(c.budget!))} (${c.used}%)`;
      if (one) return { text: one.budget ? say(`${iso(one.name)} in ${when}: ${money(one.spent)} of ${money(one.budget)} is used (${one.used}%).`, `${when} mein ${iso(one.name)}: ${money(one.budget)} mein se ${money(one.spent)} lag chuka hai (${one.used}%).`, `${when} میں ${iso(one.name)}: ${iso(money(one.budget))} میں سے ${iso(money(one.spent))} لگ چکا ہے (${one.used}%)۔`) : say(`No budget is set for ${iso(one.name)} in ${when}.`, `${when} mein ${iso(one.name)} ka budget set nahi.`, `${when} میں ${iso(one.name)} کا بجٹ مقرر نہیں۔`), links };
      const set = b.items.filter((c) => c.budget), warn = set.filter((c) => c.used! >= 80).sort((x, y) => y.used! - x.used!);
      if (!set.length) return { text: say(`No budget is set for ${when}.`, `${when} ka budget set nahi kiya gaya.`, `${when} کا بجٹ مقرر نہیں کیا گیا۔`), links };
      return { text: warn.length ? say(`${warn.length} of ${set.length} budgets in ${when} are at 80% or more:`, `${when} mein ${set.length} mein se ${warn.length} budget 80% ya zyada lag chuke hain:`, `${when} میں ${set.length} میں سے ${warn.length} بجٹ 80% یا زیادہ لگ چکے ہیں:`) : say(`All ${set.length} budgets in ${when} are below 80%.`, `${when} ke tamam ${set.length} budget 80% se kam hain.`, `${when} کے تمام ${set.length} بجٹ 80% سے کم ہیں۔`), list: warn.slice(0, 6).map(line), links };
    }
  }
}

const URDU_INTENTS: Record<Intent, [roman: string, ur: string]> = {
  room_availability: ['Khali rooms', 'خالی کمرے'], room_price: ['Rent', 'کرایہ'], facilities: ['Facilities', 'سہولیات'], location: ['Address', 'پتہ'], visit_booking: ['Visit book karna', 'وزٹ بک کرنا'], documents: ['Documents', 'کاغذات'], rules: ['Hostel ke rules', 'ہاسٹل کے اصول'], mess_menu: ['Khana aur menu', 'کھانا اور مینو'],
  my_dues: ['Meri fees', 'میری فیس'], my_receipts: ['Meri receipts', 'میری رسیدیں'], payment_methods: ['Paise kaise dun', 'پیسے کیسے دوں'], raise_complaint: ['Masla batana', 'مسئلہ بتانا'], complaint_status: ['Meri complaint', 'میری شکایت'], notice: ['Notices', 'اعلانات'], talk_to_staff: ['Office se baat', 'دفتر سے بات'], greeting: ['Aap kya kar sakte hain', 'آپ کیا کر سکتے ہیں'], out_of_scope: ['Kuch aur', 'کچھ اور'],
  overdue_list: ['Kis ne fees nahi di', 'کس نے فیس نہیں دی'], month_expenses: ['Mahine ka kharcha', 'مہینے کا خرچہ'], budget_status: ['Budget', 'بجٹ'], occupancy: ['Hostel kitna bhara hai', 'ہاسٹل کتنا بھرا ہے'],
};
export const intentName = (intent: Intent, lang: Lang) => (lang === 'en' ? INTENTS[intent] : URDU_INTENTS[intent][lang === 'ur' ? 1 : 0]);
const STAFF: Intent[] = ['overdue_list', 'month_expenses', 'budget_status', 'occupancy'];
/** One short question with the two or three most likely meanings, and always a way to reach a person. */
export function unsure(ranked: Intent[], { lang, who }: Pick<Ask, 'lang' | 'who'>): Reply {
  const fit = ranked.filter((i) => i !== 'out_of_scope' && i !== 'greeting' && i !== 'talk_to_staff' && (who === 'staff' || !STAFF.includes(i))).slice(0, 2);
  return { text: { en: 'I am not sure what you mean. Is it one of these?', roman: 'Main theek se samajh nahi saka. Kya aap in mein se kuch pooch rahe hain?', ur: 'میں ٹھیک سے سمجھ نہیں سکا۔ کیا آپ ان میں سے کچھ پوچھ رہے ہیں؟' }[lang], choices: [...fit, 'talk_to_staff' as const].map((intent) => ({ intent, label: intentName(intent, lang) })) };
}

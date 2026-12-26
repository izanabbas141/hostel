/** The chat panel. It shows answers from the server and sends only what the person types or confirms. */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage, Intent, Reply } from '../../shared/assistant.ts';
import { COMPLAINT_CATEGORIES } from '../../shared/operations.ts';
import { api, ApiError } from './api.ts';
import './assistant.css';

export type Who = 'visitor' | 'resident' | 'staff';
type Lang = 'en' | 'ur';
/** Machine-written Urdu. A person who speaks Urdu must read it before people rely on it. */
const URDU: Record<string, string> = {
  Assistant: 'معاون', 'Automated, not a person. For anything important, ask the office.': 'یہ خودکار ہے، انسان نہیں۔ اہم بات کے لیے دفتر سے پوچھیں۔', Close: 'بند کریں', 'Your question': 'آپ کا سوال', Send: 'بھیجیں', 'Finding the answer…': 'جواب تلاش ہو رہا ہے…',
  'Ask in English, Urdu or Roman Urdu.': 'انگریزی، اردو یا رومن اردو میں پوچھیں۔', 'Not helpful': 'مدد نہیں ملی', 'Thank you. The owner can check this question.': 'شکریہ۔ مالک یہ سوال دیکھ سکتا ہے۔', 'Delete this chat': 'یہ گفتگو مٹائیں', 'Delete all messages?': 'سب پیغام مٹا دیں؟', 'Yes, delete': 'جی، مٹائیں', Keep: 'رہنے دیں', 'The chat is deleted.': 'گفتگو مٹا دی گئی۔',
  'Messages are deleted after {n} days. The owner can read a question that went wrong, without your name.': 'پیغام {n} دن بعد مٹ جاتے ہیں۔ جس سوال کا جواب ٹھیک نہ ہو، مالک اسے آپ کے نام کے بغیر پڑھ سکتا ہے۔',
  'Your name': 'آپ کا نام', 'Phone number': 'فون نمبر', 'Day of the visit': 'آنے کا دن', 'Looking for': 'کیا چاہیے', 'What is it about?': 'یہ کس بارے میں ہے؟', 'What is wrong?': 'کیا مسئلہ ہے؟', 'Send this request': 'یہ درخواست بھیجیں', 'Send this complaint': 'یہ شکایت بھیجیں', 'Sending…': 'بھیجا جا رہا ہے…',
  'Sent. The office will call you to agree on a time.': 'بھیج دی گئی۔ وقت طے کرنے کے لیے دفتر آپ کو کال کرے گا۔', 'Sent to the hostel staff. You can follow it under Complaints.': 'عملے کو بھیج دی گئی۔ آپ اسے شکایات میں دیکھ سکتے ہیں۔', 'Please fill in every box.': 'براہِ کرم سب خانے بھریں۔',
  Electricity: 'بجلی', Water: 'پانی', Internet: 'انٹرنیٹ', Cleaning: 'صفائی', Mess: 'میس', 'Room or furniture': 'کمرہ یا فرنیچر', Security: 'سیکیورٹی', 'Noise or behaviour': 'شور یا رویہ', Other: 'کچھ اور',
  'Which rooms are free?': 'کون سے کمرے خالی ہیں؟', 'What is the rent?': 'کرایہ کتنا ہے؟', 'I want to visit': 'میں دیکھنے آنا چاہتا ہوں', 'How much do I owe?': 'میری فیس کتنی باقی ہے؟', 'What is on the menu today?': 'آج کھانے میں کیا ہے؟', 'Report a problem': 'مسئلہ بتائیں',
  'Could not reach the server. Check the connection and try again.': 'سرور سے رابطہ نہیں ہوا۔ کنکشن دیکھ کر دوبارہ کوشش کریں۔', 'Too many attempts. Try again in 15 minutes.': 'بہت زیادہ سوال ہو گئے۔ 15 منٹ بعد کوشش کریں۔',
};
const START: Record<Who, [string, Intent][]> = {
  visitor: [['Which rooms are free?', 'room_availability'], ['What is the rent?', 'room_price'], ['I want to visit', 'visit_booking']],
  resident: [['How much do I owe?', 'my_dues'], ['What is on the menu today?', 'mess_menu'], ['Report a problem', 'raise_complaint']],
  staff: [['Who has not paid?', 'overdue_list'], ['What did we spend this month?', 'month_expenses'], ['How many beds are free?', 'occupancy']],
};
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Filled in by the assistant, checked and sent by the person. It uses the same address as the ordinary form. */
function Draft({ form, t }: { form: NonNullable<Reply['form']>; t: (s: string) => string }) {
  const id = useId(), key = useRef(newKey()), [v, setV] = useState<Record<string, string>>(form.kind === 'visit' ? { name: '', phone: '', visit: form.visit } : { category: form.category, details: form.details }), [state, setState] = useState<'open' | 'busy' | 'sent'>('open'), [problem, setProblem] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => { setV({ ...v, [k]: e.target.value }); setProblem(''); };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (state !== 'open') return;
    if (Object.values(v).some((x) => !x.trim())) { setProblem('Please fill in every box.'); return; }
    setState('busy'); setProblem('');
    try {
      if (form.kind === 'visit') await api('/inquiries', 'POST', { ...v, type: form.room, room: form.room, message: '' }); else await api('/me/complaints', 'POST', { ...v, request_key: key.current });
      setState('sent');
    } catch (x) { setProblem(x instanceof ApiError ? Object.values(x.fields)[0] ?? x.message : (x as Error).message); setState('open'); }
  };
  if (state === 'sent') return <p className="chat-sent" role="status">{t(form.kind === 'visit' ? 'Sent. The office will call you to agree on a time.' : 'Sent to the hostel staff. You can follow it under Complaints.')}</p>;
  return <form className="chat-draft" noValidate onSubmit={(e) => void send(e)}>
    {form.kind === 'visit' ? <>
      {form.room && <p>{t('Looking for')}: <bdi>{form.room}</bdi></p>}
      <label htmlFor={`${id}n`}>{t('Your name')}</label><input id={`${id}n`} value={v.name} onChange={set('name')} autoComplete="name" maxLength={120} />
      <label htmlFor={`${id}p`}>{t('Phone number')}</label><input id={`${id}p`} type="tel" dir="ltr" value={v.phone} onChange={set('phone')} autoComplete="tel" maxLength={40} />
      <label htmlFor={`${id}d`}>{t('Day of the visit')}</label><input id={`${id}d`} type="date" value={v.visit} onChange={set('visit')} min={new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })} /></>
      : <><label htmlFor={`${id}c`}>{t('What is it about?')}</label><select id={`${id}c`} value={v.category} onChange={set('category')}>{COMPLAINT_CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}</select>
        <label htmlFor={`${id}w`}>{t('What is wrong?')}</label><textarea id={`${id}w`} dir="auto" rows={3} value={v.details} onChange={set('details')} maxLength={2000} /></>}
    {problem && <p role="alert" className="chat-problem">{t(problem)}</p>}
    <button disabled={state === 'busy'}>{t(state === 'busy' ? 'Sending…' : form.kind === 'visit' ? 'Send this request' : 'Send this complaint')}</button>
  </form>;
}

export default function Assistant({ who, lang, go, onClose }: { who: Who; lang: Lang; go?: (to: string) => void; onClose: () => void }) {
  const t = useCallback((s: string) => (lang === 'ur' && URDU[s]) || s, [lang]), id = useId(), [items, setItems] = useState<ChatMessage[]>([]), [days, setDays] = useState<number | null>(null), [draft, setDraft] = useState(''), [waiting, setWaiting] = useState<string | null>(null), [problem, setProblem] = useState(''), [asking, setAsking] = useState(false), [gone, setGone] = useState(false);
  const box = useRef<HTMLInputElement>(null), log = useRef<HTMLDivElement>(null), fresh = useRef(0);
  useEffect(() => { box.current?.focus({ preventScroll: true }); api<{ items: ChatMessage[]; keep_days: number }>('/assistant').then((r) => { setItems((now) => (now.length ? now : r.items)); setDays(r.keep_days); }, (e: Error) => setProblem(e.message)); }, []);
  // A new answer is shown from its first line, not from its last.
  useEffect(() => { const last = log.current?.querySelector<HTMLElement>('.chat-turn:last-of-type'); if (last && log.current) log.current.scrollTop = last.offsetTop - 12; }, [items.length, waiting]);
  const ask = async (message: string, intent?: Intent) => {
    if (!message.trim() || waiting) return;
    setWaiting(message.trim()); setProblem(''); setGone(false); setDraft('');
    try { const m = await api<ChatMessage>('/assistant', 'POST', { message: message.trim(), ...(intent ? { intent } : {}) }); fresh.current = m.id; setItems((now) => [...now, m]); }
    catch (e) { setProblem((e as Error).message); setDraft(intent ? '' : message); } finally { setWaiting(null); box.current?.focus({ preventScroll: true }); }
  };
  const mark = async (m: ChatMessage) => { try { await api(`/assistant/${m.id}/unhelpful`, 'POST'); setItems((now) => now.map((x) => (x.id === m.id ? { ...x, unhelpful: true } : x))); } catch (e) { setProblem((e as Error).message); } };
  const wipe = async () => { try { await api('/assistant', 'DELETE'); setItems([]); setGone(true); } catch (e) { setProblem((e as Error).message); } setAsking(false); box.current?.focus(); };
  const follow = (to: string) => ({ href: to, ...(/^https/.test(to) ? { target: '_blank', rel: 'noreferrer' } : {}), onClick: (e: React.MouseEvent) => { if (to.startsWith('/#')) onClose(); if (go && !e.ctrlKey && !e.metaKey && to.startsWith(who === 'staff' ? '/admin' : '/portal')) { e.preventDefault(); go(to.replace(/^\/(admin|portal)/, '') || '/'); if (innerWidth < 700) onClose(); } } });
  return <section className="chat" role="dialog" aria-labelledby={`${id}h`} dir={lang === 'ur' ? 'rtl' : 'ltr'} lang={lang} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <header><div><h2 id={`${id}h`}>{t('Assistant')}</h2><p>{t('Automated, not a person. For anything important, ask the office.')}</p></div><button type="button" className="chat-plain" onClick={onClose}>{t('Close')}</button></header>
    <div className="chat-log" ref={log} role="log" aria-label={t('Assistant')} tabIndex={0}>
      {!items.length && !waiting && <div className="chat-start"><p>{t('Ask in English, Urdu or Roman Urdu.')}</p>{START[who].map(([text, intent]) => <button type="button" className="chat-plain" key={text} onClick={() => void ask(t(text), intent)}>{t(text)}</button>)}</div>}
      {items.map((m, i) => <div className="chat-turn" key={m.id}>
        <p className="chat-asked" dir="auto">{m.question}</p>
        <div className="chat-answer" dir={m.lang === 'ur' ? 'rtl' : 'ltr'} lang={m.lang === 'ur' ? 'ur' : 'en'}>
          <p>{m.reply.text}</p>{Boolean(m.reply.list?.length) && <ul>{m.reply.list!.map((x, n) => <li key={n}>{x}</li>)}</ul>}
          {m.reply.form && i === items.length - 1 && m.id === fresh.current && <Draft form={m.reply.form} t={(s) => (m.lang === 'ur' && URDU[s]) || t(s)} />}
          {(m.reply.links?.length || m.reply.choices?.length) && <div className="chat-next">{m.reply.links?.map((l) => <a key={l.to} {...follow(l.to)}><bdi>{l.label}</bdi></a>)}
            {m.reply.choices?.map((c) => <button type="button" className="chat-plain" key={c.intent} disabled={i !== items.length - 1} onClick={() => void ask(m.question, c.intent)}>{c.label}</button>)}</div>}
        </div>
        {i === items.length - 1 && (m.unhelpful ? <p className="chat-note">{t('Thank you. The owner can check this question.')}</p> : <button type="button" className="chat-quiet" onClick={() => void mark(m)}>{t('Not helpful')}</button>)}
      </div>)}
      {waiting && <div className="chat-turn"><p className="chat-asked" dir="auto">{waiting}</p><p className="chat-note">{t('Finding the answer…')}</p></div>}
      {gone && <p className="chat-note">{t('The chat is deleted.')}</p>}
    </div>
    {problem && <p role="alert" className="chat-problem">{t(problem)}</p>}
    <form className="chat-ask" onSubmit={(e) => { e.preventDefault(); void ask(draft); }}><input ref={box} aria-label={t('Your question')} placeholder={t('Your question')} dir={draft ? 'auto' : undefined} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} autoComplete="off" enterKeyHint="send" /><button disabled={Boolean(waiting) || !draft.trim()}>{t('Send')}</button></form>
    <footer>{asking ? <><span>{t('Delete all messages?')}</span><button type="button" className="chat-quiet" onClick={() => void wipe()}>{t('Yes, delete')}</button><button type="button" className="chat-quiet" onClick={() => setAsking(false)}>{t('Keep')}</button></>
      : <>{days !== null && <p>{t('Messages are deleted after {n} days. The owner can read a question that went wrong, without your name.').replace('{n}', String(days))}</p>}{items.length > 0 && <button type="button" className="chat-quiet" onClick={() => setAsking(true)}>{t('Delete this chat')}</button>}</>}</footer>
  </section>;
}

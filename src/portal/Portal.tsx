import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { COMPLAINT_CATEGORIES, MEALS, weekday } from '../../shared/operations.ts';
import { Account } from '../admin/pages/Account.tsx';
import { Print } from '../admin/pages/Print.tsx';
import { AddPhoto, Photos, tooBig, PHOTO_TYPES } from '../admin/photos.tsx';
import { SessionContext, useIdle } from '../admin/session.ts';
import { Frame, SignIn } from '../admin/SignIn.tsx';
import { Badge, complaintNo, Field, FormDialog, formKey, invoiceNo, money, PageHead, Problem, receiptNo, today, useLoad, useNotice, type Values } from '../admin/ui.tsx';
import { api, ApiError, getSession, type SessionInfo } from '../shared/api.ts';
import { AssistantButton } from '../shared/AssistantButton.tsx';
import { LangContext, useLang, useLangState } from '../shared/lang.ts';
import { useSite } from '../shared/site.ts';
import { URDU } from './urdu.ts';

type Row = Values & { id: number };
interface Me { today: string; name: string; phone: string; email: string; profile: Values; room: { name: string; building: string; floor: string; bed: number | null; until: string } | null; account: { due: number; credit: number; deposit: number }; next_due: string | null; how_to_pay: string | null; proofs_waiting: number; unread: number; menu: { meal: string; items: string }[]; complaints: Row[] }

/** Numbers, dates and amounts always read left to right, also inside Urdu. */
const Ltr = ({ children }: { children: ReactNode }) => <bdi dir="ltr">{children}</bdi>;
const Money = ({ n }: { n: number }) => <Ltr>{money(n)}</Ltr>;
function useDates() {
  const { lang } = useLang(), locale = lang === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB';
  const f = (o: Intl.DateTimeFormatOptions) => (d: string) => new Intl.DateTimeFormat(locale, o).format(new Date(d));
  return { date: f({ day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), month: (m: string) => f({ month: 'long', year: 'numeric', timeZone: 'UTC' })(`${m}-01`), day: f({ weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }), time: f({ day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' }) };
}
const useT = () => useLang().t;
/** The comma of the chosen language. */
const Comma = () => <>{useLang().lang === 'ur' ? '، ' : ', '}</>;
function Loaded<T>({ from, children }: { from: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode }) {
  const t = useT();
  return <>{from.error && <Problem retry={from.reload}>{from.error}</Problem>}{from.data ? children(from.data) : !from.error && <p>{t('Loading…')}</p>}</>;
}

function Home() {
  const t = useT(), d = useDates(), me = useLoad<Me>('/me');
  return <Loaded from={me}>{(m) => {
    const late = m.next_due !== null && m.next_due < m.today;
    return <><PageHead title={t('Hello, {name}', { name: m.name })} />
      <p className="page-note">{m.room ? <>{t('Your room')}: <Ltr>{m.room.name}</Ltr>{m.room.bed && <><Comma />{t('bed')} <Ltr>{m.room.bed}</Ltr></>}{m.room.floor && <><Comma /><bdi>{m.room.floor}</bdi></>}. {t('Booked until')} {d.date(m.room.until)}.</> : t('You have no room booked today.')}</p>
      <section className={`panel owes ${m.account.due ? (late ? 'late' : '') : 'clear'}`}><h2>{t('Your fees')}</h2>{m.account.due > 0 ? <><p className="amount"><Money n={m.account.due} /></p><p>{late ? t('Overdue. It was due on {date}.', { date: d.date(m.next_due!) }) : m.next_due ? t('Pay by {date}.', { date: d.date(m.next_due) }) : t('This is unpaid.')}</p></> : <p className="amount">{t('Nothing to pay')}</p>}
        {m.account.credit > 0 && <p>{t('In credit')}: <Money n={m.account.credit} /></p>}{m.proofs_waiting > 0 && <p>{t('A payment you sent is waiting for the office to check it.')}</p>}
        <div className="actions"><Link className="button" to="/fees?send=1">{t('Send payment proof')}</Link><Link className="button quiet" to="/fees">{t('Fees and receipts')}</Link></div></section>
      {m.unread > 0 && <section className="panel"><h2>{t('Notices')}</h2><p>{m.unread === 1 ? t('One notice you have not read.') : t('{n} notices you have not read.', { n: m.unread })}</p><div className="actions"><Link className="button quiet" to="/notices">{t('Read notices')}</Link></div></section>}
      <section className="panel"><h2>{t("Today's menu")}</h2>{m.menu.length ? <dl className="menu">{MEALS.map((meal) => { const x = m.menu.find((i) => i.meal === meal); return x && <div key={meal}><dt>{t(meal)}</dt><dd dir="auto">{x.items}</dd></div>; })}</dl> : <p>{t('The menu is not set for today.')}</p>}<p className="note"><Link to="/meals">{t('This week, and meals you will miss')}</Link></p></section>
      <section className="panel"><h2>{t('Your complaints')}</h2>{m.complaints.length ? <ul className="lines">{m.complaints.map((c) => <li key={c.id}><span dir="auto">{c.details}</span><Badge>{c.status}</Badge></li>)}</ul> : <p>{t('No open complaints.')}</p>}<div className="actions"><Link className="button quiet" to="/complaints">{m.complaints.length ? t('Open complaints') : t('Report a problem')}</Link></div></section></>;
  }}</Loaded>;
}

function SendProof({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const t = useT(), [v, setV] = useState<Values>({ amount: '', method: '', paid_on: today(), reference: '' }), [photo, setPhoto] = useState<File | null>(null), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [key] = useState(formKey);
  const set = (k: string) => (x: string) => { setV((s) => ({ ...s, [k]: x })); setErrors(({ [k]: _, ...rest }) => rest); }, field = (spec: Parameters<typeof Field>[0]['spec']) => <Field spec={spec} value={v[spec.name]} error={errors[spec.name]} onChange={set(spec.name)} />;
  return <section className="panel" aria-labelledby="send"><h2 id="send">{t('Send payment proof')}</h2><form noValidate onSubmit={async (e) => {
    e.preventDefault(); if (busy) return;
    const missing = Object.fromEntries(['amount', 'method', 'paid_on', 'reference'].filter((k) => !String(v[k]).trim()).map((k) => [k, 'This is required.']));
    if (photo && tooBig(photo)) missing.photo = tooBig(photo);
    setErrors(missing); setProblem(''); if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const { id } = await api<{ id: number }>('/me/payment-proofs', 'POST', { ...v, request_key: key });
      const failed = photo ? await api(`/me/payment-proofs/${id}/photo`, 'POST', photo).then(() => false, () => true) : false;
      onDone(failed ? 'The payment was sent, but the photo was not added. Add it below.' : 'Sent. The office will check it.');
    } catch (x) { setErrors(x instanceof ApiError ? x.fields : {}); setProblem((x as Error).message); setBusy(false); }
  }}>{problem && <Problem>{problem}</Problem>}<div className="fields">{field({ name: 'amount', label: 'Amount you paid', type: 'money' })}{field({ name: 'method', label: 'How did you pay?', type: 'select', options: ['Bank transfer', 'JazzCash', 'Easypaisa'].map((m) => [m, m] as const) })}{field({ name: 'paid_on', label: 'Date you paid', type: 'date' })}{field({ name: 'reference', label: 'Transaction number', help: 'It is in the message from the bank or app.' })}
      <div className="field"><label htmlFor="proof">{t('Screenshot or photo')} <span>({t('optional')})</span></label><input id="proof" type="file" accept={PHOTO_TYPES} aria-invalid={Boolean(errors.photo) || undefined} onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />{errors.photo && <small className="field-error">{errors.photo}</small>}</div></div>
    <p className="note spaced">{t('This does not change your dues until the office approves it.')}</p><div className="actions end"><button type="button" className="quiet" onClick={onClose}>{t('Cancel')}</button><button disabled={busy}>{busy ? t('Sending…') : t('Send')}</button></div></form></section>;
}
function Fees() {
  const t = useT(), d = useDates(), me = useLoad<Me>('/me'), invoices = useLoad<{ items: Row[]; total: number }>('/me/invoices?pageSize=100'), payments = useLoad<{ items: Row[] }>('/me/payments?pageSize=100'), proofs = useLoad<{ items: Row[] }>('/me/payment-proofs'), [open, setOpen] = useState(new URLSearchParams(location.search).has('send')), [notice, say] = useNotice();
  return <><PageHead title={t('Fees and receipts')}>{!open && <button type="button" onClick={() => setOpen(true)}>{t('Send payment proof')}</button>}</PageHead>{notice}
    <Loaded from={me}>{(m) => <><section className="panel"><dl className="ages"><div><dt>{t('To pay')}</dt><dd><Money n={m.account.due} /></dd></div><div><dt>{t('In credit')}</dt><dd><Money n={m.account.credit} /></dd></div><div><dt>{t('Deposit held')}</dt><dd><Money n={m.account.deposit} /></dd></div></dl></section>
      <section className="panel"><h2>{t('How to pay')}</h2><p className="pre" dir="auto">{m.how_to_pay ?? t('Please ask the office how to pay.')}</p></section></>}</Loaded>
    {open && <SendProof onClose={() => setOpen(false)} onDone={(text) => { say(t(text)); setOpen(false); proofs.reload(); me.reload(); }} />}
    {proofs.data && proofs.data.items.length > 0 && <section className="panel"><h2>{t('Payments you sent')}</h2><ul className="lines">{proofs.data.items.map((p) => <li key={p.id}><span><strong><Money n={p.amount} /></strong><Comma />{t(p.method)}<Comma />{d.date(p.paid_on)}<br /><small>{t('Transaction number')} <Ltr>{p.reference}</Ltr>{p.note && <>. <span dir="auto">{p.note}</span></>}</small>{p.photos.length > 0 && <Photos items={p.photos} label={t('Payment proof')} />}{p.status === 'Waiting' && !p.photos.length && <AddPhoto to={`/me/payment-proofs/${p.id}/photo`} onDone={proofs.reload} />}</span><Badge>{p.status}</Badge></li>)}</ul></section>}
    <section className="panel"><h2>{t('Invoices')}</h2><Loaded from={invoices}>{(x) => (x.items.length ? <ul className="lines">{x.items.map((i) => <li key={i.id}><span><Link to={`/print/invoice/${i.id}`}>{d.month(i.month)}</Link><br /><small><Ltr>{invoiceNo(i.number)}</Ltr>{i.due_date && <><Comma />{t('due')} {d.date(i.due_date)}</>}</small></span><span className="end"><strong><Money n={i.total} /></strong><br /><Badge>{i.status}</Badge>{i.paid > 0 && i.paid < i.total && <><br /><small>{t('Left')}: <Money n={i.total - i.paid} /></small></>}</span></li>)}</ul> : <p>{t('No invoices yet.')}</p>)}</Loaded></section>
    <section className="panel"><h2>{t('Receipts')}</h2><Loaded from={payments}>{(x) => (x.items.length ? <ul className="lines">{x.items.map((p) => <li key={p.id}><span><Link to={`/print/receipt/${p.id}`}><Ltr>{receiptNo(p.receipt_no)}</Ltr></Link><br /><small>{p.paid_on ? d.date(p.paid_on) : t('Date not recorded')}<Comma />{t(p.method)}</small></span><strong><Money n={p.amount} /></strong></li>)}</ul> : <p>{t('No payments yet.')}</p>)}</Loaded></section></>;
}

function Complaints() {
  const t = useT(), d = useDates(), list = useLoad<{ items: Row[] }>('/me/complaints'), [open, setOpen] = useState(''), [reply, setReply] = useState<Row | null>(null), [notice, say] = useNotice(), done = (text: string) => { say(t(text)); list.reload(); };
  return <><PageHead title={t('Complaints')}><button type="button" onClick={() => setOpen(formKey())}>{t('Report a problem')}</button></PageHead>{notice}
    <Loaded from={list}>{(x) => (x.items.length ? x.items.map((c) => <section className="panel" key={c.id}><div className="split"><h2>{t(c.category)}</h2><Badge>{c.status}</Badge></div><p dir="auto" className="pre">{c.details}</p><p className="note"><Ltr>{complaintNo(c.number)}</Ltr><Comma />{d.time(c.created_at)}</p><Photos items={c.photos} label={t('Complaint')} />
      {c.notes.length > 0 && <ul className="thread">{c.notes.map((n: Row) => <li key={n.id}><p dir="auto">{n.text}</p><small>{n.by_name}<Comma />{d.time(n.at)}</small></li>)}</ul>}
      {c.status !== 'Resolved' && <div className="actions top">{c.photos.length < 6 && <AddPhoto to={`/me/complaints/${c.id}/photo`} onDone={() => done('Photo added.')} />}<button type="button" className="quiet" onClick={() => setReply(c)}>{t('Add a message')}</button></div>}</section>) : <p>{t('You have not reported anything yet.')}</p>)}</Loaded>
    {open && <FormDialog title={t('Report a problem')} submit="Send" onClose={() => setOpen('')} initial={{ category: '', details: '' }} fields={[{ name: 'category', label: 'What is it about?', type: 'select', options: COMPLAINT_CATEGORIES.map((c) => [c, c] as const) }, { name: 'details', label: 'What is wrong?', type: 'textarea' }]} note={t('You can add photos after sending it.')} onSave={async (v) => { await api('/me/complaints', 'POST', { ...v, request_key: open }); done('Sent to the hostel staff.'); }} />}
    {reply && <FormDialog title={t('Add a message')} submit="Send" onClose={() => setReply(null)} initial={{ text: '' }} fields={[{ name: 'text', label: 'Message', type: 'textarea' }]} onSave={async (v) => { await api(`/me/complaints/${reply.id}/notes`, 'POST', v); done('Message sent.'); }} />}</>;
}

interface Menu { today: string; cutoff: string | null; first_open: string | null; last: string; items: { day: number; meal: string; items: string }[]; out: { day: string; meal: string }[] }
const plus = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
function Meals() {
  const t = useT(), d = useDates(), menu = useLoad<Menu>('/me/menu'), [weeks, setWeeks] = useState(1), [busy, setBusy] = useState(''), [problem, setProblem] = useState('');
  return <><PageHead title={t('Menu and meals')} />{problem && <Problem>{problem}</Problem>}<Loaded from={menu}>{(m) => <>
    <p className="page-note">{m.cutoff ? <>{t('Untick a meal you will not eat. You can change it until this time on the day before:')} <Ltr>{new Date(`2000-01-01T${m.cutoff}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</Ltr></> : t('To miss a meal, please tell the office.')}</p>
    {Array.from({ length: weeks * 7 }, (_, i) => plus(m.today, i)).map((day) => <section className="panel day" key={day}><h2>{day === m.today ? t('Today') : day === plus(m.today, 1) ? t('Tomorrow') : d.day(day)}</h2><ul className="meals">{MEALS.map((meal) => {
      const food = m.items.find((x) => x.day === weekday(day) && x.meal === meal)?.items, eating = !m.out.some((x) => x.day === day && x.meal === meal), open = m.first_open !== null && day >= m.first_open, id = `${day}-${meal}`;
      return <li key={meal}><label htmlFor={id}>{m.cutoff && <input id={id} type="checkbox" checked={eating} disabled={!open || busy === id} onChange={async () => { setBusy(id); setProblem(''); try { await api('/me/meals', 'PUT', { day, meal, eating: !eating }); } catch (e) { setProblem((e as Error).message); } setBusy(''); menu.reload(); }} />}<strong>{t(meal)}</strong></label><span dir="auto">{food ?? t('Menu not set')}</span>{!eating && <small>{t('Not eating')}</small>}</li>;
    })}</ul></section>)}{weeks < 2 && <div className="actions"><button type="button" className="quiet" onClick={() => setWeeks(2)}>{t('Show next week')}</button></div>}</>}</Loaded></>;
}

function Notices() {
  const t = useT(), d = useDates(), list = useLoad<{ items: Row[] }>('/me/notices'), [open, setOpen] = useState<number | null>(null);
  return <><PageHead title={t('Notices')} /><Loaded from={list}>{(x) => (x.items.length ? <ul className="notices">{x.items.map((n) => <li key={n.id} className="panel"><h2><button type="button" className="link" aria-expanded={open === n.id} onClick={() => { setOpen(open === n.id ? null : n.id); if (!n.read_at) void api(`/me/notices/${n.id}/read`, 'POST').then(list.reload, () => {}); }}><span dir="auto">{n.title}</span></button>{!n.read_at && <span className="badge warn">{t('New')}</span>}</h2><small>{d.time(n.created_at)}</small>{open === n.id && <p className="pre" dir="auto">{n.body}</p>}</li>)}</ul> : <p>{t('No notices.')}</p>)}</Loaded></>;
}

function Profile() {
  const t = useT(), d = useDates(), me = useLoad<Me>('/me'), [open, setOpen] = useState(false), [notice, say] = useNotice();
  return <><Loaded from={me}>{(m) => { const p = m.profile, rows: [string, ReactNode][] = [['Phone', m.phone && <Ltr>{m.phone}</Ltr>], ['Email', m.email && <Ltr>{m.email}</Ltr>], ['Emergency contact', p.emergency_name && <><span dir="auto">{p.emergency_name}</span><Comma /><Ltr>{p.emergency_phone}</Ltr></>], ['Guardian', p.guardian_name && <><span dir="auto">{p.guardian_name}</span>{p.guardian_phone && <><Comma /><Ltr>{p.guardian_phone}</Ltr></>}</>], ['College or workplace', p.institution], ['CNIC', p.cnic_last4 && t('Ends in {n}', { n: p.cnic_last4 })], ['Agreement ends', p.agreement_end && d.date(p.agreement_end)]];
    return <><PageHead title={m.name}><button type="button" onClick={() => setOpen(true)}>{t('Edit my contacts')}</button></PageHead>{notice}<section className="panel"><dl>{rows.map(([k, v]) => <div className="pair" key={k}><dt>{t(k)}</dt><dd>{v || t('Not given')}</dd></div>)}</dl><p className="note">{t('Something else is wrong? Please tell the office.')}</p></section>
      {open && <FormDialog title={t('Edit my contacts')} onClose={() => setOpen(false)} initial={{ phone: m.phone, email: m.email, emergency_name: p.emergency_name, emergency_phone: p.emergency_phone }} fields={[{ name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email', type: 'email', optional: true }, { name: 'emergency_name', label: 'Emergency contact', optional: true }, { name: 'emergency_phone', label: 'Emergency phone', optional: true }]} onSave={async (v) => { await api('/me/profile', 'PUT', v); say(t('Saved.')); me.reload(); }} />}</>; }}</Loaded>
    <p><Link to="/account">{t('Password and sign-in')}</Link></p></>;
}

const PAGES = [['/', 'Home', Home], ['/fees', 'Fees', Fees], ['/complaints', 'Complaints', Complaints], ['/meals', 'Meals', Meals], ['/notices', 'Notices', Notices], ['/profile', 'My details', Profile]] as const;
function Shell() {
  const [session, setSession] = useState<SessionInfo | null>(null), [error, setError] = useState(''), [message, setMessage] = useState(''), { t, lang, setLang } = useLang(), site = useSite(), { pathname } = useLocation(), go = useNavigate(), main = useRef<HTMLElement>(null);
  const refresh = useCallback(async () => { try { setSession(await getSession()); setError(''); setMessage(''); } catch (e) { setError((e as Error).message); } }, []);
  const signOut = useCallback(async (why = '') => { await api('/logout', 'POST').catch(() => {}); await refresh(); setMessage(why); go('/'); }, [refresh, go]);
  const idleOut = useCallback(() => void signOut('You were signed out because the page was not used for a while.'), [signOut]);
  useEffect(() => { void refresh(); const out = () => void refresh().then(() => setMessage('Your session ended. Please sign in again.')); addEventListener('signed-out', out); return () => removeEventListener('signed-out', out); }, [refresh]);
  const full = session?.stage === 'full';
  useIdle(full ? session.idleMinutes : undefined, idleOut);
  const title = PAGES.find(([p]) => p === pathname)?.[1] ?? 'Resident portal';
  useEffect(() => { if (full) { document.title = `${t(title)} · ${site.name}`; scrollTo(0, 0); } }, [full, title, t, site.name]);
  const other = <button type="button" className="link lang" lang={lang === 'ur' ? 'en' : 'ur'} onClick={() => setLang(lang === 'ur' ? 'en' : 'ur')}>{lang === 'ur' ? 'English' : 'اردو'}</button>;
  if (!session) return <Frame title="Sign in">{error ? <Problem retry={() => void refresh()}>{error}</Problem> : <p>{t('Loading…')}</p>}</Frame>;
  if (!full) return <><SignIn session={session} message={message} refresh={refresh} /><div className="lang-float">{other}</div></>;
  if (session.user!.role !== 'resident') { location.replace('/admin'); return <Frame title="Dashboard"><p>{t('Loading…')}</p></Frame>; }
  if (pathname.startsWith('/print/')) return <Routes><Route path="/print/:type/:id" element={<Print portal />} /></Routes>;
  return <SessionContext.Provider value={{ session, refresh }}><a className="skip" href="#content">{t('Skip to content')}</a><div className="portal">
    <header><strong>{site.shortName}</strong><div>{site.assistant && <AssistantButton who="resident" label={t('Ask')} lang={lang} className="link" go={go} />}{other}<button type="button" className="link" onClick={() => void signOut()}>{t('Sign out')}</button></div></header>
    <nav aria-label={t('Resident portal')}>{PAGES.map(([path, name]) => <NavLink key={path} to={path} end={path === '/'}>{t(name)}</NavLink>)}</nav>
    <main id="content" ref={main} tabIndex={-1}><Routes>{PAGES.map(([path, , Page]) => <Route key={path} path={path} element={<Page />} />)}<Route path="/account" element={<Account />} /><Route path="*" element={<h1>{t('Page not found')}</h1>} /></Routes></main></div></SessionContext.Provider>;
}
export function Portal() { return <LangContext.Provider value={useLangState(URDU)}><Shell /></LangContext.Provider>; }

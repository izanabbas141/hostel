import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../shared/api.ts';
import { AssistantButton } from '../shared/AssistantButton.tsx';
import { LangContext, useLang, useLangState } from '../shared/lang.ts';
import { URDU } from './urdu.ts';

interface Photo { id: number; type_id: number | null; caption: string; width: number; height: number; hero: number; widths: number[] }
interface RoomType { id: number; kind: 'Hostel' | 'Flat'; name: string; description: string; features: string[]; price: number | null; free: number | null }
interface Item { id: number; kind: 'facility' | 'rule' | 'faq'; title: string; body: string }
export type SiteData = Record<`${'brand' | 'contact' | 'site'}.${string}`, string | null> & { 'assistant.enabled': boolean; free: { hostel: number | null; flat: number | null } | null; photos: Photo[]; types: RoomType[]; items: Item[] };

const price = (paisa: number) => `PKR ${(paisa / 100).toLocaleString('en-US')}`;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

/** Each device downloads the smallest copy that is sharp enough. */
function Picture({ photo, sizes, early = false, alt = photo.caption }: { photo: Photo; sizes: string; early?: boolean; alt?: string }) {
  const set = (f: string) => photo.widths.map((w) => `/api/photos/${photo.id}/${w}.${f} ${w}w`).join(', ');
  return <picture><source type="image/avif" srcSet={set('avif')} sizes={sizes} />
    <img src={`/api/photos/${photo.id}/${photo.widths[0]}.webp`} srcSet={set('webp')} sizes={sizes} width={photo.width} height={photo.height} alt={alt} loading={early ? 'eager' : 'lazy'} fetchPriority={early ? 'high' : 'auto'} decoding="async" /></picture>;
}

function FreeToday({ free }: { free: NonNullable<SiteData['free']> }) {
  const { t } = useLang(), rows = ([['Hostel rooms', free.hostel, 'bed free', 'beds free'], ['Flats', free.flat, 'space free', 'spaces free']] as const).filter(([, n]) => n !== null);
  if (!rows.length) return null;
  return <section className="board" aria-labelledby="free"><h2 id="free">{t('Free today')}</h2>
    <dl>{rows.map(([name, n, one, many]) => <div key={name}><dt>{t(name)}</dt><dd>{n ? <><b>{n}</b> {t(n === 1 ? one : many)}</> : t('Full. Ask us about the next free date.')}</dd></div>)}</dl>
    <p>{t('Counted from our room register.')}</p></section>;
}

function Rooms({ types, photos, choose }: { types: RoomType[]; photos: Photo[]; choose: (name: string) => void }) {
  const { t } = useLang();
  return <>{(['Hostel', 'Flat'] as const).map((kind) => {
    const list = types.filter((x) => x.kind === kind);
    return list.length > 0 && <section key={kind} id={kind === 'Hostel' ? 'rooms' : 'flats'} className="band"><h2>{t(kind === 'Hostel' ? 'Hostel rooms' : 'Flats')}</h2><ul className="types">{list.map((x) => {
      const photo = photos.find((p) => p.type_id === x.id);
      return <li key={x.id} className={photo ? 'with-photo' : undefined}>
        {photo && <Picture photo={photo} sizes="(max-width: 800px) 100vw, 360px" />}
        <div><h3 dir="auto">{t(x.name)}</h3>{x.description && <p dir="auto">{t(x.description)}</p>}{x.features.length > 0 && <ul className="features">{x.features.map((f) => <li key={f}><bdi>{t(f)}</bdi></li>)}</ul>}</div>
        <div className="terms">{x.price ? <p><b dir="ltr">{price(x.price)}</b> {t('a month')}</p> : <p>{t('Price is not published. Please ask us.')}</p>}
          {x.free !== null && <p>{x.free ? t(x.free === 1 ? '{n} place free today' : '{n} places free today', { n: x.free }) : t('Full today')}</p>}
          <a className="button plain" href="#visit" aria-label={`${t('Ask about this')}: ${t(x.name)}`} onClick={() => choose(x.name)}>{t('Ask about this')}</a></div>
      </li>;
    })}</ul></section>;
  })}</>;
}

function Gallery({ photos }: { photos: Photo[] }) {
  const { t } = useLang(), [at, setAt] = useState<number | null>(null), box = useRef<HTMLDialogElement>(null), open = at !== null, photo = at === null ? null : photos[at]!;
  useEffect(() => { if (open) box.current?.showModal(); }, [open]);
  const step = (n: number) => setAt((i) => (i! + n + photos.length) % photos.length);
  return <section id="photos" className="band"><h2>{t('Photos')}</h2>
    <ul className="gallery">{photos.map((p, i) => <li key={p.id}><button type="button" onClick={() => setAt(i)}><Picture photo={p} sizes="(max-width: 600px) 50vw, 380px" /><span dir="auto">{p.caption}</span></button></li>)}</ul>
    {photo && <dialog ref={box} aria-label={photo.caption} onClose={() => setAt(null)} onKeyDown={(e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); }}>
      <Picture photo={photo} sizes="100vw" /><div className="viewer"><p dir="auto">{photo.caption}</p><div>{photos.length > 1 && <><button type="button" className="plain" onClick={() => step(-1)}>{t('Previous')}</button><button type="button" className="plain" onClick={() => step(1)}>{t('Next')}</button></>}<button type="button" onClick={() => box.current?.close()}>{t('Close')}</button></div></div></dialog>}
  </section>;
}

function Place({ site }: { site: SiteData }) {
  const { t } = useLang(), [map, setMap] = useState(false), address = site['contact.address'], link = site['contact.maps_url'], embed = site['site.map_embed'];
  return <section id="location" className="band"><h2>{t('Where we are')}</h2>
    <address dir="auto">{address ?? t('Islamabad, Pakistan')}</address>
    <div className="map">{map ? <iframe src={embed!} title={t('Map of the hostel')} referrerPolicy="no-referrer-when-downgrade" allowFullScreen /> : embed && <div><button type="button" className="plain" onClick={() => setMap(true)}>{t('Show the map')}</button><p>{t('The map comes from Google, which will see that you opened it.')}</p></div>}</div>
    {link && <p><a href={link} target="_blank" rel="noreferrer">{t('Get directions in Google Maps')}</a></p>}
  </section>;
}

const EMPTY = { name: '', phone: '', visit: '', message: '' };
function Visit({ types, wanted, setWanted }: { types: RoomType[]; wanted: string; setWanted: (v: string) => void }) {
  const { t, lang } = useLang(), id = useId(), [v, setV] = useState(EMPTY), [errors, setErrors] = useState<Partial<typeof EMPTY>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<typeof EMPTY | null>(null), thanks = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (done) thanks.current?.focus(); }, [done]);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget, bad: Partial<typeof EMPTY> = {};
    if (!v.name.trim()) bad.name = 'Please enter your name.';
    if (v.phone.replace(/\D/g, '').length < 7) bad.phone = 'Please enter a phone number we can call.';
    if (!v.visit) bad.visit = 'Please choose a day.'; else if (v.visit < today()) bad.visit = 'Please choose today or a later day.';
    setErrors(bad); setProblem('');
    if (Object.keys(bad).length) { setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid]')?.focus()); return; }
    setBusy(true);
    const type = types.find((x) => x.name === wanted);
    try { await api('/inquiries', 'POST', { ...v, type: type ? (type.kind === 'Flat' ? 'Flat' : 'Hostel room') : wanted, room: type?.name ?? '' }); setDone(v); setV(EMPTY); } catch (x) { setProblem((x as Error).message); } finally { setBusy(false); }
  };
  const field = (name: keyof typeof EMPTY, label: string, props: object) => <div className="field"><label htmlFor={id + name}>{t(label)}</label>
    <input id={id + name} name={name} value={v[name]} onChange={(e) => setV({ ...v, [name]: e.target.value })} required aria-invalid={Boolean(errors[name]) || undefined} aria-describedby={errors[name] ? `${id}${name}e` : undefined} {...props} />{errors[name] && <p className="error" id={`${id}${name}e`}>{t(errors[name])}</p>}</div>;
  if (done) return <div className="thanks" role="status"><h3 ref={thanks} tabIndex={-1}>{t('Thank you. We have your request.')}</h3>
    <p>{t('You asked to visit on {day}. This is a request, not a booking: the office will call you to agree on a time.', { day: new Date(done.visit).toLocaleDateString(lang === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) })}</p>
    <button type="button" className="plain" onClick={() => setDone(null)}>{t('Send another request')}</button></div>;
  return <form noValidate onSubmit={(e) => void send(e)}>
    {problem && <p role="alert" className="error box">{t(problem)}</p>}
    {field('name', 'Your name', { autoComplete: 'name', maxLength: 120 })}{field('phone', 'Phone number', { type: 'tel', autoComplete: 'tel', maxLength: 40, dir: 'ltr' })}
    <div className="field"><label htmlFor={`${id}w`}>{t('What are you looking for?')}</label><select id={`${id}w`} value={wanted} onChange={(e) => setWanted(e.target.value)}><option value="">{t('Not sure yet')}</option>
      {types.length ? types.map((x) => <option key={x.id} value={x.name}>{t(x.name)}</option>) : <><option value="Hostel room">{t('Hostel room')}</option><option value="Flat">{t('Flat')}</option></>}</select></div>
    {field('visit', 'Day you would like to visit', { type: 'date', min: today() })}
    <div className="field wide"><label htmlFor={`${id}m`}>{t('Anything we should know?')} <span>({t('optional')})</span></label><textarea id={`${id}m`} rows={3} maxLength={1000} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} /></div>
    <div className="wide"><button disabled={busy}>{busy ? t('Sending…') : t('Send visit request')}</button><p className="small">{t('We use your name and number only to answer this request.')}</p></div>
  </form>;
}

function Page({ site }: { site: SiteData }) {
  const { t, lang, setLang } = useLang(), [wanted, setWanted] = useState('');
  const items = (kind: Item['kind']) => site.items.filter((x) => x.kind === kind), facilities = items('facility'), rules = items('rule'), faq = items('faq');
  const phone = site['contact.phone'], whatsapp = site['contact.whatsapp'], email = site['contact.email'], hero = site.photos.find((p) => p.hero), gallery = site.photos.filter((p) => !p.hero);
  const call = phone && `tel:${phone.replace(/[^\d+]/g, '')}`, chat = whatsapp && `https://wa.me/${whatsapp}`;
  const links = ([['rooms', 'Hostel rooms', site.types.some((x) => x.kind === 'Hostel')], ['flats', 'Flats', site.types.some((x) => x.kind === 'Flat')], ['facilities', 'Facilities', facilities.length], ['photos', 'Photos', gallery.length], ['rules', 'House rules', rules.length], ['questions', 'Questions', faq.length], ['location', 'Location', true]] as const).filter(([, , on]) => on);
  const contacts = <>{call && <a href={call} dir="ltr">{phone}</a>}{chat && <a href={chat} target="_blank" rel="noreferrer">WhatsApp</a>}</>;
  return <>
    <a className="skip" href="#content">{t('Skip to content')}</a>
    <div className="top"><header><a className="name" href="#content">{site['brand.short_name']}</a>
      <nav aria-label={t('On this page')}>{links.map(([to, name]) => <a key={to} href={`#${to}`}>{t(name)}</a>)}</nav>
      <div className="tools"><button type="button" className="lang" lang={lang === 'ur' ? 'en' : 'ur'} onClick={() => setLang(lang === 'ur' ? 'en' : 'ur')}>{lang === 'ur' ? 'English' : 'اردو'}</button><a href="/portal">{t('Resident sign in')}</a></div></header>
    <div className={`hero${hero ? ' has-photo' : ''}`}><div className="intro"><h1 dir="auto">{site['site.headline'] ?? t('Hostel rooms and flats in Islamabad')}</h1>
      <p>{t('{name}, for students and working professionals.', { name: site['brand.name']! })}</p>
      <div className="act"><a className="button gold" href="#visit">{t('Book a visit')}</a>{contacts}</div></div>
      {hero && <Picture photo={hero} sizes="(max-width: 900px) 100vw, 560px" early />}{site.free && <FreeToday free={site.free} />}</div></div>
    <main id="content" tabIndex={-1}>
      {site['site.about'] && <section className="band about"><h2>{t('About the hostel')}</h2><p dir="auto">{site['site.about']}</p></section>}
      <Rooms types={site.types} photos={site.photos} choose={setWanted} />
      {facilities.length > 0 && <section id="facilities" className="band"><h2>{t('Facilities')}</h2><ul className="facts">{facilities.map((x) => <li key={x.id} dir="auto"><b>{t(x.title)}</b>{x.body && <span>{t(x.body)}</span>}</li>)}</ul></section>}
      {gallery.length > 0 && <Gallery photos={gallery} />}
      {rules.length > 0 && <section id="rules" className="band"><h2>{t('House rules')}</h2><ol className="rules">{rules.map((x) => <li key={x.id} dir="auto"><b>{x.title}</b>{x.body && <p>{x.body}</p>}</li>)}</ol></section>}
      {faq.length > 0 && <section id="questions" className="band"><h2>{t('Questions people ask')}</h2><div>{faq.map((x) => <details key={x.id} dir="auto"><summary>{x.title}</summary><p>{x.body}</p></details>)}</div></section>}
      <Place site={site} />
      <section id="visit" className="visit"><div><h2>{t('Book a visit')}</h2><p>{t('See the room before you decide. Choose a day and we will call you to agree on a time.')}</p><p className="direct">{contacts}</p></div><Visit types={site.types} wanted={wanted} setWanted={setWanted} /></section>
    </main>
    <footer><div><p className="name">{site['brand.name']}</p>{site['contact.address'] && <p dir="auto">{site['contact.address']}</p>}<p className="direct">{contacts}{email && <a href={`mailto:${email}`}>{email}</a>}</p></div>
      <p className="direct"><a href="/portal">{t('Resident sign in')}</a><a href="/admin">{t('Staff sign in')}</a></p></footer>
    {site['assistant.enabled'] && <AssistantButton who="visitor" label={t('Ask a question')} lang={lang} className="ask-button" />}
  </>;
}
export function PublicSite({ site }: { site: SiteData }) { return <LangContext.Provider value={useLangState(URDU)}><Page site={site} /></LangContext.Provider>; }

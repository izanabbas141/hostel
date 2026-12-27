import { ArrowRight, ArrowUp, BedDouble, BookOpen, Building2, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Coffee, Compass, House, KeyRound, Mail, MapPin, Menu, MessageCircle, Pause, Phone, Play, ShieldCheck, Sparkles, SquareParking, Users, Wifi, X, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../shared/api.ts';
import { AssistantButton } from '../shared/AssistantButton.tsx';
import { LangContext, useLang, useLangState } from '../shared/lang.ts';
import { URDU } from './urdu.ts';
import { ABOUT, CHECKS, FLAT_LIVING, GALLERY, HOSTEL_LIVING, sampleFor, sampleSet, SLIDES, WHY } from './words.ts';

interface Photo { id: number; type_id: number | null; caption: string; width: number; height: number; hero: number; widths: number[] }
interface RoomType { id: number; kind: 'Hostel' | 'Flat'; name: string; description: string; features: string[]; price: number | null; free: number | null }
interface Item { id: number; kind: 'facility' | 'rule' | 'faq'; title: string; body: string }
export type SiteData = Record<`${'brand' | 'contact' | 'site'}.${string}`, string | null> & { 'assistant.enabled': boolean; free: { hostel: number | null; flat: number | null } | null; photos: Photo[]; types: RoomType[]; items: Item[] };
/** One of the owner's photos, or a sample picture until there is one. */
type Shown = { own: Photo; caption: string } | { sample: string; caption: string };

const price = (paisa: number) => `PKR ${(paisa / 100).toLocaleString('en-US')}`;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ICONS: [RegExp, LucideIcon][] = [[/secur|cctv|guard/i, ShieldCheck], [/wi-?fi|internet/i, Wifi], [/furnish|bed/i, BedDouble], [/power|electric|generator|ups/i, Zap], [/clean|laundry/i, Sparkles], [/park/i, SquareParking], [/dining|mess|food|meal|kitchen/i, Coffee], [/common|lounge/i, House], [/mainten|repair/i, KeyRound], [/study|library/i, BookOpen], [/flexible/i, Clock3], [/location|islamabad/i, Compass]];
const iconFor = (title: string) => ICONS.find(([r]) => r.test(title))?.[1] ?? Check;

/** Each device downloads the smallest copy that is sharp enough. */
function Picture({ of, sizes, early = false, alt }: { of: Shown; sizes: string; early?: boolean; alt?: string }) {
  const { t } = useLang(), shared = { sizes, loading: early ? 'eager' : 'lazy', fetchPriority: early ? 'high' : 'auto', decoding: 'async' } as const;
  if ('sample' in of) { const set = sampleSet(of.sample); return <><img {...shared} src={set[0]!.url} srcSet={set.map((x) => `${x.url} ${x.w}w`).join(', ')} alt={alt ?? `${t('Sample photo')}: ${t(of.caption)}`} /><span className="sample" aria-hidden="true">{t('Sample photo')}</span></>; }
  const p = of.own, set = (f: string) => p.widths.map((w) => `/api/photos/${p.id}/${w}.${f} ${w}w`).join(', ');
  return <picture><source type="image/avif" srcSet={set('avif')} sizes={sizes} /><img {...shared} src={`/api/photos/${p.id}/${p.widths[0]}.webp`} srcSet={set('webp')} width={p.width} height={p.height} alt={alt ?? p.caption} /></picture>;
}
/** "Boys *Hostels*" shows the second word in gold. */
const Gold = ({ children }: { children: string }) => <>{children.split('*').map((x, i) => (i % 2 ? <em key={i}>{x}</em> : x))}</>;
function Head({ eyebrow, title, text }: { eyebrow: string; title: string; text?: string }) {
  const { t } = useLang();
  return <div className="head"><div><p className="eyebrow">{t(eyebrow)}</p><h2><Gold>{t(title)}</Gold></h2></div>{text && <p>{t(text)}</p>}</div>;
}

function Slider({ site, pictures }: { site: SiteData; pictures: Shown[] }) {
  const { t } = useLang(), [at, setAt] = useState(0), [playing, setPlaying] = useState(() => !still()), [seen, setSeen] = useState(1), s = SLIDES[at]!;
  useEffect(() => { if (!playing) return; const id = setInterval(() => { if (!document.hidden) setAt((i) => (i + 1) % SLIDES.length); }, 4000); return () => clearInterval(id); }, [playing]);
  // The next picture is asked for early, so it is ready when its turn comes.
  useEffect(() => { const id = setTimeout(() => setSeen((n) => Math.max(n, Math.min(at + 2, pictures.length))), 1200); return () => clearTimeout(id); }, [at, pictures.length]);
  const go = (i: number) => { setPlaying(false); setAt((i + SLIDES.length) % SLIDES.length); }, now = at % pictures.length;
  const title = at === 0 && site['site.headline'] ? site['site.headline'] : t(s.title);
  return <section id="home" className="hero" aria-label={t('Welcome')}>
    {pictures.map((p, i) => (i < seen || i === now) && <div key={i} className={`slide${i === now ? ' on' : ''}`} aria-hidden="true"><Picture of={p} sizes="100vw" early={i === 0} alt="" /></div>)}
    <div className="hero-copy"><div key={at} className="rise"><p className="eyebrow">{t(s.eyebrow)}</p><h1 dir="auto">{title}</h1><p>{t(s.text)}</p></div>
      <div className="actions"><a className="button gold" href={site.types.some((x) => x.kind === 'Hostel') ? '#hostels' : '#booking'}>{t('Explore rooms')} <ArrowRight aria-hidden="true" /></a>{site.types.some((x) => x.kind === 'Flat') && <a className="button ghost" href="#flats">{t('Explore flats')}</a>}</div>
      {site.free && <FreeToday free={site.free} />}</div>
    <div className="controls"><button type="button" aria-label={t('Previous slide')} onClick={() => go(at - 1)}><ChevronLeft aria-hidden="true" /></button>
      <div className="dots">{SLIDES.map((_, i) => <button key={i} type="button" aria-label={t('Slide {n}', { n: i + 1 })} aria-current={i === at || undefined} onClick={() => go(i)} />)}</div>
      <button type="button" aria-label={t('Next slide')} onClick={() => go(at + 1)}><ChevronRight aria-hidden="true" /></button>
      <button type="button" aria-label={t(playing ? 'Stop the slides' : 'Play the slides')} onClick={() => setPlaying(!playing)}>{playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}</button></div>
  </section>;
}

function FreeToday({ free }: { free: NonNullable<SiteData['free']> }) {
  const { t } = useLang(), rows = ([['Hostel rooms', free.hostel, 'bed free', 'beds free'], ['Flats', free.flat, 'space free', 'spaces free']] as const).filter(([, n]) => n !== null);
  if (!rows.length) return null;
  return <div className="board" role="group" aria-label={t('Free today')}><b>{t('Free today')}</b><dl>{rows.map(([name, n, one, many]) => <div key={name}><dt>{t(name)}</dt><dd>{n ? <><b>{n}</b> {t(n === 1 ? one : many)}</> : t('Full. Ask us about the next free date.')}</dd></div>)}</dl></div>;
}

interface CardProps { type: RoomType; picture: Shown; choose: (name: string) => void; open: (p: Shown) => void }
function Card({ type: x, picture, choose, open }: CardProps) {
  const { t } = useLang(), kind = t(x.kind === 'Flat' ? 'Flat' : 'Hostel');
  return <li className="card"><div className="card-photo"><Picture of={picture} sizes="(max-width: 700px) 100vw, (max-width: 1050px) 50vw, 400px" /><span className="tag">{kind}</span>
      <button type="button" aria-label={`${t('See the photo')}: ${t(x.name)}`} onClick={() => open(picture)}><ArrowRight aria-hidden="true" /></button></div>
    <div className="card-body"><p className="kind">{kind}</p><h3 dir="auto">{t(x.name)}</h3>{x.description && <p dir="auto">{t(x.description)}</p>}
      {x.features.length > 0 && <ul className="ticks">{x.features.map((f) => <li key={f}><Check aria-hidden="true" /><bdi>{t(f)}</bdi></li>)}</ul>}
      {x.free !== null && <p className="free">{x.free ? t(x.free === 1 ? '{n} place free today' : '{n} places free today', { n: x.free }) : t('Full today')}</p>}
      <div className="card-foot">{x.price ? <span><b dir="ltr">{price(x.price)}</b> {t('a month')}</span> : <b>{t('Contact us for the price')}</b>}
        <a href="#booking" aria-label={`${t('Book now')}: ${t(x.name)}`} onClick={() => choose(x.name)}>{t('Book now')} <ArrowRight aria-hidden="true" /></a></div></div></li>;
}

function Explore({ types, card }: { types: RoomType[]; card: (x: RoomType) => ReactNode }) {
  const { t } = useLang(), [kind, setKind] = useState<'All' | 'Hostel' | 'Flat'>('All');
  return <section className="section navy explore"><Head eyebrow="Explore" title="Find Your *Perfect Stay*" text="Choose hostel rooms or flats, and see which ones suit you." />
    <div className="filters" role="group" aria-label={t('Show')}>{([['All', 'All'], ['Hostel', 'Hostel rooms'], ['Flat', 'Flats']] as const).map(([k, name]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{t(name)}</button>)}</div>
    <ul className="cards light">{types.filter((x) => kind === 'All' || x.kind === kind).map(card)}</ul></section>;
}

function Viewer({ list, at, setAt }: { list: Shown[]; at: number; setAt: (n: number | null) => void }) {
  const { t } = useLang(), box = useRef<HTMLDialogElement>(null), p = list[at]!, name = 'sample' in p ? `${t('Sample photo')}: ${t(p.caption)}` : p.caption, step = (n: number) => setAt((at + n + list.length) % list.length);
  useEffect(() => { box.current?.showModal(); }, []);
  return <dialog ref={box} className="photo-view" aria-label={name} onClose={() => setAt(null)} onKeyDown={(e) => { if (list.length > 1 && e.key === 'ArrowRight') step(1); if (list.length > 1 && e.key === 'ArrowLeft') step(-1); }}>
    <Picture of={p} sizes="100vw" /><div className="viewer"><p dir="auto">{name}</p><div>{list.length > 1 && <><button type="button" className="plain" onClick={() => step(-1)}>{t('Previous')}</button><button type="button" className="plain" onClick={() => step(1)}>{t('Next')}</button></>}<button type="button" onClick={() => box.current?.close()}>{t('Close')}</button></div></div></dialog>;
}

function Place({ site }: { site: SiteData }) {
  const { t } = useLang(), [map, setMap] = useState(false), address = site['contact.address'], link = site['contact.maps_url'], embed = site['site.map_embed'];
  return <section id="location" className="location"><div className="map">{map ? <iframe src={embed!} title={t('Map of the hostel')} referrerPolicy="no-referrer-when-downgrade" allowFullScreen /> : <div className="drawn"><MapPin aria-hidden="true" /><div><b>{site['brand.short_name']}</b>
      {embed && <><button type="button" className="plain" onClick={() => setMap(true)}>{t('Show the map')}</button><p>{t('The map comes from Google, which will see that you opened it.')}</p></>}</div></div>}</div>
    <div className="location-copy"><Head eyebrow="Location" title="Find us in *Islamabad.*" /><address dir="auto"><MapPin aria-hidden="true" /><span>{address ?? t('Islamabad, Pakistan')}</span></address>
      {!address && <p>{t('Ask the office for the exact address when you book a visit.')}</p>}
      {link && <a className="button dark" href={link} target="_blank" rel="noreferrer">{t('Get directions in Google Maps')} <ArrowRight aria-hidden="true" /></a>}</div></section>;
}

const EMPTY = { name: '', phone: '', email: '', visit: '', date: '', duration: '', persons: '', message: '' };
type Form = typeof EMPTY;
function Visit({ types, wanted, setWanted }: { types: RoomType[]; wanted: string; setWanted: (v: string) => void }) {
  const { t, lang } = useLang(), id = useId(), [v, setV] = useState(EMPTY), [errors, setErrors] = useState<Partial<Form>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<Form | null>(null), thanks = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (done) thanks.current?.focus(); }, [done]);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget, bad: Partial<Form> = {};
    if (!v.name.trim()) bad.name = 'Please enter your name.';
    if (v.phone.replace(/\D/g, '').length < 7) bad.phone = 'Please enter a phone number we can call.';
    if (!v.visit) bad.visit = 'Please choose a day.'; else if (v.visit < today()) bad.visit = 'Please choose today or a later day.';
    setErrors(bad); setProblem('');
    if (Object.keys(bad).length) { setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid]')?.focus()); return; }
    setBusy(true);
    const type = types.find((x) => x.name === wanted);
    try { await api('/inquiries', 'POST', { ...v, type: type ? (type.kind === 'Flat' ? 'Flat' : 'Hostel room') : wanted, room: type?.name ?? '' }); setDone(v); setV(EMPTY); } catch (x) { setProblem((x as Error).message); } finally { setBusy(false); }
  };
  const field = (name: keyof Form, label: string, props: object = {}, optional = false) => <div className="field"><label htmlFor={id + name}>{t(label)}{optional && <span> ({t('optional')})</span>}</label>
    <input id={id + name} name={name} value={v[name]} onChange={(e) => setV({ ...v, [name]: e.target.value })} required={!optional} aria-invalid={Boolean(errors[name]) || undefined} aria-describedby={errors[name] ? `${id}${name}e` : undefined} {...props} />{errors[name] && <p className="error" id={`${id}${name}e`}>{t(errors[name])}</p>}</div>;
  if (done) return <div className="thanks" role="status"><h3 ref={thanks} tabIndex={-1}>{t('Thank you. We have your request.')}</h3>
    <p>{t('You asked to visit on {day}. This is a request, not a booking: the office will call you to agree on a time.', { day: new Date(done.visit).toLocaleDateString(lang === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) })}</p>
    <button type="button" className="plain" onClick={() => setDone(null)}>{t('Send another request')}</button></div>;
  return <form noValidate onSubmit={(e) => void send(e)}>
    {problem && <p role="alert" className="error box">{t(problem)}</p>}
    {field('name', 'Your name', { autoComplete: 'name', maxLength: 120 })}{field('phone', 'Phone number', { type: 'tel', autoComplete: 'tel', maxLength: 40, dir: 'ltr' })}
    <div className="field"><label htmlFor={`${id}w`}>{t('What are you looking for?')}</label><select id={`${id}w`} value={wanted} onChange={(e) => setWanted(e.target.value)}><option value="">{t('Not sure yet')}</option>
      {types.length ? types.map((x) => <option key={x.id} value={x.name}>{t(x.name)}</option>) : <><option value="Hostel room">{t('Hostel room')}</option><option value="Flat">{t('Flat')}</option></>}</select></div>
    {field('visit', 'Day you would like to visit', { type: 'date', min: today() })}
    {field('email', 'Email', { type: 'email', autoComplete: 'email', maxLength: 200, dir: 'ltr' }, true)}{field('date', 'Move-in date', { type: 'date', min: today() }, true)}
    {field('duration', 'How long will you stay?', { maxLength: 120 }, true)}{field('persons', 'Number of people', { type: 'number', min: 1, max: 99, inputMode: 'numeric' }, true)}
    <div className="field wide"><label htmlFor={`${id}m`}>{t('Anything we should know?')} <span>({t('optional')})</span></label><textarea id={`${id}m`} rows={3} maxLength={1000} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} /></div>
    <div className="wide"><button className="gold" disabled={busy}>{busy ? t('Sending…') : t('Send visit request')} <ArrowRight aria-hidden="true" /></button><p className="small">{t('We use your details only to answer this request.')}</p></div>
  </form>;
}

function Page({ site }: { site: SiteData }) {
  const { t, lang, setLang } = useLang(), [wanted, setWanted] = useState(''), [menu, setMenu] = useState(false), [down, setDown] = useState(false), [view, setView] = useState<{ list: Shown[]; at: number } | null>(null);
  useEffect(() => { const f = () => setDown(scrollY > 40); f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f); }, []);
  useEffect(() => { if (!menu) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, [menu]);
  const items = (kind: Item['kind']) => site.items.filter((x) => x.kind === kind), facilities = items('facility'), rules = items('rule'), faq = items('faq'), hostels = site.types.filter((x) => x.kind === 'Hostel'), flats = site.types.filter((x) => x.kind === 'Flat');
  const phone = site['contact.phone'], whatsapp = site['contact.whatsapp'], email = site['contact.email'], name = site['brand.name']!, short = site['brand.short_name']!;
  const call = phone && `tel:${phone.replace(/[^\d+]/g, '')}`, chat = whatsapp && `https://wa.me/${whatsapp}`;
  // The owner's photos come first. Sample pictures stay only where there is no real photo yet.
  const own = site.photos.map((p): Shown => ({ own: p, caption: p.caption })), sample = (s: string, caption: string): Shown => ({ sample: s, caption }), general = own.filter((p) => 'own' in p && !p.own.type_id && !p.own.hero);
  const slides = own.length ? own.slice(0, 5) : SLIDES.map((s, i) => sample(`slide-${i + 1}`, s.title)), gallery = own.length ? own.filter((p) => 'own' in p && !p.own.hero) : GALLERY.map(([s, c]) => sample(s, c));
  const picture = (x: RoomType) => own.find((p) => 'own' in p && p.own.type_id === x.id) ?? sample(sampleFor(x.kind, x.name, (x.kind === 'Hostel' ? hostels : flats).indexOf(x)), x.name);
  const card = (x: RoomType) => <Card key={x.id} type={x} picture={picture(x)} choose={setWanted} open={(p) => setView({ list: [p], at: 0 })} />;
  const links = ([['home', 'Home', true], ['about', 'About', true], ['hostels', 'Hostels', hostels.length], ['flats', 'Flats', flats.length], ['facilities', 'Facilities', facilities.length], ['gallery', 'Gallery', gallery.length], ['location', 'Location', true], ['contact', 'Contact', true]] as const).filter(([, , on]) => on);
  const [mark, ...rest] = short.split(' '), brand = <><span className="mark">{mark}</span>{" "}<span className="full"><b>{rest.join(" ") || short}</b>{" "}<small>{name.startsWith(short) ? name.slice(short.length).trim() : name}</small></span></>;
  const contacts = <>{call && <a href={call} dir="ltr"><Phone aria-hidden="true" />{phone}</a>}{chat && <a href={chat} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp</a>}{email && <a href={`mailto:${email}`}><Mail aria-hidden="true" />{email}</a>}</>;
  const choice = (list: RoomType[], href: string, Icon: LucideIcon, title: string, points: string[]) => { const x = list[1] ?? list[0]; return x && <a className="choice" href={href}><Picture of={picture(x)} sizes="(max-width: 800px) 100vw, 560px" alt="" /><div><Icon aria-hidden="true" /><h3>{t(title)}</h3><ul>{points.map((p) => <li key={p}>{t(p)}</li>)}</ul><b>{t('Explore')} <ArrowRight aria-hidden="true" /></b></div></a>; };
  return <>
    <a className="skip" href="#content">{t('Skip to content')}</a>
    <header className={`bar${down || menu ? ' solid' : ''}`}><a className="brand" href="#home">{brand}</a>
      <button type="button" className="menu-button" aria-expanded={menu} aria-controls="site-menu" aria-label={t(menu ? 'Close the menu' : 'Open the menu')} onClick={() => setMenu(!menu)}>{menu ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</button>
      <nav id="site-menu" className={menu ? 'open' : undefined} aria-label={t('On this page')} onClick={(e) => { if ((e.target as Element).closest('a')) setMenu(false); }}>{links.map(([to, label]) => <a key={to} href={`#${to}`}>{t(label)}</a>)}
        <button type="button" className="lang" lang={lang === 'ur' ? 'en' : 'ur'} onClick={() => setLang(lang === 'ur' ? 'en' : 'ur')}>{lang === 'ur' ? 'English' : 'اردو'}</button><a href="/portal">{t('Resident sign in')}</a><a className="book" href="#booking">{t('Book now')} <ArrowRight aria-hidden="true" /></a></nav></header>
    <main id="content" tabIndex={-1}>
      <Slider site={site} pictures={slides} />
      {facilities.length > 0 && <ul className="strip">{facilities.slice(0, 6).map((x) => { const Icon = iconFor(x.title); return <li key={x.id}><Icon aria-hidden="true" /><b dir="auto">{t(x.title)}</b></li>; })}</ul>}
      <section id="about" className="section about"><div className="about-photo"><Picture of={general[0] ?? sample('about', 'Sitting room')} sizes="(max-width: 800px) 100vw, 600px" /><div className="badge"><span>{mark}</span><b>{t('Live better')}</b><small>{t('Comfort • Security • Community')}</small></div></div>
        <div><Head eyebrow="About us" title="Designed around the way *you live.*" /><p className="lead" dir="auto">{site['site.about'] ?? t(ABOUT, { name })}</p><ul className="ticks">{CHECKS.map((x) => <li key={x}><Check aria-hidden="true" />{t(x)}</li>)}</ul>{hostels.length > 0 && <a className="more" href="#hostels">{t('See our rooms')} <ArrowRight aria-hidden="true" /></a>}</div></section>
      {hostels.length > 0 && <section id="hostels" className="section navy"><Head eyebrow="Accommodation" title="Boys *Hostels*" text="Comfortable accommodation for students and professionals, with room types designed for different lifestyles." /><ul className="cards">{hostels.map(card)}</ul></section>}
      {flats.length > 0 && <section id="flats" className="section white"><Head eyebrow="Independent living" title="Flats and *Apartments*" text="More privacy. More space. Flexible living for residents who want an independent setup." /><ul className="cards light">{flats.map(card)}</ul></section>}
      {hostels.length > 0 && flats.length > 0 && <section className="section navy middle"><Head eyebrow="Find your fit" title="Choose Your Way of *Living*" /><div className="choices">{choice(hostels, '#hostels', Users, 'Hostel Living', HOSTEL_LIVING)}{choice(flats, '#flats', Building2, 'Flat Living', FLAT_LIVING)}</div></section>}
      {facilities.length > 0 && <section id="facilities" className="section middle"><Head eyebrow="Everyday comfort" title="Everything You Need For *Living Well*" text="Practical facilities to make your everyday routine simpler and more comfortable." /><ul className="facility-grid">{facilities.map((x) => { const Icon = iconFor(x.title); return <li key={x.id}><span className="icon"><Icon aria-hidden="true" /></span><h3 dir="auto">{t(x.title)}</h3>{x.body && <p dir="auto">{t(x.body)}</p>}</li>; })}</ul></section>}
      <section className="why navy"><div className="why-photo"><Picture of={general[1] ?? sample('why', 'Sitting room and stairs')} sizes="(max-width: 800px) 100vw, 50vw" /></div><div className="why-copy"><Head eyebrow="Why choose us" title="Simple things. *Done well.*" /><ol>{WHY.map(([a, b]) => <li key={a}><h3>{t(a)}</h3><p>{t(b)}</p></li>)}</ol></div></section>
      {gallery.length > 0 && <section id="gallery" className="section white"><Head eyebrow="Visual tour" title="Spaces Worth *Coming Home To*" {...(own.length ? {} : { text: 'These are sample pictures, not photos of our rooms. Book a visit to see the real rooms.' })} /><ul className="gallery">{gallery.map((p, i) => <li key={i}><button type="button" onClick={() => setView({ list: gallery, at: i })}><Picture of={p} sizes="(max-width: 700px) 100vw, 560px" alt="" /><span className="caption" dir="auto">{'sample' in p ? t(p.caption) : p.caption}</span></button></li>)}</ul></section>}
      {site.types.length > 1 && <Explore types={site.types} card={card} />}
      <section id="booking" className="section booking"><div><Head eyebrow="Book a visit" title="Let's find the *right stay.*" /><p className="lead">{t('See the room before you decide. Choose a day and we will call you to agree on a time.')}</p><p className="direct">{contacts}</p></div><div id="visit" className="panel"><Visit types={site.types} wanted={wanted} setWanted={setWanted} /></div></section>
      {rules.length > 0 && <section id="rules" className="section white"><Head eyebrow="Living together" title="House *Rules*" /><ol className="rules">{rules.map((x) => <li key={x.id} dir="auto"><b>{t(x.title)}</b>{x.body && <p>{t(x.body)}</p>}</li>)}</ol></section>}
      {faq.length > 0 && <section id="questions" className="section white"><Head eyebrow="Questions" title="Frequently Asked *Questions*" /><div className="faq">{faq.map((x, i) => <details key={x.id}><summary><span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span><bdi>{t(x.title)}</bdi><ChevronDown aria-hidden="true" /></summary><p dir="auto">{t(x.body)}</p></details>)}</div></section>}
      <Place site={site} />
    </main>
    <footer id="contact"><div className="footer-main"><div className="brand">{brand}</div>
      <nav aria-label={t('Explore')}><h2>{t('Explore')}</h2>{links.slice(0, -1).map(([to, label]) => <a key={to} href={`#${to}`}>{t(label)}</a>)}</nav>
      <div><h2>{t('Contact')}</h2>{contacts}<a href="#location"><MapPin aria-hidden="true" />{t('Islamabad, Pakistan')}</a><a href="#booking"><ArrowRight aria-hidden="true" />{t('Book a visit')}</a></div>
      <div><h2>{t('Sign in')}</h2><a href="/portal">{t('Resident sign in')}</a><a href="/admin">{t('Staff sign in')}</a></div></div>
      <p className="end">© {today().slice(0, 4)} {name}</p></footer>
    <div className="floating"><a href="#home" aria-label={t('Back to top')} className={down ? undefined : 'away'} {...(down ? {} : { tabIndex: -1, 'aria-hidden': true })}><ArrowUp aria-hidden="true" /></a>{chat && <a className="whatsapp" href={chat} target="_blank" rel="noreferrer" aria-label={t('Chat on WhatsApp')}><MessageCircle aria-hidden="true" /></a>}
      {site['assistant.enabled'] && <AssistantButton who="visitor" label={t('Ask a question')} lang={lang} className="ask-button" />}</div>
    {view && <Viewer {...view} setAt={(at) => setView(at === null ? null : { ...view, at })} />}
  </>;
}
export function PublicSite({ site }: { site: SiteData }) { return <LangContext.Provider value={useLangState(URDU)}><Page site={site} /></LangContext.Provider>; }

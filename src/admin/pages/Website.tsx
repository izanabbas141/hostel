import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../shared/api.ts';
import { PHOTO_TYPES, tooBig } from '../photos.tsx';
import { Badge, ConfirmDialog, Field, FormDialog, money, PageHead, plural, Problem, useLoad, useNotice, type FieldSpec, type Values } from '../ui.tsx';

type Row = Values & { id: number };
interface Content { types: Row[]; items: Row[]; photos: Row[] }
const publish: FieldSpec = { name: 'published', label: 'Show on the website', type: 'check' }, sort: FieldSpec = { name: 'sort', label: 'Position in the list', type: 'number', optional: true, help: 'Lower numbers come first.' };
const TYPE_FIELDS: FieldSpec[] = [
  { name: 'name', label: 'Name' }, { name: 'kind', label: 'Kind', type: 'select', options: [['Hostel', 'Hostel room'], ['Flat', 'Flat']] }, { name: 'description', label: 'Description', type: 'textarea', optional: true },
  { name: 'features', label: 'What it has', type: 'textarea', optional: true, help: 'One on each line. Write only what every room of this type really has.' },
  { name: 'price', label: 'Price for one month', type: 'money', optional: true }, sort, { name: 'show_price', label: 'Show the price on the website', type: 'check' }, publish];
const LISTS = [
  { kind: 'facility', title: 'Facilities', add: 'Add facility', one: 'Facility', body: 'Short note', empty: 'No facilities yet.' },
  { kind: 'rule', title: 'House rules', add: 'Add rule', one: 'Rule', body: 'More detail', empty: 'No rules yet, so the website has no rules section.' },
  { kind: 'faq', title: 'Questions and answers', add: 'Add question', one: 'Question', body: 'Answer', empty: 'No questions yet, so the website has no questions section.' }] as const;
type Open = { kind: 'type' | 'item' | 'photo'; row: Row | null; list?: (typeof LISTS)[number] };

function Words({ onSaved }: { onSaved: (text: string) => void }) {
  const { data, error, reload } = useLoad<Values>('/settings'), [v, setV] = useState<Values | null>(null), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const KEYS = ['site.headline', 'site.about', 'site.map_embed', 'site.show_availability'];
  useEffect(() => { if (data) setV(Object.fromEntries(KEYS.map((k) => [k, data[k] ?? '']))); }, [data]);
  const fields: FieldSpec[] = [{ name: 'site.headline', label: 'Headline', optional: true, help: 'The large words at the top. Empty shows "Hostel rooms and flats in Islamabad".' }, { name: 'site.map_embed', label: 'Map address', optional: true, help: 'In Google Maps choose Share, then "Embed a map", and copy the address inside src="…". Empty puts back the first map.' },
    { name: 'site.about', label: 'About the hostel', type: 'textarea', optional: true, help: 'Empty hides this section.' }, { name: 'site.show_availability', label: 'Show how many beds and flats are free today', type: 'check' }];
  return <section className="panel"><h2>Words and map</h2>{error && <Problem retry={reload}>{error}</Problem>}{!v && !error && <p>Loading…</p>}
    {v && <form noValidate onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErrors({}); setProblem('');
      try { await api('/settings', 'PUT', Object.fromEntries(KEYS.filter((k) => v[k] !== (data![k] ?? '')).map((k) => [k, v[k]]))); onSaved('Website words saved.'); reload(); } catch (x) { setErrors(x instanceof ApiError ? x.fields : {}); setProblem((x as Error).message); } finally { setBusy(false); }
    }}>{problem && <Problem>{problem}</Problem>}<div className="fields">{fields.map((f) => <Field key={f.name} spec={f} value={v[f.name]} error={errors[f.name]} onChange={(x) => setV({ ...v, [f.name]: x })} />)}</div>
      <div className="actions"><button disabled={busy}>{busy ? 'Saving…' : 'Save words'}</button></div></form>}
    <p className="note">The phone, WhatsApp, email and address are on the <Link to="/settings">Settings</Link> page.</p></section>;
}

function AddWebsitePhoto({ onDone }: { onDone: () => void }) {
  const id = useId(), [caption, setCaption] = useState(''), [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  return <form className="cut" onSubmit={async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!caption.trim() || !file) return setProblem('Write what the photo shows, and choose the photo.');
    if (tooBig(file)) return setProblem(tooBig(file));
    setBusy(true); setProblem('');
    try { await api(`/website/photos?caption=${encodeURIComponent(caption)}`, 'POST', file); setCaption(''); setFile(null); form.reset(); onDone(); } catch (x) { setProblem((x as Error).message); } finally { setBusy(false); }
  }}>
    <div className="field"><label htmlFor={`${id}c`}>What the photo shows</label><input id={`${id}c`} value={caption} maxLength={160} onChange={(e) => setCaption(e.target.value)} /></div>
    <div className="field"><label htmlFor={`${id}f`}>Photo file</label><input id={`${id}f`} type="file" accept={PHOTO_TYPES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
    <button disabled={busy}>{busy ? 'Preparing…' : 'Add photo'}</button>{problem && <p role="alert" className="field-error whole">{problem}</p>}
  </form>;
}

export function Website() {
  const { data, error, reload } = useLoad<Content>('/website'), [notice, say] = useNotice(), [open, setOpen] = useState<Open | null>(null), [removing, setRemoving] = useState<{ path: string; name: string } | null>(null);
  const done = (text: string) => { say(text); reload(); }, row = open?.row;
  const line = (r: Row, kind: Open['kind'], name: string, note: ReactNode, status: ReactNode, list?: (typeof LISTS)[number]) => <li key={r.id}><span><b>{name}</b>{note && <><br /><small>{note}</small></>}</span>{status}<span className="actions">
    <button type="button" className="quiet" aria-label={`Edit ${name}`} onClick={() => setOpen({ kind, row: r, ...(list ? { list } : {}) })}>Edit</button>
    <button type="button" className="quiet bad-text" aria-label={`Delete ${name}`} onClick={() => setRemoving({ path: `/website/${kind}s/${r.id}`, name })}>Delete</button></span></li>;
  const shown = (r: Row) => <Badge>{r.published ? 'On the website' : 'Hidden'}</Badge>, hidden = data ? [...data.types, ...data.items].filter((x) => !x.published).length : 0;
  const save = (path: string, text: string) => async (v: Values) => { await api(row ? `${path}/${row.id}` : path, row ? 'PUT' : 'POST', v); done(text); };
  return <><PageHead title="Website"><a className="button quiet" href="/" target="_blank" rel="noreferrer">Open the website</a></PageHead>{notice}
    {error && <Problem retry={reload}>{error}</Problem>}{!data && !error && <p>Loading…</p>}
    {data && <>
      {hidden > 0 && <div className="message warn"><span>{plural(hidden, 'entry', 'entries')} hidden. Check that each one is true for your hostel, then show it. A section with nothing to show stays off the website.</span></div>}
      <Words onSaved={say} />
      <section className="panel"><h2>Room and flat types</h2>{data.types.length ? <ul className="lines">{data.types.map((x) => line(x, 'type', x.name, <>{x.kind === 'Flat' ? 'Flat' : 'Hostel room'}. {x.price ? `${money(x.price)} a month, ${x.show_price ? 'price shown' : 'price hidden'}` : 'No price'}. {x.rooms ? `${plural(x.rooms, 'room')} linked` : 'No rooms linked, so free places are not shown'}.</>, shown(x)))}</ul> : <p>No types yet.</p>}
        <div className="actions"><button type="button" className="quiet" onClick={() => setOpen({ kind: 'type', row: null })}>Add type</button></div><p className="note">To show free places for a type, open <Link to="/rooms">Rooms and flats</Link> and choose the type for each room.</p></section>
      {LISTS.map((l) => { const list = data.items.filter((x) => x.kind === l.kind); return <section className="panel" key={l.kind}><h2>{l.title}</h2>{list.length ? <ul className="lines">{list.map((x) => line(x, 'item', x.title, x.body, shown(x), l))}</ul> : <p>{l.empty}</p>}
        <div className="actions"><button type="button" className="quiet" onClick={() => setOpen({ kind: 'item', row: null, list: l })}>{l.add}</button></div></section>; })}
      <section className="panel"><h2>Photos</h2><AddWebsitePhoto onDone={() => done('Photo added to the website.')} />
        {data.photos.length ? <ul className="lines site-photos">{data.photos.map((p) => line(p, 'photo', p.caption, data.types.find((x) => x.id === p.type_id)?.name, <><img src={`/api/photos/${p.id}/480.webp`} alt="" loading="lazy" width={p.width} height={p.height} />{p.hero ? <Badge>Main photo</Badge> : null}</>))}</ul> : <p>No photos yet, so the website has no photos section.</p>}
        <p className="note">A new photo is on the website at once. Use your own photos only, and ask people before you show their faces. Location details inside the photo file are removed.</p></section></>}
    {open?.kind === 'type' && <FormDialog title={row ? `Edit ${row.name}` : 'Add type'} onClose={() => setOpen(null)} fields={TYPE_FIELDS} onSave={save('/website/types', 'Room type saved.')}
      initial={row ? { name: row.name, kind: row.kind, description: row.description, features: row.features, price: row.price ? String(row.price / 100) : '', sort: String(row.sort), show_price: Boolean(row.show_price), published: Boolean(row.published) } : { name: '', kind: 'Hostel', description: '', features: '', price: '', sort: '', show_price: false, published: false }} />}
    {open?.kind === 'item' && <FormDialog title={row ? 'Edit' : open.list!.add} onClose={() => setOpen(null)} onSave={(v) => save('/website/items', 'Saved.')({ ...v, kind: open.list!.kind })} fields={[{ name: 'title', label: open.list!.one }, sort, { name: 'body', label: open.list!.body, type: 'textarea', optional: true }, publish]}
      initial={row ? { title: row.title, body: row.body, sort: String(row.sort), published: Boolean(row.published) } : { title: '', body: '', sort: '', published: true }} />}
    {open?.kind === 'photo' && <FormDialog title="Edit photo" onClose={() => setOpen(null)} onSave={save('/website/photos', 'Photo saved.')} initial={{ caption: row!.caption, type_id: String(row!.type_id ?? ''), sort: String(row!.sort), hero: Boolean(row!.hero) }}
      fields={[{ name: 'caption', label: 'What the photo shows' }, { name: 'type_id', label: 'Room or flat type', type: 'select', optional: true, options: [['', 'None'], ...data!.types.map((x) => [String(x.id), x.name] as const)] }, sort, { name: 'hero', label: 'Main photo at the top of the page', type: 'check' }]} />}
    {removing && <ConfirmDialog title={`Delete ${removing.name}?`} action="Delete" danger onClose={() => setRemoving(null)} onConfirm={async () => { await api(removing.path, 'DELETE'); done('Deleted.'); }}>It leaves the website at once and cannot be brought back.</ConfirmDialog>}
  </>;
}

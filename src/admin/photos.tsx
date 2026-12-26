import { useState } from 'react';
import { api } from '../shared/api.ts';
import { useLang } from '../shared/lang.ts';

export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
/** Checked here too, because a server that refuses a large upload hangs up before it can explain why. */
export const tooBig = (file: File) => (file.size > 10_000_000 ? `This photo is ${(file.size / 1e6).toFixed(1)} MB. Choose one under 10 MB.` : '');

/** Photos that belong to one record. They open full size in a new tab. */
export const Photos = ({ items, label }: { items: { id: number }[]; label: string }) => (items.length
  ? <div className="photos">{items.map((f, i) => <a key={f.id} href={`/api/uploads/${f.id}`} target="_blank" rel="noreferrer"><img src={`/api/uploads/${f.id}`} alt={`${label}, photo ${i + 1}`} loading="lazy" /></a>)}</div> : null);

export function AddPhoto({ to, label = 'Add a photo', onDone }: { to: string; label?: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), { t } = useLang();
  return <div className="field add-photo"><label>{t(label)}<input type="file" accept={PHOTO_TYPES} disabled={busy} onChange={async (e) => {
    const input = e.target, file = input.files?.[0];
    if (!file) return;
    setProblem(tooBig(file));
    if (tooBig(file)) { input.value = ''; return; }
    setBusy(true);
    try { await api(to, 'POST', file); onDone(); } catch (x) { setProblem((x as Error).message); } finally { input.value = ''; setBusy(false); }
  }} /></label>{busy ? <small role="status">{t('Adding the photo…')}</small> : <small>{t('JPEG, PNG or WebP, up to 10 MB.')}</small>}{problem && <small role="alert" className="field-error">{t(problem)}</small>}</div>;
}

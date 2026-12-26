import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../shared/api.ts';
import { useLang } from '../shared/lang.ts';

export const money = (paisa: number) => {
  const n = Math.abs(paisa) / 100;
  return `${paisa < 0 ? '−' : ''}PKR ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' });
export const showDate = (day: string) => DATE.format(new Date(day));
export const showMonth = (month: string) => MONTH.format(new Date(month + '-01'));
export const showTime = (iso: string) => TIME.format(new Date(iso));
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const numbered = (prefix: string) => (n: number) => `${prefix}-${String(n).padStart(6, '0')}`;
export const invoiceNo = numbered('INV'), receiptNo = numbered('R'), depositNo = numbered('D'), settlementNo = numbered('S'), expenseNo = numbered('E'), complaintNo = numbered('C');
/** Asks before a half-filled page is left by a link, a reload or closing the tab. */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href]');
      if (link && !link.getAttribute('target') && !window.confirm('This form is not saved. Leave it?')) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener('beforeunload', leave); document.addEventListener('click', click, true);
    return () => { removeEventListener('beforeunload', leave); document.removeEventListener('click', click, true); };
  }, [dirty]);
}
/** Sent with every form that records money, so pressing Save twice records it once. */
export const formKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const ROLE_NAMES: Record<string, string> = { owner: 'Owner', manager: 'Manager', accountant: 'Accountant', warden: 'Warden', resident: 'Resident' };

/** Loads one address, and reloads when it changes. Keeps the last result on screen meanwhile. Null loads nothing. */
export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: true });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (path === null) { setState({ data: null, error: '', loading: false }); return; }
    const stop = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    api<T>(path, 'GET', undefined, stop.signal).then(
      (data) => setState({ data, error: '', loading: false }),
      (e: Error) => { if (!stop.signal.aborted) setState((s) => ({ ...s, error: e.message, loading: false })); });
    return () => stop.abort();
  }, [path, turn]);
  return { ...state, reload: useCallback(() => setTurn((n) => n + 1), []) };
}

const TONES: Record<string, string> = {
  'On the website': 'good', 'Main photo': 'good',
  Paid: 'good', Confirmed: 'good', Available: 'good', Active: 'good', Saved: 'good', Copied: 'good',
  'Within budget': 'good', 'Nearly used': 'warn', 'Fully used': 'warn', 'Over budget': 'bad', Approved: 'good', 'Partly paid': 'warn', Waiting: 'warn', 'Reversal asked': 'warn', Overdue: 'bad', New: 'warn', Maintenance: 'warn', Open: 'warn', Urgent: 'bad', Resolved: 'good', Low: 'warn', Enough: 'good', Visit: 'warn', Booked: 'good', 'To do': 'warn', Done: 'good', 'Nothing due': 'good', 'Reference used before': 'bad', Cancelled: '', Rejected: 'bad', 'Not set': 'warn', Unpaid: 'bad', Failed: 'bad',
};
export function Badge({ children }: { children: string }) { const { t } = useLang(); return <span className={`badge ${TONES[children] ?? ''}`}>{t(children)}</span>; }
export function Problem({ children, retry }: { children: ReactNode; retry?: () => void }) {
  const { t } = useLang();
  return <div role="alert" className="message bad"><span>{typeof children === 'string' ? t(children) : children}</span>{retry && <button type="button" className="quiet" onClick={retry}>{t('Try again')}</button>}</div>;
}
export const PageHead = ({ title, children }: { title: string; children?: ReactNode }) =>
  <header className="page-head"><h1 tabIndex={-1}>{title}</h1>{children && <div className="actions">{children}</div>}</header>;

export function Dialog({ title, dirty = false, onClose, children }: { title: string; dirty?: boolean; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), { t } = useLang();
  const [leaving, setLeaving] = useState(false);
  const close = () => (dirty ? setLeaving(true) : onClose());
  useEffect(() => {
    const d = ref.current!, back = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => { d.close(); back?.focus?.(); };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }}>
    <div className="dialog-head"><h2 id={id}>{title}</h2><button type="button" className="quiet" onClick={close}>{t('Close')}</button></div>
    {leaving && <div role="alert" className="message warn"><span>{t('Your changes are not saved.')}</span>
      <button type="button" className="quiet" onClick={() => setLeaving(false)}>{t('Keep editing')}</button>
      <button type="button" className="quiet" onClick={onClose}>{t('Discard them')}</button></div>}
    {children(close)}
  </dialog>;
}

export interface FieldSpec {
  name: string; label: string; help?: string | undefined; optional?: boolean; when?: (values: Values) => boolean;
  type?: 'text' | 'email' | 'date' | 'month' | 'money' | 'number' | 'password' | 'textarea' | 'select' | 'check' | 'lookup' | 'remote';
  options?: readonly (readonly [string, string])[];
  /** For text: names already used, offered while typing. */
  suggestions?: string[] | undefined;
  /** For lookup: which list to search, and how to show a row. */
  /** For remote: choices that depend on the other answers. */
  path?: (values: Values) => string | null; pick?: (data: any, values: Values) => (readonly [string, string])[]; empty?: string;
  source?: string; show?: (row: any) => string; current?: string | undefined; autoComplete?: string;
}
export type Values = Record<string, any>;

function Lookup({ spec, value, onChange, props }: { spec: FieldSpec; value: any; onChange: (v: any) => void; props: object }) {
  const [q, setQ] = useState(''), [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t); }, [q]);
  const { data, error } = useLoad<{ items: any[]; total: number }>(`${spec.source}?pageSize=50&q=${encodeURIComponent(term)}`);
  const items = data?.items ?? [], missing = value !== '' && !items.some((x) => String(x.id) === String(value));
  const chosen = useLoad<any>(missing && data && !q && !spec.current ? `${spec.source}/${value}` : null);
  return <div className="lookup">
    {((data?.total ?? 0) > 50 || q) && <input type="search" aria-label={`Search ${spec.label.toLowerCase()}`} placeholder="Type to search" value={q} onChange={(e) => setQ(e.target.value)} />}
    <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose…</option>
      {missing && <option value={value}>{spec.current ?? chosen.data?.name ?? 'Loading…'}</option>}
      {items.map((x) => <option key={x.id} value={x.id}>{spec.show!(x)}</option>)}
    </select>
    {error && <small className="field-error">{error}</small>}
    {data && !items.length && <small>{q ? 'No matches.' : 'Nothing to choose from yet. Add one first.'}</small>}
  </div>;
}

function Remote({ spec, value, values, onChange, props }: { spec: FieldSpec; value: any; values: Values; onChange: (v: any) => void; props: object }) {
  const { data, error, loading } = useLoad<unknown>(spec.path!(values)), options = data ? spec.pick!(data, values) : [];
  // A choice that no longer fits, such as a bed in another room, is cleared.
  useEffect(() => { if (data && !loading && value && !options.some(([v]) => v === String(value))) onChange(''); }, [data, loading]);
  return <><select {...props} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{spec.empty ?? 'Choose…'}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{error && <small className="field-error">{error}</small>}</>;
}

export function Field({ spec, value, values = {}, error, onChange }: { spec: FieldSpec; value: any; values?: Values; error?: string | undefined; onChange: (v: any) => void }) {
  const id = useId(), { type = 'text' } = spec, { t } = useLang();
  const described = [error && `${id}-e`, spec.help && `${id}-h`].filter(Boolean).join(' ') || undefined;
  const props = { id, required: !spec.optional, 'aria-invalid': Boolean(error) || undefined, 'aria-describedby': described };
  const notes = <>{spec.help && <small id={`${id}-h`}>{t(spec.help)}</small>}{error && <small id={`${id}-e`} className="field-error">{t(error)}</small>}</>;
  if (type === 'check') return <div className="field check"><input {...props} required={false} type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} /><label htmlFor={id}>{t(spec.label)}</label>{notes}</div>;
  const change = (e: { target: { value: string } }) => onChange(e.target.value);
  return <div className={`field${type === 'textarea' ? ' wide' : ''}`}>
    <label htmlFor={id}>{t(spec.label)}{spec.optional && <span> ({t('optional')})</span>}</label>
    {type === 'textarea' ? <textarea {...props} rows={3} value={value} onChange={change} />
      : type === 'select' ? <select {...props} value={value} onChange={change}>{value === '' && !spec.options!.some(([v]) => v === '') && <option value="">{t('Choose…')}</option>}{spec.options!.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select>
        : type === 'lookup' ? <Lookup spec={spec} value={value} onChange={onChange} props={props} />
          : type === 'remote' ? <Remote spec={spec} value={value} values={values} onChange={onChange} props={props} />
          : type === 'money' ? <div className="money-input"><span aria-hidden="true">PKR</span><input {...props} inputMode="decimal" autoComplete="off" value={value} onChange={change} /></div>
            : <input {...props} type={type === 'number' ? 'text' : type} inputMode={type === 'number' ? 'numeric' : undefined} autoComplete={spec.autoComplete ?? 'off'} list={spec.suggestions && `${id}-l`} value={value} onChange={change} />}
    {spec.suggestions && <datalist id={`${id}-l`}>{spec.suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
    {notes}
  </div>;
}

/** One form in a dialog. The server's messages appear beside the fields they belong to. */
export function FormDialog({ title, fields, initial, submit = 'Save', note, onSave, onClose }: {
  title: string; fields: FieldSpec[]; initial: Values; submit?: string; note?: ReactNode; onSave: (values: Values) => Promise<unknown>; onClose: () => void;
}) {
  const [values, setValues] = useState(initial), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const { t } = useLang(), dirty = !busy && JSON.stringify(values) !== JSON.stringify(initial), shown = fields.filter((f) => !f.when || f.when(values));
  return <Dialog title={title} dirty={dirty} onClose={onClose}>{(close) =>
    <form noValidate onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      const form = e.currentTarget, missing = Object.fromEntries(shown.filter((f) => !f.optional && f.type !== 'check' && String(values[f.name] ?? '').trim() === '').map((f) => [f.name, 'This is required.']));
      const focusFirst = () => setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid]')?.focus());
      setErrors(missing); setProblem('');
      if (Object.keys(missing).length) return focusFirst();
      setBusy(true);
      try { await onSave(values); onClose(); } catch (x) {
        setBusy(false);
        const fieldErrors = x instanceof ApiError ? x.fields : {};
        setErrors(fieldErrors);
        if (!Object.keys(fieldErrors).some((k) => shown.some((f) => f.name === k))) setProblem((x as Error).message);
        focusFirst();
      }
    }}>
      {problem && <Problem>{problem}</Problem>}
      <div className="fields">{shown.map((f) => <Field key={f.name} spec={f} value={values[f.name] ?? ''} values={values} error={errors[f.name]} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} />)}</div>
      {note && <div className="note">{note}</div>}
      <div className="actions end"><button type="button" className="quiet" onClick={close}>{t('Cancel')}</button><button disabled={busy}>{busy ? t('Saving…') : t(submit)}</button></div>
    </form>}
  </Dialog>;
}

export function ConfirmDialog({ title, children, action, danger = false, onConfirm, onClose }: { title: string; children: ReactNode; action: string; danger?: boolean; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  return <Dialog title={title} onClose={onClose}>{(close) => <>
    {problem && <Problem>{problem}</Problem>}
    <p>{children}</p>
    <div className="actions end"><button type="button" className="quiet" onClick={close}>Cancel</button>
      <button type="button" className={danger ? 'danger' : ''} disabled={busy} onClick={async () => {
        setBusy(true); setProblem('');
        try { await onConfirm(); onClose(); } catch (e) { setProblem((e as Error).message); setBusy(false); }
      }}>{busy ? 'Working…' : action}</button></div></>}
  </Dialog>;
}

export function useNotice() {
  const [notice, setNotice] = useState('');
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(t); }, [notice]);
  return [<div role="status" className="notice-area" key="notice">{notice && <div className="message good">{notice}</div>}</div>, setNotice] as const;
}

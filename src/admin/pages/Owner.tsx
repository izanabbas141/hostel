import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { DataTable, type Column } from '../DataTable.tsx';
import { Badge, ConfirmDialog, Field, FormDialog, PageHead, Problem, ROLE_NAMES, showTime, useLoad, useNotice, type FieldSpec, type Values } from '../ui.tsx';

type Row = Values & { id: number };
const STAFF = ['owner', 'manager', 'accountant', 'warden'].map((r) => [r, ROLE_NAMES[r]!] as const);
const ROLE_HELP = 'Managers run rooms, residents and bookings. Accountants handle invoices and payments. Wardens handle complaints, the daily register, the mess, notices and inquiries, and can view records and dues. Owners can do everything.';

export function People() {
  const { user } = useSession(), [open, setOpen] = useState<{ kind: 'add' | 'edit' | 'password' | 'phone'; row?: Row } | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  const close = () => setOpen(null), done = (text: string) => { say(text); setTurn((n) => n + 1); }, row = open?.row;
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'username', header: 'User', sort: 'username', cell: (u) => <><strong>{u.display_name || u.username}</strong>{u.display_name && <><br />{u.username}</>}</> },
    { id: 'role', header: 'Role', sort: 'role', cell: (u) => (u.student_id ? <Link to={`/residents/${u.student_id}`}>Resident</Link> : ROLE_NAMES[u.role]) },
    { id: 'status', header: 'Status', cell: (u) => <Badge>{u.active ? 'Active' : 'Turned off'}</Badge> },
    { id: 'authenticator', header: 'Authenticator', cell: (u) => (u.has_authenticator ? 'Set up' : ['owner', 'accountant'].includes(u.role) ? 'Asked at next sign-in' : 'Not used') },
    { id: 'actions', header: 'Actions', cell: (u) => <div className="actions"><button type="button" className="quiet" aria-label={`Edit ${u.username}`} onClick={() => setOpen({ kind: 'edit', row: u })}>Edit</button>
      {u.id !== user.id && <><button type="button" className="quiet" aria-label={`Reset password for ${u.username}`} onClick={() => setOpen({ kind: 'password', row: u })}>Reset password</button>
        {Boolean(u.has_authenticator) && <button type="button" className="quiet" aria-label={`Reset authenticator for ${u.username}`} onClick={() => setOpen({ kind: 'phone', row: u })}>Lost phone</button>}</>}</div> },
  ], [user.id]);
  const role: FieldSpec = { name: 'role', label: 'Role', type: 'select', options: STAFF, help: ROLE_HELP };
  const password: FieldSpec = { name: 'password', label: 'Temporary password', help: 'At least 12 characters. They must replace it when they sign in.' };
  return <>
    <PageHead title="Users"><button type="button" onClick={() => setOpen({ kind: 'add' })}>Add user</button></PageHead><p className="page-note">To give a resident a portal account, open the resident's page.</p>{notice}
    <DataTable<Row> endpoint="/users" name="Users" columns={columns} searchLabel="Search by name" empty="No users." refresh={turn} />
    {open?.kind === 'add' && <FormDialog title="Add user" submit="Add user" onClose={close} initial={{ username: '', display_name: '', role: '', password: '' }}
      fields={[{ name: 'username', label: 'Username' }, { name: 'display_name', label: 'Full name', optional: true }, role, password]} onSave={async (v) => { await api('/users', 'POST', v); done('User added.'); }} />}
    {open?.kind === 'edit' && <FormDialog title={`Edit ${row!.username}`} onClose={close} initial={{ display_name: row!.display_name, role: row!.role, active: Boolean(row!.active) }}
      fields={[{ name: 'display_name', label: 'Full name', optional: true }, ...(row!.id === user.id || row!.role === 'resident' ? [] : [role]), ...(row!.id === user.id ? [] : [{ name: 'active', label: 'Can sign in', type: 'check' } as FieldSpec])]}
      note="Changing a role or turning off an account signs that person out." onSave={async (v) => { await api(`/users/${row!.id}`, 'PUT', v); done('Changes saved.'); }} />}
    {open?.kind === 'password' && <FormDialog title={`Reset password for ${row!.username}`} submit="Reset password" onClose={close} initial={{ password: '' }} fields={[password]} note="This signs them out everywhere."
      onSave={async (v) => { await api(`/users/${row!.id}/password`, 'POST', v); done('Password reset.'); }} />}
    {open?.kind === 'phone' && <ConfirmDialog title={`Remove the authenticator for ${row!.username}?`} action="Remove authenticator" onClose={close}
      onConfirm={async () => { await api(`/users/${row!.id}/authenticator-reset`, 'POST'); done('Authenticator removed.'); }}>First make sure the request really comes from them. They will be signed out, and their password alone will work until a new phone is set up.</ConfirmDialog>}
  </>;
}

const GROUPS: { title: string; fields: FieldSpec[] }[] = [
  { title: 'Name', fields: [
    { name: 'brand.name', label: 'Official name', help: 'Used in page titles, the header and the footer.' }, { name: 'brand.short_name', label: 'Short name', help: 'Used where space is tight.' }] },
  { title: 'Contact details on the website', fields: [
    { name: 'contact.phone', label: 'Phone', optional: true }, { name: 'contact.whatsapp', label: 'WhatsApp number', optional: true, help: 'Digits only with the country code, such as 923000000000.' },
    { name: 'contact.email', label: 'Email', type: 'email', optional: true }, { name: 'contact.address', label: 'Address', optional: true }, { name: 'contact.maps_url', label: 'Google Maps link', optional: true }] },
  { title: 'Fees', fields: [
    { name: 'fees.due_day', label: 'Usual due day of the month', type: 'number', optional: true, help: 'From 1 to 28.' }, { name: 'fees.grace_days', label: 'Grace days after the due date', type: 'number', optional: true },
    { name: 'fees.late_fee', label: 'Late fee', type: 'money', optional: true, help: 'A fixed amount, added once to an overdue invoice when staff choose to.' },
    { name: 'fees.rounding', label: 'Round worked-out amounts to', type: 'select', optional: true, options: [['', 'Not set'], ...['1', '5', '10', '50', '100'].map((n) => [n, `Nearest PKR ${n}`] as const)], help: 'For part months and meter readings.' },
    { name: 'fees.how_to_pay', label: 'How residents can pay', type: 'textarea', optional: true, help: 'Shown in the resident portal. Give the account name and number.' },
    { name: 'print.thermal_mm', label: 'Thermal receipt paper', type: 'select', options: [['80', '80 mm wide'], ['58', '58 mm wide']] }] },
  { title: 'Expenses', fields: [{ name: 'expenses.manager_limit', label: 'Largest bill a manager may approve', type: 'money', optional: true, help: 'Managers never approve their own bills, salaries or reversals.' }] },
  { title: 'Mess and residents', fields: [
    { name: 'mess.cutoff', label: 'Last time to change a meal', optional: true, help: 'A time on the day before, such as 20:00.' }, { name: 'residents.keep_documents_months', label: 'Months to keep documents after check-out', type: 'number', optional: true, help: 'After this, CNIC numbers and document photos are deleted automatically.' }] },
  { title: 'Assistant', fields: [
    { name: 'assistant.enabled', label: 'Assistant on the website, portal and dashboard', type: 'select', options: [['true', 'On'], ['false', 'Off']] }, { name: 'assistant.keep_days', label: 'Days to keep chats', type: 'number', help: 'Older chats are deleted every day.' },
    { name: 'assistant.wording', label: 'Friendlier wording by a second model', type: 'select', options: [['false', 'Off'], ['true', 'On']], help: 'Needs a language model running on this computer. The README explains it. Everything works with this off.' }] },
  { title: 'Security and backups', fields: [
    { name: 'security.idle_minutes', label: 'Sign out after this many idle minutes', type: 'number' }, { name: 'backup.keep_days', label: 'Days to keep daily backups', type: 'number' }] },
];
const NUMBERS = ['assistant.keep_days', 'security.idle_minutes', 'backup.keep_days', 'fees.due_day', 'fees.grace_days', 'fees.rounding', 'print.thermal_mm', 'residents.keep_documents_months'];
const PAISA = ['fees.late_fee', 'expenses.manager_limit'];
const UNSET: Record<string, string> = {
  'fees.due_day': 'Not set, so staff choose the due date each time.', 'fees.grace_days': 'Not set, so an unpaid invoice is overdue the day after its due date.',
  'expenses.manager_limit': 'Not set, so every bill waits for the owner.', 'fees.late_fee': 'Not set, so late fees cannot be added.', 'fees.rounding': 'Not set, so amounts are exact to the paisa.', 'fees.how_to_pay': 'Not set, so the portal tells residents to ask the office.',
  'mess.cutoff': 'Not set, so residents cannot change meals in the portal.', 'residents.keep_documents_months': 'Not set, so documents are kept until somebody deletes them.',
};
const toServer = (k: string, v: string) => (!v.trim() ? '' : k === 'assistant.enabled' || k === 'assistant.wording' ? v === 'true' : PAISA.includes(k) && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : NUMBERS.includes(k) && Number.isFinite(Number(v)) ? Number(v) : v);

export function Settings() {
  const { data, error, reload } = useLoad<Values>('/settings'), [values, setValues] = useState<Values | null>(null), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [notice, say] = useNotice();
  const start = useMemo(() => data && Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === null ? '' : PAISA.includes(k) ? String(v / 100) : String(v)])), [data]);
  useEffect(() => { if (start) setValues(start); }, [start]);
  const dirty = Boolean(values && start && JSON.stringify(values) !== JSON.stringify(start));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
  return <>
    <PageHead title="Settings" />{notice}
    {error && <Problem retry={reload}>{error}</Problem>}{!values && !error && <p>Loading…</p>}
    {values && start && <form noValidate onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErrors({}); setProblem('');
      const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== start[k]).map(([k, v]) => [k, toServer(k, v)]));
      try { await api('/settings', 'PUT', changed); say('Settings saved.'); reload(); } catch (x) { setErrors(x instanceof ApiError ? x.fields : {}); setProblem((x as Error).message); } finally { setBusy(false); }
    }}>
      {problem && <Problem>{problem}</Problem>}
      {GROUPS.map((g) => <section className="panel" key={g.title}><h2>{g.title}</h2><div className="fields">{g.fields.map((f) =>
        <Field key={f.name} spec={start[f.name] === '' ? { ...f, help: `${UNSET[f.name] ?? 'Not set, so the website does not show it.'} ${f.help ?? ''}`.trim() } : f} value={values[f.name]} error={errors[f.name]} onChange={(v) => setValues({ ...values, [f.name]: v })} />)}</div></section>)}
      <div className="actions sticky"><button disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save settings'}</button>{dirty && <span>You have unsaved changes.</span>}</div>
    </form>}
  </>;
}

const ACTIONS: Record<string, string> = {
  view: 'Opened', move: 'Moved', cancel: 'Cancelled', request: 'Asked the owner', approve: 'Approved', reject: 'Rejected', create: 'Added', update: 'Changed', delete: 'Deleted', sign_in: 'Signed in', sign_out: 'Signed out', sign_in_failed: 'Failed sign-in', password_changed: 'Changed own password', password_reset: 'Password reset',
  authenticator_added: 'Set up authenticator', authenticator_removed: 'Removed authenticator', authenticator_reset: 'Authenticator reset', recovery_code_used: 'Used a recovery code', recovery_codes_replaced: 'New recovery codes',
};
function Changes({ row }: { row: Row }) {
  const before = row.before ?? {}, after = row.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => k !== 'id' && (!row.before || !row.after || before[k] !== after[k]));
  if (!keys.length) return <>None</>;
  const show = (k: string, v: any) => (v === null || v === undefined || v === '' ? 'empty' : typeof v === 'number' && (['rent', 'amount', 'paid', 'total', 'deposit', 'credit', 'due', 'dues', 'deductions', 'refund', 'still_due', 'opening', 'expected', 'counted', 'difference', 'salary', 'price', 'spending', 'billedNet', 'receivedNet', 'accountsChange'].includes(k) || (k === 'value' && PAISA.includes(row.entity_id))) ? `PKR ${v / 100}` : String(v));
  return <ul className="changes">{keys.map((k) => <li key={k}>{k.replaceAll('_', ' ')}: {row.before && row.after ? <>{show(k, before[k])} <span aria-label="changed to">→</span> {show(k, after[k])}</> : show(k, (row.after ? after : before)[k])}</li>)}</ul>;
}
export function Activity() {
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'at', header: 'When', sort: 'at', cell: (a) => showTime(a.at) }, { id: 'who', header: 'Who', cell: (a) => <><strong>{a.username}</strong><br />{ROLE_NAMES[a.role] ?? a.role}</> },
    { id: 'what', header: 'What', cell: (a) => `${ACTIONS[a.action] ?? a.action}${['create', 'update', 'delete', 'request', 'approve', 'reject', 'view', 'move', 'cancel'].includes(a.action) || a.action.endsWith('_reset') ? `: ${a.entity.replaceAll('_', ' ')} ${a.entity_id ?? ''}` : ''}` },
    { id: 'changes', header: 'Details', cell: (a) => <Changes row={a} /> },
  ], []);
  return <><PageHead title="Audit log" /><p className="page-note">Every change and sign-in. Nobody can edit or delete these entries.</p>
    <DataTable<Row> endpoint="/audit" name="Audit log" columns={columns} searchLabel="Search the audit log" empty="Nothing recorded yet."
      filters={[{ name: 'entity', label: 'About', options: ['unit', 'resident', 'booking', 'plan item', 'invoice', 'payment', 'deposit', 'check out', 'expense', 'expense payment', 'recurring bill', 'budget', 'staff', 'salary payment', 'staff advance', 'complaint', 'attendance', 'leave', 'menu', 'notice', 'payment proof', 'document photo', 'identity number', 'transfer', 'cash count', 'month close', 'inquiry', 'website', 'website photo', 'user', 'setting', 'backup'].map((e) => [e === 'check out' ? 'check_out' : e, e[0]!.toUpperCase() + e.slice(1)] as const) }]} /></>;
}

export function Backups() {
  const { data } = useLoad<{ folder: string; offsiteFolder: string | null }>('/backups?pageSize=1'), [turn, setTurn] = useState(0), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [notice, say] = useNotice();
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'at', header: 'When', sort: 'at', cell: (b) => showTime(b.at) }, { id: 'reason', header: 'Made', cell: (b) => (b.reason === 'daily' ? 'Automatically' : b.reason === 'manual' ? 'By hand' : 'Before an upgrade') },
    { id: 'ok', header: 'Result', cell: (b) => <Badge>{b.ok ? 'Saved' : 'Failed'}</Badge> },
    { id: 'offsite', header: 'Second copy', cell: (b) => <><Badge>{({ copied: 'Copied', failed: 'Failed', 'not set': 'Not set' } as Record<string, string>)[b.offsite]!}</Badge>{b.error && <><br />{b.error}</>}</> },
    { id: 'file', header: 'File', cell: (b) => <span className="file">{b.file ?? 'None'}{b.bytes ? `, ${Math.max(1, Math.round(b.bytes / 1024))} KB` : ''}</span> },
  ], []);
  return <>
    <PageHead title="Backups"><button type="button" disabled={busy} onClick={async () => {
      setBusy(true); setProblem('');
      try { const r = await api<{ offsite: string; error: string | null }>('/backups', 'POST'); say('Backup saved and checked.'); if (r.offsite === 'failed') setProblem(`The second copy failed. ${r.error}`); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); setTurn((n) => n + 1); }
    }}>{busy ? 'Backing up…' : 'Back up now'}</button></PageHead>
    {notice}{problem && <Problem>{problem}</Problem>}
    {data && <section className="panel"><h2>Where backups are kept</h2><dl><dt>This computer</dt><dd className="file">{data.folder}</dd><dt>Second copy</dt><dd>{data.offsiteFolder ? <span className="file">{data.offsiteFolder}</span>
      : 'Not set. Put a USB drive or synced folder in BACKUP_OFFSITE_DIR in the .env file, then restart the server.'}</dd></dl>
      <p className="note">A backup is made every day the server runs. Backups are encrypted: keep a copy of the APP_KEY line from the .env file away from this computer, because they cannot be opened without it.</p></section>}
    <DataTable<Row> endpoint="/backups" name="Backups" columns={columns} empty="No backups yet." refresh={turn} />
  </>;
}

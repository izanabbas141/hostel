/** A resident's personal record, documents, portal account and guided check-out. */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { AddPhoto } from '../photos.tsx';
import { Badge, ConfirmDialog, Field, FormDialog, money, PageHead, Problem, showDate, today, useLoad, useNotice, type FieldSpec, type Values } from '../ui.tsx';
import type { Row } from './Billing.tsx';

const FIELDS: FieldSpec[] = [
  { name: 'guardian_name', label: 'Guardian', optional: true }, { name: 'guardian_relation', label: 'Relation to the resident', optional: true }, { name: 'guardian_phone', label: 'Guardian phone', optional: true },
  { name: 'emergency_name', label: 'Emergency contact', optional: true }, { name: 'emergency_phone', label: 'Emergency phone', optional: true }, { name: 'institution', label: 'College, university or workplace', optional: true },
  { name: 'agreement_start', label: 'Agreement starts', type: 'date', optional: true }, { name: 'agreement_end', label: 'Agreement ends', type: 'date', optional: true }, { name: 'home_address', label: 'Home address', type: 'textarea', optional: true }];
const LABELS = ['CNIC front', 'CNIC back', 'Photo', 'Student card', 'Agreement', 'Other'];

export function Details({ r, reload }: { r: Row; reload: () => void }) {
  const { can } = useSession(), [open, setOpen] = useState<'edit' | 'cnic' | 'account' | null>(null), [cnic, setCnic] = useState(''), [label, setLabel] = useState(LABELS[0]!), [removing, setRemoving] = useState<Row | null>(null), [notice, say] = useNotice(), [problem, setProblem] = useState('');
  const close = () => setOpen(null), done = (t: string) => { say(t); reload(); }, papers = can('documents.manage'), rows: [string, string | null][] = [
    ['Guardian', [r.guardian_name, r.guardian_relation, r.guardian_phone].filter(Boolean).join(', ')], ['Emergency contact', [r.emergency_name, r.emergency_phone].filter(Boolean).join(', ')], ['College or workplace', r.institution], ['Home address', r.home_address],
    ['Agreement', r.agreement_start || r.agreement_end ? `${r.agreement_start ? showDate(r.agreement_start) : 'Not set'} to ${r.agreement_end ? showDate(r.agreement_end) : 'not set'}` : '']];
  return <>{notice}{problem && <Problem>{problem}</Problem>}
    <section className="panel"><h2>Personal details</h2><dl>{rows.map(([k, v]) => <div key={k} className="pair"><dt>{k}</dt><dd>{v || 'Not given'}</dd></div>)}
      <div className="pair"><dt>CNIC</dt><dd>{r.cnic_last4 ? <>{cnic || `Ends in ${r.cnic_last4}`} {papers && !cnic && <button type="button" className="link inline" onClick={async () => { setProblem(''); try { setCnic((await api<{ cnic: string }>(`/students/${r.id}/cnic-view`, 'POST')).cnic); } catch (e) { setProblem((e as Error).message); } }}>Show full number</button>}</> : 'Not given'}{cnic && <><br /><small>This view was written to the audit log.</small></>}</dd></div></dl>
      {can('students.write') && <div className="actions"><button type="button" className="quiet" onClick={() => setOpen('edit')}>Edit details</button>{papers && <button type="button" className="quiet" onClick={() => setOpen('cnic')}>{r.cnic_last4 ? 'Change CNIC' : 'Add CNIC'}</button>}</div>}</section>
    {papers && <section className="panel"><h2>Documents</h2><p className="note">Stored encrypted. Opening one is written to the audit log.</p>
      {r.documents.length > 0 && <ul className="lines">{r.documents.map((d: Row) => <li key={d.id}><span><strong>{d.label}</strong> <small>added {showDate(d.added_at.slice(0, 10))} by {d.added_name}</small></span><span className="actions"><a className="button quiet" href={`/api/uploads/${d.id}`} target="_blank" rel="noreferrer" aria-label={`Open ${d.label}`}>Open</a><button type="button" className="quiet bad-text" aria-label={`Delete ${d.label}`} onClick={() => setRemoving(d)}>Delete</button></span></li>)}</ul>}
      <div className="fields spaced"><Field spec={{ name: 'label', label: 'Kind of document', type: 'select', options: LABELS.map((l) => [l, l] as const) }} value={label} onChange={setLabel} /><AddPhoto to={`/students/${r.id}/documents?label=${encodeURIComponent(label)}`} label="Add this document" onDone={() => done('Document saved.')} /></div></section>}
    {can('users.manage') && <section className="panel"><h2>Resident portal</h2>{r.portal ? <p>{r.name} signs in as <strong>{r.portal}</strong>. Reset the password or turn the account off on the <Link to={`/users?q=${encodeURIComponent(r.portal)}`}>Users</Link> page.</p>
      : <><p>{r.name} cannot sign in yet. In the portal a resident sees their own dues, receipts, menu and notices, and sends complaints and payment proofs.</p><div className="actions"><button type="button" className="quiet" onClick={() => setOpen('account')}>Create portal account</button></div></>}</section>}
    {open === 'edit' && <FormDialog title={`Details of ${r.name}`} fields={FIELDS} initial={Object.fromEntries(FIELDS.map((f) => [f.name, r[f.name] ?? '']))} onClose={close} onSave={async (v) => { await api(`/students/${r.id}/profile`, 'PUT', v); done('Details saved.'); }} />}
    {open === 'cnic' && <FormDialog title={`CNIC of ${r.name}`} fields={[{ name: 'cnic', label: 'CNIC number', optional: true, help: '13 digits. Leave it empty to delete the saved number.' }]} initial={{ cnic: '' }} onClose={close} note="The number is stored encrypted. Other staff see only the last four digits." onSave={async (v) => { await api(`/students/${r.id}/cnic`, 'PUT', v); setCnic(''); done(v.cnic ? 'CNIC saved.' : 'CNIC deleted.'); }} />}
    {open === 'account' && <FormDialog title={`Portal account for ${r.name}`} submit="Create account" initial={{ username: '', password: '' }} onClose={close} fields={[{ name: 'username', label: 'Username' }, { name: 'password', label: 'Temporary password', help: 'At least 12 characters. They must replace it when they sign in.' }]}
      note={`They sign in at ${location.origin}/portal`} onSave={async (v) => { await api('/users', 'POST', { ...v, display_name: r.name, role: 'resident', student_id: r.id }); done('Portal account created.'); }} />}
    {removing && <ConfirmDialog title={`Delete ${removing.label}?`} action="Delete" danger onClose={() => setRemoving(null)} onConfirm={async () => { await api(`/uploads/${removing.id}`, 'DELETE'); done('Document deleted.'); }}>The photo is deleted from this computer. Backups made earlier still contain it until they are removed.</ConfirmDialog>}</>;
}

/** Three steps in order: the last day, the last fees, the deposit. */
export function CheckOut() {
  const { id } = useParams(), { can } = useSession(), { data: r, error, reload } = useLoad<Row>(`/students/${id}`), account = useLoad<Values>(can('fees.read') ? `/students/${id}/account` : null), [open, setOpen] = useState(false), [notice, say] = useNotice();
  if (error) return <Problem retry={reload}>{error}</Problem>;
  if (!r) return <p>Loading…</p>;
  const stays = r.bookings as Row[], current = stays.filter((b) => b.status === 'Confirmed').sort((a, b) => b.end.localeCompare(a.end))[0], last = stays.find((b) => b.status === 'Completed'), a = account.data, owner = can('approvals.decide');
  const step = (n: number, title: string, state: string, body: React.ReactNode) => <li className="panel"><h2>{n}. {title} <Badge>{state}</Badge></h2>{body}</li>;
  return <><PageHead title={`Check-out for ${r.name}`} />{notice}<ol className="checkout">
    {step(1, 'Set the last day', current ? `Leaves ${showDate(current.end)}` : last ? 'Done' : 'No booking', <>{current ? <p>In {current.unit_name}{current.bed && `, bed ${current.bed}`}. The bed is booked until {showDate(current.end)}.</p> : <p>{last ? `Left ${last.unit_name} on ${showDate(last.end)}.` : 'This resident has no room.'}</p>}
      {current && (can('bookings.write') ? <div className="actions"><button type="button" className="quiet" onClick={() => setOpen(true)}>Set the last day</button></div> : <p className="note">A manager or the owner sets the last day.</p>)}</>)}
    {step(2, 'Settle the fees', !a ? 'Accounts staff' : a.due ? 'To do' : 'Nothing due', !a ? <p>The accountant, manager or owner finishes this step.</p> : <><p>{a.due ? `${money(a.due)} is unpaid.` : 'Nothing is unpaid.'} {a.credit > 0 && `${money(a.credit)} is in credit.`}</p>
      <p className="note">Make sure the last month and any meter readings are invoiced before the deposit is settled. If an invoice covers days after the last day, ask the owner for a discount on it.</p>
      <div className="actions"><Link className="button quiet" to={`/invoices/new?month=${(last?.end ?? today()).slice(0, 7)}`}>Create invoices</Link>{a.due > 0 && <Link className="button quiet" to={`/payments/new?resident=${id}`}>Record payment</Link>}</div></>)}
    {step(3, 'Return the deposit', !a ? 'Accounts staff' : a.checkout ? 'Waiting' : a.deposit > 0 || a.credit > 0 ? 'To do' : a.settlements.length ? 'Done' : 'Nothing held', !a ? <p>The accountant or manager prepares it. The owner approves it.</p> : a.checkout ? <p>Prepared by {a.checkout.prepared_name}. {owner ? <Link to="/approvals?status=Pending">Review it</Link> : 'The owner must approve it before any money is returned.'}</p>
      : a.deposit > 0 || a.credit > 0 ? <><p>{money(a.deposit)} deposit is held.</p><div className="actions"><Link className={current ? 'button quiet' : 'button'} to={`/residents/${id}/settle`}>{owner ? 'Settle the deposit' : 'Prepare the settlement'}</Link></div></>
        : a.settlements.length ? <p><Link to={`/print/settlement/${a.settlements[0].id}`}>Open the settlement</Link></p> : <p>No deposit or credit is held.</p>)}
  </ol><p><Link to={`/residents/${id}`}>Back to {r.name}</Link></p>
    {open && current && <FormDialog title="Set the last day" submit="Save last day" onClose={() => setOpen(false)} initial={{ date: current.end < today() ? current.end : today() }} fields={[{ name: 'date', label: 'Check-out day', type: 'date', help: 'The bed is free again on this day.' }]} onSave={async (v) => { await api(`/bookings/${current.id}/end`, 'POST', v); say('Last day saved.'); reload(); }} />}</>;
}

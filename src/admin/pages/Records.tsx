import { useMemo, useState } from 'react';
import { api } from '../../shared/api.ts';
import { useSession } from '../AdminApp.tsx';
import { DataTable, type Column, type Filter } from '../DataTable.tsx';
import { Badge, ConfirmDialog, FormDialog, money, PageHead, Problem, showDate, showMonth, showTime, useNotice, type FieldSpec, type Values } from '../ui.tsx';

const rupees = (paisa: number) => String(paisa / 100);
type Row = Values & { id: number };

/** The shared shape of a records page: a list, a form to add or edit, and an optional delete. */
function RecordPage(p: {
  title: string; endpoint: string; add: string; noun: string; writable: boolean; removable?: boolean; label: (r: Row) => string;
  columns: Column<Row>[]; filters?: Filter[]; search: string; empty: string; fields: (row: Row | null) => FieldSpec[]; blank: Values; edit: (r: Row) => Values; note?: string;
}) {
  const [open, setOpen] = useState<{ row: Row | null } | null>(null), [removing, setRemoving] = useState<Row | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  const columns = useMemo<Column<Row>[]>(() => [...p.columns, ...(p.writable ? [{
    id: 'actions', header: 'Actions', cell: (r: Row) => <div className="actions">
      <button type="button" className="quiet" aria-label={`Edit ${p.label(r)}`} onClick={() => setOpen({ row: r })}>Edit</button>
      {p.removable && <button type="button" className="quiet bad-text" aria-label={`Delete ${p.label(r)}`} onClick={() => setRemoving(r)}>Delete</button>}</div>,
  }] : [])], [p.writable]);
  const done = (text: string) => { say(text); setTurn((n) => n + 1); };
  return <>
    <PageHead title={p.title}>{p.writable && <button type="button" onClick={() => setOpen({ row: null })}>{p.add}</button>}</PageHead>
    {notice}
    <DataTable<Row> endpoint={p.endpoint} name={p.title} columns={columns} filters={p.filters ?? []} searchLabel={p.search} empty={p.empty} refresh={turn} />
    {open && <FormDialog title={open.row ? `Edit ${p.noun}` : p.add} fields={p.fields(open.row)} initial={open.row ? p.edit(open.row) : p.blank} note={p.note} onClose={() => setOpen(null)}
      onSave={async (v) => { await api(p.endpoint + (open.row ? `/${open.row.id}` : ''), open.row ? 'PUT' : 'POST', v); done(open.row ? 'Changes saved.' : 'Added.'); }} />}
    {removing && <ConfirmDialog title={`Delete ${p.label(removing)}?`} action="Delete" danger onClose={() => setRemoving(null)}
      onConfirm={async () => { await api(`${p.endpoint}/${removing.id}`, 'DELETE'); done('Deleted.'); }}>This cannot be undone. A record that is used by a booking or a fee cannot be deleted.</ConfirmDialog>}
  </>;
}

export function Rooms() {
  const { can } = useSession();
  return <RecordPage title="Rooms and flats" endpoint="/units" add="Add room or flat" noun="room or flat" writable={can('units.write')} removable label={(r) => r.name}
    search="Search by room name" empty="No rooms or flats yet." filters={[{ name: 'type', label: 'Type', options: [['Hostel', 'Hostel rooms'], ['Flat', 'Flats']] }]}
    columns={[
      { id: 'name', header: 'Room or flat', sort: 'name', cell: (u) => <strong>{u.name}</strong> },
      { id: 'type', header: 'Type', sort: 'type', cell: (u) => (u.type === 'Flat' ? 'Flat' : 'Hostel room') },
      { id: 'occupied', header: 'Occupied today', sort: 'occupied', cell: (u) => `${u.occupied} of ${u.capacity}` },
      { id: 'rent', header: 'Monthly rate', sort: 'rent', money: true, cell: (u) => money(u.rent) },
      { id: 'status', header: 'Status', cell: (u) => <Badge>{u.maintenance ? 'Maintenance' : u.free ? 'Available' : 'Full'}</Badge> },
    ]}
    fields={() => [
      { name: 'name', label: 'Room or flat number' }, { name: 'type', label: 'Type', type: 'select', options: [['Hostel', 'Hostel room'], ['Flat', 'Flat']] },
      { name: 'capacity', label: 'Residents it can hold', type: 'number', help: 'Use 1 for a flat rented to one tenant.' }, { name: 'rent', label: 'Monthly rate', type: 'money' },
      { name: 'maintenance', label: 'Under maintenance', type: 'check' },
    ]}
    blank={{ name: '', type: 'Hostel', capacity: '1', rent: '', maintenance: false }}
    edit={(u) => ({ name: u.name, type: u.type, capacity: String(u.capacity), rent: rupees(u.rent), maintenance: Boolean(u.maintenance) })} />;
}

export function Residents() {
  const { can } = useSession();
  return <RecordPage title="Residents" endpoint="/students" add="Add resident" noun="resident" writable={can('students.write')} removable label={(r) => r.name}
    search="Search by name, phone or email" empty="No residents yet."
    columns={[
      { id: 'name', header: 'Resident', sort: 'name', cell: (s) => <strong>{s.name}</strong> },
      { id: 'phone', header: 'Phone', cell: (s) => <a href={`tel:${s.phone.replace(/[^\d+]/g, '')}`}>{s.phone}</a> },
      { id: 'unit', header: 'Room today', cell: (s) => s.unit_name ?? 'None' },
      { id: 'email', header: 'Email', cell: (s) => s.email || 'Not given' },
      { id: 'notes', header: 'Notes', cell: (s) => s.notes || 'None' },
    ]}
    fields={() => [{ name: 'name', label: 'Full name' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email', type: 'email', optional: true }, { name: 'notes', label: 'Notes', type: 'textarea', optional: true }]}
    blank={{ name: '', phone: '', email: '', notes: '' }} edit={(s) => ({ name: s.name, phone: s.phone, email: s.email, notes: s.notes })} />;
}

const residentField = (row: Row | null): FieldSpec => ({ name: 'student_id', label: 'Resident', type: 'lookup', source: '/students', show: (s) => `${s.name}, ${s.phone}`, current: row?.student_name });
const STATUSES = ['Confirmed', 'Cancelled', 'Completed'].map((s) => [s, s] as const);

export function Bookings() {
  const { can } = useSession();
  return <RecordPage title="Bookings" endpoint="/bookings" add="Add booking" noun="booking" writable={can('bookings.write')} label={(b) => `booking for ${b.student_name}`}
    search="Search by resident or room" empty="No bookings yet." filters={[{ name: 'status', label: 'Status', options: STATUSES }]}
    columns={[
      { id: 'resident', header: 'Resident', sort: 'resident', cell: (b) => <strong>{b.student_name}</strong> }, { id: 'unit', header: 'Room or flat', sort: 'unit', cell: (b) => b.unit_name },
      { id: 'start', header: 'Check-in', sort: 'start', cell: (b) => showDate(b.start) }, { id: 'end', header: 'Check-out', sort: 'end', cell: (b) => showDate(b.end) },
      { id: 'status', header: 'Status', sort: 'status', cell: (b) => <Badge>{b.status}</Badge> },
    ]}
    fields={(row) => [residentField(row), { name: 'unit_id', label: 'Room or flat', type: 'lookup', source: '/units', show: (u) => `${u.name}, ${u.maintenance ? 'maintenance' : `${u.free} of ${u.capacity} free today`}`, current: row?.unit_name },
      { name: 'start', label: 'Check-in', type: 'date' }, { name: 'end', label: 'Check-out', type: 'date', help: 'The space is free again on this day.' }, { name: 'status', label: 'Status', type: 'select', options: STATUSES }]}
    note="Bookings are kept as history. Cancel or complete one to free its space."
    blank={{ student_id: '', unit_id: '', start: '', end: '', status: 'Confirmed' }} edit={(b) => ({ student_id: String(b.student_id), unit_id: String(b.unit_id), start: b.start, end: b.end, status: b.status })} />;
}

export function Fees() {
  const { can } = useSession();
  return <RecordPage title="Fees" endpoint="/fees" add="Add monthly fee" noun="monthly fee" writable={can('fees.write')} label={(f) => `${showMonth(f.month)} fee for ${f.student_name}`}
    search="Search by resident, month or reference" empty="No fees recorded yet." filters={[{ name: 'status', label: 'Status', options: [['Paid', 'Paid'], ['Partial', 'Partly paid'], ['Unpaid', 'Unpaid']] }]}
    columns={[
      { id: 'resident', header: 'Resident', sort: 'resident', cell: (f) => <strong>{f.student_name}</strong> }, { id: 'month', header: 'Month', sort: 'month', cell: (f) => showMonth(f.month) },
      { id: 'amount', header: 'Fee', sort: 'amount', money: true, cell: (f) => money(f.amount) }, { id: 'paid', header: 'Received', sort: 'paid', money: true, cell: (f) => money(f.paid) },
      { id: 'balance', header: 'Balance', sort: 'balance', money: true, cell: (f) => money(f.balance) },
      { id: 'status', header: 'Status', cell: (f) => <span className={`badge ${{ Paid: 'good', Partial: 'warn', Unpaid: 'bad' }[f.status as string]}`}>{f.status === 'Partial' ? 'Partly paid' : f.status}</span> },
      { id: 'reference', header: 'Reference', cell: (f) => f.reference || 'None' },
    ]}
    fields={(row) => [residentField(row), { name: 'month', label: 'Month', type: 'month' }, { name: 'amount', label: 'Total fee', type: 'money' }, { name: 'paid', label: 'Total received so far', type: 'money' }, { name: 'reference', label: 'Receipt or payment reference', optional: true }]}
    note={can('fees.reduce') ? 'Enter everything received for this month so far, not only the latest payment.' : 'Enter everything received for this month so far. Only the owner can lower a fee or a received amount.'}
    blank={{ student_id: '', month: '', amount: '', paid: '0', reference: '' }}
    edit={(f) => ({ student_id: String(f.student_id), month: f.month, amount: rupees(f.amount), paid: rupees(f.paid), reference: f.reference })} />;
}

export function Inquiries() {
  const { can } = useSession(), [turn, setTurn] = useState(0), [notice, say] = useNotice(), [problem, setProblem] = useState('');
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'created', header: 'Received', sort: 'created', cell: (i) => showTime(i.created) },
    { id: 'name', header: 'Name', cell: (i) => <><strong>{i.details.name}</strong><br />{i.details.phone}{i.details.email && <><br />{i.details.email}</>}</> },
    { id: 'request', header: 'Wants', cell: (i) => [i.details.type, i.details.room, i.details.date && `from ${i.details.date}`, i.details.duration, i.details.persons && `${i.details.persons} people`].filter(Boolean).join(', ') || 'Not given' },
    { id: 'message', header: 'Message', cell: (i) => i.details.message || 'None' },
    { id: 'status', header: 'Status', sort: 'status', cell: (i) => (can('inquiries.write') ? <select aria-label={`Status for ${i.details.name}`} value={i.status} onChange={async (e) => {
      setProblem('');
      try { await api(`/inquiries/${i.id}`, 'PUT', { status: e.target.value }); say('Status saved.'); setTurn((n) => n + 1); } catch (x) { setProblem((x as Error).message); }
    }}>{['New', 'Contacted', 'Closed'].map((s) => <option key={s}>{s}</option>)}</select> : <Badge>{i.status}</Badge>) },
  ], []);
  return <><PageHead title="Inquiries" />{notice}{problem && <Problem>{problem}</Problem>}
    <DataTable<Row> endpoint="/inquiries" name="Inquiries" columns={columns} searchLabel="Search by name, phone or message" empty="No inquiries yet. Requests from the website appear here." refresh={turn}
      filters={[{ name: 'status', label: 'Status', options: [['New', 'New'], ['Contacted', 'Contacted'], ['Closed', 'Closed']] }]} /></>;
}

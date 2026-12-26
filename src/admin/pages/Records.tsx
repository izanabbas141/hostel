import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { bedField, roomField } from './Beds.tsx';
import { DataTable, type Column, type Filter } from '../DataTable.tsx';
import { Badge, ConfirmDialog, FormDialog, money, PageHead, Problem, showDate, showTime, today, useLoad, useNotice, type FieldSpec, type Values } from '../ui.tsx';

const rupees = (paisa: number) => String(paisa / 100);
type Row = Values & { id: number };

/** The shared shape of a records page: a list, a form to add or edit, and an optional delete. */
function RecordPage(p: {
  title: string; endpoint: string; add: string; noun: string; writable: boolean; removable?: boolean; label: (r: Row) => string;
  columns: Column<Row>[]; filters?: Filter[]; search: string; empty: string; fields: (row: Row | null) => FieldSpec[]; blank: Values; edit: (r: Row) => Values; note?: string; start?: boolean; onClosed?: () => void;
}) {
  const [open, setOpen] = useState<{ row: Row | null } | null>(p.start ? { row: null } : null), [removing, setRemoving] = useState<Row | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice();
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
    {open && <FormDialog title={open.row ? `Edit ${p.noun}` : p.add} fields={p.fields(open.row)} initial={open.row ? p.edit(open.row) : p.blank} note={p.note} onClose={() => { setOpen(null); p.onClosed?.(); }}
      onSave={async (v) => { await api(p.endpoint + (open.row ? `/${open.row.id}` : ''), open.row ? 'PUT' : 'POST', v); done(open.row ? 'Changes saved.' : 'Added.'); }} />}
    {removing && <ConfirmDialog title={`Delete ${p.label(removing)}?`} action="Delete" danger onClose={() => setRemoving(null)}
      onConfirm={async () => { await api(`${p.endpoint}/${removing.id}`, 'DELETE'); done('Deleted.'); }}>This cannot be undone. A record that is used by a booking or an invoice cannot be deleted.</ConfirmDialog>}
  </>;
}

export function Rooms() {
  const { can } = useSession(), places = useLoad<{ buildings: string[]; floors: string[]; types: { id: number; name: string; kind: string }[] }>('/places');
  return <RecordPage title="Rooms and flats" endpoint="/units" add="Add room or flat" noun="room or flat" writable={can('units.write')} removable label={(r) => r.name}
    search="Search by room name" empty="No rooms or flats yet." filters={[{ name: 'type', label: 'Type', options: [['Hostel', 'Hostel rooms'], ['Flat', 'Flats']] }]}
    columns={[
      { id: 'name', header: 'Room or flat', sort: 'name', cell: (u) => <strong>{u.name}</strong> },
      { id: 'place', header: 'Building and floor', cell: (u) => [u.building, u.floor].filter(Boolean).join(', ') || 'Not set' },
      { id: 'type', header: 'Type', sort: 'type', cell: (u) => (u.type === 'Flat' ? 'Flat' : 'Hostel room') },
      { id: 'occupied', header: 'Occupied today', sort: 'occupied', cell: (u) => `${u.occupied} of ${u.capacity}` },
      { id: 'rent', header: 'Monthly rate', sort: 'rent', money: true, cell: (u) => money(u.rent) },
      { id: 'status', header: 'Status', cell: (u) => <Badge>{u.maintenance ? 'Maintenance' : u.free ? 'Available' : 'Full'}</Badge> },
    ]}
    fields={() => [
      { name: 'name', label: 'Room or flat number' }, { name: 'type', label: 'Type', type: 'select', options: [['Hostel', 'Hostel room'], ['Flat', 'Flat']] },
      { name: 'building', label: 'Building', optional: true, suggestions: places.data?.buildings }, { name: 'floor', label: 'Floor', optional: true, suggestions: places.data?.floors },
      { name: 'capacity', label: 'Number of beds', type: 'number', help: 'Use 1 for a flat rented to one tenant. Nobody is moved when you add a bed.' }, { name: 'rent', label: 'Monthly rate', type: 'money' },
      { name: 'type_id', label: 'Counts on the website as', type: 'select', optional: true, options: [['', 'No type'], ...(places.data?.types ?? []).map((x) => [String(x.id), x.name] as const)], help: 'The website shows how many places of each type are free.' },
      { name: 'maintenance', label: 'Under maintenance', type: 'check' },
    ]}
    blank={{ name: '', building: '', floor: '', type: 'Hostel', capacity: '1', rent: '', type_id: '', maintenance: false }}
    edit={(u) => ({ name: u.name, building: u.building, floor: u.floor, type: u.type, capacity: String(u.capacity), rent: rupees(u.rent), type_id: String(u.type_id ?? ''), maintenance: Boolean(u.maintenance) })} />;
}

export function Residents() {
  const { can } = useSession();
  return <RecordPage title="Residents" endpoint="/students" add="Add resident" noun="resident" writable={can('students.write')} removable label={(r) => r.name}
    search="Search by name, phone or email" empty="No residents yet."
    columns={[
      { id: 'name', header: 'Resident', sort: 'name', cell: (s) => <Link to={`/residents/${s.id}`}><strong>{s.name}</strong></Link> },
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
  const { can } = useSession(), [params, setParams] = useSearchParams(), room = params.get('room'), resident = params.get('resident');
  return <RecordPage title="Bookings" start={can('bookings.write') && Boolean(room || resident)} onClosed={() => { if (room || resident) setParams({}, { replace: true }); }} endpoint="/bookings" add="Add booking" noun="booking" writable={can('bookings.write')} label={(b) => `booking for ${b.student_name}`}
    search="Search by resident or room" empty="No bookings yet." filters={[{ name: 'status', label: 'Status', options: STATUSES }]}
    columns={[
      { id: 'resident', header: 'Resident', sort: 'resident', cell: (b) => <Link to={`/residents/${b.student_id}`}><strong>{b.student_name}</strong></Link> }, { id: 'unit', header: 'Room or flat', sort: 'unit', cell: (b) => <>{b.unit_name}{b.bed ? `, bed ${b.bed}` : b.status === 'Confirmed' && <><br /><small>No bed chosen</small></>}</> },
      { id: 'start', header: 'Check-in', sort: 'start', cell: (b) => showDate(b.start) }, { id: 'end', header: 'Check-out', sort: 'end', cell: (b) => showDate(b.end) },
      { id: 'status', header: 'Status', sort: 'status', cell: (b) => <Badge>{b.status}</Badge> },
    ]}
    fields={(row) => [residentField(row), { ...roomField, current: row?.unit_name },
      { name: 'start', label: 'Check-in', type: 'date' }, { name: 'end', label: 'Check-out', type: 'date', help: 'The bed is free again on this day.' }, bedField((v) => v.start), { name: 'status', label: 'Status', type: 'select', options: STATUSES }]}
    note="Bookings are kept as history. To change rooms during a stay, use Move on the bed map, so the room history stays true."
    blank={{ student_id: resident ?? '', unit_id: room ?? '', bed_id: params.get('bed') ?? '', start: params.get('from') ?? (resident ? today() : ''), end: '', status: 'Confirmed' }} edit={(b) => ({ student_id: String(b.student_id), unit_id: String(b.unit_id), bed_id: String(b.bed_id ?? ''), start: b.start, end: b.end, status: b.status })} />;
}

const PIPELINE = ['New', 'Contacted', 'Visit', 'Booked', 'Closed'].map((s) => [s, s === 'Visit' ? 'Visit planned' : s] as const);
export function Inquiries() {
  const { can } = useSession(), go = useNavigate(), [turn, setTurn] = useState(0), [notice, say] = useNotice(), [open, setOpen] = useState<{ kind: 'edit' | 'convert'; row: Row } | null>(null), row = open?.row;
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'name', header: 'Name', cell: (i) => <><strong>{i.details.name}</strong><br /><a href={`tel:${i.details.phone.replace(/[^\d+]/g, '')}`}>{i.details.phone}</a>{i.details.email && <><br />{i.details.email}</>}</> }, { id: 'created', header: 'Received', sort: 'created', cell: (i) => showTime(i.created) },
    { id: 'request', header: 'Wants', cell: (i) => <>{[i.details.type, i.details.room, i.details.date && `from ${i.details.date}`, i.details.visit && `visit on ${showDate(i.details.visit)}`, i.details.duration, i.details.persons && `${i.details.persons} people`].filter(Boolean).join(', ') || 'Not given'}{i.details.message && <><br /><small>{i.details.message}</small></>}</> },
    { id: 'status', header: 'Status', sort: 'status', cell: (i) => <><Badge>{i.status}</Badge>{i.status === 'Visit' && i.visit_on && <> {showDate(i.visit_on)}</>}{i.note && <><br /><small>{i.note}</small></>}</> },
    { id: 'act', header: 'Actions', cell: (i) => <div className="actions">{can('inquiries.write') && <button type="button" className="quiet" aria-label={`Update inquiry from ${i.details.name}`} onClick={() => setOpen({ kind: 'edit', row: i })}>Update</button>}
      {i.student_id ? <Link className="button quiet" to={`/residents/${i.student_id}`}>Open resident</Link> : can('students.write') && i.status !== 'Closed' && <button type="button" className="quiet" aria-label={`Make resident: ${i.details.name}`} onClick={() => setOpen({ kind: 'convert', row: i })}>Make resident</button>}</div> },
  ], []);
  return <><PageHead title="Inquiries" />{notice}
    <DataTable<Row> endpoint="/inquiries" name="Inquiries" columns={columns} searchLabel="Search by name, phone or message" empty="No inquiries yet. Requests from the website appear here." refresh={turn} filters={[{ name: 'status', label: 'Status', options: PIPELINE }]} />
    {open?.kind === 'edit' && <FormDialog title={`Inquiry from ${row!.details.name}`} onClose={() => setOpen(null)} initial={{ status: row!.status, visit_on: row!.visit_on ?? row!.details.visit ?? '', note: row!.note }} fields={[{ name: 'status', label: 'Status', type: 'select', options: PIPELINE }, { name: 'visit_on', label: 'Day of the visit', type: 'date', when: (v) => v.status === 'Visit' }, { name: 'note', label: 'Note', type: 'textarea', optional: true }]}
      onSave={async (v) => { await api(`/inquiries/${row!.id}`, 'PUT', v); say('Inquiry saved.'); setTurn((n) => n + 1); }} />}
    {open?.kind === 'convert' && <FormDialog title={`Make ${row!.details.name} a resident`} submit="Add resident and choose a bed" onClose={() => setOpen(null)} initial={{ name: row!.details.name, phone: row!.details.phone, email: row!.details.email ?? '' }} fields={[{ name: 'name', label: 'Full name' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email', type: 'email', optional: true }]}
      note="The next step is the booking." onSave={async (v) => { const r = await api<{ id: number }>(`/inquiries/${row!.id}/convert`, 'POST', v); setTimeout(() => go(`/bookings?resident=${r.id}`)); }} />}</>;
}

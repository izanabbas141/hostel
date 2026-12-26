import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { Field, FormDialog, PageHead, plural, Problem, showDate, today, useLoad, useNotice, type FieldSpec, type Values } from '../ui.tsx';

interface Stay { id: number; student_id: number; student_name: string; start: string; end: string }
interface Unit { id: number; name: string; type: string; building: string; floor: string; capacity: number; maintenance: number; beds: { id: number; number: number; stay: Stay | null; next: string | null }[]; without_bed: Stay[] }
export interface Occupancy { date: string; units: Unit[] }

/** The beds of the chosen room, with who is in them on the chosen day. */
export const bedField = (date: (v: Values) => string): FieldSpec => ({
  name: 'bed_id', label: 'Bed', type: 'remote', optional: true, empty: 'Any free bed', path: (v) => (v.unit_id ? `/occupancy?date=${date(v) || today()}` : null),
  pick: (d: Occupancy, v) => d.units.find((u) => u.id === Number(v.unit_id))?.beds.map((b) => [String(b.id), `Bed ${b.number}, ${b.stay ? b.stay.student_name : b.next ? `free until ${showDate(b.next)}` : 'free'}`] as const) ?? [],
});
export const roomField: FieldSpec = { name: 'unit_id', label: 'Room or flat', type: 'lookup', source: '/units', show: (u) => `${[u.name, u.building, u.floor].filter(Boolean).join(', ')}, ${u.maintenance ? 'maintenance' : `${u.free} of ${u.capacity} free today`}` };

export function MoveDialog({ booking, name, onClose, onDone }: { booking: { id: number; start: string }; name: string; onClose: () => void; onDone: (text: string) => void }) {
  return <FormDialog title={`Move ${name}`} submit="Move" onClose={onClose} initial={{ date: booking.start > today() ? booking.start : today(), unit_id: '', bed_id: '' }}
    fields={[{ name: 'date', label: 'From', type: 'date', help: 'The first night in the new room.' }, roomField, bedField((v) => v.date)]}
    note="The old room stays in the history. The fee plan does not change by itself, so check the rent if the new room has another price."
    onSave={async (v) => { await api(`/bookings/${booking.id}/move`, 'POST', v); onDone(`${name} was moved.`); }} />;
}

/** Floors from the bottom up, whichever way they are written. */
const FLOORS = ['basement', 'ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
const level = (floor: string) => { const n = FLOORS.findIndex((f) => floor.toLowerCase().includes(f)); return n >= 0 ? n - 1 : /\d+/.test(floor) ? Number(floor.match(/\d+/)![0]) : 99; };

export function BedMap() {
  const { can } = useSession(), [date, setDate] = useState(today()), { data, error, reload } = useLoad<Occupancy>(`/occupancy?date=${date}`), [moving, setMoving] = useState<Stay | null>(null), [notice, say] = useNotice();
  const open = data?.units.filter((u) => !u.maintenance) ?? [], beds = open.reduce((n, u) => n + u.beds.length, 0), taken = open.reduce((n, u) => n + u.beds.filter((b) => b.stay).length + u.without_bed.length, 0);
  const places = [...new Map(data?.units.map((u) => [`${u.building}|${u.floor}`, [u.building, u.floor].filter(Boolean).join(', ') || 'Building and floor not set'])).entries()].sort(([a], [b]) => { const [x, f] = a.split('|') as [string, string], [y, g] = b.split('|') as [string, string]; return x.localeCompare(y) || level(f) - level(g) || f.localeCompare(g); });
  return <><PageHead title="Bed map">{can('units.write') && <Link className="button quiet" to="/rooms">Edit rooms</Link>}</PageHead>{notice}{error && <Problem retry={reload}>{error}</Problem>}
    <section className="panel map-head"><Field spec={{ name: 'date', label: 'Show the night of', type: 'date' }} value={date} onChange={(d) => { if (d) setDate(d); }} />{data && <p><strong>{taken} of {plural(beds, 'bed')} taken.</strong> {plural(Math.max(0, beds - taken), 'bed')} free.</p>}</section>
    {!data && !error && <p>Loading…</p>}{data && !data.units.length && <p>No rooms are added yet. <Link to="/rooms">Add the first room</Link></p>}
    {data && places.map(([key, title]) => <section key={key} className="panel"><h2>{title}</h2><ul className="rooms">{data.units.filter((u) => `${u.building}|${u.floor}` === key).map((u) => <li key={u.id}>
      <h3>{u.name}{u.maintenance ? <small> Under maintenance</small> : ''}</h3>
      <ul>{u.beds.map((b) => <li key={b.id} className={`bed ${b.stay ? 'taken' : u.maintenance ? 'closed' : 'free'}`}><span>Bed {b.number}</span>{b.stay ? <>
        <Link to={`/residents/${b.stay.student_id}`}>{b.stay.student_name}</Link><small>until {showDate(b.stay.end)}</small>{can('bookings.write') && <button type="button" className="link inline" aria-label={`Move ${b.stay.student_name}`} onClick={() => setMoving(b.stay)}>Move</button>}</>
        : u.maintenance ? <small>Closed</small> : <>{can('bookings.write') ? <Link to={`/bookings?room=${u.id}&bed=${b.id}&from=${date}`} aria-label={`Free: bed ${b.number} in ${u.name}, add a booking`}>Free</Link> : <b>Free</b>}{b.next && <small>until {showDate(b.next)}</small>}</>}</li>)}</ul>
      {u.without_bed.length > 0 && <p className="field-error">No bed chosen: {u.without_bed.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link to={`/residents/${s.student_id}`}>{s.student_name}</Link></span>)}</p>}</li>)}</ul></section>)}
    {moving && <MoveDialog booking={moving} name={moving.student_name} onClose={() => setMoving(null)} onDone={(t) => { say(t); reload(); }} />}</>;
}

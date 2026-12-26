import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { COMPLAINT_CATEGORIES, DAYS, MEALS, ROLLS } from '../../../shared/operations.ts';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { DataTable, StaticTable, type Column } from '../DataTable.tsx';
import { AddPhoto, Photos } from '../photos.tsx';
import { Badge, ConfirmDialog, complaintNo, expenseNo, Field, FormDialog, formKey, money, PageHead, plural, Problem, showDate, showTime, today, useLoad, useNotice, useUnsaved, type FieldSpec, type Values } from '../ui.tsx';
import type { Row } from './Billing.tsx';

const same = (list: readonly string[]) => list.map((x) => [x, x] as const);
const residentField = (over: Partial<FieldSpec> = {}): FieldSpec => ({ name: 'student_id', label: 'Resident', type: 'lookup', source: '/students', show: (s) => `${s.name}, ${s.unit_name ?? 'no room'}`, ...over });
function Tabs({ tabs }: { tabs: readonly (readonly [string, string])[] }) {
  const [params] = useSearchParams(), on = params.get('tab') ?? tabs[0]![0];
  return <nav className="tabs" aria-label="Sections">{tabs.map(([id, name]) => <Link key={id} to={`?tab=${id}`} aria-current={on === id ? 'page' : undefined}>{name}</Link>)}</nav>;
}
const useTab = (first: string) => useSearchParams()[0].get('tab') ?? first;

const PRIORITIES = ['Low', 'Normal', 'Urgent'], STATUSES = ['Open', 'In progress', 'Resolved'];
export function Complaints() {
  const [open, setOpen] = useState(''), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'what', header: 'Complaint', cell: (c) => <><Link to={`/complaints/${c.id}`}><strong>{c.details.length > 90 ? `${c.details.slice(0, 90)}…` : c.details}</strong></Link><br /><small>{c.category}</small></> },
    { id: 'number', header: 'Number', sort: 'number', cell: (c) => complaintNo(c.number) }, { id: 'who', header: 'From', cell: (c) => [c.student_name, c.unit_name].filter(Boolean).join(', ') || c.created_name },
    { id: 'at', header: 'Received', cell: (c) => showTime(c.created_at) }, { id: 'priority', header: 'Priority', sort: 'priority', cell: (c) => <Badge>{c.priority}</Badge> }, { id: 'assigned', header: 'Given to', cell: (c) => c.assigned_name ?? 'Nobody yet' }, { id: 'status', header: 'Status', sort: 'status', cell: (c) => <Badge>{c.status}</Badge> },
  ], []);
  return <><PageHead title="Complaints"><button type="button" onClick={() => setOpen(formKey())}>Add complaint</button></PageHead>{notice}
    <DataTable<Row> endpoint="/complaints" name="Complaints" columns={columns} searchLabel="Search by words, resident, room or number" empty="No complaints yet." refresh={turn} filters={[{ name: 'status', label: 'Status', options: [['Not resolved', 'Not resolved'], ...same(STATUSES)] }, { name: 'priority', label: 'Priority', options: same(PRIORITIES) }, { name: 'category', label: 'Category', options: same(COMPLAINT_CATEGORIES) }]} />
    {open && <FormDialog title="Add complaint" onClose={() => setOpen('')} initial={{ category: '', priority: 'Normal', student_id: '', unit_id: '', details: '' }} fields={[{ name: 'category', label: 'Category', type: 'select', options: same(COMPLAINT_CATEGORIES) }, { name: 'priority', label: 'Priority', type: 'select', options: same(PRIORITIES) }, residentField({ optional: true }),
      { name: 'unit_id', label: 'Room', type: 'lookup', source: '/units', show: (u) => u.name, optional: true, help: 'Leave empty to use the resident\'s room.' }, { name: 'details', label: 'What is wrong?', type: 'textarea' }]} onSave={async (v) => { await api('/complaints', 'POST', { ...v, request_key: open }); say('Complaint added.'); setTurn((n) => n + 1); }} />}</>;
}

export function ComplaintPage() {
  const { id } = useParams(), { can } = useSession(), { data: c, error, reload } = useLoad<Row>(`/complaints/${id}`), staff = useLoad<{ items: Row[] }>('/staff-names'), [open, setOpen] = useState<'change' | 'note' | null>(null), [notice, say] = useNotice(), done = (t: string) => { say(t); reload(); }, close = () => setOpen(null);
  if (error) return <Problem retry={reload}>{error}</Problem>;
  if (!c) return <p>Loading…</p>;
  return <><PageHead title={`Complaint ${complaintNo(c.number)}`}><button type="button" onClick={() => setOpen('change')}>Update</button></PageHead>{notice}
    <section className="panel"><p className="lead">{c.details}</p><dl><dt>Status</dt><dd><Badge>{c.status}</Badge>{c.resolved_at && ` on ${showTime(c.resolved_at)}`}</dd><dt>Priority</dt><dd><Badge>{c.priority}</Badge></dd><dt>Category</dt><dd>{c.category}</dd><dt>Resident</dt><dd>{c.student_id ? <Link to={`/residents/${c.student_id}`}>{c.student_name}</Link> : 'Not given'}</dd><dt>Room</dt><dd>{c.unit_name ?? 'Not given'}</dd><dt>Given to</dt><dd>{c.assigned_name ?? 'Nobody yet'}</dd><dt>Received</dt><dd>{showTime(c.created_at)}, from {c.created_name}</dd></dl></section>
    <section className="panel"><h2>Photos</h2><Photos items={c.photos} label={`Complaint ${complaintNo(c.number)}`} />{c.photos.length < 6 && <AddPhoto to={`/complaints/${id}/photo`} onDone={() => done('Photo added.')} />}</section>
    <section className="panel"><h2>Notes</h2>{c.notes.length ? <ul className="thread">{c.notes.map((n: Row) => <li key={n.id}><p>{n.text}</p><small>{n.by_name}, {showTime(n.at)}{n.staff_only ? '. Staff only' : ''}</small></li>)}</ul> : <p>No notes yet.</p>}<div className="actions"><button type="button" className="quiet" onClick={() => setOpen('note')}>Add a note</button></div></section>
    <section className="panel"><h2>Repair cost</h2>{c.costs.length ? <><p><strong>{money(c.cost)}</strong> in approved bills.</p><ul className="lines">{c.costs.map((e: Row) => <li key={e.id}><span>{can('expenses.read') ? <Link to={`/expenses/${e.id}`}>{expenseNo(e.number)}</Link> : expenseNo(e.number)}, {e.description}</span><span>{money(e.total)} {e.reversed ? <Badge>Reversed</Badge> : e.status !== 'Approved' && <Badge>{e.status}</Badge>}</span></li>)}</ul></> : <p>No bill is linked yet.</p>}
      <div className="actions"><Link className="button quiet" to={`/expenses/new?complaint=${id}`}>{can('expenses.write') ? 'Add the bill' : 'Ask for the expense'}</Link></div></section>
    {open === 'change' && <FormDialog title="Update complaint" onClose={close} initial={{ status: c.status, priority: c.priority, assigned_to: String(c.assigned_to ?? '') }} fields={[{ name: 'status', label: 'Status', type: 'select', options: same(STATUSES) }, { name: 'priority', label: 'Priority', type: 'select', options: same(PRIORITIES) }, { name: 'assigned_to', label: 'Given to', type: 'select', optional: true, options: [['', 'Nobody'], ...(staff.data?.items ?? []).map((s) => [String(s.id), `${s.name}, ${s.job}`] as const)] }]}
      note="The resident sees the new status in the portal." onSave={async (v) => { await api(`/complaints/${id}`, 'PUT', v); done('Complaint updated.'); }} />}
    {open === 'note' && <FormDialog title="Add a note" onClose={close} initial={{ text: '', staff_only: false }} fields={[{ name: 'text', label: 'Note', type: 'textarea' }, { name: 'staff_only', label: 'Only staff can see this', type: 'check' }]} onSave={async (v) => { await api(`/complaints/${id}/notes`, 'POST', v); done('Note added.'); }} />}</>;
}

/** One list of people to mark. Used for residents, meals and staff. */
function Roll({ path, body, statuses, empty }: { path: string; body: Values; statuses: readonly string[]; empty: string }) {
  const { data, error, reload } = useLoad<{ items: Row[] }>(path), [marks, setMarks] = useState<Record<number, string>>({}), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [notice, say] = useNotice();
  useUnsaved(Object.keys(marks).length > 0 && !busy);
  const of = (p: Row) => marks[p.id] ?? p.status ?? (p.on_leave ? 'Leave' : ''), left = data?.items.filter((p) => !of(p)) ?? [], counts = statuses.map((s) => `${data?.items.filter((p) => of(p) === s).length ?? 0} ${s.toLowerCase()}`).join(', ');
  return <>{notice}{error && <Problem retry={reload}>{error}</Problem>}{problem && <Problem>{problem}</Problem>}{!data && !error && <p>Loading…</p>}{data && !data.items.length && <p>{empty}</p>}
    {data && data.items.length > 0 && <><p className="page-note">{counts}, {left.length} not marked.</p>{left.length > 0 && <div className="actions roll-all"><button type="button" className="quiet" onClick={() => setMarks({ ...marks, ...Object.fromEntries(left.map((p) => [p.id, 'Present'])) })}>Mark everyone else present</button></div>}
      <ul className="roll">{data.items.map((p) => <li key={p.id}><fieldset><legend><strong>{p.name}</strong><small>{p.unit_name ? [p.unit_name, p.bed && `bed ${p.bed}`, p.floor].filter(Boolean).join(', ') : [p.job, p.duty].filter(Boolean).join(', ')}{p.on_leave ? '. On leave' : ''}{p.opted_out ? '. Not eating' : ''}</small></legend>
        <div className="choices">{statuses.map((s) => <label key={s}><input type="radio" name={`p${p.id}`} checked={of(p) === s} onChange={() => setMarks({ ...marks, [p.id]: s })} /><span>{s}</span></label>)}</div></fieldset></li>)}</ul>
      <div className="actions sticky"><button type="button" disabled={busy || left.length === data.items.length} onClick={async () => {
        setBusy(true); setProblem('');
        try { await api(path.split('?')[0]!, 'PUT', { ...body, marks: data.items.filter(of).map((p) => ({ id: p.id, status: of(p) })) }); setMarks({}); say('Register saved.'); reload(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
      }}>{busy ? 'Saving…' : 'Save register'}</button>{Object.keys(marks).length > 0 && <span>You have unsaved marks.</span>}</div></>}</>;
}
function DayRoll({ staff }: { staff?: boolean }) {
  const [day, setDay] = useState(today()), [roll, setRoll] = useState('Night'), path = staff ? `/staff-register?day=${day}` : `/register?day=${day}&roll=${roll}`;
  return <><section className="panel"><div className="fields"><Field spec={{ name: 'day', label: 'Day', type: 'date' }} value={day} onChange={(d) => { if (d) setDay(d); }} />{!staff && <Field spec={{ name: 'roll', label: 'Roll call', type: 'select', options: same(ROLLS) }} value={roll} onChange={setRoll} />}</div></section>
    <Roll key={path} path={path} body={staff ? { day } : { day, roll }} statuses={staff ? ['Present', 'Half day', 'Absent', 'Leave'] : ['Present', 'Absent', 'Leave']} empty={staff ? 'No staff worked here on this day.' : 'Nobody was staying here on this day.'} /></>;
}
function Leaves() {
  const [open, setOpen] = useState(false), [ending, setEnding] = useState<Row | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice(), done = (t: string) => { say(t); setTurn((n) => n + 1); };
  const columns = useMemo<Column<Row>[]>(() => [{ id: 'who', header: 'Resident', cell: (l) => <strong>{l.student_name}</strong> }, { id: 'starts', header: 'First night away', sort: 'starts', cell: (l) => showDate(l.starts) }, { id: 'ends', header: 'Last night away', cell: (l) => showDate(l.ends) }, { id: 'reason', header: 'Reason', cell: (l) => l.reason },
    { id: 'act', header: 'Actions', cell: (l) => (l.cancelled_at ? <Badge>Cancelled</Badge> : l.ends >= today() ? <button type="button" className="quiet" aria-label={`Cancel leave of ${l.student_name}`} onClick={() => setEnding(l)}>Cancel</button> : '') }], []);
  return <>{notice}<div className="actions roll-all"><button type="button" onClick={() => setOpen(true)}>Add leave</button></div><DataTable<Row> endpoint="/leaves" name="Leave" columns={columns} searchLabel="Search by resident or reason" empty="No leave recorded yet." refresh={turn} />
    {open && <FormDialog title="Add leave" onClose={() => setOpen(false)} initial={{ student_id: '', starts: today(), ends: '', reason: '' }} fields={[residentField(), { name: 'reason', label: 'Reason' }, { name: 'starts', label: 'First night away', type: 'date' }, { name: 'ends', label: 'Last night away', type: 'date' }]} note="A resident on leave is not counted for meals." onSave={async (v) => { await api('/leaves', 'POST', v); done('Leave saved.'); }} />}
    {ending && <ConfirmDialog title={`Cancel leave of ${ending.student_name}?`} action="Cancel leave" onClose={() => setEnding(null)} onConfirm={async () => { await api(`/leaves/${ending.id}/cancel`, 'POST'); done('Leave cancelled.'); }}>They are counted for the night register and meals again.</ConfirmDialog>}</>;
}
function Visitors() {
  const [open, setOpen] = useState(false), [turn, setTurn] = useState(0), [notice, say] = useNotice(), [problem, setProblem] = useState('');
  const columns = useMemo<Column<Row>[]>(() => [{ id: 'name', header: 'Visitor', cell: (v) => <><strong>{v.name}</strong>{v.phone && <><br />{v.phone}</>}</> }, { id: 'for', header: 'Came to see', cell: (v) => v.student_name ?? 'The office' }, { id: 'purpose', header: 'Purpose', cell: (v) => v.purpose }, { id: 'in', header: 'Came in', sort: 'arrived', cell: (v) => showTime(v.arrived_at) },
    { id: 'out', header: 'Left', cell: (v) => (v.left_at ? showTime(v.left_at) : <button type="button" className="quiet" aria-label={`${v.name} has left`} onClick={async () => { setProblem(''); try { await api(`/visitors/${v.id}/leave`, 'POST'); say('Saved.'); } catch (e) { setProblem((e as Error).message); } setTurn((n) => n + 1); }}>Has left</button>) }], []);
  return <>{notice}{problem && <Problem>{problem}</Problem>}<div className="actions roll-all"><button type="button" onClick={() => setOpen(true)}>Add visitor</button></div><DataTable<Row> endpoint="/visitors" name="Visitors" columns={columns} searchLabel="Search by visitor, resident or purpose" empty="No visitors recorded yet." refresh={turn} filters={[{ name: 'inside', label: 'Show', options: [['yes', 'Inside now']] }]} />
    {open && <FormDialog title="Add visitor" onClose={() => setOpen(false)} initial={{ name: '', phone: '', student_id: '', purpose: '' }} fields={[{ name: 'name', label: 'Visitor name' }, { name: 'phone', label: 'Phone', optional: true }, residentField({ label: 'Came to see', optional: true }), { name: 'purpose', label: 'Purpose' }]} onSave={async (v) => { await api('/visitors', 'POST', v); say('Visitor added.'); setTurn((n) => n + 1); }} />}</>;
}
export function Register() {
  const tab = useTab('residents');
  return <><PageHead title="Daily register" /><Tabs tabs={[['residents', 'Residents'], ['staff', 'Staff'], ['leave', 'Leave'], ['visitors', 'Visitors']]} />{tab === 'staff' ? <DayRoll key="s" staff /> : tab === 'leave' ? <Leaves /> : tab === 'visitors' ? <Visitors /> : <DayRoll key="r" />}</>;
}

function Menu() {
  const { data, error, reload } = useLoad<{ items: Row[] }>('/menu'), [day, setDay] = useState(0), [notice, say] = useNotice(), of = (d: number, m: string) => data?.items.find((x) => x.day === d && x.meal === m)?.items ?? '';
  return <>{notice}{error && <Problem retry={reload}>{error}</Problem>}{data && <section className="panel"><StaticTable name="Weekly menu" empty="" rows={DAYS.map((name, i) => ({ id: i + 1, name }))} columns={[{ id: 'day', header: 'Day', cell: (d) => <strong>{d.name}</strong> }, ...MEALS.map((m) => ({ id: m, header: m, cell: (d: { id: number }) => of(d.id, m) || 'Not set' })), { id: 'act', header: 'Actions', cell: (d) => <button type="button" className="quiet" aria-label={`Edit ${d.name}`} onClick={() => setDay(d.id)}>Edit</button> }]} /></section>}
    {day > 0 && <FormDialog title={`Menu for ${DAYS[day - 1]}`} onClose={() => setDay(0)} initial={Object.fromEntries(MEALS.map((m) => [m, of(day, m)]))} fields={MEALS.map((m) => ({ name: m, label: m, optional: true }))} onSave={async (v) => { await api('/menu', 'PUT', { day, meals: v }); say('Menu saved.'); reload(); }} />}</>;
}
function MealCounts() {
  const [date, setDate] = useState(() => new Date(Date.parse(today()) + 86_400_000).toISOString().slice(0, 10)), { data, error, reload } = useLoad<{ staying: number; on_leave: number; meals: { meal: string; eating: number; out: string[] }[] }>(`/meal-counts?date=${date}`), [open, setOpen] = useState(false), [notice, say] = useNotice();
  return <>{notice}{error && <Problem retry={reload}>{error}</Problem>}<section className="panel"><div className="fields"><Field spec={{ name: 'date', label: 'Day', type: 'date' }} value={date} onChange={(d) => { if (d) setDate(d); }} /></div></section>
    {data && <section className="panel"><h2>How many will eat?</h2><p>{plural(data.staying, 'resident')} staying, {data.on_leave} on leave.</p><dl className="ages counts">{data.meals.map((m) => <div key={m.meal}><dt>{m.meal}</dt><dd>{m.eating}</dd>{m.out.length > 0 && <small>Not eating: {m.out.join(', ')}</small>}</div>)}</dl><div className="actions"><button type="button" className="quiet" onClick={() => setOpen(true)}>Change for one resident</button></div></section>}
    {open && <FormDialog title={`Meals on ${showDate(date)}`} onClose={() => setOpen(false)} initial={{ student_id: '', Breakfast: true, Lunch: true, Dinner: true }} fields={[residentField(), ...MEALS.map((m) => ({ name: m, label: `Will eat ${m.toLowerCase()}`, type: 'check' as const }))]} note="Staff can change a meal after the cut-off time." onSave={async (v) => { await api('/meal-optouts', 'PUT', { student_id: v.student_id, date, meals: MEALS.filter((m) => !v[m]) }); say('Meals saved.'); reload(); }} />}</>;
}
const amount = (n: number) => (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
function StockHistory({ item, onClose }: { item: Row; onClose: () => void }) {
  const { data, error } = useLoad<{ items: Row[]; total: number }>(`/stock/${item.id}/moves?pageSize=50`);
  return <div className="panel"><h2>History of {item.name}</h2>{error && <Problem>{error}</Problem>}{data && <><StaticTable<Row> name={`History of ${item.name}`} empty="Nothing recorded yet." rows={data.items} columns={[{ id: 'at', header: 'When', cell: (m) => showTime(m.at) }, { id: 'kind', header: 'What', cell: (m) => <>{m.kind}{m.note && <><br /><small>{m.note}</small></>}</> }, { id: 'n', header: 'Change', money: true, cell: (m) => `${m.quantity > 0 ? '+' : ''}${amount(m.quantity)} ${item.unit}` }, { id: 'by', header: 'By', cell: (m) => m.by_name }]} />{data.total > 50 && <p className="note">The latest 50 of {data.total}.</p>}</>}<div className="actions"><button type="button" className="quiet" onClick={onClose}>Close history</button></div></div>;
}
function Stock() {
  const { data, error, reload } = useLoad<{ items: Row[] }>('/stock'), [open, setOpen] = useState<{ kind: 'item' | 'move'; row?: Row; key: string } | null>(null), [history, setHistory] = useState<Row | null>(null), [notice, say] = useNotice(), row = open?.row, close = () => setOpen(null), done = (t: string) => { say(t); reload(); setHistory(null); };
  return <>{notice}{error && <Problem retry={reload}>{error}</Problem>}<div className="actions roll-all"><button type="button" onClick={() => setOpen({ kind: 'item', key: '' })}>Add item</button></div>
    {data && <section className="panel"><StaticTable<Row> name="Kitchen stock" empty="No items yet. Add rice, flour or anything else the kitchen keeps." rows={data.items} columns={[{ id: 'name', header: 'Item', cell: (i) => <strong>{i.name}</strong> }, { id: 'have', header: 'In stock', money: true, cell: (i) => `${amount(i.in_stock)} ${i.unit}` }, { id: 'low', header: 'Warn at', money: true, cell: (i) => (i.low_at ? `${amount(i.low_at)} ${i.unit}` : 'Not set') }, { id: 'state', header: 'Status', cell: (i) => <Badge>{i.low ? 'Low' : 'Enough'}</Badge> },
      { id: 'act', header: 'Actions', cell: (i) => <div className="actions"><button type="button" aria-label={`Record ${i.name}`} onClick={() => setOpen({ kind: 'move', row: i, key: formKey() })}>Record</button><button type="button" className="quiet" aria-label={`History of ${i.name}`} onClick={() => setHistory(i)}>History</button><button type="button" className="quiet" aria-label={`Edit ${i.name}`} onClick={() => setOpen({ kind: 'item', row: i, key: '' })}>Edit</button></div> }]} /></section>}
    {history && <StockHistory item={history} onClose={() => setHistory(null)} />}
    {open?.kind === 'item' && <FormDialog title={row ? `Edit ${row.name}` : 'Add item'} onClose={close} initial={row ? { name: row.name, unit: row.unit, low_at: row.low_at ? String(row.low_at / 1000) : '' } : { name: '', unit: 'kg', low_at: '' }} fields={[{ name: 'name', label: 'Item' }, { name: 'unit', label: 'Counted in', help: 'Such as kg, litre, dozen or bag.' }, { name: 'low_at', label: 'Warn when this much is left', type: 'number', optional: true }]} onSave={async (v) => { await api(row ? `/stock/${row.id}` : '/stock', row ? 'PUT' : 'POST', { ...v, low_at: v.low_at || 0 }); done('Item saved.'); }} />}
    {open?.kind === 'move' && <FormDialog title={`Record ${row!.name}`} onClose={close} initial={{ kind: 'Used', quantity: '', note: '' }} fields={[{ name: 'kind', label: 'What happened?', type: 'select', options: [['Used', 'Used in the kitchen'], ['Bought', 'Bought'], ['Counted', 'Counted the shelf']] }, { name: 'quantity', label: `Quantity in ${row!.unit}`, help: `${amount(row!.in_stock)} ${row!.unit} is in stock now. After a count, enter what is really there.` }, { name: 'note', label: 'Note', optional: true }]}
      note="This records quantities only. Enter the bill under Expenses." onSave={async (v) => { await api(`/stock/${row!.id}/moves`, 'POST', { ...v, request_key: open.key }); done('Stock saved.'); }} />}</>;
}
export function Mess() {
  const tab = useTab('menu');
  return <><PageHead title="Mess" /><Tabs tabs={[['menu', 'Weekly menu'], ['meals', 'Meal numbers'], ['stock', 'Kitchen stock']]} />{tab === 'meals' ? <MealCounts /> : tab === 'stock' ? <Stock /> : <Menu />}</>;
}

export function Notices() {
  const places = useLoad<{ buildings: string[]; floors: string[] }>('/places'), [open, setOpen] = useState(false), [ending, setEnding] = useState<Row | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice(), done = (t: string) => { say(t); setTurn((n) => n + 1); };
  const columns = useMemo<Column<Row>[]>(() => [{ id: 'title', header: 'Notice', cell: (n) => <><strong>{n.title}</strong><br /><span className="pre">{n.body}</span></> }, { id: 'for', header: 'For', cell: (n) => (n.audience === 'Everyone' ? 'Everyone' : n.audience === 'Resident' ? n.student_name : [n.building, n.floor || 'all floors'].filter(Boolean).join(', ')) },
    { id: 'at', header: 'Sent', sort: 'created', cell: (n) => <>{showTime(n.created_at)}<br /><small>by {n.by_name}</small></> }, { id: 'read', header: 'Read by', cell: (n) => `${n.reads} of ${Math.max(n.people, n.reads)}` },
    { id: 'act', header: 'Actions', cell: (n) => (n.live ? <button type="button" className="quiet" aria-label={`Withdraw ${n.title}`} onClick={() => setEnding(n)}>Withdraw</button> : <Badge>{n.withdrawn_at ? 'Withdrawn' : 'Ended'}</Badge>) }], []);
  return <><PageHead title="Notices"><button type="button" onClick={() => setOpen(true)}>Write a notice</button></PageHead><p className="page-note">Residents see notices in their portal. Only residents with a portal account can be counted as having read them.</p>{notice}
    <DataTable<Row> endpoint="/notices" name="Notices" columns={columns} searchLabel="Search notices" empty="No notices yet." refresh={turn} />
    {open && <FormDialog title="Write a notice" submit="Send notice" onClose={() => setOpen(false)} initial={{ title: '', audience: 'Everyone', building: '', floor: '', student_id: '', ends_on: '', body: '' }} fields={[{ name: 'title', label: 'Title' }, { name: 'audience', label: 'Who is it for?', type: 'select', options: [['Everyone', 'Everyone'], ['Floor', 'A building or floor'], ['Resident', 'One resident']] },
      { name: 'building', label: 'Building', type: 'select', optional: true, options: [['', 'Not set'], ...same(places.data?.buildings ?? [])], when: (v) => v.audience === 'Floor' }, { name: 'floor', label: 'Floor', type: 'select', optional: true, options: [['', 'All floors'], ...same(places.data?.floors ?? [])], when: (v) => v.audience === 'Floor' }, residentField({ when: (v) => v.audience === 'Resident' }), { name: 'ends_on', label: 'Show until', type: 'date', optional: true }, { name: 'body', label: 'Message', type: 'textarea' }]}
      onSave={async (v) => { await api('/notices', 'POST', v); done('Notice sent.'); }} />}
    {ending && <ConfirmDialog title={`Withdraw “${ending.title}”?`} action="Withdraw" onClose={() => setEnding(null)} onConfirm={async () => { await api(`/notices/${ending.id}/withdraw`, 'POST'); done('Notice withdrawn.'); }}>Residents will no longer see it. It stays in this list.</ConfirmDialog>}</>;
}

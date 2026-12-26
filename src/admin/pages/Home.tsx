import { Link } from 'react-router-dom';
import { useSession } from '../session.ts';
import { SpendingBars, WARNED } from './Money.tsx';
import { money, PageHead, plural, Problem, showDate, showMonth, useLoad } from '../ui.tsx';

interface Sum { billed: number; received: number; records: number; unpaid: number; overdue: number; overdueAmount: number }
interface Unit { id: number; name: string; type: string; capacity: number; maintenance: number; occupied: number }
interface Dashboard {
  today: string; month: string; residents: { total: number; staying: number }; fees?: { thisMonth: Sum; allMonths: Sum }; notBilled?: number; drafts?: number; approvals?: number; expensesWaiting?: number; billsDue?: { n: number; amount: number; overdue: number }; spending?: { id: number; name: string; budget: number | null; spent: number; used: number | null; state: string }[];
  leavingSoon: { id: number; student_name: string; unit_name: string; end: string }[]; notEnded: number; units: Unit[];
  complaints?: { open: number; urgent: number }; lowStock?: string[]; absent?: { n: number; day: string | null }; visits?: { id: number; name: string; visit_on: string }[]; proofsWaiting?: number; withoutBed: number;
  newInquiries?: number; backup?: { lastAt: string | null; offsite: string | null };
}

function Attention({ d }: { d: Dashboard }) {
  const items: { text: string; to: string; action: string }[] = [];
  if (d.complaints?.urgent) items.push({ text: `${plural(d.complaints.urgent, 'urgent complaint')} not resolved`, to: '/complaints?status=Not+resolved&priority=Urgent', action: 'Open complaints' });
  if (d.complaints && d.complaints.open > d.complaints.urgent) items.push({ text: `${plural(d.complaints.open - d.complaints.urgent, 'other complaint')} not resolved`, to: '/complaints?status=Not+resolved', action: 'Open complaints' });
  if (d.proofsWaiting) items.push({ text: `${plural(d.proofsWaiting, 'payment proof')} from residents to check`, to: '/payment-proofs?status=Waiting', action: 'Check them' });
  if (d.absent?.n) items.push({ text: `${plural(d.absent.n, 'resident')} absent on the night of ${showDate(d.absent.day!)}`, to: '/register', action: 'Open register' });
  for (const v of d.visits ?? []) items.push({ text: v.visit_on < d.today ? `${v.name} was to visit on ${showDate(v.visit_on)}` : `${v.name} visits today`, to: '/inquiries?status=Visit', action: 'Open inquiry' });
  if (d.lowStock?.length) items.push({ text: `Kitchen stock is low: ${d.lowStock.slice(0, 5).join(', ')}${d.lowStock.length > 5 ? ` and ${d.lowStock.length - 5} more` : ''}`, to: '/mess?tab=stock', action: 'Open stock' });
  if (d.newInquiries) items.push({ text: `${plural(d.newInquiries, 'new inquiry', 'new inquiries')} waiting for a reply`, to: '/inquiries?status=New', action: 'Open inquiries' });
  if (d.approvals) items.push({ text: `${plural(d.approvals, 'request')} waiting for your approval`, to: '/approvals?status=Pending', action: 'Decide' });
  if (d.expensesWaiting) items.push({ text: `${plural(d.expensesWaiting, 'expense')} waiting for your approval`, to: '/expenses?status=Waiting', action: 'Decide' });
  if (d.billsDue?.n) items.push({ text: `${plural(d.billsDue.n, 'bill')} to pay within a week, ${money(d.billsDue.amount)}${d.billsDue.overdue ? `. ${d.billsDue.overdue} overdue` : ''}`, to: '/expenses?status=Unpaid&sort=due&dir=asc', action: 'See bills' });
  const over = d.spending?.filter((c) => WARNED.includes(c.state)) ?? [];
  if (over.length) items.push({ text: `${over.map((c) => `${c.name} ${c.used}%`).join(', ')} of this month's budget used`, to: '/budgets', action: 'Open budgets' });
  if (d.fees?.allMonths.overdue) items.push({ text: `${plural(d.fees.allMonths.overdue, 'invoice')} overdue, ${money(d.fees.allMonths.overdueAmount)}`, to: '/dues', action: 'See who owes' });
  else if (d.fees?.allMonths.unpaid) items.push({ text: `${plural(d.fees.allMonths.unpaid, 'invoice')} not fully paid, ${money(d.fees.allMonths.billed - d.fees.allMonths.received)} due`, to: '/dues', action: 'See who owes' });
  if (d.notBilled) items.push({ text: `${plural(d.notBilled, 'resident')} without an invoice for ${showMonth(d.month)}`, to: '/invoices/new', action: 'Create invoices' });
  if (d.drafts) items.push({ text: `${plural(d.drafts, 'draft invoice')} not issued yet`, to: '/invoices?status=Draft', action: 'Review drafts' });
  if (d.withoutBed) items.push({ text: `${plural(d.withoutBed, 'resident')} in a room without a chosen bed`, to: '/beds', action: 'Open bed map' });
  if (d.notEnded) items.push({ text: `${plural(d.notEnded, 'booking')} past the check-out date but still confirmed`, to: '/bookings?status=Confirmed&sort=end', action: 'Review bookings' });
  for (const b of d.leavingSoon) items.push({ text: `${b.student_name} is due to leave ${b.unit_name} on ${showDate(b.end)}`, to: `/bookings?q=${encodeURIComponent(b.student_name)}`, action: 'Open booking' });
  if (d.backup?.offsite === 'not set') items.push({ text: 'Backups are only on this computer. If its disk fails, they are lost too.', to: '/backups', action: 'Set up a second copy' });
  if (d.backup?.offsite === 'failed') items.push({ text: 'The last backup could not be copied to the second folder.', to: '/backups', action: 'See the error' });
  return <section className="panel"><h2>Needs attention today</h2>
    {items.length ? <ul className="todo">{items.map((i) => <li key={i.text}><span>{i.text}</span><Link to={i.to}>{i.action}</Link></li>)}</ul> : <p>Nothing needs attention right now.</p>}
  </section>;
}

function Collection({ fees, month }: { fees: { thisMonth: Sum; allMonths: Sum }; month: string }) {
  const { billed, received } = fees.allMonths, part = billed ? Math.floor((received / billed) * 100) : 0;
  return <section className="panel"><h2>Collected and due</h2>
    {billed ? <>
      <div className="split"><p><strong className="figure">{money(received)}</strong>collected</p><p className="right"><strong className="figure">{money(billed - received)}</strong>still due</p></div>
      <div className="bar" role="img" aria-label={`${part}% of ${money(billed)} collected`}><i style={{ width: `${(received / billed) * 100}%` }} /></div>
      <p className="note">{part}% of {money(billed)} invoiced, all months. {fees.thisMonth.records
        ? `${showMonth(month)}: ${money(fees.thisMonth.received)} of ${money(fees.thisMonth.billed)}.` : `No invoices for ${showMonth(month)} yet.`}</p>
    </> : <p>No invoices yet. <Link to="/invoices/new">Create the first ones</Link></p>}
  </section>;
}

function Spending({ rows, month }: { rows: NonNullable<Dashboard['spending']>; month: string }) {
  const total = rows.reduce((n, c) => n + c.spent, 0);
  return <section className="panel"><h2>Where is the money going?</h2>
    {rows.length ? <><p><strong>{money(total)}</strong> of approved bills in {showMonth(month)}.</p><SpendingBars rows={rows} month={month} /></> : <p>No approved bills or budgets for {showMonth(month)} yet. <Link to="/expenses/new">Add an expense</Link></p>}
  </section>;
}

function Occupancy({ d }: { d: Dashboard }) {
  const open = d.units.filter((u) => !u.maintenance), beds = open.reduce((n, u) => n + u.capacity, 0), taken = open.reduce((n, u) => n + u.occupied, 0);
  return <section className="panel"><h2>How full is the hostel?</h2>
    {d.units.length ? <>
      <p><strong>{taken} of {plural(beds, 'space')} taken</strong>, {plural(Math.max(0, beds - taken), 'space')} free today.</p>
      {[['Hostel', 'Hostel rooms'], ['Flat', 'Flats']].map(([type, name]) => {
        const units = d.units.filter((u) => u.type === type);
        return units.length > 0 && <div key={type}><h3>{name}</h3><ul className="map">{units.map((u) => <li key={u.id} className={u.maintenance ? 'closed' : ''}>
          <b>{u.name}</b>
          <span className="beds" aria-hidden="true">{Array.from({ length: Math.min(u.capacity, 24) }, (_, i) => <i key={i} className={i < u.occupied ? 'taken' : ''} />)}</span>
          <small>{u.maintenance ? 'Under maintenance' : u.occupied >= u.capacity ? 'Full' : `${u.capacity - u.occupied} of ${u.capacity} free`}</small></li>)}</ul></div>;
      })}
      <p className="legend"><span className="beds" aria-hidden="true"><i className="taken" /></span> taken <span className="beds" aria-hidden="true"><i /></span> free</p>
    </> : <p>No rooms are added yet. <Link to="/rooms">Add the first room</Link></p>}
    {d.units.length > 0 && <p className="note"><Link to="/beds">Open the bed map</Link></p>}
  </section>;
}

export function Home() {
  const { data, error, reload } = useLoad<Dashboard>('/dashboard'), { user, can } = useSession();
  return <>
    <PageHead title={`Hello, ${user.displayName || user.username}`}>{can('fees.write') && <Link className="button" to="/payments/new">Record payment</Link>}</PageHead>
    {error && <Problem retry={reload}>{error}</Problem>}
    {!data && !error && <p>Loading…</p>}
    {data && <><p className="page-note">{showDate(data.today)}. {plural(data.residents.staying, 'resident')} staying today.</p>
      <Attention d={data} />{data.fees && <Collection fees={data.fees} month={data.month} />}{data.spending && <Spending rows={data.spending} month={data.month} />}<Occupancy d={data} /></>}
  </>;
}

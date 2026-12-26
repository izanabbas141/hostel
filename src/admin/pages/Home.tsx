import { Link } from 'react-router-dom';
import { useSession } from '../AdminApp.tsx';
import { money, PageHead, plural, Problem, showDate, showMonth, useLoad } from '../ui.tsx';

interface Sum { billed: number; received: number; records: number; unpaid: number }
interface Unit { id: number; name: string; type: string; capacity: number; maintenance: number; occupied: number }
interface Dashboard {
  today: string; month: string; residents: { total: number; staying: number }; fees: { thisMonth: Sum; allMonths: Sum };
  leavingSoon: { id: number; student_name: string; unit_name: string; end: string }[]; notEnded: number; units: Unit[];
  newInquiries?: number; backup?: { lastAt: string | null; offsite: string | null };
}

function Attention({ d }: { d: Dashboard }) {
  const items: { text: string; to: string; action: string }[] = [];
  if (d.newInquiries) items.push({ text: `${plural(d.newInquiries, 'new inquiry', 'new inquiries')} waiting for a reply`, to: '/inquiries?status=New', action: 'Open inquiries' });
  if (d.fees.allMonths.unpaid) items.push({ text: `${plural(d.fees.allMonths.unpaid, 'fee record')} not fully paid, ${money(d.fees.allMonths.billed - d.fees.allMonths.received)} due`, to: '/fees?sort=balance&dir=desc', action: 'See who owes' });
  if (d.notEnded) items.push({ text: `${plural(d.notEnded, 'booking')} past the check-out date but still confirmed`, to: '/bookings?status=Confirmed&sort=end', action: 'Review bookings' });
  for (const b of d.leavingSoon) items.push({ text: `${b.student_name} is due to leave ${b.unit_name} on ${showDate(b.end)}`, to: `/bookings?q=${encodeURIComponent(b.student_name)}`, action: 'Open booking' });
  if (d.backup?.offsite === 'not set') items.push({ text: 'Backups are only on this computer. If its disk fails, they are lost too.', to: '/backups', action: 'Set up a second copy' });
  if (d.backup?.offsite === 'failed') items.push({ text: 'The last backup could not be copied to the second folder.', to: '/backups', action: 'See the error' });
  return <section className="panel"><h2>Needs attention today</h2>
    {items.length ? <ul className="todo">{items.map((i) => <li key={i.text}><span>{i.text}</span><Link to={i.to}>{i.action}</Link></li>)}</ul> : <p>Nothing needs attention right now.</p>}
  </section>;
}

function Collection({ d }: { d: Dashboard }) {
  const { billed, received } = d.fees.allMonths, part = billed ? Math.floor((received / billed) * 100) : 0;
  return <section className="panel"><h2>Collected and due</h2>
    {billed ? <>
      <div className="split"><p><strong className="figure">{money(received)}</strong>collected</p><p className="right"><strong className="figure">{money(billed - received)}</strong>still due</p></div>
      <div className="bar" role="img" aria-label={`${part}% of ${money(billed)} collected`}><i style={{ width: `${(received / billed) * 100}%` }} /></div>
      <p className="note">{part}% of {money(billed)} billed, all recorded months. {d.fees.thisMonth.records
        ? `${showMonth(d.month)}: ${money(d.fees.thisMonth.received)} of ${money(d.fees.thisMonth.billed)}.` : `No fees are recorded for ${showMonth(d.month)} yet.`}</p>
    </> : <p>No fees are recorded yet. <Link to="/fees">Add the first fee</Link></p>}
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
  </section>;
}

export function Home() {
  const { data, error, reload } = useLoad<Dashboard>('/dashboard'), { user } = useSession();
  return <>
    <PageHead title={`Hello, ${user.displayName || user.username}`} />
    {error && <Problem retry={reload}>{error}</Problem>}
    {!data && !error && <p>Loading…</p>}
    {data && <><p className="page-note">{showDate(data.today)}. {plural(data.residents.staying, 'resident')} staying today.</p>
      <Attention d={data} /><Collection d={data} /><Occupancy d={data} /></>}
  </>;
}

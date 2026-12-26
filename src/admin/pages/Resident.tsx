import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { StaticTable, type Column } from '../DataTable.tsx';
import { Badge, depositNo, Field, FormDialog, formKey, money, PageHead, Problem, settlementNo, showDate, today, useLoad, useNotice, useUnsaved, type Values } from '../ui.tsx';
import { MoveDialog } from './Beds.tsx';
import { Details } from './Profile.tsx';
import { AskOwner, invoiceColumns, METHODS, paymentColumns, Reverse, type Row } from './Billing.tsx';

interface Resident extends Row { plan: Row[]; bookings: Row[] }
interface Account { due: number; credit: number; deposit: number; deposits: Row[]; settlements: Row[]; checkout: { refund: number; prepared_name: string } | null }
const KINDS = [['rent', 'Rent'], ['mess', 'Mess'], ['electricity', 'Electricity'], ['laundry', 'Laundry'], ['parking', 'Parking'], ['custom', 'Something else']] as const;
const ENTRIES: Record<string, string> = { received: 'Received', reversal: 'Reversed', dues: 'Used for unpaid fees', deduction: 'Deduction', refund: 'Refunded' };

export function ResidentPage() {
  const { id } = useParams(), { can } = useSession(), { data: r, error, reload } = useLoad<Resident>(`/students/${id}`), [moving, setMoving] = useState(false), [notice, say] = useNotice();
  if (error) return <Problem retry={reload}>{error}</Problem>;
  if (!r) return <p>Loading…</p>;
  const room = r.bookings.find((b) => b.status === 'Confirmed' && b.start <= today() && b.end > today()), next = r.bookings.find((b) => b.status === 'Confirmed' && b.end > today());
  return <>
    <PageHead title={r.name}>{can('students.write') && next && <button type="button" className="quiet" onClick={() => setMoving(true)}>Move room</button>}{can('students.write') && !next && <Link className="button quiet" to={`/bookings?resident=${r.id}`}>Add booking</Link>}{(can('students.write') || can('fees.write')) && next && <Link className="button quiet" to={`/residents/${r.id}/checkout`}>Check-out</Link>}{can('fees.write') && <Link className="button" to={`/payments/new?resident=${r.id}`}>Record payment</Link>}</PageHead>
    <p className="page-note">{r.phone}{r.email && `, ${r.email}`}. {room ? `In ${room.unit_name}${room.bed ? `, bed ${room.bed},` : ''} until ${showDate(room.end)}.` : 'Not in a room today.'} {r.notes}</p>{notice}
    {can('fees.read') && <Money r={r} room={room} reload={reload} />}
    <section className="panel"><h2>Room history</h2>{r.bookings.length ? <ul className="plain">{r.bookings.map((b) => <li key={b.id}>{b.unit_name}{b.bed && `, bed ${b.bed}`}, {showDate(b.start)} to {showDate(b.end)} <Badge>{b.status}</Badge></li>)}</ul> : <p>No bookings yet.</p>}</section>
    <Details r={r} reload={reload} />
    {moving && next && <MoveDialog booking={next as Row & { start: string }} name={r.name} onClose={() => setMoving(false)} onDone={(t) => { say(t); reload(); }} />}
  </>;
}

function Money({ r, room, reload }: { r: Resident; room: Row | undefined; reload: () => void }) {
  const { can } = useSession(), write = can('fees.write'), owner = can('approvals.decide'), [notice, say] = useNotice();
  const account = useLoad<Account>(`/students/${r.id}/account`), invoices = useLoad<{ items: Row[] }>(`/invoices?student=${r.id}&pageSize=100`), payments = useLoad<{ items: Row[] }>(`/payments?student=${r.id}&pageSize=100`);
  const [open, setOpen] = useState<{ kind: 'item' | 'price' | 'end' | 'deposit' | 'undo'; row?: Row; key?: string } | null>(null), [reversing, setReversing] = useState<Row | null>(null), close = () => setOpen(null), row = open?.row;
  const done = (text: string) => { say(text); reload(); account.reload(); invoices.reload(); payments.reload(); };
  const a = account.data;
  const plan: Column<Row>[] = [
    { id: 'label', header: 'Item', cell: (p) => <strong>{p.label}</strong> },
    { id: 'price', header: 'Price', money: true, cell: (p) => <>{p.current === null ? 'Not started' : money(p.kind === 'discount' ? -p.current : p.current)}{p.prices.filter((x: Row) => x.starts_on > today()).map((x: Row) => <small key={x.starts_on}><br />{money(x.amount)} from {showDate(x.starts_on)}</small>)}</> },
    { id: 'how', header: 'Charged', cell: (p) => (p.billing === 'metered' ? 'For each unit on the meter' : p.prorate ? 'Monthly, by the day in part months' : 'Monthly, in full') },
    { id: 'actions', header: 'Actions', cell: (p) => (p.ended_on ? `Ends ${showDate(p.ended_on)}` : write && (p.kind !== 'discount' || owner) ? <div className="actions"><button type="button" className="quiet" aria-label={`Change price of ${p.label}`} onClick={() => setOpen({ kind: 'price', row: p })}>Change price</button><button type="button" className="quiet" aria-label={`End ${p.label}`} onClick={() => setOpen({ kind: 'end', row: p })}>End</button></div> : 'None') },
  ];
  return <>{notice}
    {a && <section className="panel"><dl className="ages"><div><dt>Owes</dt><dd>{money(a.due)}</dd></div><div><dt>Credit</dt><dd>{money(a.credit)}</dd></div><div><dt>Deposit held</dt><dd>{money(a.deposit)}</dd></div></dl></section>}
    <section className="panel"><h2>Fee plan</h2>
      {r.plan.filter((p) => !p.ended).length ? <StaticTable<Row> name="Fee plan" empty="" rows={r.plan.filter((p) => !p.ended)} columns={plan} /> : <p>No fee plan yet, so this resident cannot be invoiced.</p>}
      {write && <div className="actions"><button type="button" className="quiet" onClick={() => setOpen({ kind: 'item' })}>Add to plan</button></div>}</section>
    <section className="panel"><h2>Invoices</h2><StaticTable<Row> name="Invoices" empty="No invoices yet." rows={invoices.data?.items ?? []} columns={invoiceColumns.slice(1)} /></section>
    <section className="panel"><h2>Payments</h2><StaticTable<Row> name="Payments" empty="No payments yet." rows={payments.data?.items ?? []} columns={paymentColumns(setReversing)} /></section>
    <section className="panel"><h2>Security deposit</h2>
      <p>A deposit is the resident's own money. It is not counted as fees.</p>
      {a && a.deposits.length > 0 && <StaticTable<Row> name="Deposit records" empty="" rows={a.deposits} columns={[
        { id: 'no', header: 'Number', cell: (d) => (d.kind === 'received' ? <Link to={`/print/deposit/${d.id}`}>{depositNo(d.number)}</Link> : depositNo(d.number)) }, { id: 'date', header: 'Date', cell: (d) => showDate(d.entry_date) },
        { id: 'what', header: 'Entry', cell: (d) => <>{ENTRIES[d.kind]}{d.reason && <><br /><small>{d.reason}</small></>}</> }, { id: 'amount', header: 'Amount', money: true, cell: (d) => money(d.amount) },
        { id: 'act', header: 'Actions', cell: (d) => (d.kind === 'received' ? d.reversed ? <Badge>Reversed</Badge> : write && a.deposit >= d.amount ? <button type="button" className="quiet" aria-label={`Reverse ${depositNo(d.number)}`} onClick={() => setOpen({ kind: 'undo', row: d })}>Reverse</button> : 'None' : 'None') }]} />}
      {a?.settlements.map((s) => <p key={s.id}><Link to={`/print/settlement/${s.id}`}>Check-out settlement {settlementNo(s.id)}</Link>, {showDate(s.settled_on)}, refunded {money(s.refund)}</p>)}
      {a?.checkout && <div className="message warn">A check-out prepared by {a.checkout.prepared_name} is waiting for the owner. Refund {money(a.checkout.refund)}. {owner && <Link to="/approvals?status=Pending">Review it</Link>}</div>}
      {write && <div className="actions"><button type="button" className="quiet" onClick={() => setOpen({ kind: 'deposit', key: formKey() })}>Receive deposit</button>{a && !a.checkout && (a.deposit > 0 || a.credit > 0) && <Link className="button quiet" to={`/residents/${r.id}/settle`}>{owner ? 'Settle at check-out' : 'Prepare check-out'}</Link>}</div>}</section>
    {open?.kind === 'item' && <FormDialog title="Add to plan" onClose={close} initial={{ kind: 'rent', label: '', billing: 'fixed', amount: room ? String(room.unit_rent / 100) : '', starts_on: room?.start ?? today(), prorate: true }} fields={[
      { name: 'kind', label: 'What is it for?', type: 'select', options: owner ? [...KINDS, ['discount', 'Monthly discount']] : KINDS }, { name: 'label', label: 'Name', optional: true, when: (v) => ['custom', 'discount'].includes(v.kind) },
      { name: 'billing', label: 'How is it charged?', type: 'select', options: [['fixed', 'The same every month'], ['metered', 'By meter reading']], when: (v) => v.kind !== 'discount' }, { name: 'amount', label: 'Price', type: 'money', help: 'For a month, or for one unit if metered.' },
      { name: 'starts_on', label: 'Starts on', type: 'date' }, { name: 'prorate', label: 'Charge part months by the day', type: 'check', when: (v) => v.billing === 'fixed' || v.kind === 'discount' }]}
      note={room ? `Room rate for ${room.unit_name}: ${money(room.unit_rent)}. Check the price for this resident.` : undefined}
      onSave={async (v) => { await api(`/students/${r.id}/plan`, 'POST', { ...v, billing: v.kind === 'discount' ? 'fixed' : v.billing, prorate: Boolean(v.prorate) }); done('Added to the plan.'); }} />}
    {open?.kind === 'price' && <FormDialog title={`Change price of ${row!.label}`} onClose={close} initial={{ amount: '', starts_on: '' }} fields={[{ name: 'amount', label: 'New price', type: 'money' }, { name: 'starts_on', label: 'From', type: 'date' }]} note="A month uses the price in force on its first billed day. Invoices already made do not change."
      onSave={async (v) => { await api(`/plan-items/${row!.id}/prices`, 'POST', v); done('New price saved.'); }} />}
    {open?.kind === 'end' && <FormDialog title={`End ${row!.label}`} submit="End item" onClose={close} initial={{ ended_on: '' }} fields={[{ name: 'ended_on', label: 'First day it is not charged', type: 'date' }]} onSave={async (v) => { await api(`/plan-items/${row!.id}/end`, 'POST', v); done('Item ended.'); }} />}
    {open?.kind === 'deposit' && <FormDialog title="Receive deposit" onClose={close} initial={{ amount: '', method: 'Cash', date: today(), reference: '' }} fields={[{ name: 'amount', label: 'Amount', type: 'money' }, { name: 'method', label: 'Paid by', type: 'select', options: METHODS }, { name: 'date', label: 'Date', type: 'date' }, { name: 'reference', label: 'Reference', optional: true }]}
      onSave={async (v) => { await api('/deposits', 'POST', { ...v, student_id: r.id, request_key: open.key }); done('Deposit saved.'); }} />}
    {open?.kind === 'undo' && <AskOwner type="reverse_deposit" id={row!.id} title={`Reverse ${depositNo(row!.number)}, ${money(row!.amount)}?`} action="Reverse deposit" onClose={close} onDone={done} />}
    {reversing && <Reverse payment={reversing} onClose={() => setReversing(null)} onDone={done} />}
  </>;
}

const paisa = (v: string) => (/^\d{1,8}(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : 0);
export function Settle() {
  const { can } = useSession(), owner = can('approvals.decide'), [sent, setSent] = useState(false);
  const { id } = useParams(), go = useNavigate(), resident = useLoad<Resident>(`/students/${id}`), { data: p, error } = useLoad<{ deposit: number; credit: number; due: number; dues: number; still_due: number }>(`/students/${id}/settlement`);
  const [v, setV] = useState<Values>({ method: 'Cash', date: today(), reference: '', reason: '' }), [cuts, setCuts] = useState<{ label: string; amount: string }[]>([]), [key] = useState(formKey), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  useUnsaved((cuts.length > 0 || Boolean(v.reason)) && !busy && !sent);
  if (error || resident.error) return <Problem>{error || resident.error}</Problem>;
  if (!p || !resident.data) return <p>Loading…</p>;
  if (sent) return <><PageHead title="Check-out sent to the owner" /><section className="panel"><p>Nothing has been paid out yet. Wait for the owner's approval before you hand over any money. You can follow it on the Approvals page.</p><div className="actions"><Link className="button" to={`/residents/${id}`}>Back to {resident.data.name}</Link><Link to="/approvals">Open approvals</Link></div></section></>;
  const taken = cuts.reduce((n, c) => n + paisa(c.amount), 0), left = p.deposit - p.dues, refund = left - taken + p.credit, set = (k: string) => (x: string) => setV((s) => ({ ...s, [k]: x }));
  const line = (label: string, amount: number, total = false) => <tr className={total ? 'total' : ''}><th scope="row">{label}</th><td className="money">{money(amount)}</td></tr>;
  return <>
    <PageHead title={`${owner ? 'Check-out settlement' : 'Prepare check-out'} for ${resident.data.name}`} />
    <form noValidate onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setProblem('');
      try { const r = await api<{ status: string; settlement_id: number | null }>(`/students/${id}/settlement`, 'POST', { ...v, date: owner ? v.date : null, deductions: cuts, request_key: key }); if (r.settlement_id) go(`/print/settlement/${r.settlement_id}`); else setSent(true); } catch (x) { setProblem((x as Error).message); setBusy(false); }
    }}>
      {problem && <Problem>{problem}</Problem>}
      <section className="panel"><h2>Deductions for damage or loss</h2>
        {cuts.map((c, i) => <div className="cut" key={i}><Field spec={{ name: 'label', label: 'Deduction for' }} value={c.label} onChange={(label) => setCuts(cuts.map((x, j) => (j === i ? { ...x, label } : x)))} /><Field spec={{ name: 'amount', label: 'Amount', type: 'money' }} value={c.amount} onChange={(amount) => setCuts(cuts.map((x, j) => (j === i ? { ...x, amount } : x)))} />
          <button type="button" className="quiet" aria-label={`Remove deduction ${i + 1}`} onClick={() => setCuts(cuts.filter((_, j) => j !== i))}>Remove</button></div>)}
        <div className="actions"><button type="button" className="quiet" onClick={() => setCuts([...cuts, { label: '', amount: '' }])}>Add a deduction</button></div></section>
      <section className="panel"><h2>What happens</h2><table className="sums"><tbody>{line('Deposit held', p.deposit)}{p.credit > 0 && line('Credit from earlier payments', p.credit)}{line('Unpaid fees taken from the deposit', -p.dues)}{line('Deductions', -taken)}{line('Refund to the resident', refund, true)}{p.still_due > 0 && line('Fees still unpaid after this', p.still_due)}</tbody></table>
        <div className="fields spaced"><Field spec={{ name: 'method', label: 'Refund paid by', type: 'select', options: METHODS }} value={v.method} onChange={set('method')} />{owner && <Field spec={{ name: 'date', label: 'Date', type: 'date' }} value={v.date} onChange={set('date')} />}<Field spec={{ name: 'reference', label: 'Reference', optional: true }} value={v.reference} onChange={set('reference')} /><Field spec={{ name: 'reason', label: 'Reason', help: 'For example, end of stay.' }} value={v.reason} onChange={set('reason')} /></div>
        {taken > left && <Problem>The deductions are more than the deposit that is left.</Problem>}</section>
      <p className="page-note">{owner ? 'Check every amount with the resident. A settlement cannot be changed after it is saved.' : 'Nothing is final until the owner approves. If a payment or charge is added before then, prepare the check-out again.'} It does not end the booking. The check-out page does that.</p>
      <div className="actions"><button disabled={busy || taken > left || !v.reason.trim()}>{busy ? 'Saving…' : owner ? `Save and refund ${money(refund)}` : 'Send to the owner for approval'}</button><Link to={`/residents/${id}`}>Go back</Link></div>
    </form></>;
}

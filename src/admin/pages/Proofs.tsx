import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { DataTable, type Column } from '../DataTable.tsx';
import { Photos } from '../photos.tsx';
import { Badge, FormDialog, money, PageHead, receiptNo, showDate, showTime, useNotice } from '../ui.tsx';
import type { Row } from './Billing.tsx';

export function Proofs() {
  const [open, setOpen] = useState<{ row: Row; approve: boolean } | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice(), row = open?.row;
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'who', header: 'Resident', cell: (p) => <><Link to={`/residents/${p.student_id}`}><strong>{p.student_name}</strong></Link><br /><small>sent {showTime(p.created_at)}</small></> }, { id: 'amount', header: 'Amount', money: true, cell: (p) => money(p.amount) },
    { id: 'how', header: 'Says they paid', cell: (p) => <>{p.method}, {showDate(p.paid_on)}<br /><small>Reference {p.reference}</small>{Boolean(p.seen_before) && <><br /><Badge>Reference used before</Badge></>}</> }, { id: 'photos', header: 'Photo', cell: (p) => (p.photos.length ? <Photos items={p.photos} label={`Payment proof of ${p.student_name}`} /> : 'None') },
    { id: 'state', header: 'Status', cell: (p) => (p.status === 'Waiting' ? <div className="actions"><button type="button" aria-label={`Approve ${money(p.amount)} from ${p.student_name}`} onClick={() => setOpen({ row: p, approve: true })}>Approve</button><button type="button" className="quiet" aria-label={`Refuse ${money(p.amount)} from ${p.student_name}`} onClick={() => setOpen({ row: p, approve: false })}>Refuse</button></div>
      : <><Badge>{p.status}</Badge>{p.payment_id && <> <Link to={`/print/receipt/${p.payment_id}`}>{receiptNo(p.receipt_no)}</Link></>}<br /><small>by {p.decided_name}{p.note && `. ${p.note}`}</small></>) }], []);
  return <><PageHead title="Payment proofs" /><p className="page-note">Residents send these from the portal. The money counts only after you approve it, so first check that it reached the account.</p>{notice}
    <DataTable<Row> endpoint="/payment-proofs" name="Payment proofs" columns={columns} searchLabel="Search by resident or reference" empty="No payment proofs yet." refresh={turn} filters={[{ name: 'status', label: 'Status', options: ['Waiting', 'Approved', 'Rejected'].map((s) => [s, s] as const) }]} />
    {open && <FormDialog key={row!.id} title={open.approve ? `Approve ${money(row!.amount)} from ${row!.student_name}` : `Refuse ${money(row!.amount)} from ${row!.student_name}`} submit={open.approve ? 'Approve and record payment' : 'Refuse'} onClose={() => setOpen(null)} initial={{ date: row!.paid_on, note: '' }}
      fields={open.approve ? [{ name: 'date', label: 'Date the money arrived', type: 'date' }, { name: 'note', label: 'Note', optional: true }] : [{ name: 'note', label: 'Reason', help: 'The resident sees this.' }]} note={open.approve ? `${row!.seen_before ? 'This reference was used before. Make sure it is not the same transfer. ' : ''}A receipt is made and the resident's dues go down.` : undefined}
      onSave={async (v) => { await api(`/payment-proofs/${row!.id}/decision`, 'POST', { approve: open.approve, ...v }); say(open.approve ? 'Payment recorded.' : 'Payment proof refused.'); setTurn((n) => n + 1); }} />}</>;
}

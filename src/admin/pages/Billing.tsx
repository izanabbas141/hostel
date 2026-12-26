import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../shared/api.ts';
import { useSession } from '../session.ts';
import { DataTable, StaticTable, type Column } from '../DataTable.tsx';
import { Badge, ConfirmDialog, Dialog, Field, FormDialog, formKey, invoiceNo, money, PageHead, plural, Problem, receiptNo, showDate, showMonth, showTime, today, useLoad, useNotice, useUnsaved, type Values } from '../ui.tsx';

export type Row = Values & { id: number };
export const METHODS = ['Cash', 'Bank transfer', 'JazzCash', 'Easypaisa'].map((m) => [m, m] as const);
const paidOn = (p: Row) => (p.paid_on ? showDate(p.paid_on) : 'Not recorded');

export const invoiceColumns: Column<Row>[] = [
  { id: 'resident', header: 'Resident', sort: 'resident', cell: (i) => <strong>{i.student_name}</strong> },
  { id: 'number', header: 'Invoice', sort: 'number', cell: (i) => <Link to={`/invoices/${i.id}`}>{i.number ? invoiceNo(i.number) : 'Draft'}</Link> },
  { id: 'month', header: 'Month', sort: 'month', cell: (i) => showMonth(i.month) },
  { id: 'due', header: 'Due date', sort: 'due', cell: (i) => (i.due_date ? showDate(i.due_date) : 'Not set') },
  { id: 'total', header: 'Total', sort: 'total', money: true, cell: (i) => money(i.total) },
  { id: 'balance', header: 'Balance', sort: 'balance', money: true, cell: (i) => money(i.state === 'Issued' ? i.balance : 0) },
  { id: 'status', header: 'Status', cell: (i) => <Badge>{i.status}</Badge> },
];

const DONE: Record<string, string> = { reverse_payment: 'Payment reversed.', reverse_deposit: 'Deposit reversed.', discount: 'Discount given.', cancel_invoice: 'Invoice cancelled.' };
/** Asks for a reversal, discount or cancellation. The owner's own request takes effect at once. */
export function AskOwner({ type, id, title, action, balance, onClose, onDone }: { type: string; id: number; title: string; action: string; balance?: number; onClose: () => void; onDone: (text: string) => void }) {
  const { can } = useSession(), owner = can('approvals.decide');
  return <FormDialog title={title} submit={owner ? action : 'Ask the owner'} onClose={onClose} initial={{ amount: '', reason: '' }}
    fields={[...(type === 'discount' ? [{ name: 'amount', label: 'Discount', type: 'money', help: `The balance is ${money(balance!)}.` } as const] : []), { name: 'reason', label: 'Reason', type: 'textarea' }]}
    note={owner ? 'The reason is kept in the audit log.' : 'Nothing changes until the owner approves.'}
    onSave={async (v) => {
      const r = await api<{ status: string }>('/approvals', 'POST', { type, subject_id: id, reason: v.reason, ...(type === 'discount' ? { amount: v.amount } : {}) });
      onDone(r.status === 'Approved' ? DONE[type]! : 'Sent to the owner for approval.');
    }} />;
}

export function Invoices() {
  const { can } = useSession(), [late, setLate] = useState(false), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  return <>
    <PageHead title="Invoices">{can('fees.write') && <><button type="button" className="quiet" onClick={() => setLate(true)}>Add late fees</button><Link className="button" to="/invoices/new">Create monthly invoices</Link></>}</PageHead>{notice}
    <DataTable<Row> endpoint="/invoices" name="Invoices" columns={invoiceColumns} searchLabel="Search by resident or invoice number" empty="No invoices yet." refresh={turn}
      filters={[{ name: 'status', label: 'Status', options: ['Draft', 'Issued', 'Partly paid', 'Paid', 'Overdue', 'Cancelled'].map((s) => [s, s] as const) }]} />
    {late && <LateFees onClose={() => setLate(false)} onDone={(n) => { say(`Late fee added to ${plural(n, 'invoice')}.`); setTurn((t) => t + 1); }} />}
  </>;
}

function LateFees({ onClose, onDone }: { onClose: () => void; onDone: (n: number) => void }) {
  const { data, error } = useLoad<{ amount: number | null; grace_days: number | null; items: Row[] }>('/late-fees'), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  return <Dialog title="Add late fees" onClose={onClose}>{(close) => <>
    {(error || problem) && <Problem>{error || problem}</Problem>}
    {data && (data.amount === null ? <p>The late fee is not set. The owner can set it on the Settings page.</p>
      : !data.items.length ? <p>No overdue invoice is waiting for a late fee.</p>
        : <><p>{money(data.amount)} will be added once to each of these overdue invoices.</p>
          <ul className="plain">{data.items.map((i) => <li key={i.id}>{i.student_name}, {showMonth(i.month)}, due {showDate(i.due_date)}, balance {money(i.balance)}</li>)}</ul></>)}
    <div className="actions end"><button type="button" className="quiet" onClick={close}>Close</button>
      {data?.amount != null && data.items.length > 0 && <button type="button" disabled={busy} onClick={async () => {
        setBusy(true); setProblem('');
        try { const r = await api<{ added: number }>('/late-fees', 'POST', { invoice_ids: data.items.map((i) => i.id) }); onDone(r.added); onClose(); } catch (e) { setProblem((e as Error).message); setBusy(false); }
      }}>Add to {plural(data.items.length, 'invoice')}</button>}</div></>}</Dialog>;
}

interface Built { student_id: number; name: string; days: number; total: number; lines: { label: string; detail: string; amount: number }[]; problems: { text: string; reading?: { item_id: number; label: string; previous: number | null } }[] }
interface Preview { month: string; ready: Built[]; waiting: Built[]; total: number; existing: number; due_date: string | null }

export function NewInvoices() {
  const [params] = useSearchParams(), [month, setMonth] = useState(params.get('month') ?? today().slice(0, 7)), [due, setDue] = useState(''), [draft, setDraft] = useState(false), [reading, setReading] = useState<{ item_id: number; label: string; previous: number | null; name: string } | null>(null);
  const { data, error, reload, loading } = useLoad<Preview>(`/invoice-runs/preview?month=${month}`), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), go = useNavigate();
  useEffect(() => { if (data) setDue(data.due_date ?? ''); }, [data?.month, data?.due_date]);
  return <>
    <PageHead title="Create monthly invoices" />
    {(error || problem) && <Problem retry={reload}>{error || problem}</Problem>}
    <section className="panel"><div className="fields">
      <Field spec={{ name: 'month', label: 'Month', type: 'month' }} value={month} onChange={(m) => { if (m) setMonth(m); }} />
      <Field spec={{ name: 'due', label: 'Due date', type: 'date', help: data && !data.due_date ? 'The usual due day is not set in Settings, so choose the date here.' : undefined }} value={due} onChange={setDue} />
      <Field spec={{ name: 'draft', label: 'Save as drafts, to issue later', type: 'check' }} value={draft} onChange={setDraft} />
    </div></section>
    {data && <>
      {data.existing > 0 && <p className="page-note">{plural(data.existing, 'invoice')} for {showMonth(data.month)} already exist and will not be made again.</p>}
      {data.waiting.length > 0 && <section className="panel"><h2>{plural(data.waiting.length, 'resident')} not ready</h2><ul className="todo">{data.waiting.map((w) => <li key={w.student_id}>
        <span><strong>{w.name}</strong><br />{w.problems.map((p) => p.text).join('. ')}</span>
        <span className="actions">{w.problems.filter((p) => p.reading).map((p) => <button type="button" className="quiet" key={p.reading!.item_id} onClick={() => setReading({ ...p.reading!, name: w.name })}>Enter {p.reading!.label.toLowerCase()} reading</button>)}
          <Link to={`/residents/${w.student_id}`}>Open fee plan</Link></span></li>)}</ul></section>}
      <section className="panel"><h2>Ready: {plural(data.ready.length, 'invoice')}, {money(data.total)}</h2>
        {data.ready.length ? <StaticTable<Built & { id: number }> name="Invoices to create" empty="" rows={data.ready.map((r) => ({ ...r, id: r.student_id }))} columns={[
          { id: 'name', header: 'Resident', cell: (r) => <strong>{r.name}</strong> }, { id: 'days', header: 'Days staying', cell: (r) => r.days },
          { id: 'lines', header: 'Charges', cell: (r) => <ul className="plain">{r.lines.map((l, i) => <li key={i}>{l.label} {money(l.amount)}{l.detail && ` (${l.detail})`}</li>)}</ul> },
          { id: 'total', header: 'Total', money: true, cell: (r) => <strong>{money(r.total)}</strong> }]} />
          : <p>{data.waiting.length ? 'Nobody is ready yet.' : 'Everyone staying this month already has an invoice.'}</p>}
      </section>
      <div className="actions"><button type="button" disabled={busy || loading || !due || !data.ready.length} onClick={async () => {
        setBusy(true); setProblem('');
        try {
          await api('/invoice-runs', 'POST', { month, due_date: due, draft, expected_count: data.ready.length, expected_total: data.total });
          go(`/invoices?${draft ? 'status=Draft' : `sort=number&dir=desc`}`);
        } catch (e) { setProblem((e as Error).message); setBusy(false); reload(); }
      }}>{busy ? 'Saving…' : `${draft ? 'Save' : 'Issue'} ${plural(data.ready.length, draft ? 'draft' : 'invoice')}`}</button><span>{due ? 'Nothing is saved until you press this.' : 'Choose a due date first.'}</span></div>
    </>}
    {reading && <FormDialog title={`${reading.label} reading for ${reading.name}`} onClose={() => setReading(null)} initial={{ previous: reading.previous === null ? '' : String(reading.previous / 100), current: '' }}
      fields={[{ name: 'previous', label: 'Previous reading', type: 'number' }, { name: 'current', label: 'Current reading', type: 'number' }]} note={`For ${showMonth(month)}.`}
      onSave={async (v) => { await api(`/plan-items/${reading.item_id}/readings`, 'PUT', { ...v, month }); reload(); }} />}
  </>;
}

interface Invoice extends Row { lines: Row[]; payments: Row[]; pending: Row[] }
export function InvoicePage() {
  const { id } = useParams(), { data: i, error, reload } = useLoad<Invoice>(`/invoices/${id}`), { can } = useSession(), [notice, say] = useNotice();
  const [open, setOpen] = useState<'charge' | 'due' | 'issue' | 'discount' | 'cancel' | 'discard' | null>(null), close = () => setOpen(null), done = (t: string) => { say(t); reload(); };
  if (error) return <Problem retry={reload}>{error}</Problem>;
  if (!i) return <p>Loading…</p>;
  const write = can('fees.write'), owes = i.state === 'Issued' && i.balance > 0;
  return <>
    <PageHead title={i.number ? invoiceNo(i.number) : 'Draft invoice'}>
      {owes && write && <Link className="button" to={`/payments/new?resident=${i.student_id}&invoice=${i.id}`}>Record payment</Link>}
      {i.state === 'Draft' && write && <><button type="button" onClick={() => setOpen('issue')}>Issue invoice</button><button type="button" className="quiet" onClick={() => setOpen('discard')}>Discard draft</button></>}
      {i.number && <Link className="button quiet" to={`/print/invoice/${i.id}`}>Print</Link>}</PageHead>{notice}
    {i.pending.map((p) => <div className="message warn" key={p.id}>Waiting for the owner: {p.type === 'discount' ? `discount of ${money(p.amount)}` : 'cancel this invoice'}. {p.reason}</div>)}
    <section className="panel"><dl><dt>Resident</dt><dd><Link to={`/residents/${i.student_id}`}>{i.student_name}</Link></dd><dt>Month</dt><dd>{showMonth(i.month)}{i.imported ? ', imported from the old records' : ''}</dd>
      <dt>Status</dt><dd><Badge>{i.status}</Badge></dd><dt>Due date</dt><dd>{i.due_date ? showDate(i.due_date) : 'Not set'} {i.state !== 'Cancelled' && write && <button type="button" className="link inline" onClick={() => setOpen('due')}>Change</button>}</dd></dl></section>
    <section className="panel"><h2>Charges</h2>
      <table className="sums"><tbody>{i.lines.map((l) => <tr key={l.id}><th scope="row">{l.label}{l.detail && <small>{l.detail}</small>}</th><td className="money">{money(l.amount)}</td></tr>)}
        <tr className="total"><th scope="row">Total</th><td className="money">{money(i.total)}</td></tr><tr><th scope="row">Paid</th><td className="money">{money(-i.paid)}</td></tr><tr className="total"><th scope="row">Balance</th><td className="money">{money(i.balance)}</td></tr></tbody></table>
      {i.state !== 'Cancelled' && write && <div className="actions"><button type="button" className="quiet" onClick={() => setOpen('charge')}>Add a charge</button>
        {owes && <button type="button" className="quiet" onClick={() => setOpen('discount')}>Give a discount</button>}{i.state === 'Issued' && !i.paid && <button type="button" className="quiet bad-text" onClick={() => setOpen('cancel')}>Cancel invoice</button>}</div>}</section>
    <section className="panel"><h2>Payments</h2>{i.payments.length ? <StaticTable<Row> name="Payments" empty="" rows={i.payments} columns={[
      { id: 'no', header: 'Receipt', cell: (p) => <Link to={`/print/receipt/${p.id}`}>{receiptNo(p.receipt_no)}</Link> }, { id: 'date', header: 'Date', cell: paidOn },
      { id: 'method', header: 'Method', cell: (p) => (p.kind === 'reversal' ? 'Reversal' : p.method) }, { id: 'amount', header: 'Amount', money: true, cell: (p) => money(p.amount) }]} /> : <p>Nothing has been paid yet.</p>}</section>
    {open === 'charge' && <FormDialog title="Add a charge" onClose={close} initial={{ label: '', amount: '' }} fields={[{ name: 'label', label: 'What is it for?' }, { name: 'amount', label: 'Amount', type: 'money' }]} note="A charge cannot be edited after it is saved."
      onSave={async (v) => { await api(`/invoices/${i.id}/charges`, 'POST', v); done('Charge added.'); }} />}
    {(open === 'due' || open === 'issue') && <FormDialog title={open === 'issue' ? 'Issue invoice' : 'Change due date'} submit={open === 'issue' ? 'Issue invoice' : 'Save'} onClose={close} initial={{ due_date: i.due_date ?? '' }} fields={[{ name: 'due_date', label: 'Due date', type: 'date' }]}
      onSave={async (v) => { await (open === 'issue' ? api(`/invoices/${i.id}/issue`, 'POST', v) : api(`/invoices/${i.id}/due-date`, 'PUT', v)); done(open === 'issue' ? 'Invoice issued.' : 'Due date saved.'); }} />}
    {open === 'discount' && <AskOwner type="discount" id={i.id} title="Give a discount" action="Give discount" balance={i.balance} onClose={close} onDone={done} />}
    {open === 'cancel' && <AskOwner type="cancel_invoice" id={i.id} title="Cancel this invoice" action="Cancel invoice" onClose={close} onDone={done} />}
    {open === 'discard' && <ConfirmDialog title="Discard this draft?" action="Discard draft" danger onClose={close} onConfirm={async () => { await api(`/invoices/${i.id}/discard`, 'POST'); done('Draft discarded.'); }}>You can create the invoice again for this month.</ConfirmDialog>}
  </>;
}

export function Payments() {
  const { can } = useSession(), [reversing, setReversing] = useState<Row | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  const columns = useMemo(() => [{ id: 'resident', header: 'Resident', sort: 'resident', cell: (p: Row) => <strong>{p.student_name}</strong> }, ...paymentColumns(setReversing)], []);
  return <>
    <PageHead title="Payments">{can('fees.write') && <Link className="button" to="/payments/new">Record payment</Link>}</PageHead>{notice}
    <DataTable<Row> endpoint="/payments" name="Payments" columns={columns} searchLabel="Search by resident, receipt or reference" empty="No payments yet." refresh={turn} filters={[{ name: 'method', label: 'Method', options: [...METHODS, ['Deposit', 'Deposit'], ['Imported', 'Imported']] }]} />
    {reversing && <Reverse payment={reversing} onClose={() => setReversing(null)} onDone={(t) => { say(t); setTurn((n) => n + 1); }} />}
  </>;
}
export const paymentColumns = (reverse: (p: Row) => void): Column<Row>[] => [
  { id: 'receipt', header: 'Receipt', sort: 'receipt', cell: (p) => <Link to={`/print/receipt/${p.id}`}>{receiptNo(p.receipt_no)}</Link> }, { id: 'date', header: 'Date', sort: 'date', cell: paidOn },
  { id: 'method', header: 'Method', cell: (p) => <>{p.method}{p.reference && <><br /><small>{p.reference}</small></>}</> }, { id: 'amount', header: 'Amount', sort: 'amount', money: true, cell: (p) => money(p.amount) },
  { id: 'by', header: 'Received by', cell: (p) => p.received_name },
  { id: 'status', header: 'Status', cell: (p) => (p.kind === 'reversal' ? <>Reverses {receiptNo(p.reverses_no)}<br /><small>{p.reason}</small></> : p.kind === 'refund' ? 'Refund' : p.reversed ? <Badge>Reversed</Badge> : p.reversal_asked ? <Badge>Reversal asked</Badge>
    : p.method === 'Deposit' ? 'From deposit' : <button type="button" className="quiet" aria-label={`Reverse ${receiptNo(p.receipt_no)}`} onClick={() => reverse(p)}>Reverse</button>) },
];
export const Reverse = ({ payment: p, onClose, onDone }: { payment: Row; onClose: () => void; onDone: (t: string) => void }) =>
  <AskOwner type="reverse_payment" id={p.id} title={`Reverse ${receiptNo(p.receipt_no)}, ${money(p.amount)}?`} action="Reverse payment" onClose={onClose} onDone={onDone} />;

/** One screen: find the resident, enter the amount, save and print. */
export function NewPayment() {
  const [params] = useSearchParams(), go = useNavigate(), invoice = params.get('invoice');
  const [v, setV] = useState<Values>({ student_id: params.get('resident') ?? '', amount: '', method: 'Cash', date: today(), reference: '' }), [key] = useState(formKey), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const { data: account } = useLoad<{ due: number; credit: number } | null>(v.student_id ? `/students/${v.student_id}/account` : null), resident = useLoad<Row>(params.get('resident') ? `/students/${params.get('resident')}` : null);
  useUnsaved(Boolean(v.amount) && !busy);
  const paisa = Math.round(Number(v.amount) * 100), set = (name: string) => (x: string) => { setV((s) => ({ ...s, [name]: x })); setErrors(({ [name]: _, ...rest }) => rest); };
  const save = async (print: boolean) => {
    if (busy) return;
    const missing = Object.fromEntries((['student_id', 'amount'] as const).filter((k) => !String(v[k]).trim()).map((k) => [k, 'This is required.']));
    setErrors(missing); setProblem('');
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const p = await api<Row>('/payments', 'POST', { ...v, invoice_id: invoice && v.student_id === params.get('resident') ? invoice : null, request_key: key });
      go(print ? `/print/receipt/${p.id}?print=1` : '/payments');
    } catch (e: any) { setErrors(e.fields ?? {}); setProblem(e.message); setBusy(false); }
  };
  return <>
    <PageHead title="Record payment" />
    <form className="panel" noValidate onSubmit={(e) => { e.preventDefault(); void save(true); }}>
      {problem && <Problem>{problem}</Problem>}
      <div className="fields">
        <Field spec={{ name: 'student_id', label: 'Resident', type: 'lookup', source: '/students', show: (s) => `${s.name}, ${s.phone}`, current: resident.data?.name }} value={v.student_id} error={errors.student_id} onChange={set('student_id')} />
        <Field spec={{ name: 'amount', label: 'Amount received', type: 'money' }} value={v.amount} error={errors.amount} onChange={set('amount')} />
        <Field spec={{ name: 'method', label: 'Paid by', type: 'select', options: METHODS }} value={v.method} error={errors.method} onChange={set('method')} />
        <Field spec={{ name: 'date', label: 'Date', type: 'date' }} value={v.date} error={errors.date} onChange={set('date')} />
        <Field spec={{ name: 'reference', label: 'Reference', optional: true, help: 'For a transfer, the transaction number.' }} value={v.reference} error={errors.reference} onChange={set('reference')} />
      </div>
      {account && v.student_id && <p className="note" role="status">{account.due ? <>Owes {money(account.due)}. </> : 'Owes nothing. '}{account.credit > 0 && <>Has {money(account.credit)} in credit. </>}
        {paisa > 0 && (paisa > account.due ? `${money(paisa - account.due)} will be kept as credit for the next invoice.` : paisa < account.due ? `${money(account.due - paisa)} will still be due.` : 'This clears the balance.')}
        {account.due > 0 && paisa !== account.due && <button type="button" className="link inline" onClick={() => set('amount')(String(account.due / 100))}>Use the full balance</button>}</p>}
      <div className="actions end"><button type="button" className="quiet" disabled={busy} onClick={() => void save(false)}>Save only</button><button disabled={busy}>{busy ? 'Saving…' : 'Save and print'}</button></div>
    </form>
  </>;
}

const AGES = [['no_date', 'No due date'], ['current', 'Not overdue'], ['d30', '1 to 30 days'], ['d60', '31 to 60 days'], ['d61', 'Over 60 days']] as const;
export function Dues() {
  const { can } = useSession(), { data } = useLoad<{ totals: Record<string, number> }>('/dues?pageSize=1'), [asking, setAsking] = useState<Row | null>(null);
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'resident', header: 'Resident', sort: 'resident', cell: (d) => <><strong>{can('fees.read') ? <Link to={`/residents/${d.id}`}>{d.student_name}</Link> : d.student_name}</strong>{d.unit_name && <><br /><small>{d.unit_name}</small></>}</> },
    { id: 'balance', header: 'Owes', sort: 'balance', money: true, cell: (d) => <strong>{money(d.balance)}</strong> },
    ...AGES.map(([id, header]) => ({ id, header, sort: id, money: true, cell: (d: Row) => (d[id] ? money(d[id]) : '0') })),
    { id: 'remind', header: 'Reminder', cell: (d) => <button type="button" className="quiet" aria-label={`Prepare a reminder for ${d.student_name}`} onClick={() => setAsking(d)}>Prepare</button> },
  ], []);
  return <>
    <PageHead title="Dues" />
    {data && <section className="panel"><h2>{money(data.totals.balance!)} owed</h2><dl className="ages">{AGES.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{money(data.totals[k]!)}</dd></div>)}</dl></section>}
    <DataTable<Row> endpoint="/dues" name="Dues" columns={columns} searchLabel="Search by name or phone" empty="Nobody owes anything." filters={[{ name: 'age', label: 'Age', options: AGES }]} />
    {asking && <Reminder id={asking.id} onClose={() => setAsking(null)} />}
  </>;
}
function Reminder({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useLoad<{ name: string; phone: string; whatsapp: string | null; texts: Record<string, string> }>(`/dues/${id}/reminders`), [language, setLanguage] = useState('en'), [text, setText] = useState(''), [copied, setCopied] = useState(false);
  useEffect(() => { if (data) { setText(data.texts[language]!); setCopied(false); } }, [data, language]);
  return <Dialog title="WhatsApp reminder" onClose={onClose}>{(close) => <>
    {error && <Problem>{error}</Problem>}
    {data && <><div className="fields"><Field spec={{ name: 'language', label: 'Language', type: 'select', options: [['en', 'English'], ['ur', 'Urdu'], ['roman', 'Roman Urdu']] }} value={language} onChange={setLanguage} /></div>
      <div className="field reminder"><label htmlFor="reminder">Message to {data.name}, {data.phone}</label><textarea id="reminder" rows={7} dir={language === 'ur' ? 'rtl' : 'ltr'} lang={language === 'ur' ? 'ur' : 'en'} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <p className="note">Read it before you send it. This page does not send anything by itself.{!data.whatsapp && ' The phone number is not clear enough for a WhatsApp link, so copy the text instead.'}</p>
      <div className="actions end"><button type="button" className="quiet" onClick={close}>Close</button><button type="button" className="quiet" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy text'}</button>
        {data.whatsapp && <a className="button" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${data.whatsapp}?text=${encodeURIComponent(text)}`}>Open in WhatsApp</a>}</div></>}</>}</Dialog>;
}

const ASKS: Record<string, string> = { reverse_payment: 'Reverse payment', reverse_deposit: 'Reverse deposit', discount: 'Discount', cancel_invoice: 'Cancel invoice', check_out: 'Check-out' };
/** The figures exactly as staff prepared them. */
function CheckoutSums({ c }: { c: Values }) {
  const rows: [string, number, boolean?][] = [['Deposit held', c.deposit], ...(c.credit ? [['Credit', c.credit] as [string, number]] : []), ...(c.dues ? [['Unpaid fees', -c.dues] as [string, number]] : []),
    ...c.items.map((d: Values) => [`Deduction: ${d.label}`, -d.amount] as [string, number]), ['Refund to the resident', c.refund, true], ...(c.still_due ? [['Fees still unpaid', c.still_due] as [string, number]] : [])];
  return <><table className="sums"><tbody>{rows.map(([label, amount, total], i) => <tr key={i} className={total ? 'total' : ''}><th scope="row">{label}</th><td className="money">{money(amount)}</td></tr>)}</tbody></table><p>Refund by {c.method}{c.reference && `, ${c.reference}`}.</p></>;
}
export function Approvals() {
  const { can } = useSession(), owner = can('approvals.decide'), go = useNavigate(), [deciding, setDeciding] = useState<{ row: Row; approve: boolean } | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice();
  const parts: Values | null = deciding?.row.checkout ? JSON.parse(deciding.row.checkout) : null;
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'what', header: 'Request', cell: (a) => <><strong>{ASKS[a.type]} {a.subject}</strong><br />{a.student_name}{a.settlement_id && <><br /><Link to={`/print/settlement/${a.settlement_id}`}>Settlement slip</Link></>}</> }, { id: 'amount', header: 'Amount', money: true, cell: (a) => <>{money(a.amount)}{a.checkout && <><br /><small>refund</small></>}</> }, { id: 'reason', header: 'Reason', cell: (a) => a.reason },
    { id: 'by', header: 'Asked by', sort: 'at', cell: (a) => <>{a.requested_name}<br /><small>{showTime(a.requested_at)}</small></> },
    { id: 'status', header: 'Status', cell: (a) => (a.status === 'Pending' ? owner ? <div className="actions"><button type="button" onClick={() => setDeciding({ row: a, approve: true })}>Approve</button><button type="button" className="quiet" onClick={() => setDeciding({ row: a, approve: false })}>Reject</button></div> : <Badge>Waiting</Badge>
      : <><Badge>{a.status}</Badge><br /><small>{a.decided_name}{a.note && `: ${a.note}`}</small></>) },
  ], [owner]);
  return <>
    <PageHead title="Approvals" />{notice}<p className="page-note">{owner ? 'Reversals, discounts, cancellations and check-outs that staff have asked for.' : 'The owner decides reversals, discounts, cancellations and check-outs.'}</p>
    <DataTable<Row> endpoint="/approvals" name="Approvals" columns={columns} empty="No requests yet." refresh={turn} filters={[{ name: 'status', label: 'Status', options: [['Pending', 'Waiting'], ['Approved', 'Approved'], ['Rejected', 'Rejected']] }]} />
    {deciding && <FormDialog title={`${deciding.approve ? 'Approve' : 'Reject'}: ${ASKS[deciding.row.type]!.toLowerCase()} ${deciding.row.subject}`} submit={deciding.approve ? 'Approve' : 'Reject'} onClose={() => setDeciding(null)} initial={{ note: '' }}
      fields={[{ name: 'note', label: deciding.approve ? 'Note' : 'Why not?', type: 'textarea', optional: deciding.approve }]} note={<><p>{deciding.row.student_name}, asked by {deciding.row.requested_name}. {deciding.row.reason}</p>{parts ? <><CheckoutSums c={parts} />{deciding.approve && <p>Approving makes this final. It cannot be undone.</p>}</> : <p>{money(deciding.row.amount)}</p>}</>}
      onSave={async (v) => { const r = await api<{ settlement_id: number | null }>(`/approvals/${deciding.row.id}/decision`, 'POST', { approve: deciding.approve, note: v.note }); if (r.settlement_id) { go(`/print/settlement/${r.settlement_id}`); return; } say(deciding.approve ? 'Approved.' : 'Rejected.'); setTurn((n) => n + 1); }} />}
  </>;
}

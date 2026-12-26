import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Column as ReportColumn, Report } from '../../../shared/report.ts';
import { api } from '../../shared/api.ts';
import { useSite } from '../../shared/site.ts';
import { useSession } from '../session.ts';
import { DataTable, StaticTable, type Column } from '../DataTable.tsx';
import { PHOTO_TYPES as PHOTOS, tooBig } from '../photos.tsx';
import { Badge, ConfirmDialog, expenseNo, Field, FormDialog, formKey, money, PageHead, plural, Problem, showDate, showMonth, showTime, today, useLoad, useNotice, useUnsaved, type FieldSpec, type Values } from '../ui.tsx';
import { METHODS, type Row } from './Billing.tsx';

interface Options { categories: { id: number; name: string; key: string | null; active: number }[]; vendors: string[] }
const thisMonth = () => today().slice(0, 7);
/** Changes to one form's values, with errors cleared as each field is corrected. */
function useForm(initial: Values) {
  const [v, setV] = useState(initial), [errors, setErrors] = useState<Record<string, string>>({}), [problem, setProblem] = useState('');
  const set = (name: string) => (x: any) => { setV((s) => ({ ...s, [name]: x })); setErrors(({ [name]: _, ...rest }) => rest); };
  return { v, setV, set, errors, setErrors, problem, setProblem };
}

export const WARNED = ['Over budget', 'Fully used', 'Nearly used'];
/** Spending by category, largest first. The upright mark is the budget. */
export function SpendingBars({ rows, month }: { rows: { id: number; name: string; budget: number | null; spent: number; used: number | null; state: string }[]; month: string }) {
  const top = Math.max(1, ...rows.map((r) => Math.max(r.spent, r.budget ?? 0)));
  return <><ul className="spend">{rows.map((r) => <li key={r.id}><Link to={`/expenses?category=${r.id}&month=${month}`} title={`${r.name}: ${money(r.spent)} spent${r.budget ? `, budget ${money(r.budget)}` : ', no budget'}`}>
    <span className="spend-head"><b>{r.name}</b><span>{money(r.spent)}{r.budget ? <> of {money(r.budget)}, {r.used}%</> : ''} {WARNED.includes(r.state) && <Badge>{r.state}</Badge>}</span></span>
    <span className="track" aria-hidden="true">{r.spent > 0 && <i style={{ width: `${(r.spent / top) * 100}%` }} />}{r.budget && <u style={{ left: `${(r.budget / top) * 100}%` }} />}</span></Link></li>)}</ul>
    {rows.some((r) => r.budget) && <p className="legend"><span className="swatch" aria-hidden="true" /> spent <u aria-hidden="true" /> budget</p>}</>;
}

export function Expenses() {
  const { can, user } = useSession(), options = useLoad<Options>('/expense-options'), [params, setParams] = useSearchParams(), category = params.get('category'), month = params.get('month');
  const columns = useMemo<Column<Row>[]>(() => [
    { id: 'what', header: 'Expense', cell: (e) => <><strong>{e.description}</strong><br /><small>{[e.vendor_name, e.categories].filter(Boolean).join(', ')}</small></> },
    { id: 'number', header: 'Number', sort: 'number', cell: (e) => <Link to={`/expenses/${e.id}`}>{expenseNo(e.number)}</Link> }, { id: 'date', header: 'Date', sort: 'date', cell: (e) => showDate(e.spent_on) },
    { id: 'due', header: 'Pay by', sort: 'due', cell: (e) => (e.due_date ? showDate(e.due_date) : 'Not set') },
    { id: 'total', header: 'Amount', sort: 'total', money: true, cell: (e) => <>{money(e.total)}{category && e.part !== e.total && <><br /><small>{money(e.part)} in this category</small></>}</> },
    { id: 'by', header: 'Entered by', cell: (e) => e.entered_name },
    { id: 'state', header: 'Status', cell: (e) => <><Badge>{e.state}</Badge>{e.may_approve && <><br /><Link to={`/expenses/${e.id}`}>Decide</Link></>}</> },
  ], [category]);
  return <>
    <PageHead title={can('expenses.read') ? 'Expenses' : 'My expense requests'}>{can('expenses.read') && <Link className="button quiet" to="/expenses/monthly">Monthly bills</Link>}<Link className="button" to="/expenses/new">{can('expenses.write') ? 'Add expense' : 'Ask for an expense'}</Link></PageHead>
    {(category || month) && <p className="page-note">Showing {options.data?.categories.find((c) => String(c.id) === category)?.name ?? 'all categories'}{month && ` for ${showMonth(month)}`}. <button type="button" className="link inline" onClick={() => setParams({})}>Show all</button></p>}
    {options.data && <DataTable<Row> key={user.id} endpoint="/expenses" name="Expenses" columns={columns} searchLabel="Search by description, vendor or number" empty="No expenses yet." filters={[
      { name: 'status', label: 'Status', options: ['Waiting', 'Unpaid', 'Overdue', 'Paid', 'Rejected', 'Reversed'].map((s) => [s, s] as const) }, { name: 'category', label: 'Category', options: options.data.categories.filter((c) => !c.key || can('salaries.read')).map((c) => [String(c.id), c.name] as const) },
      { name: 'month', label: 'Month', options: lastMonths(24).map((m) => [m, showMonth(m)] as const) }]} />}
  </>;
}
function lastMonths(n: number) { const out: string[] = []; let [y, m] = thisMonth().split('-').map(Number) as [number, number]; for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (--m === 0) { m = 12; y--; } } return out; }

const paisa = (v: string) => (/^\d{1,8}(\.\d{1,2})?$/.test(String(v).trim()) ? Math.round(Number(v) * 100) : 0);
export function NewExpense() {
  const { can } = useSession(), [params] = useSearchParams(), options = useLoad<Options>('/expense-options'), monthly = useLoad<{ month: string; items: Row[] }>(params.get('monthly') ? `/recurring-bills?month=${params.get('month')}` : null), bill = monthly.data?.items.find((b) => String(b.id) === params.get('monthly'));
  const { v, setV, set, errors, setErrors, problem, setProblem } = useForm({ description: '', vendor: '', spent_on: today(), paid: 'yes', method: 'Cash', paid_on: today(), reference: '', due_date: '', notes: '' }), [parts, setParts] = useState([{ category_id: '', amount: '', note: '' }]);
  const [photo, setPhoto] = useState<File | null>(null), [key] = useState(formKey), [busy, setBusy] = useState(false), go = useNavigate(), total = parts.reduce((n, p) => n + paisa(p.amount), 0);
  useUnsaved(!busy && Boolean(v.description || parts.some((p) => p.amount)) && !(bill && parts[0]!.amount === String((bill.amount ?? 0) / 100)));
  useEffect(() => {
    if (!bill) return;
    const m = monthly.data!.month, due = `${m}-${String(bill.due_day).padStart(2, '0')}`, on = `${m}-01` > today() ? today() : m === thisMonth() ? today() : due;
    setV((s) => ({ ...s, description: `${bill.label}, ${showMonth(m)}`, vendor: bill.vendor ?? '', spent_on: on, paid: 'no', due_date: due < on ? '' : due }));
    setParts([{ category_id: String(bill.category_id), amount: bill.amount ? String(bill.amount / 100) : '', note: '' }]);
  }, [bill?.id]);
  const part = (i: number, change: Values) => { setParts(parts.map((p, j) => (j === i ? { ...p, ...change } : p))); setErrors({}); };
  const save = async () => {
    if (busy) return;
    const missing: Record<string, string> = {};
    if (!v.description.trim()) missing.description = 'This is required.';
    parts.forEach((p, i) => { if (!p.category_id) missing[`lines.${i}.category_id`] = 'Choose a category.'; if (!p.amount.trim()) missing[`lines.${i}.amount`] = 'This is required.'; });
    setErrors(missing); setProblem('');
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const r = await api<{ id: number }>('/expenses', 'POST', { description: v.description, vendor: v.vendor, spent_on: v.spent_on, notes: v.notes, lines: parts, request_key: key, due_date: v.paid === 'no' && v.due_date ? v.due_date : null,
        paid: v.paid === 'yes' ? { method: v.method, date: v.paid_on, reference: v.reference } : null, ...(bill ? { recurring_id: bill.id, recurring_month: monthly.data!.month } : {}), ...(params.get('complaint') ? { complaint_id: Number(params.get('complaint')) } : {}) });
      let failed = '';
      if (photo) await api(`/expenses/${r.id}/photo`, 'POST', photo).catch((e: Error) => { failed = e.message; });
      go(`/expenses/${r.id}`, { state: failed ? `The expense is saved, but the photo was not added. ${failed}` : null });
    } catch (e: any) { setErrors(e.fields ?? {}); setProblem(e.message); setBusy(false); }
  };
  const categories = (options.data?.categories ?? []).filter((c) => c.active && !c.key).map((c) => [String(c.id), c.name] as const);
  return <>
    <PageHead title={bill ? `${bill.label}, ${showMonth(monthly.data!.month)}` : can('expenses.write') ? 'Add expense' : 'Ask for an expense'} />
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {(problem || options.error) && <Problem>{problem || options.error}</Problem>}
      {params.get('complaint') && <p className="page-note">This bill will be linked to the complaint it repairs.</p>}
      <section className="panel"><h2>The bill</h2><div className="fields">
        <Field spec={{ name: 'description', label: 'What was it for?' }} value={v.description} error={errors.description} onChange={set('description')} />
        <Field spec={{ name: 'vendor', label: 'Vendor', optional: true, suggestions: options.data?.vendors }} value={v.vendor} error={errors.vendor} onChange={set('vendor')} />
        <Field spec={{ name: 'spent_on', label: 'Date of the bill', type: 'date', help: 'Spending counts in this month.' }} value={v.spent_on} error={errors.spent_on} onChange={set('spent_on')} />
      </div></section>
      <section className="panel"><h2>Amount{total > 0 && `: ${money(total)}`}</h2>
        {parts.map((p, i) => <div className="split-line" key={i}>
          <Field spec={{ name: 'category', label: 'Category', type: 'select', options: categories }} value={p.category_id} error={errors[`lines.${i}.category_id`]} onChange={(category_id) => part(i, { category_id })} />
          <Field spec={{ name: 'amount', label: 'Amount', type: 'money' }} value={p.amount} error={errors[`lines.${i}.amount`]} onChange={(amount) => part(i, { amount })} />
          <Field spec={{ name: 'note', label: 'Detail', optional: true }} value={p.note} onChange={(note) => part(i, { note })} />
          {parts.length > 1 && <button type="button" className="quiet" aria-label={`Remove part ${i + 1}`} onClick={() => setParts(parts.filter((_, j) => j !== i))}>Remove</button>}</div>)}
        <div className="actions"><button type="button" className="quiet" onClick={() => setParts([...parts, { category_id: '', amount: '', note: '' }])}>Split into another category</button></div></section>
      <section className="panel"><h2>Payment and photo</h2><div className="fields">
        <Field spec={{ name: 'paid', label: 'Is it paid?', type: 'select', options: [['yes', 'Paid in full'], ['no', 'Not paid yet']] }} value={v.paid} onChange={set('paid')} />
        {v.paid === 'yes' ? <><Field spec={{ name: 'method', label: 'Paid from', type: 'select', options: METHODS }} value={v.method} onChange={set('method')} /><Field spec={{ name: 'paid_on', label: 'Paid on', type: 'date' }} value={v.paid_on} error={errors['paid.date']} onChange={set('paid_on')} />
          <Field spec={{ name: 'reference', label: 'Reference', optional: true }} value={v.reference} onChange={set('reference')} /></> : <Field spec={{ name: 'due_date', label: 'Pay by', type: 'date', optional: true }} value={v.due_date} error={errors.due_date} onChange={set('due_date')} />}
        <div className="field"><label htmlFor="photo">Photo of the bill <span>(optional)</span></label><input id="photo" type="file" accept={PHOTOS} aria-invalid={Boolean(errors.photo)} aria-describedby="photo-help" onChange={(e) => { const f = e.target.files?.[0] ?? null, big = f && tooBig(f); if (big) e.target.value = ''; setPhoto(big ? null : f); setErrors(({ photo: _, ...rest }) => (big ? { ...rest, photo: big } : rest)); }} /><small id="photo-help" role="status" className={errors.photo ? 'field-error' : undefined}>{errors.photo ?? 'JPEG, PNG or WebP, up to 10 MB.'}</small></div>
        <Field spec={{ name: 'notes', label: 'Notes', type: 'textarea', optional: true }} value={v.notes} onChange={set('notes')} /></div></section>
      {!can('approvals.decide') && <p className="page-note">This waits for approval. It does not count as spending, and no payment is recorded, until then.</p>}
      <div className="actions"><button disabled={busy}>{busy ? 'Saving…' : can('approvals.decide') ? 'Save expense' : 'Send for approval'}</button><Link to="/expenses">Cancel</Link></div>
    </form></>;
}

export function ExpensePage() {
  const { id } = useParams(), { data: e, error, reload } = useLoad<Row>(`/expenses/${id}`), { can } = useSession(), [notice, say] = useNotice(), [open, setOpen] = useState<'approve' | 'reject' | 'pay' | 'reverse' | null>(null), [key, setKey] = useState(formKey), [problem, setProblem] = useState<string>(() => history.state?.usr ?? ''), [busy, setBusy] = useState(false);
  if (error) return <Problem retry={reload}>{error}</Problem>;
  if (!e) return <p>Loading…</p>;
  const left = e.total - e.paid, live = e.status === 'Approved' && !e.reversed && !e.reverses_id, close = () => setOpen(null), done = (t: string) => { say(t); setKey(formKey()); reload(); };
  return <>
    <PageHead title={`${expenseNo(e.number)}, ${e.description}`}>
      {e.may_approve && <><button type="button" onClick={() => setOpen('approve')}>Approve</button><button type="button" className="quiet" onClick={() => setOpen('reject')}>Reject</button></>}
      {live && left > 0 && can('expenses.write') && <button type="button" onClick={() => setOpen('pay')}>Pay this bill</button>}</PageHead>{notice}
    {problem && <Problem>{problem}</Problem>}
    {e.status === 'Pending' && !e.may_approve && <div className="message warn">Waiting for approval. It does not count as spending yet.</div>}
    {e.reversal_id && <div className="message warn">{e.reversal_status === 'Pending' ? 'A reversal is waiting for the owner:' : 'Reversed by'} <Link to={`/expenses/${e.reversal_id}`}>{expenseNo(e.reversal_no)}</Link></div>}
    <section className="panel"><dl><dt>Status</dt><dd><Badge>{e.state}</Badge></dd><dt>Date</dt><dd>{showDate(e.spent_on)}</dd>{e.vendor_name && <><dt>Vendor</dt><dd>{e.vendor_name}</dd></>}{e.due_date && <><dt>Pay by</dt><dd>{showDate(e.due_date)}</dd></>}
      {e.reverses_id && <><dt>Reverses</dt><dd><Link to={`/expenses/${e.reverses_id}`}>{expenseNo(e.reverses_no)}</Link></dd></>}{e.recurring_label && <><dt>Monthly bill</dt><dd>{e.recurring_label}, {showMonth(e.recurring_month)}</dd></>}
      {e.status === 'Pending' && e.pay_method && <><dt>Paid already</dt><dd>{e.pay_method}, {showDate(e.pay_on)}. Recorded when approved.</dd></>}
      {e.notes && <><dt>{e.reverses_id ? 'Reason' : 'Notes'}</dt><dd>{e.notes}</dd></>}<dt>Entered by</dt><dd>{e.entered_name}, {showTime(e.entered_at)}</dd>{e.decided_name && <><dt>{e.status} by</dt><dd>{e.decided_name}, {showTime(e.decided_at)}{e.decision_note && `. ${e.decision_note}`}</dd></>}</dl></section>
    <section className="panel"><h2>Amount</h2><table className="sums"><tbody>{e.lines.map((l: Row) => <tr key={l.id}><th scope="row">{l.category}{l.note && <small>{l.note}</small>}</th><td className="money">{money(l.amount)}</td></tr>)}
      <tr className="total"><th scope="row">Total</th><td className="money">{money(e.total)}</td></tr>{live && <><tr><th scope="row">Paid</th><td className="money">{money(e.paid)}</td></tr><tr className="total"><th scope="row">Still to pay</th><td className="money">{money(left)}</td></tr></>}</tbody></table>
      {live && can('expenses.write') && !e.reversal_id && <div className="actions"><button type="button" className="quiet bad-text" onClick={() => setOpen('reverse')}>Reverse this expense</button></div>}</section>
    {e.payments.length > 0 && <section className="panel"><h2>Payments</h2><StaticTable<Row> name="Payments" empty="" rows={e.payments} columns={[{ id: 'date', header: 'Date', cell: (p) => showDate(p.paid_on) }, { id: 'method', header: 'Paid from', cell: (p) => <>{p.method}{p.reference && <><br /><small>{p.reference}</small></>}</> }, { id: 'by', header: 'Recorded by', cell: (p) => p.recorded_name }, { id: 'amount', header: 'Amount', money: true, cell: (p) => money(p.amount) }]} /></section>}
    <section className="panel"><h2>Photos of the bill</h2>{e.files.length > 0 ? <div className="photos">{e.files.map((f: Row, i: number) => <a key={f.id} href={`/api/files/${f.id}`} target="_blank" rel="noreferrer"><img src={`/api/files/${f.id}`} alt={`Bill photo ${i + 1}, added by ${f.added_name}. Opens full size.`} /></a>)}</div> : <p>No photo yet.</p>}
      {e.files.length < 6 && <div className="fields spaced"><div className="field"><label htmlFor="add-photo">Add a photo</label><input id="add-photo" type="file" accept={PHOTOS} disabled={busy} onChange={async (x) => {
        const file = x.target.files?.[0]; if (!file) return; x.target.value = ''; if (tooBig(file)) return setProblem(tooBig(file)); setBusy(true); setProblem('');
        try { await api(`/expenses/${e.id}/photo`, 'POST', file); done('Photo added.'); } catch (err) { setProblem((err as Error).message); } finally { setBusy(false); }
      }} /><small>{busy ? 'Adding the photo…' : 'JPEG, PNG or WebP, up to 10 MB. A photo cannot be deleted later.'}</small></div></div>}</section>
    {(open === 'approve' || open === 'reject') && <FormDialog title={`${open === 'approve' ? 'Approve' : 'Reject'} ${money(e.total)}?`} submit={open === 'approve' ? 'Approve' : 'Reject'} onClose={close} initial={{ note: '' }} fields={[{ name: 'note', label: open === 'approve' ? 'Note' : 'Why not?', type: 'textarea', optional: open === 'approve' }]}
      note={open === 'approve' && e.pay_method ? `This also records that it was paid from ${e.pay_method} on ${showDate(e.pay_on)}.` : undefined} onSave={async (v) => { await api(`/expenses/${e.id}/decision`, 'POST', { approve: open === 'approve', note: v.note }); done(open === 'approve' ? 'Approved.' : 'Rejected.'); }} />}
    {open === 'pay' && <FormDialog title="Pay this bill" submit="Record payment" onClose={close} initial={{ amount: String(left / 100), method: 'Cash', date: today(), reference: '' }} fields={[{ name: 'amount', label: 'Amount', type: 'money' }, { name: 'method', label: 'Paid from', type: 'select', options: METHODS }, { name: 'date', label: 'Date', type: 'date' }, { name: 'reference', label: 'Reference', optional: true }]}
      onSave={async (v) => { await api(`/expenses/${e.id}/payments`, 'POST', { ...v, request_key: key }); done('Payment recorded.'); }} />}
    {open === 'reverse' && <FormDialog title="Reverse this expense?" submit={can('approvals.decide') ? 'Reverse expense' : 'Ask the owner'} onClose={close} initial={{ reason: '' }} fields={[{ name: 'reason', label: 'Reason', type: 'textarea' }]} note="This adds a matching minus entry dated today. Anything already paid goes back to the same account. Then enter the correct expense."
      onSave={async (v) => { const r = await api<{ status: string }>(`/expenses/${e.id}/reverse`, 'POST', v); done(r.status === 'Approved' ? 'Expense reversed.' : 'Sent to the owner for approval.'); }} />}
  </>;
}

export function Recurring() {
  const [month, setMonth] = useState(thisMonth()), { data, error, reload } = useLoad<{ items: Row[] }>(`/recurring-bills?month=${month}`), options = useLoad<Options>('/expense-options'), { can } = useSession(), [editing, setEditing] = useState<Row | 'new' | null>(null), [notice, say] = useNotice();
  const categories = (options.data?.categories ?? []).filter((c) => !c.key && c.active).map((c) => [String(c.id), c.name] as const), e = editing && editing !== 'new' ? editing : null;
  return <><PageHead title="Monthly bills">{can('expenses.write') && <button type="button" onClick={() => setEditing('new')}>Add monthly bill</button>}</PageHead>{notice}{error && <Problem retry={reload}>{error}</Problem>}
    <p className="page-note">Bills that come every month. Enter each one when it arrives. It can be entered only once for a month.</p>
    <section className="panel"><div className="fields"><Field spec={{ name: 'month', label: 'Month', type: 'month' }} value={month} onChange={(m) => { if (m) setMonth(m); }} /></div></section>
    {data && <section className="panel"><StaticTable<Row> name="Monthly bills" empty="No monthly bills yet." rows={data.items} columns={[
      { id: 'label', header: 'Bill', cell: (b) => <><strong>{b.label}</strong><br /><small>{[b.vendor, b.category].filter(Boolean).join(', ')}</small></> }, { id: 'due', header: 'Due day', cell: (b) => b.due_day }, { id: 'amount', header: 'Usual amount', money: true, cell: (b) => (b.amount ? money(b.amount) : 'Changes') },
      { id: 'state', header: showMonth(month), cell: (b) => (b.expense_id ? <Link to={`/expenses/${b.expense_id}`}>{expenseNo(b.expense_no)}</Link> : !b.runs ? 'Not in this month' : <Link className="button quiet" to={`/expenses/new?monthly=${b.id}&month=${month}`}>Enter bill</Link>) },
      { id: 'edit', header: 'Actions', cell: (b) => <button type="button" className="quiet" aria-label={`Edit ${b.label}`} onClick={() => setEditing(b)}>Edit</button> }]} /></section>}
    {editing && options.data && <FormDialog title={e ? `Edit ${e.label}` : 'Add monthly bill'} onClose={() => setEditing(null)} initial={{ label: e?.label ?? '', category_id: e ? String(e.category_id) : '', vendor: e?.vendor ?? '', amount: e?.amount ? String(e.amount / 100) : '', due_day: e ? String(e.due_day) : '', first_month: e?.first_month ?? month, last_month: e?.last_month ?? '' }}
      fields={[{ name: 'label', label: 'Name' }, { name: 'category_id', label: 'Category', type: 'select', options: categories }, { name: 'vendor', label: 'Vendor', optional: true, suggestions: options.data.vendors }, { name: 'amount', label: 'Usual amount', type: 'money', optional: true, help: 'Leave empty if it changes each month.' }, { name: 'due_day', label: 'Due day of the month', type: 'number', help: 'From 1 to 28.' }, { name: 'first_month', label: 'First month', type: 'month' }, { name: 'last_month', label: 'Last month', type: 'month', optional: true }]}
      onSave={async (v) => { await api(`/recurring-bills${e ? `/${e.id}` : ''}`, e ? 'PUT' : 'POST', v); say('Saved.'); reload(); }} />}</>;
}

interface BudgetData { month: string; closed: boolean; items: { id: number; name: string; budget: number | null; spent: number; used: number | null; state: string }[]; spent: number; budget: number; previous: number }
export function Budgets() {
  const [params, setParams] = useSearchParams(), month = params.get('month') ?? thisMonth(), { data, error, reload } = useLoad<BudgetData>(`/budgets?month=${month}`), { can } = useSession(), [editing, setEditing] = useState<BudgetData['items'][number] | null>(null), [naming, setNaming] = useState(false), [notice, say] = useNotice();
  const edit = can('budgets.write') && data && !data.closed;
  return <><PageHead title="Budgets">{edit && data.previous > 0 && <button type="button" className="quiet" onClick={async () => { const r = await api<{ copied: number }>('/budgets/copy', 'POST', { month }); say(r.copied ? `${plural(r.copied, 'budget')} copied.` : 'Every category already has its own budget.'); reload(); }}>Copy last month's budgets</button>}{can('settings.manage') && <button type="button" className="quiet" onClick={() => setNaming(true)}>Add category</button>}</PageHead>{notice}{error && <Problem retry={reload}>{error}</Problem>}
    <section className="panel"><div className="fields"><Field spec={{ name: 'month', label: 'Month', type: 'month' }} value={month} onChange={(m) => { if (m) setParams({ month: m }, { replace: true }); }} /></div></section>
    {data && <><section className="panel"><h2>{money(data.spent)} spent{data.budget > 0 && `, ${money(data.budget)} budgeted`}</h2><p className="note">Approved bills dated in {showMonth(data.month)}, paid or not.{data.closed && ' This month is closed.'}</p>
      {data.items.some((i) => i.spent || i.budget) && <SpendingBars month={month} rows={data.items.filter((i) => i.spent || i.budget).sort((a, b) => b.spent - a.spent)} />}</section>
      <section className="panel"><h2>All categories</h2><StaticTable name="Budgets" empty="" rows={data.items} columns={[
        { id: 'name', header: 'Category', cell: (i) => <Link to={`/expenses?category=${i.id}&month=${month}`}><strong>{i.name}</strong></Link> }, { id: 'budget', header: 'Budget', money: true, cell: (i) => (i.budget ? money(i.budget) : 'Not set') }, { id: 'spent', header: 'Spent', money: true, cell: (i) => money(i.spent) },
        { id: 'left', header: 'Left', money: true, cell: (i) => (i.budget ? money(i.budget - i.spent) : '') }, { id: 'state', header: 'Used', cell: (i) => (i.used === null ? 'No budget' : <>{i.used}% <Badge>{i.state}</Badge></>) },
        ...(edit ? [{ id: 'edit', header: 'Actions', cell: (i: BudgetData['items'][number]) => <button type="button" className="quiet" aria-label={`Set budget for ${i.name}`} onClick={() => setEditing(i)}>Set budget</button> }] : [])]} /></section></>}
    {editing && <FormDialog title={`${editing.name}, ${showMonth(month)}`} onClose={() => setEditing(null)} initial={{ amount: editing.budget ? String(editing.budget / 100) : '' }} fields={[{ name: 'amount', label: 'Budget', type: 'money', optional: true, help: 'Leave empty for no budget.' }]} onSave={async (v) => { await api('/budgets', 'PUT', { month, category_id: editing.id, amount: v.amount.trim() }); say('Budget saved.'); reload(); }} />}
    {naming && <FormDialog title="Add category" onClose={() => setNaming(false)} initial={{ name: '' }} fields={[{ name: 'name', label: 'Name' }]} onSave={async (v) => { await api('/expense-categories', 'POST', { name: v.name }); say('Category added.'); reload(); }} />}</>;
}

const MOVES: Record<string, string> = { fees: 'Fees', refunds: 'Credit returned', deposits: 'Security deposit', expenses: 'Bill or salary', salaries: 'Salaries, total for the day', transfers: 'Moved between accounts', counts: 'Cash count difference' };
interface AccountsData { closed: string | null; accounts: { method: string; opening: number | null; opening_on: string | null; balance: number }[]; lastCount: Row | null; waitingCash: number; undated: number }
export function Accounts() {
  const { data, error, reload } = useLoad<AccountsData>('/accounts'), { can } = useSession(), [open, setOpen] = useState<{ kind: 'move' | 'count' | 'opening'; method?: string; key: string } | null>(null), [turn, setTurn] = useState(0), [notice, say] = useNotice(), done = (t: string) => { say(t); reload(); setTurn((n) => n + 1); }, close = () => setOpen(null);
  const cash = data?.accounts.find((a) => a.method === 'Cash'), start = (kind: 'move' | 'count' | 'opening', method?: string) => setOpen({ kind, key: formKey(), ...(method ? { method } : {}) });
  const columns = useMemo<Column<Row>[]>(() => [{ id: 'kind', header: 'Entry', cell: (m) => <><strong>{m.source === 'expense' ? <Link to={`/expenses/${m.source_id}`}>{MOVES[m.kind]}</Link> : m.source === 'payment' ? <Link to={`/print/receipt/${m.source_id}`}>{MOVES[m.kind]}</Link> : MOVES[m.kind]}</strong>{m.detail && <><br /><small>{m.detail}</small></>}</> }, { id: 'date', header: 'Date', sort: 'date', cell: (m) => showDate(m.day) }, { id: 'method', header: 'Account', cell: (m) => m.method }, { id: 'amount', header: 'Amount', sort: 'amount', money: true, cell: (m) => money(m.amount) }], []);
  return <><PageHead title="Cash and accounts"><Link className="button quiet" to="/accounts/close">Close a month</Link>{can('accounts.write') && <><button type="button" className="quiet" onClick={() => start('move')}>Move money</button><button type="button" disabled={!cash || cash.opening === null} onClick={() => start('count')}>Count cash</button></>}</PageHead>{notice}{error && <Problem retry={reload}>{error}</Problem>}
    {data && <section className="panel"><h2>Balances today</h2><StaticTable name="Accounts" empty="" rows={data.accounts.map((a, id) => ({ ...a, id }))} columns={[{ id: 'name', header: 'Account', cell: (a) => <strong>{a.method === 'Cash' ? 'Cash in hand' : a.method === 'Bank transfer' ? 'Bank' : a.method}</strong> }, { id: 'balance', header: 'Balance', money: true, cell: (a) => <strong>{money(a.balance)}</strong> },
      { id: 'opening', header: 'Opening balance', cell: (a) => (a.opening === null ? 'Not set, so this only adds up recorded entries' : `${money(a.opening)} on ${showDate(a.opening_on!)}`) }, ...(can('months.close') ? [{ id: 'set', header: 'Actions', cell: (a: { method: string; opening: number | null }) => <button type="button" className="quiet" aria-label={`${a.opening === null ? 'Set' : 'Change'} opening balance for ${a.method}`} onClick={() => start('opening', a.method)}>{a.opening === null ? 'Set' : 'Change'}</button> }] : [])]} />
      <p className="note">{data.lastCount ? `Cash was last counted on ${showDate(data.lastCount.counted_on)} by ${data.lastCount.recorded_name}: ${money(data.lastCount.counted)}${data.lastCount.difference ? `, a difference of ${money(data.lastCount.difference)}. ${data.lastCount.reason}` : ', no difference'}.` : cash?.opening === null ? 'Cash can be counted after the owner sets its opening balance.' : 'Cash has not been counted yet.'}
        {data.waitingCash > 0 && ` Bills of ${money(data.waitingCash)} entered as paid in cash are waiting for approval, so the cash in the box may be lower than this.`}{data.undated > 0 && ` Payments of ${money(data.undated)} imported from the old records have no account, so they are not in these balances.`}</p></section>}
    <h2 className="section-title">Money in and out</h2>
    <DataTable<Row> endpoint="/account-moves" name="Money in and out" columns={columns} empty="Nothing recorded yet." refresh={turn} filters={[{ name: 'method', label: 'Account', options: METHODS }]} />
    {open?.kind === 'move' && <FormDialog title="Move money" onClose={close} initial={{ from: 'Cash', to: 'Bank transfer', amount: '', date: today(), note: '' }} fields={[{ name: 'from', label: 'From', type: 'select', options: METHODS }, { name: 'to', label: 'To', type: 'select', options: METHODS }, { name: 'amount', label: 'Amount', type: 'money' }, { name: 'date', label: 'Date', type: 'date' }, { name: 'note', label: 'Note', optional: true }]} note="Moving your own money is not income or spending." onSave={async (v) => { await api('/transfers', 'POST', { ...v, request_key: open.key }); done('Money moved.'); }} />}
    {open?.kind === 'count' && <FormDialog title="Count cash" submit="Save count" onClose={close} initial={{ counted: '', reason: '' }} fields={[{ name: 'counted', label: 'Cash counted', type: 'money' }, { name: 'reason', label: 'Reason for any difference', type: 'textarea', optional: true }]} note="Count first, then enter the amount. The balance becomes what you counted, and any difference is kept with its reason." onSave={async (v) => { const r = await api<{ difference: number }>('/cash-counts', 'POST', { ...v, request_key: open.key }); done(r.difference ? `Count saved. Difference: ${money(r.difference)}.` : 'Count saved. It matches the records.'); }} />}
    {open?.kind === 'opening' && <FormDialog title={`Opening balance, ${open.method}`} onClose={close} initial={{ amount: '', date: today() }} fields={[{ name: 'amount', label: 'Balance', type: 'money' }, { name: 'date', label: 'At the start of', type: 'date' }]} note="Enter what was in the account at the start of that day, before that day's entries." onSave={async (v) => { await api('/accounts/opening', 'POST', { ...v, method: open.method }); done('Opening balance saved.'); }} />}</>;
}

export function MonthClose() {
  const [month, setMonth] = useState(''), { data, error, reload } = useLoad<{ closed: string | null; first: boolean; next: { month: string; ended: boolean; blockers: { count: number; what: string; to: string }[]; unbilled: number; totals: Values }; items: Row[] }>(`/month-closes${month ? `?month=${month}` : ''}`), { can } = useSession(), [asking, setAsking] = useState(false), [notice, say] = useNotice(), n = data?.next;
  return <><PageHead title="Close a month" />{notice}{error && <Problem retry={reload}>{error}</Problem>}
    <p className="page-note">Closing locks a month and every month before it. It cannot be opened again. Later corrections go into the open month and point to the original.</p>
    {data && n && <section className="panel"><h2>{showMonth(n.month)}</h2>
      {data.first && <div className="fields"><Field spec={{ name: 'month', label: 'First month to close', type: 'month', help: 'Everything before it is closed too.' }} value={n.month} onChange={(m) => { if (m) setMonth(m); }} /></div>}
      <table className="sums"><tbody>{[['Net, billed', n.totals.billedNet], ['Net, received minus paid', n.totals.receivedNet], ['Spending', n.totals.spending], ['Change in the accounts', n.totals.accountsChange]].map(([l, v]) => <tr key={l}><th scope="row">{l}</th><td className="money">{money(v)}</td></tr>)}</tbody></table>
      {!n.ended ? <p>This month has not ended yet.</p> : n.blockers.length > 0 ? <><p><strong>Finish these first:</strong></p><ul className="todo">{n.blockers.map((b) => <li key={b.what}><span>{b.count} {b.what}</span><Link to={b.to}>Open</Link></li>)}</ul></> : <>
        {n.unbilled > 0 && <div className="message warn">{plural(n.unbilled, 'resident')} stayed in this month but {n.unbilled === 1 ? 'has' : 'have'} no invoice. After closing, that month cannot be invoiced.</div>}
        {can('months.close') ? <div className="actions"><button type="button" onClick={() => setAsking(true)}>Close {showMonth(n.month)}</button></div> : <p>Everything is ready. The owner can close this month.</p>}</>}</section>}
    {data && data.items.length > 0 && <section className="panel"><h2>Closed months</h2><StaticTable<Row> name="Closed months" empty="" rows={data.items} columns={[{ id: 'month', header: 'Month', cell: (c) => <strong>{showMonth(c.month)}</strong> }, { id: 'billed', header: 'Net, billed', money: true, cell: (c) => money(c.billedNet) }, { id: 'received', header: 'Net, received minus paid', money: true, cell: (c) => money(c.receivedNet) }, { id: 'by', header: 'Closed by', cell: (c) => <>{c.closed_name}<br /><small>{showTime(c.closed_at)}</small></> }, { id: 'same', header: 'Figures', cell: (c) => (c.unchanged ? 'Unchanged since closing' : <Badge>Changed</Badge>) }]} /></section>}
    {asking && n && <ConfirmDialog title={`Close ${showMonth(n.month)}?`} action="Close the month" danger onClose={() => setAsking(false)} onConfirm={async () => { await api('/month-closes', 'POST', { month: n.month, accept_unbilled: n.unbilled > 0 }); say('Month closed.'); reload(); }}>{n.unbilled > 0 && `${plural(n.unbilled, 'resident')} will stay without an invoice for it. `}Nothing dated in this month or earlier can be added after this. It cannot be undone.</ConfirmDialog>}</>;
}

export function Staff() {
  const [month, setMonth] = useState(thisMonth()), { data, error, reload } = useLoad<{ items: Row[] }>(`/staff?month=${month}`), { can } = useSession(), manage = can('salaries.manage'), [open, setOpen] = useState<{ kind: 'new' | 'edit' | 'salary' | 'pay' | 'advance'; row?: Row; key: string } | null>(null), [notice, say] = useNotice(), close = () => setOpen(null), s = open?.row, done = (t: string) => { say(t); reload(); };
  const start = (kind: 'new' | 'edit' | 'salary' | 'pay' | 'advance', row?: Row) => setOpen({ kind, key: formKey(), ...(row ? { row } : {}) }), left = (r: Row) => (r.expense_id ? r.billed - r.paid : r.salary ?? 0);
  const person = [{ name: 'name', label: 'Name' }, { name: 'job', label: 'Job' }, { name: 'phone', label: 'Phone', optional: true }, { name: 'joined_on', label: 'Joined on', type: 'date' as const }], more: FieldSpec[] = [{ name: 'duty', label: 'Duty', optional: true, help: 'Such as night gate, or kitchen on weekdays.' }, { name: 'emergency', label: 'Emergency contact', optional: true }, { name: 'address', label: 'Address', optional: true }, { name: 'notes', label: 'Notes', type: 'textarea', optional: true }];
  return <><PageHead title="Staff">{manage && <button type="button" onClick={() => start('new')}>Add staff member</button>}</PageHead>{notice}{error && <Problem retry={reload}>{error}</Problem>}
    <section className="panel"><div className="fields"><Field spec={{ name: 'month', label: 'Salary month', type: 'month' }} value={month} onChange={(m) => { if (m) setMonth(m); }} /></div></section>
    {data && <section className="panel"><StaticTable<Row> name="Staff" empty="No staff added yet." rows={data.items} columns={[{ id: 'name', header: 'Name', cell: (r) => <><strong>{r.name}</strong><br /><small>{[r.job, r.duty, r.phone].filter(Boolean).join(', ')}{r.left_on && `, left ${showDate(r.left_on)}`}</small></> }, { id: 'salary', header: 'Salary', money: true, cell: (r) => (r.works ? money(r.billed ?? r.salary ?? 0) : '') }, { id: 'paid', header: 'Paid', money: true, cell: (r) => (r.works ? money(r.paid ?? 0) : '') },
      { id: 'advance', header: 'Advance left', money: true, cell: (r) => (r.advance ? money(r.advance) : '') },
      { id: 'state', header: 'Status', cell: (r) => (!r.works ? 'Did not work this month' : <Badge>{r.expense_id && r.paid >= r.billed ? 'Paid' : r.paid ? 'Partly paid' : 'Unpaid'}</Badge>) },
      { id: 'act', header: 'Actions', cell: (r) => <div className="actions">{r.works && left(r) > 0 && <button type="button" aria-label={`Pay ${r.name}`} onClick={() => start('pay', r)}>Pay</button>}{r.expense_id && <Link className="button quiet" to={`/expenses/${r.expense_id}`} aria-label={`Salary record of ${r.name}`}>Record</Link>}{r.expense_id && r.paid > 0 && <Link className="button quiet" to={`/print/payslip/${r.expense_id}`} aria-label={`Payslip of ${r.name}`}>Payslip</Link>}{(!r.left_on || r.left_on >= today()) && <button type="button" className="quiet" aria-label={`Give ${r.name} an advance`} onClick={() => start('advance', r)}>Advance</button>}{manage && <><button type="button" className="quiet" aria-label={`Change salary of ${r.name}`} onClick={() => start('salary', r)}>Change salary</button><button type="button" className="quiet" aria-label={`Edit ${r.name}`} onClick={() => start('edit', r)}>Edit</button></>}</div> }]} /></section>}
    {open?.kind === 'new' && <FormDialog title="Add staff member" onClose={close} initial={{ name: '', job: '', phone: '', joined_on: '', salary: '', duty: '', emergency: '', address: '', notes: '' }} fields={[...person, { name: 'salary', label: 'Monthly salary', type: 'money' }, ...more]} onSave={async (v) => { await api('/staff', 'POST', v); done('Staff member added.'); }} />}
    {open?.kind === 'edit' && <FormDialog title={`Edit ${s!.name}`} onClose={close} initial={{ name: s!.name, job: s!.job, phone: s!.phone, joined_on: s!.joined_on, left_on: s!.left_on ?? '', duty: s!.duty, emergency: s!.emergency, address: s!.address, notes: s!.notes }} fields={[...person, { name: 'left_on', label: 'Last day', type: 'date', optional: true }, ...more]} onSave={async (v) => { await api(`/staff/${s!.id}`, 'PUT', v); done('Saved.'); }} />}
    {open?.kind === 'salary' && <FormDialog title={`Change salary of ${s!.name}`} onClose={close} initial={{ amount: '', starts_on: '' }} fields={[{ name: 'amount', label: 'New monthly salary', type: 'money' }, { name: 'starts_on', label: 'From', type: 'date' }]} note="A month uses the salary in force on its last day. Salaries already recorded do not change." onSave={async (v) => { await api(`/staff/${s!.id}/salary`, 'POST', v); done('New salary saved.'); }} />}
    {open?.kind === 'pay' && <FormDialog title={`Pay ${s!.name}, ${showMonth(month)}`} submit="Record payment" onClose={close} initial={{ amount: String((left(s!) - Math.min(s!.advance, left(s!))) / 100), from_advance: s!.advance ? String(Math.min(s!.advance, left(s!)) / 100) : '', method: 'Cash', date: today(), reference: '', total: '', note: '' }} fields={[{ name: 'amount', label: 'Amount paid now', type: 'money' }, ...(s!.advance ? [{ name: 'from_advance', label: 'Taken from the advance', type: 'money' as const, optional: true, help: `${money(s!.advance)} of the advance is left.` }] : []), { name: 'method', label: 'Paid from', type: 'select', options: METHODS }, { name: 'date', label: 'Date', type: 'date' }, { name: 'reference', label: 'Reference', optional: true },
      ...(manage && !s!.expense_id ? [{ name: 'total', label: 'Different total for this month', type: 'money' as const, optional: true, help: 'For a part month, bonus or deduction. Otherwise leave empty.' }, { name: 'note', label: 'Why is it different?', optional: true, when: (v: Values) => Boolean(v.total) }] : [])]}
      note={`${money(left(s!))} is left to pay for this month.`} onSave={async (v) => { await api(`/staff/${s!.id}/pay`, 'POST', { ...v, total: v.total || null, month, request_key: open.key }); done('Salary payment recorded.'); }} />}
    {open?.kind === 'advance' && <FormDialog title={`Advance for ${s!.name}`} submit="Record advance" onClose={close} initial={{ amount: '', method: 'Cash', date: today(), note: '' }} fields={[{ name: 'amount', label: 'Amount', type: 'money' }, { name: 'method', label: 'Paid from', type: 'select', options: METHODS }, { name: 'date', label: 'Date', type: 'date' }, { name: 'note', label: 'Note', optional: true }]}
      note="An advance is not an expense yet. It becomes part of the salary cost when you take it from a salary." onSave={async (v) => { await api(`/staff/${s!.id}/advances`, 'POST', { ...v, request_key: open.key }); done('Advance recorded.'); }} />}</>;
}

const REPORTS = [['income', 'Income and expenses'], ['cash-flow', 'Cash flow by account'], ['budget', 'Budget and actual spending'], ['collections', 'Fees collected and outstanding'], ['occupancy', 'Occupancy and cost per resident'], ['vendors', 'Vendor history'], ['salaries', 'Salary history'], ['statement', 'Resident statement']] as const;
const show = (c: ReportColumn, v: any) => (v === null || v === undefined || v === '' ? '' : c.type === 'money' ? money(v) : c.type === 'percent' ? `${v}%` : c.type === 'number' ? Number(v).toLocaleString('en-US') : c.type === 'date' ? showDate(v) : c.type === 'month' && /^\d{4}-\d\d$/.test(v) ? showMonth(v) : v);
export function Reports() {
  const { can } = useSession(), site = useSite(), [params, setParams] = useSearchParams(), name = params.get('report') ?? 'income', from = params.get('from') ?? `${thisMonth()}-01`, to = params.get('to') ?? today(), student = params.get('student') ?? '';
  const set = (k: string) => (v: string) => setParams((p) => { p.set(k, v); return p; }, { replace: true }), ready = Boolean(from && to && (name !== 'statement' || student)), query = `/reports/${name}?from=${from}&to=${to}${name === 'statement' ? `&student=${student}` : ''}`;
  const { data, error, reload } = useLoad<Report>(ready ? query : null), right = (c: ReportColumn) => (['money', 'number', 'percent'].includes(c.type) ? 'money' : undefined);
  return <><div className="no-print"><PageHead title="Reports">{ready && data && <><a className="button quiet" href={`/api${query}&format=csv`} download>Download CSV</a><button type="button" onClick={() => window.print()}>Print or save as PDF</button></>}</PageHead>
    <section className="panel"><div className="fields"><Field spec={{ name: 'report', label: 'Report', type: 'select', options: REPORTS.filter(([n]) => n !== 'salaries' || can('salaries.read')) }} value={name} onChange={set('report')} />
      {name === 'statement' && <Field spec={{ name: 'student', label: 'Resident', type: 'lookup', source: '/students', show: (s) => `${s.name}, ${s.phone}` }} value={student} onChange={set('student')} />}
      <Field spec={{ name: 'from', label: 'From', type: 'date' }} value={from} onChange={set('from')} /><Field spec={{ name: 'to', label: 'To', type: 'date' }} value={to} onChange={set('to')} /></div></section>
    {error && <Problem retry={reload}>{error}</Problem>}{!ready && <p>Choose {name === 'statement' && !student ? 'a resident' : 'the dates'} to see this report.</p>}</div>
    {ready && data && <article className="report"><p className="print-only"><strong>{site.name}</strong></p><h2 className="section-title">{data.title}, {showDate(data.from)} to {showDate(data.to)}</h2>
      {data.sections.map((s) => <section className="panel" key={s.title}><h3>{s.title}</h3>{s.note && <p className="note">{s.note}</p>}
        <div className="table-panel flat"><table aria-label={s.title}><thead><tr>{s.columns.map((c) => <th key={c.key} scope="col" className={right(c)}>{c.label}</th>)}</tr></thead>
          <tbody>{s.rows.map((r, i) => <tr key={i}>{s.columns.map((c) => <td key={c.key} data-label={c.label} className={right(c)}><div>{show(c, r[c.key])}</div></td>)}</tr>)}{!s.rows.length && !s.total && <tr><td className="empty" colSpan={s.columns.length}>Nothing in this period.</td></tr>}</tbody>
          {s.total && <tfoot><tr>{s.columns.map((c) => <td key={c.key} data-label={c.label} className={right(c)}><div>{show(c, s.total![c.key])}</div></td>)}</tr></tfoot>}</table></div></section>)}
      <section className="panel"><h3>How to read this</h3><ul className="report-notes">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul><p className="print-only">Printed {showDate(today())}</p></section></article>}</>;
}

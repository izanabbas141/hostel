import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useSite } from '../../shared/site.ts';
import { depositNo, invoiceNo, money, Problem, receiptNo, settlementNo, showDate, showMonth, today, useLoad, type Values } from '../ui.tsx';

const TYPES: Record<string, { source: string; back: (d: Values) => string }> = {
  receipt: { source: '/payments', back: (d) => `/residents/${d.student_id}` }, invoice: { source: '/invoices', back: (d) => `/invoices/${d.id}` },
  deposit: { source: '/deposits', back: (d) => `/residents/${d.student_id}` }, settlement: { source: '/settlements', back: (d) => `/residents/${d.student_id}` }, payslip: { source: '/payslips', back: () => '/staff' },
};
const Lines = ({ rows }: { rows: ([ReactNode, number] | [ReactNode, number, true] | false)[] }) => <table className="sums"><tbody>{rows.filter((r) => r !== false).map(([label, amount, total], i) => <tr key={i} className={total ? 'total' : ''}><th scope="row">{label}</th><td className="money">{money(amount)}</td></tr>)}</tbody></table>;
const Facts = ({ rows }: { rows: ([string, ReactNode] | false | '' | null)[] }) => <dl>{rows.filter((r) => Array.isArray(r)).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

function Body({ type, d }: { type: string; d: Values }) {
  if (type === 'receipt') {
    const amount = Math.abs(d.amount), title = d.kind === 'reversal' ? 'Payment reversal' : d.kind === 'refund' ? 'Refund' : 'Payment receipt';
    return <><h1>{title}</h1>{d.reversed_by_no && <p className="stamp">Reversed by {receiptNo(d.reversed_by_no)}. This receipt is no longer valid.</p>}
      <Facts rows={[['Receipt', receiptNo(d.receipt_no)], ['Date', d.paid_on ? showDate(d.paid_on) : 'Not recorded'], ['Resident', d.student_name], ['Method', d.method], d.reference && ['Reference', d.reference], d.reverses_no && ['Reverses', receiptNo(d.reverses_no)], d.reason && ['Reason', d.reason], ['Recorded by', d.received_name]]} />
      <Lines rows={[[title === 'Payment receipt' ? 'Received' : 'Amount returned', amount, true], ...(d.kind === 'payment' ? d.invoices.map((i: Values) => [<>For {showMonth(i.month)}, <span className="nowrap">{invoiceNo(i.number)}</span></>, i.amount] as [ReactNode, number]) : [])]} />
      <p>On {showDate(d.today)}: {d.due ? `${money(d.due)} still due` : 'nothing due'}{d.credit > 0 && `, ${money(d.credit)} in credit`}.</p></>;
  }
  if (type === 'invoice') return <><h1>Invoice</h1>{d.state === 'Cancelled' && <p className="stamp">Cancelled</p>}
    <Facts rows={[['Invoice', d.number ? invoiceNo(d.number) : 'Draft'], ['Resident', d.student_name], ['Month', showMonth(d.month)], d.issued_on && ['Issued', showDate(d.issued_on)], ['Due date', d.due_date ? showDate(d.due_date) : 'Not set']]} />
    <Lines rows={[...d.lines.map((l: Values) => [<>{l.label}{l.detail && <small>{l.detail}</small>}</>, l.amount] as [ReactNode, number]), ['Total', d.total, true], d.paid > 0 && ['Paid', -d.paid], ['Balance', d.balance, true]]} /></>;
  if (type === 'deposit') return <><h1>Security deposit receipt</h1>
    <Facts rows={[['Number', depositNo(d.number)], ['Date', showDate(d.entry_date)], ['Resident', d.student_name], ['Method', d.method], d.reference && ['Reference', d.reference], ['Recorded by', d.recorded_name]]} />
    <Lines rows={[['Deposit received', d.amount, true]]} /><p>This deposit belongs to the resident and is settled at check-out. Held on {showDate(d.today)}: {money(d.held)}.</p></>;
  if (type === 'payslip') return <><h1>Payslip</h1>{Boolean(d.reversed) && <p className="stamp">Reversed. This payslip is no longer valid.</p>}
    <Facts rows={[['Name', d.staff_name], ['Job', d.job], ['Month', showMonth(d.month)], ...d.attendance.map((a: Values) => [({ Present: 'Days present', Absent: 'Days absent', Leave: 'Days on leave', 'Half day': 'Half days' } as Record<string, string>)[a.status]!, a.n] as [string, ReactNode]), d.notes && ['Note', d.notes]]} />
    <Lines rows={[['Salary for the month', d.total, true], ...d.payments.map((p: Values) => [p.reference === 'Taken from the advance' ? <>Taken from the advance, {showDate(p.paid_on)}</> : <>Paid by {p.method.toLowerCase()}, {showDate(p.paid_on)}</>, -p.amount] as [ReactNode, number]), ['Still to pay', d.total - d.paid, true]]} />{d.advance > 0 && <p>Advance left on {showDate(d.today)}: {money(d.advance)}.</p>}
    <div className="signatures"><span>Received by</span><span>For the hostel</span></div></>;
  return <><h1>Check-out settlement</h1>
    <Facts rows={[['Number', settlementNo(d.id)], ['Date', showDate(d.settled_on)], ['Resident', d.student_name], ['Refund paid by', d.method], d.reference && ['Reference', d.reference], d.prepared_name && ['Prepared by', d.prepared_name], ['Approved by', d.recorded_name]]} />
    <Lines rows={[['Deposit held', d.deposit], d.credit > 0 && ['Credit', d.credit], d.dues > 0 && ['Unpaid fees', -d.dues], ...d.entries.filter((e: Values) => e.kind === 'deduction').map((e: Values) => [e.reason, e.amount] as [string, number]), ['Refund', d.refund, true], d.still_due > 0 && ['Fees still unpaid', d.still_due]]} />
    <div className="signatures"><span>Resident's signature</span><span>For the hostel</span></div></>;
}

/** A print page for A4 or thermal paper. The browser's print window also saves it as a PDF. */
export function Print({ portal = false }: { portal?: boolean }) {
  const { type = '', id } = useParams(), [params, setParams] = useSearchParams(), site = useSite(), sheet = useRef<HTMLElement>(null), asked = useRef(false);
  const kind = Object.hasOwn(TYPES, type) ? TYPES[type]! : null, { data, error } = useLoad<Values>(kind ? `${portal ? '/me' : ''}${kind.source}/${id}` : null), paper = useLoad<{ thermal_mm: number }>('/print-settings');
  const size = params.get('size') ?? localStorage.getItem('paper') ?? (type === 'receipt' || type === 'deposit' ? 'thermal' : 'a4'), width = paper.data?.thermal_mm ?? 80;
  const setSize = (s: string) => { localStorage.setItem('paper', s); setParams((p) => { p.set('size', s); p.delete('print'); return p; }, { replace: true }); };
  useEffect(() => {
    if (!data || !paper.data || !sheet.current) return;
    // The thermal page is as long as its content, so the printer does not feed blank paper.
    const css = new CSSStyleSheet(), length = Math.ceil((sheet.current.scrollHeight * 25.4) / 96) + 6;
    css.replaceSync(size === 'thermal' ? `@page{size:${width}mm ${length}mm;margin:0}` : '@page{size:A4;margin:0}');
    document.adoptedStyleSheets = [css];
    if (params.get('print') && !asked.current) { asked.current = true; void document.fonts.ready.then(() => window.print()); }
    return () => { document.adoptedStyleSheets = []; };
  }, [data, paper.data, size, width, site]);
  if (!kind) return <h1>Page not found</h1>;
  return <main className="print-page" dir="ltr" lang="en">
    <div className="print-bar"><Link className="button quiet" to={portal ? '/receipts' : data ? kind.back(data) : '/'}>Back</Link><label>Paper <select value={size} onChange={(e) => setSize(e.target.value)}><option value="thermal">Thermal, {width} mm</option><option value="a4">A4</option></select></label><button type="button" disabled={!data} onClick={() => window.print()}>Print or save as PDF</button></div>
    {error && <Problem>{error}</Problem>}
    {data && <article ref={sheet} className={`sheet ${size} w${width}`}><header><strong>{site.name}</strong>{site.address && <span>{site.address}</span>}{site.phone && <span>{site.phone}</span>}</header><Body type={type} d={data} /><footer>Printed {showDate(today())}</footer></article>}
  </main>;
}

import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, invoiceNo, money, receiptNo, useLoad } from './ui.tsx';

interface Found { kind: 'Resident' | 'Room' | 'Receipt' | 'Invoice'; title: string; detail?: string; number?: number; amount?: number; to: string }
const line = (x: Found) => (x.kind === 'Receipt' || x.kind === 'Invoice' ? [`${(x.kind === 'Receipt' ? receiptNo : invoiceNo)(x.number!)}, ${x.title}`, money(x.amount!)] : [x.title, x.detail ?? '']);

/** Ctrl+K from any page. Arrow keys choose, Enter opens. */
export function SearchBox({ onClose }: { onClose: () => void }) {
  const go = useNavigate(), id = useId(), [q, setQ] = useState(''), [term, setTerm] = useState(''), [at, setAt] = useState(0), box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []); // after the dialog has opened
  useEffect(() => { const t = setTimeout(() => { setTerm(q.trim()); setAt(0); }, 150); return () => clearTimeout(t); }, [q]);
  const { data, error, loading } = useLoad<{ items: Found[] }>(term ? `/search?q=${encodeURIComponent(term)}` : null), items = (term && data?.items) || [];
  const open = (x: Found | undefined) => { if (x) { onClose(); go(x.to); } };
  return <Dialog title="Search" onClose={onClose}>{() => <div className="finder">
    <input ref={box} type="search" role="combobox" aria-label="Name, phone, room, or receipt number" placeholder="Name, phone, room, or receipt number" aria-expanded={items.length > 0} aria-controls={`${id}l`} aria-activedescendant={items[at] ? `${id}${at}` : undefined} aria-autocomplete="list" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); } if (e.key === 'Enter') { e.preventDefault(); if (term === q.trim() && !loading) open(items[at]); } }} />
    <ul role="listbox" id={`${id}l`} aria-label="Results">{items.map((x, i) => { const [title, detail] = line(x); return <li key={x.kind + x.to} id={`${id}${i}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => open(x)}><span><b>{title}</b>{detail && <small>{detail}</small>}</span><small>{x.kind}</small></li>; })}</ul>
    <p role="status" className="note">{error || (term && data && !loading && !items.length ? 'Nothing found. Try a part of the name or number.' : items.length ? 'Use the arrow keys, then press Enter.' : '')}</p>
  </div>}</Dialog>;
}

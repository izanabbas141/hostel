import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { plural, Problem, useLoad } from './ui.tsx';

export interface Column<T> { id: string; header: string; cell: (row: T) => ReactNode; sort?: string; money?: boolean; }
export interface Filter { name: string; label: string; options: readonly (readonly [string, string])[] }
interface Page<T> { items: T[]; total: number; page: number; pageSize: number }

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, any>();
const NONE: never[] = [];

/** A server-paged list. On phones each row becomes a labelled block. The page and filters live in the address bar. */
export function DataTable<T extends { id: number }>({ endpoint, name, columns, filters = [], empty, searchLabel, refresh = 0 }: {
  endpoint: string; name: string; columns: Column<T>[]; filters?: Filter[]; empty: string; searchLabel?: string; refresh?: number;
}) {
  const [params, setParams] = useSearchParams(), [typed, setTyped] = useState(params.get('q') ?? '');
  const set = (changes: Record<string, string>) => setParams((old) => {
    const p = new URLSearchParams(old);
    if (!('page' in changes)) p.delete('page');
    for (const [k, v] of Object.entries(changes)) if (v) p.set(k, v); else p.delete(k);
    return p;
  }, { replace: true });
  useEffect(() => {
    if (typed === (params.get('q') ?? '')) return;
    const t = setTimeout(() => set({ q: typed }), 250);
    return () => clearTimeout(t);
  }, [typed]);

  const query = new URLSearchParams();
  for (const k of ['q', 'page', 'sort', 'dir', ...filters.map((f) => f.name)]) if (params.get(k)) query.set(k, params.get(k)!);
  const { data, error, loading, reload } = useLoad<Page<T>>(`${endpoint}?${query}`);
  useEffect(() => { if (refresh) reload(); }, [refresh]);

  const defs = useMemo(() => helper.columns(columns.map((c) => helper.display({ id: c.id, header: c.header }))), [columns]);
  const table = useTable({ features, columns: defs, data: data?.items ?? NONE, getRowId: (r: T) => String(r.id) });
  const byId = new Map(columns.map((c) => [c.id, c]));
  const sort = params.get('sort'), dir = params.get('dir') ?? 'asc', filtered = Boolean(params.get('q') || filters.some((f) => params.get(f.name)));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return <section aria-label={name}>
    {(searchLabel || filters.length > 0) && <div className="toolbar">
      {searchLabel && <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={typed} onChange={(e) => setTyped(e.target.value)} />}
      {filters.map((f) => <select key={f.name} aria-label={f.label} value={params.get(f.name) ?? ''} onChange={(e) => set({ [f.name]: e.target.value })}>
        <option value="">{f.label}: all</option>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>)}
    </div>}
    {error && <Problem retry={reload}>{error}</Problem>}
    <div className="table-panel" aria-busy={loading}>
      <table>
        <thead>{table.getHeaderGroups().map((g) => <tr key={g.id}>{g.headers.map((h) => {
          const c = byId.get(h.column.id)!, on = c.sort && sort === c.sort;
          return <th key={h.id} scope="col" className={c.money ? 'money' : undefined} aria-sort={on ? (dir === 'desc' ? 'descending' : 'ascending') : undefined}>
            {c.sort ? <button type="button" onClick={() => set({ sort: c.sort!, dir: on && dir === 'asc' ? 'desc' : 'asc' })}>{c.header}<span aria-hidden="true">{on ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}</span></button> : c.header}</th>;
        })}</tr>)}</thead>
        <tbody>
          {table.getRowModel().rows.map((row) => <tr key={row.id}>{row.getAllCells().map((cell) => {
            const c = byId.get(cell.column.id)!;
            return <td key={cell.id} data-label={c.header} className={c.money ? 'money' : undefined}><div>{c.cell(row.original as T)}</div></td>;
          })}</tr>)}
          {!data?.items.length && !error && <tr><td className="empty" colSpan={columns.length}>{loading && !data ? 'Loading…' : filtered ? 'Nothing matches this search.' : empty}</td></tr>}
        </tbody>
      </table>
    </div>
    {data && data.total > 0 && <div className="pager"><span>{plural(data.total, 'record')}</span>
      {pages > 1 && <nav aria-label="Pages"><button type="button" className="quiet" disabled={data.page <= 1} onClick={() => set({ page: String(data.page - 1) })}>Previous</button>
        <span>Page {data.page} of {pages}</span><button type="button" className="quiet" disabled={data.page >= pages} onClick={() => set({ page: String(data.page + 1) })}>Next</button></nav>}</div>}
  </section>;
}

/** The same table for a short list that is already loaded. */
export function StaticTable<T extends { id: number }>({ name, columns, rows, empty }: { name: string; columns: Column<T>[]; rows: T[]; empty: string }) {
  if (!rows.length) return <p>{empty}</p>;
  return <div className="table-panel flat"><table aria-label={name}><thead><tr>{columns.map((c) => <th key={c.id} scope="col" className={c.money ? 'money' : undefined}>{c.header}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id}>{columns.map((c) => <td key={c.id} data-label={c.header} className={c.money ? 'money' : undefined}><div>{c.cell(r)}</div></td>)}</tr>)}</tbody></table></div>;
}

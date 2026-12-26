import { z } from 'zod';
import type { SQLInputValue } from 'node:sqlite';
import type { Db, Row } from '../db/connection.ts';
import { isDate } from './dates.ts';
import { AppError, fail } from './errors.ts';

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const issue of r.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  const [name, message] = Object.entries(fields)[0]!;
  throw new AppError(name === 'form' ? 'Send a valid form.' : `${name.replaceAll('_', ' ')}: ${message}`, 400, 'invalid', fields);
}

const digits = z.union([z.string(), z.number()], 'Enter a number.').transform((v) => String(v).trim());
export const text = (max = 2000) => z.string('This is required.').trim().min(1, 'This is required.').max(max, `Use at most ${max} characters.`);
export const optionalText = (max = 2000) => z.string().trim().max(max, `Use at most ${max} characters.`).default('');
export const whole = (min: number, max = 1e9) =>
  digits.pipe(z.string().regex(/^\d{1,10}$/, 'Enter a whole number.').transform(Number)
    .pipe(z.number().min(min, `Enter ${min} or more.`).max(max, `Enter ${max} or less.`)));
/** Accepts rupees with up to two decimals and returns whole paisa, without floating-point arithmetic. */
export const rupees = digits.pipe(
  z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount in rupees, such as 18000 or 18000.50.')
    .transform((v) => { const [r, p = ''] = v.split('.'); return Number(r) * 100 + Number(p.padEnd(2, '0')); })
    .pipe(z.number().max(1_000_000_000, 'This amount is too large.')));
export const day = z.string('Choose a date.').refine(isDate, 'Choose a valid date.');
export const month = z.string('Choose a month.').regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a valid month.');

export const idOf = (params: unknown) => {
  const raw = (params as { id?: string }).id ?? '';
  return /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : fail('Not found', 404, 'not_found');
};

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).default(''),
  sort: z.string().max(40).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
});

interface ListOptions {
  select: string;
  from: string;
  /** Columns the search box looks in. */
  search: string[];
  where?: string[];
  args?: SQLInputValue[];
  /** Values for placeholders in `select`, which the count query does not use. */
  selectArgs?: SQLInputValue[];
  /** The only names a caller may sort by, and the fixed SQL each stands for. */
  sorts: Record<string, string>;
  defaultSort: [name: string, dir: 'asc' | 'desc'];
  id: string;
  /** For long lists with costly columns: finds the page first, then works those columns out for its rows only. */
  pageFirst?: true;
}
export function list<T = Row>(db: Db, query: z.output<typeof listQuery>, o: ListOptions) {
  const where = [...(o.where ?? [])], args = [...(o.args ?? [])];
  if (query.q) {
    where.push(`(${o.search.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    for (const _ of o.search) args.push(`%${query.q.replace(/[\\%_]/g, '\\$&')}%`);
  }
  const name = query.sort ?? o.defaultSort[0];
  if (!Object.hasOwn(o.sorts, name)) fail('This list cannot be sorted that way.');
  const dir = (query.dir ?? (query.sort ? 'asc' : o.defaultSort[1])) === 'desc' ? 'DESC' : 'ASC';
  const filter = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = db.one<{ n: number }>(`SELECT count(*) n FROM ${o.from}${filter}`, ...args)!.n;
  const order = `ORDER BY ${o.sorts[name]} ${dir},${o.id} ${dir}`;
  const page = !o.pageFirst ? `${filter} ${order} LIMIT ? OFFSET ?` : ` WHERE ${o.id} IN (SELECT ${o.id} FROM ${o.from}${filter} ${order} LIMIT ? OFFSET ?) ${order}`;
  const items = db.all<T>(`SELECT ${o.select} FROM ${o.from}${page}`,
    ...(o.selectArgs ?? []), ...args, query.pageSize, (query.page - 1) * query.pageSize);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

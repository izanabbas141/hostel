import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type Row = Record<string, any>;

/** A small wrapper: cached prepared statements and transactions. */
export class Db {
  readonly raw: DatabaseSync;
  #cache = new Map<string, StatementSync>();
  #depth = 0;
  constructor(file: string, options: { readOnly?: boolean } = {}) {
    this.raw = new DatabaseSync(file, { readOnly: options.readOnly ?? false });
    this.raw.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    if (!options.readOnly) this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  }
  #prepare(sql: string) {
    let s = this.#cache.get(sql);
    if (!s) {
      if (this.#cache.size > 500) this.#cache.clear();
      this.#cache.set(sql, (s = this.raw.prepare(sql)));
    }
    return s;
  }
  one<T = Row>(sql: string, ...args: SQLInputValue[]) { return this.#prepare(sql).get(...args) as T | undefined; }
  all<T = Row>(sql: string, ...args: SQLInputValue[]) { return this.#prepare(sql).all(...args) as T[]; }
  run(sql: string, ...args: SQLInputValue[]) {
    const r = this.#prepare(sql).run(...args);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  /** Runs synchronous work as one unit. BEGIN IMMEDIATE takes the write lock before any check is made. */
  tx<T>(work: () => T): T {
    if (this.#depth) return work();
    this.raw.exec('BEGIN IMMEDIATE');
    this.#depth++;
    try {
      const result = work();
      if (result instanceof Promise) throw new Error('Transactions must be synchronous.');
      this.raw.exec('COMMIT');
      return result;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.#depth--;
    }
  }
  close() { this.#cache.clear(); this.raw.close(); }
}

export const dbFile = (dataDir: string) => resolve(dataDir, 'hostel.sqlite');
export function openDb(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  return new Db(dbFile(dataDir));
}

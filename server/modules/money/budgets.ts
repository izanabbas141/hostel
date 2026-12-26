import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { lastDay, previousMonth, today } from '../../lib/dates.ts';
import { fail } from '../../lib/errors.ts';
import { month, parse, rupees, whole } from '../../lib/input.ts';
import { closedThrough, spending } from './core.ts';

export interface BudgetRow { id: number; name: string; budget: number | null; spent: number; used: number | null; state: string }
/** Used = spent ÷ budget × 100, to one decimal. */
export const usedPercent = (spent: number, budget: number) => Math.round((spent / budget) * 1000) / 10;
export function budgetMonth(db: Db, m: string): BudgetRow[] {
  const spent = new Map(spending(db, `${m}-01`, lastDay(m)).map((s) => [s.id, s.amount]));
  return db.all<Row>('SELECT c.id,c.name,c.active,b.amount budget FROM expense_categories c LEFT JOIN budgets b ON b.category_id=c.id AND b.month=? ORDER BY c.id', m)
    .filter((c) => c.active || c.budget || spent.has(c.id)).map((c) => {
      const used = spent.get(c.id) ?? 0, percent = c.budget ? usedPercent(used, c.budget) : null;
      // The exact amounts decide the warning, not the rounded percentage.
      return { id: c.id, name: c.name, budget: c.budget, spent: used, used: percent, state: !c.budget ? 'No budget' : used > c.budget ? 'Over budget' : used === c.budget ? 'Fully used' : used * 100 >= c.budget * 80 ? 'Nearly used' : 'Within budget' };
    });
}
export const budgetRoutes: Module = (app, { db }) => {
  const write = { config: { access: 'budgets.write' } } as const;
  app.get('/api/budgets', { config: { access: 'budgets.read' } }, (req) => {
    const { month: m } = parse(z.object({ month: month.default(today().slice(0, 7)) }), req.query), items = budgetMonth(db, m), closed = closedThrough(db);
    return { month: m, closed: Boolean(closed && m <= closed), items, spent: items.reduce((n, i) => n + i.spent, 0), budget: items.reduce((n, i) => n + (i.budget ?? 0), 0), previous: db.one<{ n: number }>('SELECT count(*) n FROM budgets WHERE month=?', previousMonth(m))!.n };
  });
  app.put('/api/budgets', write, (req) => {
    const b = parse(z.object({ month, category_id: whole(1), amount: z.union([z.literal('').transform(() => 0), rupees]) }), req.body);
    return db.tx(() => {
      const c = db.one<Row>('SELECT name FROM expense_categories WHERE id=?', b.category_id) ?? fail('Choose an existing category.'), before = db.one<Row>('SELECT amount FROM budgets WHERE month=? AND category_id=?', b.month, b.category_id);
      if (b.amount) db.run('INSERT INTO budgets(month,category_id,amount) VALUES(?,?,?) ON CONFLICT DO UPDATE SET amount=excluded.amount', b.month, b.category_id, b.amount);
      else db.run('DELETE FROM budgets WHERE month=? AND category_id=?', b.month, b.category_id);
      audit(db, actorOf(req), 'update', 'budget', b.month, { category: c.name, amount: before?.amount ?? null }, { category: c.name, amount: b.amount || null });
      return { ok: true };
    });
  });
  /** Fills only the categories that have no budget yet. */
  app.post('/api/budgets/copy', write, (req, reply) => {
    const b = parse(z.object({ month }), req.body), from = previousMonth(b.month);
    const copied = db.tx(() => {
      const { changes } = db.run('INSERT INTO budgets(month,category_id,amount) SELECT ?,category_id,amount FROM budgets p WHERE month=? AND NOT EXISTS(SELECT 1 FROM budgets n WHERE n.month=? AND n.category_id=p.category_id)', b.month, from, b.month);
      if (changes) audit(db, actorOf(req), 'create', 'budget', b.month, null, { copied_from: from, categories: changes });
      return changes;
    });
    return reply.code(201).send({ ok: true, copied });
  });
};

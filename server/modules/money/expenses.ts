import { z } from 'zod';
import type { Module } from '../../app.ts';
import type { Db, Row } from '../../db/connection.ts';
import { can } from '../../../shared/permissions.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { addDays, today } from '../../lib/dates.ts';
import { AppError, fail } from '../../lib/errors.ts';
import { MAX_UPLOAD, readImage, saveImage } from '../../lib/files.ts';
import { day, idOf, list, listQuery, month, optionalText, parse, text, whole } from '../../lib/input.ts';
import type { User } from '../auth/sessions.ts';
import { now } from '../billing/core.ts';
import { above, key, method, past, person } from '../billing/payments.ts';
import { decideExpense, enterExpense, mayApprove, payExpense, sentBefore } from './core.ts';

export const STATE = `CASE WHEN e.status!='Approved' THEN iif(e.status='Pending','Waiting','Rejected') WHEN e.reverses_id IS NOT NULL THEN 'Reversal' WHEN e.reversed THEN 'Reversed' WHEN e.paid>=e.total THEN 'Paid'
  WHEN e.due_date<? THEN 'Overdue' WHEN e.paid>0 THEN 'Partly paid' ELSE 'Unpaid' END`;
const COLUMNS = `e.id,e.number,e.spent_on,e.due_date,e.description,e.total,e.paid,e.status,e.staff_id,e.reverses_id,e.reversed,e.entered_by,e.entered_name,v.name vendor_name`;

/** A warden sees only their own requests. Salaries are hidden from anyone who may not see salaries. */
function visible(user: User): { where: string[]; args: (string | number)[] } {
  return { where: [...(can(user.role, 'expenses.read') ? [] : ['e.entered_by=?']), ...(can(user.role, 'salaries.read') ? [] : ['e.staff_id IS NULL'])], args: can(user.role, 'expenses.read') ? [] : [user.id] };
}
const missing = () => fail('Record not found', 404, 'not_found');
function find(db: Db, user: User, id: number) {
  const v = visible(user);
  return db.one<Row>(`SELECT e.* FROM expenses e WHERE ${['e.id=?', ...v.where].join(' AND ')}`, id, ...v.args) ?? missing();
}
export function vendorId(db: Db, name: string) {
  if (!name) return null;
  return db.one<{ id: number }>('SELECT id FROM vendors WHERE name=?', name)?.id ?? db.run('INSERT INTO vendors(name) VALUES(?)', name).id;
}
/** Bills this person could approve now, for the home page. */
export const waitingFor = (db: Db, user: User) => db.all<Row>("SELECT * FROM expenses WHERE status='Pending'").filter((e) => mayApprove(db, user, e)).length;

const plainCategory = (db: Db, id: number) => {
  const c = db.one<Row>('SELECT * FROM expense_categories WHERE id=?', id) ?? fail('Choose an existing category.');
  if (c.key === 'salaries') fail('Record salaries on the Staff salaries page.');
  if (!c.active) fail(`The category ${c.name} is no longer used.`);
};

export const expenseRoutes: Module = (app, { db, config }) => {
  const ask = { config: { access: 'expenses.request' } } as const, read = { config: { access: 'expenses.read' } } as const, write = { config: { access: 'expenses.write' } } as const;
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer' }, (_req, body, done) => { done(null, body); });

  app.get('/api/expense-options', ask, () => ({
    categories: db.all('SELECT id,name,key,active FROM expense_categories ORDER BY id'),
    vendors: db.all<{ name: string }>('SELECT name FROM vendors ORDER BY name LIMIT 1000').map((v) => v.name),
  }));
  const categoryBody = z.object({ name: text(60), active: z.boolean().default(true) });
  app.post('/api/expense-categories', { config: { access: 'settings.manage' } }, (req, reply) => {
    const b = parse(categoryBody, req.body);
    const id = db.tx(() => { const r = db.run('INSERT INTO expense_categories(name) VALUES(?)', b.name); audit(db, actorOf(req), 'create', 'expense category', r.id, null, { name: b.name }); return r.id; });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/expense-categories/:id', { config: { access: 'settings.manage' } }, (req) => {
    const id = idOf(req.params), b = parse(categoryBody, req.body);
    return db.tx(() => {
      const before = db.one<Row>('SELECT * FROM expense_categories WHERE id=?', id) ?? missing();
      if (before.key && !b.active) fail('This category is needed for salaries.');
      db.run('UPDATE expense_categories SET name=?,active=? WHERE id=?', b.name, b.active ? 1 : 0, id);
      audit(db, actorOf(req), 'update', 'expense category', id, { name: before.name, active: before.active }, { name: b.name, active: b.active ? 1 : 0 });
      return { ok: true };
    });
  });

  app.get('/api/expenses', ask, (req) => {
    const q = parse(listQuery.extend({ status: z.enum(['Waiting', 'Unpaid', 'Overdue', 'Paid', 'Rejected', 'Reversed']).optional(), category: whole(1).optional(), month: month.optional(), vendor: whole(1).optional() }), req.query);
    const v = visible(req.user!), where = [...v.where], args = [...v.args], open = "e.status='Approved' AND e.reversed=0 AND e.reverses_id IS NULL";
    if (q.status === 'Waiting') where.push("e.status='Pending'");
    if (q.status === 'Rejected') where.push("e.status='Rejected'");
    if (q.status === 'Reversed') where.push('(e.reversed=1 OR e.reverses_id IS NOT NULL)');
    if (q.status === 'Paid') where.push(`${open} AND e.paid>=e.total`);
    if (q.status === 'Unpaid') where.push(`${open} AND e.paid<e.total`);
    if (q.status === 'Overdue') { where.push(`${open} AND e.paid<e.total AND e.due_date<?`); args.push(today()); }
    if (q.month) { where.push('e.spent_on BETWEEN ? AND ?'); args.push(`${q.month}-01`, `${q.month}-31`); }
    if (q.vendor) { where.push('e.vendor_id=?'); args.push(q.vendor); }
    if (q.category) { where.push('EXISTS(SELECT 1 FROM expense_lines l WHERE l.expense_id=e.id AND l.category_id=?)'); args.push(q.category); }
    const result = list<Row>(db, q, {
      select: `${COLUMNS},${STATE} state,(SELECT group_concat(c.name,', ') FROM expense_lines l JOIN expense_categories c ON c.id=l.category_id WHERE l.expense_id=e.id) categories,
        (SELECT sum(l.amount) FROM expense_lines l WHERE l.expense_id=e.id AND l.category_id=?) part,EXISTS(SELECT 1 FROM files f WHERE f.expense_id=e.id) photo`,
      from: 'expenses e LEFT JOIN vendors v ON v.id=e.vendor_id', where, args, selectArgs: [today(), q.category ?? 0], search: ['e.description', 'v.name', "printf('E-%06d',e.number)", 'e.notes'],
      sorts: { number: 'e.number', date: 'e.spent_on', due: 'e.due_date', vendor: 'v.name COLLATE NOCASE', total: 'e.total' }, defaultSort: ['number', 'desc'], id: 'e.id', pageFirst: true,
    });
    return { ...result, items: result.items.map((e) => ({ ...e, may_approve: e.status === 'Pending' && mayApprove(db, req.user!, e) })) };
  });
  app.get('/api/expenses/:id', ask, (req) => {
    const id = idOf(req.params), e = find(db, req.user!, id);
    const more = db.one<Row>(`SELECT ${STATE} state,v.name vendor_name,o.number reverses_no,r.id reversal_id,r.number reversal_no,r.status reversal_status,b.label recurring_label
      FROM expenses e LEFT JOIN vendors v ON v.id=e.vendor_id LEFT JOIN expenses o ON o.id=e.reverses_id LEFT JOIN expenses r ON r.reverses_id=e.id AND r.status!='Rejected' LEFT JOIN recurring_bills b ON b.id=e.recurring_id WHERE e.id=?`, today(), id)!;
    const { request_key: _, ...rest } = e;
    return {
      ...rest, ...more, may_approve: e.status === 'Pending' && mayApprove(db, req.user!, e),
      lines: db.all('SELECT l.id,l.amount,l.note,c.name category FROM expense_lines l JOIN expense_categories c ON c.id=l.category_id WHERE l.expense_id=? ORDER BY l.id', id),
      payments: db.all('SELECT id,amount,paid_on,method,reference,recorded_name FROM expense_payments WHERE expense_id=? ORDER BY id', id),
      files: db.all('SELECT id,bytes,added_name,added_at FROM files WHERE expense_id=? ORDER BY id', id),
    };
  });

  const body = z.object({
    spent_on: past, due_date: day.nullish(), vendor: optionalText(120), description: text(200), notes: optionalText(1000), request_key: key,
    lines: z.array(z.object({ category_id: whole(1), amount: above, note: optionalText(120) })).min(1, 'Add at least one amount.').max(20, 'Use at most 20 parts.'),
    paid: z.object({ method, date: past, reference: optionalText(200) }).nullish(), recurring_id: whole(1).nullish(), recurring_month: month.nullish(), complaint_id: whole(1).nullish(),
  });
  /** The owner's own expense is approved at once. Everyone else's waits. */
  app.post('/api/expenses', ask, (req, reply) => {
    const b = parse(body, req.body), by = person(req), total = b.lines.reduce((n, l) => n + l.amount, 0);
    if (b.paid && b.due_date) throw new AppError('A paid bill has no due date.', 400, 'invalid', { due_date: 'Leave this empty for a paid bill.' });
    if (b.due_date && b.due_date < b.spent_on) throw new AppError('Check the due date.', 400, 'invalid', { due_date: 'This is before the date of the bill.' });
    if (Boolean(b.recurring_id) !== Boolean(b.recurring_month)) fail('Send a valid form.');
    const id = db.tx(() => {
      const old = sentBefore(db, 'expenses', b.request_key, (r) => r.entered_by === by.id && r.total === total);
      if (old) return old.id as number;
      for (const l of b.lines) plainCategory(db, l.category_id);
      if (b.recurring_id) {
        if (!can(req.user!.role, 'expenses.write')) fail('Your role does not allow this.', 403, 'forbidden');
        const r = db.one<Row>('SELECT * FROM recurring_bills WHERE id=?', b.recurring_id) ?? missing();
        if (b.recurring_month! < r.first_month || (r.last_month && b.recurring_month! > r.last_month)) fail('This bill does not repeat in that month.');
        if (db.one("SELECT 1 x FROM expenses WHERE recurring_id=? AND recurring_month=? AND status!='Rejected' AND reversed=0 AND reverses_id IS NULL", b.recurring_id, b.recurring_month!)) fail('This month\'s bill was already entered.', 409, 'duplicate');
      }
      const id = enterExpense(db, { ...b, vendor_id: vendorId(db, b.vendor), pay: b.paid ? { method: b.paid.method, on: b.paid.date, reference: b.paid.reference } : null, key: b.request_key }, by);
      if (b.complaint_id) {
        if (!can(req.user!.role, 'complaints.manage') || !db.one('SELECT 1 x FROM complaints WHERE id=?', b.complaint_id)) fail('Choose an existing complaint.');
        db.run('INSERT INTO complaint_costs(expense_id,complaint_id) VALUES(?,?)', id, b.complaint_id);
      }
      audit(db, actorOf(req), 'create', 'expense', id, null, { description: b.description, vendor: b.vendor, date: b.spent_on, total, paid_by: b.paid?.method });
      if (req.user!.role === 'owner') decide(req, id, true, 'Entered by the owner');
      return id;
    });
    return reply.code(201).send({ ok: true, id, status: db.one<Row>('SELECT status FROM expenses WHERE id=?', id)!.status });
  });
  function decide(req: Parameters<typeof person>[0], id: number, approve: boolean, note: string) {
    const e = db.one<Row>('SELECT * FROM expenses WHERE id=?', id)!;
    decideExpense(db, id, approve, note, person(req));
    audit(db, actorOf(req), approve ? 'approve' : 'reject', 'expense', id, null, { total: e.total, note });
  }
  app.post('/api/expenses/:id/decision', { config: { access: 'expenses.approve' } }, (req) => {
    const id = idOf(req.params), b = parse(z.object({ approve: z.boolean(), note: optionalText(300) }), req.body);
    if (!b.approve && !b.note) throw new AppError('Say why.', 400, 'invalid', { note: 'Say why, so the person who asked knows.' });
    return db.tx(() => {
      const e = find(db, req.user!, id);
      if (e.status !== 'Pending') fail('This expense was already decided.', 409, 'duplicate');
      if (!mayApprove(db, req.user!, e)) fail('Only the owner can decide this one.', 403, 'forbidden');
      decide(req, id, b.approve, b.note);
      return { ok: true };
    });
  });
  app.post('/api/expenses/:id/payments', write, (req, reply) => {
    const expense_id = idOf(req.params), b = parse(z.object({ amount: above, date: past, method, reference: optionalText(200), request_key: key }), req.body);
    const id = db.tx(() => {
      const old = sentBefore(db, 'expense_payments', b.request_key, (r) => r.expense_id === expense_id && r.amount === b.amount);
      if (old) return old.id as number;
      const e = find(db, req.user!, expense_id);
      if (e.reverses_id) fail('A reversal is paid back automatically.');
      const id = payExpense(db, { ...b, expense_id, key: b.request_key }, person(req));
      audit(db, actorOf(req), 'create', 'expense payment', expense_id, null, { amount: b.amount, date: b.date, method: b.method, reference: b.reference });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  /** The correction is a new entry dated today that points to the original. Both stay. */
  app.post('/api/expenses/:id/reverse', write, (req, reply) => {
    const id = idOf(req.params), b = parse(z.object({ reason: text(300) }), req.body);
    const made = db.tx(() => {
      const e = find(db, req.user!, id);
      if (e.staff_id !== null && !can(req.user!.role, 'salaries.pay')) fail('Your role does not allow this.', 403, 'forbidden');
      if (e.status !== 'Approved' || e.reverses_id) fail('Only an approved expense can be reversed.');
      if (db.one("SELECT 1 x FROM expenses WHERE reverses_id=? AND status!='Rejected'", id)) fail('This expense was already reversed, or a reversal is waiting.', 409, 'duplicate');
      const lines = db.all<{ category_id: number; amount: number; note: string }>('SELECT category_id,amount,note FROM expense_lines WHERE expense_id=? ORDER BY id', id).map((l) => ({ ...l, amount: -l.amount }));
      const made = enterExpense(db, { spent_on: today(), vendor_id: e.vendor_id, description: `Reversal of ${e.description}`.slice(0, 200), notes: b.reason, lines, staff_id: e.staff_id, salary_month: e.salary_month, reverses_id: id, key: null }, person(req));
      audit(db, actorOf(req), 'request', 'expense reversal', made, null, { reverses: id, total: e.total, reason: b.reason });
      if (req.user!.role === 'owner') decide(req, made, true, 'Done by the owner');
      return made;
    });
    return reply.code(201).send({ ok: true, id: made, status: db.one<Row>('SELECT status FROM expenses WHERE id=?', made)!.status });
  });

  app.post('/api/expenses/:id/photo', { ...ask, bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const id = idOf(req.params);
    find(db, req.user!, id);
    if (!Buffer.isBuffer(req.body)) return fail('Choose a photo to add.');
    if (db.one<{ n: number }>('SELECT count(*) n FROM files WHERE expense_id=?', id)!.n >= 6) return fail('A bill can have at most 6 photos.');
    const saved = await saveImage(config, req.body);
    const file = db.tx(() => {
      const { id: file } = db.run('INSERT INTO files(expense_id,name,bytes,added_by,added_name,added_at) VALUES(?,?,?,?,?,?)', id, saved.name, saved.bytes, req.user!.id, person(req).name, now());
      audit(db, actorOf(req), 'create', 'bill photo', id, null, { photo: file });
      return file;
    });
    return reply.code(201).send({ ok: true, id: file });
  });
  app.get('/api/files/:id', ask, (req, reply) => {
    const f = db.one<Row>('SELECT * FROM files WHERE id=?', idOf(req.params)) ?? missing();
    find(db, req.user!, f.expense_id);
    return reply.type('image/webp').send(readImage(config, f.name));
  });

  // Bills that come every month. Entering one opens the normal form, already filled in.
  const recurringBody = z.object({ label: text(120), category_id: whole(1), vendor: optionalText(120), amount: z.union([z.literal('').transform(() => null), above]).nullish(), due_day: whole(1, 28), first_month: month, last_month: z.union([z.literal('').transform(() => null), month]).nullish() });
  app.get('/api/recurring-bills', read, (req) => {
    const { month: m } = parse(z.object({ month: month.default(today().slice(0, 7)) }), req.query);
    return { month: m, items: db.all(`SELECT r.*,c.name category,v.name vendor,e.id expense_id,e.number expense_no FROM recurring_bills r JOIN expense_categories c ON c.id=r.category_id LEFT JOIN vendors v ON v.id=r.vendor_id
      LEFT JOIN expenses e ON e.recurring_id=r.id AND e.recurring_month=? AND e.status!='Rejected' AND e.reversed=0 AND e.reverses_id IS NULL ORDER BY r.last_month IS NOT NULL,r.due_day,r.label`, m).map((r) => ({ ...r, runs: r.first_month <= m && (!r.last_month || r.last_month >= m) })) };
  });
  const saveRecurring = (b: z.output<typeof recurringBody>) => {
    plainCategory(db, b.category_id);
    if (b.last_month && b.last_month < b.first_month) throw new AppError('Check the months.', 400, 'invalid', { last_month: 'This is before the first month.' });
    return [b.label, b.category_id, vendorId(db, b.vendor), b.amount ?? null, b.due_day, b.first_month, b.last_month ?? null] as const;
  };
  app.post('/api/recurring-bills', write, (req, reply) => {
    const b = parse(recurringBody, req.body);
    const id = db.tx(() => { const r = db.run('INSERT INTO recurring_bills(label,category_id,vendor_id,amount,due_day,first_month,last_month) VALUES(?,?,?,?,?,?,?)', ...saveRecurring(b)); audit(db, actorOf(req), 'create', 'recurring bill', r.id, null, b); return r.id; });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/recurring-bills/:id', write, (req) => {
    const id = idOf(req.params), b = parse(recurringBody, req.body);
    return db.tx(() => {
      const before = db.one<Row>('SELECT label,amount,due_day,first_month,last_month FROM recurring_bills WHERE id=?', id) ?? missing();
      db.run('UPDATE recurring_bills SET label=?,category_id=?,vendor_id=?,amount=?,due_day=?,first_month=?,last_month=? WHERE id=?', ...saveRecurring(b), id);
      audit(db, actorOf(req), 'update', 'recurring bill', id, before, { label: b.label, amount: b.amount ?? null, due_day: b.due_day, first_month: b.first_month, last_month: b.last_month ?? null });
      return { ok: true };
    });
  });
};
/** Approved bills that need paying soon, without salaries. */
export const billsDue = (db: Db) => db.one<{ n: number; amount: number; overdue: number }>(`SELECT count(*) n,coalesce(sum(total-paid),0) amount,coalesce(sum(due_date<?),0) overdue FROM expenses
  WHERE status='Approved' AND paid<total AND reversed=0 AND staff_id IS NULL AND due_date<=?`, today(), addDays(today(), 7))!;

/** The chat. It reads through the app's own permission-checked addresses and writes nothing except the chat itself. */
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { INTENT_NAMES, type ChatMessage, type Intent, type Reply } from '../../shared/assistant.ts';
import { answer, unsure, type Ask } from '../assistant/answers.ts';
import { classifier } from '../assistant/classifier.ts';
import { languageOf, maskNumbers, normalise } from '../assistant/text.ts';
import { reword, wordingUrl } from '../assistant/wording.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { sha256 } from '../lib/crypto.ts';
import { today } from '../lib/dates.ts';
import { AppError, fail } from '../lib/errors.ts';
import { idOf, parse, text } from '../lib/input.ts';
import { limit } from '../lib/limits.ts';
import { getSetting } from '../lib/settings.ts';

const KEEP = 100;
function localGet(app: FastifyInstance, url: string, headers: Record<string, string>, remoteAddress: string): Promise<{ statusCode: number; json: () => any }> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    Object.defineProperty(socket, 'remoteAddress', { value: remoteAddress, configurable: true });
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = url;
    req.headers = headers;
    req.push(null);
    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = ((chunk: unknown, ...args: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return (origWrite as (...a: unknown[]) => boolean)(chunk, ...args);
    }) as typeof res.write;
    res.end = ((chunk?: unknown, ...args: unknown[]) => {
      if (chunk && typeof chunk !== 'function') chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      resolve({ statusCode: res.statusCode, json: () => JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      return (origEnd as (...a: unknown[]) => ServerResponse)(chunk, ...args);
    }) as typeof res.end;
    res.on('error', reject);
    app.server.emit('request', req, res);
  });
}
export const deleteOldChats = (db: Db) => db.run('DELETE FROM chats WHERE last_at<?', new Date(Date.now() - getSetting(db, 'assistant.keep_days') * 86_400_000).toISOString()).changes;

export const assistantRoutes: Module = (app, { db }) => {
  const open = { config: { access: 'public' } } as const, own = { config: { access: 'settings.manage' } } as const, model = classifier();
  app.addHook('onClose', () => model.stop());
  /** A half-finished sign-in counts as a visitor. */
  const signedIn = (req: FastifyRequest) => (req.user && req.session?.stage === 'full' ? req.user : null);
  const on = () => { if (!getSetting(db, 'assistant.enabled')) fail('The assistant is turned off. Please ask the office.', 404, 'off'); };
  /** The chat always comes from the session or the browser's own secret cookie. No address or message can name another chat. */
  const mine = (req: FastifyRequest) => {
    const user = signedIn(req), cookie = req.cookies.visitor;
    if (user) return { column: 'user_id', value: user.id };
    return cookie && /^[0-9a-f]{64}$/.test(cookie) ? { column: 'visitor', value: sha256(cookie) } : null;
  };
  const chatOf = (req: FastifyRequest) => { const m = mine(req); return m && db.one<Row>(`SELECT id FROM chats WHERE ${m.column}=?`, m.value); };
  const show = (m: Row): ChatMessage => ({ id: m.id, question: m.question, reply: JSON.parse(m.reply), lang: m.lang, unhelpful: Boolean(m.unhelpful), at: m.at });

  app.get('/api/assistant', open, (req) => {
    on();
    const chat = chatOf(req);
    return { items: chat ? db.all<Row>('SELECT * FROM (SELECT * FROM chat_messages WHERE chat_id=? ORDER BY id DESC LIMIT 30) ORDER BY id', chat.id).map(show) : [], keep_days: getSetting(db, 'assistant.keep_days') };
  });
  app.post('/api/assistant', open, async (req, reply) => {
    on();
    const b = parse(z.object({ message: text(500), intent: z.enum(INTENT_NAMES as [Intent, ...Intent[]]).optional() }), req.body), user = signedIn(req), me = mine(req);
    if (!me) return fail('This page is out of date. Please try again.', 403, 'csrf');
    limit(db, `assistant:${user ? `user:${user.id}` : `ip:${req.ip}`}`, user ? 60 : 40);
    const ask: Ask = {
      message: b.message, lang: languageOf(b.message), who: !user ? 'visitor' : user.role === 'resident' ? 'resident' : 'staff', today: today(),
      async read(path) {
        const r = await localGet(app, `/api${path}`, { cookie: req.headers.cookie ?? '', host: req.headers.host ?? '' }, req.ip);
        if (r.statusCode === 401 || r.statusCode === 403) return null;
        if (r.statusCode !== 200) throw new Error(`The assistant could not read ${path.split('?')[0]}: ${r.statusCode}`);
        return r.json();
      },
    };
    let intent: Intent, confidence = 1, made: Reply;
    if (b.intent) { intent = b.intent; made = await answer(intent, ask); }
    else if (!normalise(b.message)) { intent = 'out_of_scope'; confidence = 0; made = unsure([], ask); }
    else {
      const u = await model.understand(b.message);
      ({ intent, confidence } = u.ranked[0]!);
      made = confidence >= u.limit ? await answer(intent, ask) : unsure(u.ranked.slice(0, 4).map((x) => x.intent), ask);
    }
    const url = getSetting(db, 'assistant.wording') ? wordingUrl(process.env.ASSISTANT_WORDING_URL) : null;
    if (url && !made.form && !made.choices) made = await reword(made, ask.lang, url);
    const at = new Date().toISOString();
    const id = db.tx(() => {
      const chat = db.one<{ id: number }>(`INSERT INTO chats(${me.column},last_at) VALUES(?,?) ON CONFLICT(${me.column}) DO UPDATE SET last_at=excluded.last_at RETURNING id`, me.value, at)!;
      const { id } = db.run('INSERT INTO chat_messages(chat_id,question,reply,intent,confidence,lang,at) VALUES(?,?,?,?,?,?,?)', chat.id, b.message, JSON.stringify(made), intent, confidence, ask.lang, at);
      db.run('DELETE FROM chat_messages WHERE chat_id=? AND id<=(SELECT id FROM chat_messages WHERE chat_id=? ORDER BY id DESC LIMIT 1 OFFSET ?)', chat.id, chat.id, KEEP);
      return id;
    });
    return reply.code(201).send({ id, question: b.message, reply: made, lang: ask.lang, unhelpful: false, at } satisfies ChatMessage);
  });
  app.delete('/api/assistant', open, (req) => { const chat = chatOf(req); if (chat) db.run('DELETE FROM chats WHERE id=?', chat.id); return { ok: true }; });
  app.post('/api/assistant/:id/unhelpful', open, (req) => {
    const id = idOf(req.params), chat = chatOf(req);
    if (!chat || !db.run('UPDATE chat_messages SET unhelpful=1 WHERE id=? AND chat_id=?', id, chat.id).changes) fail('Record not found', 404, 'not_found');
    return { ok: true };
  });

  // The owner checks questions that went wrong. They see the words, not who wrote them.
  app.get('/api/assistant/reviews', own, () => ({
    items: db.all<Row>("SELECT id,question,intent,confidence,lang,unhelpful,at FROM chat_messages WHERE reviewed=0 AND (unhelpful=1 OR json_extract(reply,'$.choices') IS NOT NULL) ORDER BY id DESC LIMIT 50").map((m) => ({ ...m, question: maskNumbers(m.question) })),
    examples: db.all('SELECT id,text,intent,lang FROM assistant_examples ORDER BY id DESC LIMIT 200'), kept: db.one<{ n: number }>('SELECT count(*) n FROM assistant_examples')!.n,
  }));
  app.post('/api/assistant/reviews/:id', own, (req) => {
    const id = idOf(req.params), b = parse(z.union([z.object({ skip: z.literal(true) }), z.object({ text: text(300), intent: z.enum(INTENT_NAMES as [Intent, ...Intent[]], 'Choose what the question was about.') })]), req.body);
    return db.tx(() => {
      if (!db.run('UPDATE chat_messages SET reviewed=1 WHERE id=? AND reviewed=0', id).changes) fail('Record not found', 404, 'not_found');
      if ('skip' in b) return { ok: true };
      if (maskNumbers(b.text) !== b.text && /\[(?:number|email)\]/.test(maskNumbers(b.text))) throw new AppError('Remove the phone number, CNIC or email address first.', 400, 'invalid', { text: 'Remove the phone number, CNIC or email address first.' });
      db.run('INSERT INTO assistant_examples(text,intent,lang,added_at) VALUES(?,?,?,?) ON CONFLICT(text) DO UPDATE SET intent=excluded.intent', b.text, b.intent, languageOf(b.text), new Date().toISOString());
      audit(db, actorOf(req), 'create', 'assistant example', id, null, { intent: b.intent });
      return { ok: true };
    });
  });
  app.delete('/api/assistant/examples/:id', own, (req) => { db.run('DELETE FROM assistant_examples WHERE id=?', idOf(req.params)); return { ok: true }; });
  /** One line for each example, in the shape of assistant/data/dataset.jsonl. */
  app.get('/api/assistant/examples', own, (_req, reply) => reply.type('application/x-ndjson; charset=utf-8').header('Content-Disposition', 'attachment; filename="assistant-examples.jsonl"')
    .send(db.all<Row>('SELECT id,text,intent,lang FROM assistant_examples ORDER BY id').map((e) => JSON.stringify({ text: e.text, intent: e.intent, lang: e.lang, group: `reviewed-${e.id}`, split: 'train', written_by: 'person', reviewed_by_owner: true })).join('\n') + '\n'));
};

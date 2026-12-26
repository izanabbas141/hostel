/**
 * Scores a model with the same code the hostel server runs.
 *   npm run assistant:evaluate                      validation set
 *   npm run assistant:evaluate -- --test            the untouched test set; do this once, when the model is finished
 *   npm run assistant:evaluate -- --baseline        the simple model instead
 *   npm run assistant:evaluate -- --choose          sets how the two models are combined, on the validation set, and saves it
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { baseline, blend, loadModel, type Model } from '../server/assistant/model.ts';

const { values: o } = parseArgs({ options: { test: { type: 'boolean' }, baseline: { type: 'boolean' }, dir: { type: 'string', default: resolve(import.meta.dirname, 'model') }, save: { type: 'boolean' }, choose: { type: 'boolean' } } });
const split = o.test ? 'test' : 'validation';
const rows = (readFileSync(resolve(import.meta.dirname, 'data/dataset.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) as { text: string; intent: string; lang: string; split: string }[]).filter((r) => r.split === split);
if (o.choose) await choose();
const began = performance.now(), model = o.baseline ? baseline(resolve(o.dir, 'baseline.json')) : await loadModel(o.dir);
await model.classify('warm up');
const cold = performance.now() - began, times: number[] = [], made: { guess: string; sure: number }[] = [];
for (const r of rows) { const t = performance.now(), { ranked } = await model.classify(r.text); times.push(performance.now() - t); made.push({ guess: ranked[0]!.intent, sure: ranked[0]!.confidence }); }

const labels = [...new Set(rows.map((r) => r.intent))].sort();
/** Macro F1: every intent counts the same, however many questions it has. */
const f1 = (pick: (i: number) => boolean) => labels.reduce((sum, l) => {
  let hit = 0, said = 0, real = 0;
  rows.forEach((r, i) => { if (!pick(i)) return; const g = made[i]!.guess === l, y = r.intent === l; if (g) said++; if (y) real++; if (g && y) hit++; });
  return sum + (said + real ? (2 * hit) / (said + real) : 0);
}, 0) / labels.length;
const score = { all: f1(() => true), en: f1((i) => rows[i]!.lang === 'en'), ur: f1((i) => rows[i]!.lang === 'ur'), roman: f1((i) => rows[i]!.lang === 'roman') };
const passed = score.all >= 0.9 && score.en >= 0.85 && score.ur >= 0.85 && score.roman >= 0.85;
const kept = made.map((m, i) => ({ ...m, right: m.guess === rows[i]!.intent })).filter((m) => m.sure >= model.limit);
/** Tries a few shares and keeps the best score. Then finds the lowest confidence at which given answers are right 98% of the time. */
async function choose() {
  if (o.test) throw new Error('Choose on the validation set, never on the test set.');
  const simple = baseline(resolve(o.dir, 'baseline.json'));
  rmSync(resolve(o.dir, 'choice.json'), { force: true });
  const meaning: Model = await loadModel(o.dir);
  const cache = new Map<Model, Awaited<ReturnType<Model['classify']>>[]>();
  for (const m of [meaning, simple]) cache.set(m, []);
  for (const r of rows) for (const m of [meaning, simple]) cache.get(m)!.push(await m.classify(r.text));
  const kept = (m: Model): Model => { let i = 0; return { ...m, classify: async () => cache.get(m)![i++]! }; };
  let best = { share: 1, limit: 0.95, score: 0 };
  for (const share of [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
    const m = blend(kept(meaning), kept(simple), share, 0), top: { right: boolean; sure: number; guess: string }[] = [];
    for (const r of rows) { const [x] = (await m.classify(r.text)).ranked; top.push({ right: x!.intent === r.intent, sure: x!.confidence, guess: x!.intent }); }
    const names = [...new Set(rows.map((r) => r.intent))], score = names.reduce((n, l) => { const hit = rows.filter((r, i) => r.intent === l && top[i]!.guess === l).length; return n + (2 * hit) / (rows.filter((r) => r.intent === l).length + top.filter((t) => t.guess === l).length); }, 0) / names.length;
    let limit = 0.95;
    for (let l = 0.1; l < 0.96; l += 0.01) { const k = top.filter((t) => t.sure >= l); if (k.length && k.filter((t) => t.right).length / k.length >= 0.98) { limit = Number(l.toFixed(2)); break; } }
    console.log(`share ${share}: macro F1 ${score.toFixed(4)}, limit ${limit}, answers ${Math.round((100 * top.filter((t) => t.sure >= limit).length) / top.length)}%`);
    if (score > best.score + 0.001) best = { share, limit, score };
  }
  writeFileSync(resolve(o.dir, 'choice.json'), JSON.stringify({ share: best.share, limit: best.limit }) + '\n');
}

times.sort((a, b) => a - b);
const out = { model: model.name, split, questions: rows.length, macro_f1: Object.fromEntries(Object.entries(score).map(([k, v]) => [k, Number(v.toFixed(4))])), target: 'all 0.90, each language 0.85', passed, confidence_limit: model.limit,
  answered: Number((kept.length / rows.length).toFixed(4)), right_when_answered: Number((kept.filter((k) => k.right).length / Math.max(1, kept.length)).toFixed(4)), ms: { start: Math.round(cold), middle: Number(times[times.length >> 1]!.toFixed(1)), p95: Number(times[Math.floor(times.length * 0.95)]!.toFixed(1)), slowest: Number(times.at(-1)!.toFixed(1)) },
  labels, confusion_matrix: labels.map((real) => labels.map((guess) => rows.filter((r, i) => r.intent === real && made[i]!.guess === guess).length)),
  wrong: rows.map((r, i) => ({ text: r.text, lang: r.lang, is: r.intent, guessed: made[i]!.guess, confidence: Number(made[i]!.sure.toFixed(2)) })).filter((w) => w.is !== w.guessed) };
const { wrong, labels: _l, confusion_matrix: _c, ...short } = out;
console.log(JSON.stringify(short, null, 1));
if (o.save) { const dir = resolve(import.meta.dirname, 'results'); mkdirSync(dir, { recursive: true }); writeFileSync(resolve(dir, `${model.name}-${split}.json`), JSON.stringify(out, null, 1) + '\n'); }
else if (!o.test) for (const w of wrong) console.log(`${w.lang}\t${w.is} -> ${w.guessed}\t${w.confidence}\t${w.text}`);

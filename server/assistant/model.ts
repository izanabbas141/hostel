/** Runs the trained model. It only answers one question: which of the fixed intents is this text about, and how sure is it. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Intent } from '../../shared/assistant.ts';
import { normalise } from './text.ts';

export interface Guess { ranked: { intent: Intent; confidence: number }[] }
export interface Model { name: string; limit: number; classify(text: string): Promise<Guess> }
const softmax = (x: ArrayLike<number>) => { const v = Array.from(x), top = Math.max(...v), e = v.map((n) => Math.exp(n - top)), sum = e.reduce((a, b) => a + b, 0); return e.map((n) => n / sum); };
const rank = (labels: Intent[], p: number[]): Guess => ({ ranked: labels.map((intent, i) => ({ intent, confidence: p[i]! })).sort((a, b) => b.confidence - a.confidence) });

interface BaselineFile { labels: Intent[]; limit: number; letters: [number, number]; terms: string[]; idf: number[]; bias: number[]; weights: number[][] }
/** TF-IDF of pieces of words with logistic regression, the same sums as scikit-learn. */
export function baseline(file: string): Model {
  const m = JSON.parse(readFileSync(file, 'utf8')) as BaselineFile, index = new Map(m.terms.map((t, i) => [t, i]));
  return {
    name: 'baseline', limit: m.limit, async classify(text) {
      const count = new Map<number, number>(), add = (t: string) => { const i = index.get(t); if (i !== undefined) count.set(i, (count.get(i) ?? 0) + 1); };
      for (const word of normalise(text).split(' ')) {
        const w = [...` ${word} `];
        for (let n = m.letters[0]; n <= m.letters[1]; n++) {
          if (w.length <= n) { add(w.join('')); break; } // a short word counts once
          for (let i = 0; i + n <= w.length; i++) add(w.slice(i, i + n).join(''));
        }
      }
      const x = [...count].map(([i, n]) => [i, (1 + Math.log(n)) * m.idf[i]!] as const), size = Math.hypot(...x.map(([, v]) => v)) || 1, score = [...m.bias];
      for (const [i, v] of x) m.weights[i]!.forEach((w, k) => { score[k]! += (w / 1000) * (v / size); });
      return rank(m.labels, softmax(score));
    },
  };
}

/** The fine-tuned model knows meaning, the simple one knows spelling. `share` is how much the fine-tuned one counts, chosen on the validation set. */
export const blend = (a: Model, b: Model, share: number, limit: number): Model => ({
  name: share === 1 ? a.name : 'blend', limit, async classify(text) {
    const [x, y] = await Promise.all([a.classify(text), share === 1 ? null : b.classify(text)]), other = new Map(y?.ranked.map((r) => [r.intent, r.confidence]));
    return { ranked: x.ranked.map((r) => ({ intent: r.intent, confidence: share * r.confidence + (1 - share) * (other.get(r.intent) ?? 0) })).sort((p, q) => q.confidence - p.confidence) };
  },
});

export async function loadModel(dir: string): Promise<Model> {
  const simple = baseline(resolve(dir, 'baseline.json'));
  if (!existsSync(resolve(dir, 'meaning.onnx'))) return simple;
  const meaning = await (await import('./transformer.ts')).transformer(dir, softmax, rank), choice = resolve(dir, 'choice.json');
  if (!existsSync(choice)) return meaning;
  const { share, limit } = JSON.parse(readFileSync(choice, 'utf8')) as { share: number; limit: number };
  return blend(meaning, simple, share, limit);
}

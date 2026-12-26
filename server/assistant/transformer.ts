/** Runs the fine-tuned model on the processor. The model file and the word pieces come from assistant/export.py. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as ort from 'onnxruntime-web';
import type { Intent } from '../../shared/assistant.ts';
import type { Guess, Model } from './model.ts';
import { normalise } from './text.ts';

export interface Words { labels: Intent[]; limit: number; max_tokens: number; start: number; end: number; unknown: number; unknown_score: number; pieces: string[]; scores: number[] }
/** Cuts a text into the word pieces the model learned: of all the ways to cut it, the one with the highest total score. */
export function cutter(w: Words) {
  const index = new Map(w.pieces.map((p, i) => [p, i])), longest = Math.max(...w.pieces.map((p) => p.length));
  return (text: string) => {
    const t = [...('query: ' + normalise(text)).trim().split(/\s+/).map((x) => '\u2581' + x).join('')], best = [{ score: 0, from: 0, id: -1 }];
    for (let end = 1; end <= t.length; end++) {
      let top = { score: best[end - 1]!.score + w.unknown_score, from: end - 1, id: w.unknown }, piece = '';
      for (let from = end - 1; from >= 0 && end - from <= longest; from--) {
        piece = t[from] + piece;
        const id = index.get(piece);
        if (id !== undefined && id > 3 && best[from]!.score + w.scores[id]! > top.score) top = { score: best[from]!.score + w.scores[id]!, from, id };
      }
      best.push(top);
    }
    const ids: number[] = [];
    for (let end = t.length; end > 0; end = best[end]!.from) if (!(best[end]!.id === w.unknown && ids[0] === w.unknown)) ids.unshift(best[end]!.id); // unknown letters in a row count once
    return [w.start, ...ids.slice(0, w.max_tokens - 2), w.end];
  };
}

export async function transformer(dir: string, softmax: (x: ArrayLike<number>) => number[], rank: (labels: Intent[], p: number[]) => Guess): Promise<Model> {
  const words = JSON.parse(readFileSync(resolve(dir, 'words.json'), 'utf8')) as Words, cut = cutter(words);
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(readFileSync(resolve(dir, 'meaning.onnx')), { executionProviders: ['wasm'] });
  return {
    name: 'meaning', limit: words.limit, async classify(text) {
      const ids = cut(text), shape = [1, ids.length], big = (n: number[]) => new ort.Tensor('int64', BigInt64Array.from(n.map(BigInt)), shape);
      const out = await session.run({ input_ids: big(ids), attention_mask: big(ids.map(() => 1)) });
      return rank(words.labels, softmax(out.scores!.data as Float32Array));
    },
  };
}

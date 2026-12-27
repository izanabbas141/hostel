import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { ROOT } from '../config.ts';
import { loadModel, type Guess } from './model.ts';

export type Understood = Guess & { limit: number; name: string };
export const MODEL_DIR = resolve(ROOT, 'assistant/model');
/** Starts the thread with the first question and stops it with the server. A crashed thread is started again. */
export function classifier(dir = MODEL_DIR) {
  if (process.env.VERCEL) {
    let model: ReturnType<typeof loadModel> | null = null;
    return {
      understand: async (text: string): Promise<Understood> => {
        const m = await (model ??= loadModel(dir));
        return { name: m.name, limit: m.limit, ...(await m.classify(text)) };
      },
      stop: async () => {},
    };
  }
  let worker: Worker | null = null, last = 0, loaded = false;
  const waiting = new Map<number, { done: (u: Understood) => void; failed: (e: Error) => void }>();
  const drop = (e: Error) => { worker = null; loaded = false; for (const w of waiting.values()) w.failed(e); waiting.clear(); };
  const start = () => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { workerData: dir });
    w.on('message', ({ id, error, ...rest }) => { loaded = true; const x = waiting.get(id); waiting.delete(id); if (error) x?.failed(new Error(error)); else x?.done(rest); if (!waiting.size) w.unref(); });
    w.on('error', (e) => { if (worker === w) drop(e as Error); });
    w.on('exit', () => { if (worker === w) drop(new Error('The assistant stopped.')); });
    return w;
  };
  return {
    understand: (text: string) => new Promise<Understood>((done, failed) => {
      worker ??= start();
      worker.ref();
      const id = ++last, timer = setTimeout(() => { if (waiting.delete(id)) failed(new Error('The assistant took too long.')); }, loaded ? 20_000 : 60_000); // A slow or busy computer needs longer to load the model the first time.
      waiting.set(id, { done: (u) => { clearTimeout(timer); done(u); }, failed: (e) => { clearTimeout(timer); failed(e); } });
      worker.postMessage({ id, text });
    }),
    stop: async () => { const w = worker; worker = null; await w?.terminate(); },
  };
}

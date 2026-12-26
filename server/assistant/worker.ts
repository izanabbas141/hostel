/** The model runs in its own thread, so a question never holds up the rest of the hostel server. */
import { parentPort, workerData } from 'node:worker_threads';
import { loadModel } from './model.ts';

const model = loadModel(workerData as string);
parentPort!.on('message', async ({ id, text }: { id: number; text: string }) => {
  try { const m = await model; parentPort!.postMessage({ id, name: m.name, limit: m.limit, ...(await m.classify(text)) }); } catch (e) { parentPort!.postMessage({ id, error: (e as Error).message }); }
});

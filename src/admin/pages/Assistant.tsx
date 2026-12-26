/** The owner reads questions the assistant could not answer and says what they were about. Nothing is learned without this step. */
import { useState } from 'react';
import { INTENTS, type Intent } from '../../../shared/assistant.ts';
import { api } from '../../shared/api.ts';
import { ConfirmDialog, FormDialog, PageHead, plural, Problem, showTime, useLoad, useNotice, type Values } from '../ui.tsx';

type Row = Values & { id: number };

const LANGS: Record<string, string> = { en: 'English', ur: 'Urdu', roman: 'Roman Urdu' };
export function AssistantReview() {
  const { data, error, reload } = useLoad<{ items: Row[]; examples: Row[]; kept: number }>('/assistant/reviews'), [open, setOpen] = useState<Row | null>(null), [gone, setGone] = useState<Row | null>(null), [notice, say] = useNotice();
  const done = (text: string) => { say(text); reload(); };
  const options = Object.entries(INTENTS).map(([k, v]) => [k, v] as const);
  return <><PageHead title="Assistant" />{notice}{error && <Problem retry={reload}>{error}</Problem>}{!data && !error && <p>Loading…</p>}
    {data && <><section className="panel"><h2>Questions to check</h2><p className="note">The assistant was not sure, or somebody pressed "Not helpful". You see the words, not who wrote them.</p>
      {data.items.length ? <ul className="lines">{data.items.map((m) => <li key={m.id}><span><span dir="auto">{m.question}</span><br /><small>{LANGS[m.lang]}, {showTime(m.at)}. It guessed: {INTENTS[m.intent as Intent]}, {Math.round(m.confidence * 100)}% sure.</small></span>
        <span className="actions"><button type="button" className="quiet" aria-label={`Keep as an example: ${m.question}`} onClick={() => setOpen(m)}>Keep as an example</button><button type="button" className="link" aria-label={`Skip: ${m.question}`} onClick={() => void api(`/assistant/reviews/${m.id}`, 'POST', { skip: true }).then(() => done('Skipped.'), (e: Error) => say(e.message))}>Skip</button></span></li>)}</ul> : <p>Nothing to check now.</p>}</section>
      <section className="panel"><h2>Examples you kept</h2><p className="note">{plural(data.kept, 'example')}. They are used only when somebody trains the assistant again. The steps are in the model card.</p>
        {data.examples.length > 0 && <><ul className="lines">{data.examples.map((x) => <li key={x.id}><span><span dir="auto">{x.text}</span><br /><small>{INTENTS[x.intent as Intent]}, {LANGS[x.lang]}</small></span><button type="button" className="link" aria-label={`Delete example: ${x.text}`} onClick={() => setGone(x)}>Delete</button></li>)}</ul>
          <div className="actions"><a className="button quiet" href="/api/assistant/examples" download>Download the examples</a></div></>}</section></>}
    {open && <FormDialog title="Keep as an example" onClose={() => setOpen(null)} initial={{ text: open.question, intent: '' }} note="Take out names, room numbers, phone numbers and anything else about a person before you save."
      fields={[{ name: 'text', label: 'Question', type: 'textarea' }, { name: 'intent', label: 'What was it about?', type: 'select', options: [['', 'Choose'], ...options] }]} onSave={async (v) => { await api(`/assistant/reviews/${open.id}`, 'POST', v); done('Example kept.'); }} />}
    {gone && <ConfirmDialog title="Delete this example?" action="Delete" danger onClose={() => setGone(null)} onConfirm={async () => { await api(`/assistant/examples/${gone.id}`, 'DELETE'); done('Example deleted.'); }}><p dir="auto">{gone.text}</p></ConfirmDialog>}</>;
}

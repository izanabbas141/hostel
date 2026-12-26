/**
 * Step B, off by default: a language model on this computer rewords an answer that is already complete.
 * The reply is thrown away unless every number, date and name in it is the same as in the written answer.
 */
import type { Reply } from '../../shared/assistant.ts';
import { normalise, type Lang } from './text.ts';

const facts = (t: string) => [...t.normalize('NFKC').replace(/[\u2066-\u2069]/g, '').matchAll(/\d+(?:[.,:/-]\d+)*%?/g)].map((m) => m[0]).sort().join(' ');
const NO = /\b(?:not|no|never|cannot|can't|don't|nobody|none|nahi|nahin|na)\b|نہیں|نہ /iu;
const FREE = new Set('assalam o alaikum hello hi dear sure yes ok okay please thank thanks you your the a an it this that there and in on by for if is are was to i we here now today so aap ki ka ke ko hai hain ji meherbani shukriya abhi ye'.split(' '));
/** True only when the new wording says the same thing with the same facts. */
export function sameFacts(written: string, reworded: string) {
  if (!reworded.trim() || reworded.length > written.length * 2 + 80 || /https?:|www\.|@/i.test(reworded)) return false;
  if (facts(written) !== facts(reworded) || NO.test(written) !== NO.test(reworded)) return false;
  const known = new Set(normalise(written).split(' '));
  // Capital letters mark names in English and Roman Urdu. Month names and hostel names must come from the written answer.
  const names = [...reworded.matchAll(/\p{Lu}[\p{L}]+/gu)].map((m) => m[0].toLowerCase());
  const months = [...normalise(reworded).matchAll(/january|february|march|april|june|july|august|september|october|november|december|جنوری|فروری|مارچ|اپریل|مئی|جون|جولائی|اگست|ستمبر|اکتوبر|نومبر|دسمبر/gu)].map((m) => m[0]);
  if ([...names, ...months].some((w) => !known.has(w) && !FREE.has(w))) return false;
  // Every name in the written answer must still be there.
  return [...written.matchAll(/(?<=[\p{Ll},] )\p{Lu}\p{L}+|\u2068([^\u2069]+)\u2069/gu)].every((m) => normalise(reworded).includes(normalise(m[1] ?? m[0])));
}

const LANGUAGE = { en: 'simple English', ur: 'Urdu in Urdu script', roman: 'Roman Urdu' };
/** Sends only the finished answer to a model server on this same computer. Never the question, the chat or the account. */
export async function reword(reply: Reply, lang: Lang, url: string): Promise<Reply> {
  try {
    const r = await fetch(new URL('/v1/chat/completions', url), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(6000),
      body: JSON.stringify({ temperature: 0.3, max_tokens: 200, messages: [{ role: 'system', content: `Rewrite the message in friendly ${LANGUAGE[lang]}. Keep every number, date and name exactly. Add nothing. /no_think` }, { role: 'user', content: reply.text }] }),
    });
    const said = String((await r.json() as any).choices[0].message.content).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    return sameFacts(reply.text, said) ? { ...reply, text: said } : reply;
  } catch { return reply; }
}
/** Only an address on this computer is accepted, so nothing about residents can be sent elsewhere. */
export const wordingUrl = (value: string | undefined) => { try { const u = new URL(value ?? ''); return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ? u.origin : null; } catch { return null; } };

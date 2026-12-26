import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { encode } from 'uqr';
import { api, type SessionInfo } from '../shared/api.ts';
import { useLang } from '../shared/lang.ts';
import { useSite } from '../shared/site.ts';
import { Field, Problem } from './ui.tsx';

type Done = () => Promise<void>;

function useSubmit(work: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true); setProblem('');
    try { await work(); } catch (x) { setProblem((x as Error).message); } finally { setBusy(false); }
  };
  return { busy, problem, submit };
}

export function Frame({ title, children }: { title: string; children: ReactNode }) {
  const site = useSite(), { t } = useLang();
  useEffect(() => { document.title = `${t(title)} · ${site.name}`; }, [title, site.name, t]);
  return <main className="sign-in"><div className="sign-in-card"><p className="sign-in-brand">{site.name}</p><h1>{t(title)}</h1>{children}</div><a href="/">{t('Back to the website')}</a></main>;
}

export function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 3 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false), [copied, setCopied] = useState(false);
  return <>
    <p>Save these recovery codes now. If you lose your phone, each one lets you sign in once. They will not be shown again.</p>
    <ul className="codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
    <button type="button" className="quiet" onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the codes'}</button>
    <Field spec={{ name: 'saved', label: 'I have saved these codes', type: 'check' }} value={saved} onChange={setSaved} />
    <button type="button" disabled={!saved} onClick={onDone}>Continue</button>
  </>;
}

/** Shows the QR code, then checks one code from the phone. */
export function AuthenticatorSetup({ start, onDone }: { start: () => Promise<{ secret: string; uri: string }>; onDone: Done }) {
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null), [code, setCode] = useState(''), [codes, setCodes] = useState<string[] | null>(null);
  const begin = useSubmit(async () => setSetup(await start()));
  const confirm = useSubmit(async () => setCodes((await api<{ recoveryCodes: string[] }>('/account/authenticator/confirm', 'POST', { code })).recoveryCodes));
  useEffect(() => { void begin.submit(); }, []);
  if (codes) return <RecoveryCodes codes={codes} onDone={() => void onDone()} />;
  if (!setup) return begin.problem ? <Problem retry={() => void begin.submit()}>{begin.problem}</Problem> : <p>Preparing your code…</p>;
  return <form onSubmit={confirm.submit}>
    <ol className="steps"><li>Install an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.</li><li>In the app, add an account and scan this code.</li></ol>
    <QrCode text={setup.uri} />
    <details><summary>Cannot scan it?</summary><p>Type this key into the app:</p><p className="secret">{setup.secret.replace(/(.{4})(?=.)/g, '$1 ')}</p></details>
    {confirm.problem && <Problem>{confirm.problem}</Problem>}
    <Field spec={{ name: 'code', label: '6-digit code from the app', type: 'number', autoComplete: 'one-time-code' }} value={code} onChange={setCode} />
    <button disabled={confirm.busy}>{confirm.busy ? 'Checking…' : 'Confirm'}</button>
  </form>;
}

export function PasswordForm({ onDone }: { onDone: Done }) {
  const [v, setV] = useState({ current: '', password: '', again: '' }), { t } = useLang();
  const { busy, problem, submit } = useSubmit(async () => {
    if (v.password !== v.again) throw new Error('The two new passwords are different.');
    await api('/account/password', 'POST', { current: v.current, password: v.password });
    await onDone();
  });
  return <form onSubmit={submit}>
    {problem && <Problem>{problem}</Problem>}
    <Field spec={{ name: 'current', label: 'Current password', type: 'password', autoComplete: 'current-password' }} value={v.current} onChange={(current) => setV({ ...v, current })} />
    <Field spec={{ name: 'password', label: 'New password', type: 'password', autoComplete: 'new-password', help: 'At least 12 characters. Three or four unrelated words work well.' }} value={v.password} onChange={(password) => setV({ ...v, password })} />
    <Field spec={{ name: 'again', label: 'New password again', type: 'password', autoComplete: 'new-password' }} value={v.again} onChange={(again) => setV({ ...v, again })} />
    <button disabled={busy}>{busy ? t('Saving…') : t('Save new password')}</button>
  </form>;
}

function Login({ onDone, message }: { onDone: Done; message: string }) {
  const [v, setV] = useState({ username: '', password: '' }), { t } = useLang();
  const { busy, problem, submit } = useSubmit(async () => { await api('/login', 'POST', v); await onDone(); });
  return <form onSubmit={submit}>
    {problem ? <Problem>{problem}</Problem> : message && <div role="status" className="message warn">{t(message)}</div>}
    <Field spec={{ name: 'username', label: 'Username', autoComplete: 'username' }} value={v.username} onChange={(username) => setV({ ...v, username })} />
    <Field spec={{ name: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' }} value={v.password} onChange={(password) => setV({ ...v, password })} />
    <button disabled={busy}>{busy ? t('Signing in…') : t('Sign in')}</button>
  </form>;
}

function Code({ onDone }: { onDone: Done }) {
  const [code, setCode] = useState(''), [recovery, setRecovery] = useState(false);
  const { busy, problem, submit } = useSubmit(async () => { await api('/login/code', 'POST', { code }); await onDone(); });
  return <form onSubmit={submit}>
    {problem && <Problem>{problem}</Problem>}
    <Field key={String(recovery)} spec={recovery ? { name: 'code', label: 'Recovery code', help: 'Each recovery code works once.' } : { name: 'code', label: '6-digit code from your authenticator app', type: 'number', autoComplete: 'one-time-code' }} value={code} onChange={setCode} />
    <button disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
    <button type="button" className="link" onClick={() => { setRecovery(!recovery); setCode(''); }}>{recovery ? 'Use the authenticator app' : 'I do not have my phone'}</button>
  </form>;
}

export function SignIn({ session, message, refresh }: { session: SessionInfo; message: string; refresh: Done }) {
  const { t } = useLang();
  const leave = <button type="button" className="link" onClick={() => void api('/logout', 'POST').then(refresh, refresh)}>{t('Sign in as someone else')}</button>;
  if (session.stage === 'code') return <Frame title="Enter your code"><Code onDone={refresh} />{leave}</Frame>;
  if (session.stage === 'password') return <Frame title="Choose a new password"><p>{t('You need your own password before you continue.')}</p><PasswordForm onDone={refresh} />{leave}</Frame>;
  if (session.stage === 'enrol') return <Frame title="Protect your account"><p>Your role uses a code from your phone as well as a password.</p>
    <AuthenticatorSetup start={() => api('/account/authenticator/start', 'POST')} onDone={refresh} />{leave}</Frame>;
  return <Frame title="Sign in"><Login onDone={refresh} message={message} /></Frame>;
}

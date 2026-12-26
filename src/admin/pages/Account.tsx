import { useState } from 'react';
import { api } from '../../shared/api.ts';
import { useLang } from '../../shared/lang.ts';
import { useSession } from '../session.ts';
import { AuthenticatorSetup, PasswordForm, RecoveryCodes } from '../SignIn.tsx';
import { Dialog, FormDialog, PageHead, ROLE_NAMES, useNotice } from '../ui.tsx';

export function Account() {
  const { user, refresh } = useSession(), [notice, say] = useNotice(), { t } = useLang();
  const [ask, setAsk] = useState<'setup' | 'codes' | 'remove' | null>(null), [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null), [codes, setCodes] = useState<string[] | null>(null);
  const password = [{ name: 'password', label: 'Your password', type: 'password', autoComplete: 'current-password' } as const];
  return <>
    <PageHead title={t('My account')} />{notice}
    <p className="page-note">{t('Signed in as {name}.', { name: `${user.username}${user.role === 'resident' ? '' : `, ${ROLE_NAMES[user.role]}`}` })}</p>
    <section className="panel"><h2>{t('Authenticator app')}</h2>
      <p>{t(user.hasAuthenticator ? 'On. You need a code from your phone to sign in.' : 'Off. Turn it on so that a stolen password is not enough to sign in.')}</p>
      <div className="actions"><button type="button" onClick={() => setAsk('setup')}>{t(user.hasAuthenticator ? 'Move to a new phone' : 'Set up authenticator')}</button>
        {user.hasAuthenticator && <button type="button" className="quiet" onClick={() => setAsk('codes')}>{t('Get new recovery codes')}</button>}
        {user.hasAuthenticator && !user.needsAuthenticator && <button type="button" className="quiet" onClick={() => setAsk('remove')}>{t('Turn off')}</button>}</div></section>
    <section className="panel narrow"><h2>{t('Password')}</h2><p>{t('Changing it signs you out on every other device.')}</p><PasswordForm key={String(notice)} onDone={async () => { await refresh(); say(t('Password changed.')); }} /></section>
    {ask && <FormDialog title="Confirm it is you" submit="Continue" fields={password} initial={{ password: '' }} onClose={() => setAsk(null)} onSave={async (v) => {
      if (ask === 'setup') setSetup(await api('/account/authenticator/start', 'POST', v));
      if (ask === 'codes') setCodes((await api<{ recoveryCodes: string[] }>('/account/recovery-codes', 'POST', v)).recoveryCodes);
      if (ask === 'remove') { await api('/account/authenticator/remove', 'POST', v); await refresh(); say('Authenticator turned off.'); }
    }} />}
    {setup && <Dialog title="Set up authenticator" onClose={() => { setSetup(null); void refresh(); }}>{() => <AuthenticatorSetup start={async () => setup} onDone={async () => { setSetup(null); await refresh(); say('Authenticator is on.'); }} />}</Dialog>}
    {codes && <Dialog title="New recovery codes" onClose={() => setCodes(null)}>{() => <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}</Dialog>}
  </>;
}

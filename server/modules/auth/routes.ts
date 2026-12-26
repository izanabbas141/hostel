import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { AppContext, Module } from '../../app.ts';
import { actorOf, audit } from '../../lib/audit.ts';
import { hashPassword, hmac, open, randomToken, seal, sha256, subkey, verifyPassword } from '../../lib/crypto.ts';
import { fail } from '../../lib/errors.ts';
import { parse } from '../../lib/input.ts';
import { clearLimit, limit } from '../../lib/limits.ts';
import { passwordProblem, requireGoodPassword } from '../../lib/passwords.ts';
import { getBrand, getSetting } from '../../lib/settings.ts';
import { checkTotp, newRecoveryCodes, newTotpSecret, tidyRecoveryCode, totpUri } from '../../lib/totp.ts';
import { permissionsFor, requiresAuthenticator } from '../../../shared/permissions.ts';
import { cookieOptions, endSessions, nextStage, startSession, type Stage, type User } from './sessions.ts';

const passwordField = z.string('Enter your password.').min(1, 'Enter your password.').max(2000);
const codeField = z.string('Enter the code.').trim().min(6, 'Enter the 6-digit code.').max(40);

export const visitorCsrf = ({ config }: AppContext, visitor: string) => hmac(subkey(config.appKey, 'visitor-csrf'), visitor);

export const authRoutes: Module = (app, ctx) => {
  const { db, config } = ctx;
  const totpKey = subkey(config.appKey, 'totp');
  const sealText = (s: string) => seal(totpKey, Buffer.from(s)).toString('base64');
  const openText = (s: string) => open(totpKey, Buffer.from(s, 'base64')).toString();
  const reload = (id: number) => db.one<User>('SELECT * FROM users WHERE id=?', id)!;
  const signedIn = (req: FastifyRequest, ...stages: Stage[]): User => {
    if (!req.session || !req.user) return fail('Please sign in.', 401, 'signed_out');
    if (!stages.includes(req.session.stage)) return fail('Finish signing in first.', 403, 'stage');
    return req.user;
  };
  async function confirmPassword(user: User, password: string) {
    limit(db, `confirm:${user.id}`, 8);
    if (!(await verifyPassword(password, user.password)).ok) fail('Your current password is not correct.', 400, 'wrong_password');
    clearLimit(db, `confirm:${user.id}`);
  }
  function saveRecoveryCodes(userId: number) {
    const codes = newRecoveryCodes();
    db.run('DELETE FROM recovery_codes WHERE user_id=?', userId);
    for (const c of codes) db.run('INSERT INTO recovery_codes(user_id,code_hash) VALUES(?,?)', userId, sha256(tidyRecoveryCode(c)));
    return codes;
  }

  app.get('/api/session', { config: { access: 'public' } }, (req, reply) => {
    if (req.session && req.user) {
      const { id, username, display_name, role, totp_secret } = req.user, full = req.session.stage === 'full';
      return {
        stage: req.session.stage, csrf: req.session.csrf,
        user: { id, username, displayName: display_name, role, hasAuthenticator: Boolean(totp_secret), needsAuthenticator: requiresAuthenticator(role) },
        permissions: full ? permissionsFor(role) : [], idleMinutes: getSetting(db, 'security.idle_minutes'),
      };
    }
    let visitor = req.cookies.visitor;
    if (!visitor || !/^[0-9a-f]{64}$/.test(visitor)) {
      visitor = randomToken();
      void reply.setCookie('visitor', visitor, cookieOptions(config));
    }
    return { stage: null, user: null, csrf: visitorCsrf(ctx, visitor), permissions: [] };
  });

  app.post('/api/login', { config: { access: 'public' } }, async (req, reply) => {
    const { username, password } = parse(z.object({ username: z.string().trim().min(1, 'Enter your username.').max(100), password: passwordField }), req.body);
    const userKey = `login:user:${username.toLowerCase()}`;
    limit(db, `login:ip:${req.ip}`, 30);
    limit(db, userKey, 10);
    const user = db.one<User>('SELECT * FROM users WHERE username=?', username);
    const { ok, outdated } = await verifyPassword(password, user?.password);
    if (!user || !ok || !user.active) {
      if (user) audit(db, { ...actorOf(req), username: user.username }, 'sign_in_failed', 'user', user.id);
      return fail('Incorrect username or password', 401, 'wrong_login');
    }
    clearLimit(db, userKey);
    if (outdated) db.run('UPDATE users SET password=? WHERE id=? AND password=?', await hashPassword(password), user.id, user.password);
    if (passwordProblem(password, user.username)) db.run('UPDATE users SET must_change_password=1 WHERE id=?', user.id);
    return db.tx(() => {
      const fresh = reload(user.id);
      if (!fresh.active) fail('Incorrect username or password', 401, 'wrong_login');
      const stage = nextStage(fresh, false);
      if (stage !== 'code') audit(db, { id: fresh.id, username: fresh.username, role: fresh.role, ip: req.ip }, 'sign_in', 'user', fresh.id);
      return startSession(db, config, req, reply, fresh, stage);
    });
  });

  app.post('/api/login/code', { config: { access: 'partial' } }, async (req, reply) => {
    const user = signedIn(req, 'code'), { code } = parse(z.object({ code: codeField }), req.body);
    limit(db, `code:${user.id}`, 8);
    return db.tx(() => {
      const digits = code.replace(/\s/g, '');
      if (/^\d{6}$/.test(digits)) {
        const step = checkTotp(openText(user.totp_secret!), digits, user.totp_last_step);
        if (step === null) return fail('That code is not correct. Wait for a new code and try again.', 400, 'wrong_code');
        db.run('UPDATE users SET totp_last_step=? WHERE id=?', step, user.id);
      } else {
        const used = db.run('UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL',
          new Date().toISOString(), user.id, sha256(tidyRecoveryCode(code)));
        if (!used.changes) return fail('That recovery code is not correct or was already used.', 400, 'wrong_code');
        audit(db, actorOf(req), 'recovery_code_used', 'user', user.id);
      }
      clearLimit(db, `code:${user.id}`);
      audit(db, actorOf(req), 'sign_in', 'user', user.id);
      return startSession(db, config, req, reply, user, nextStage(user, true));
    });
  });

  app.post('/api/logout', { config: { access: 'partial' } }, async (req, reply) => {
    db.run('DELETE FROM sessions WHERE id=?', req.session!.id);
    audit(db, actorOf(req), 'sign_out', 'user', req.user!.id);
    void reply.clearCookie('session', cookieOptions(config));
    return { ok: true };
  });

  app.post('/api/account/password', { config: { access: 'partial' } }, async (req, reply) => {
    const user = signedIn(req, 'password', 'full');
    const { current, password } = parse(z.object({ current: passwordField, password: passwordField }), req.body);
    await confirmPassword(user, current);
    if (current === password) fail('Choose a password that is different from the current one.', 400, 'weak_password');
    requireGoodPassword(password, user.username);
    const hash = await hashPassword(password);
    return db.tx(() => {
      db.run('UPDATE users SET password=?,must_change_password=0 WHERE id=?', hash, user.id);
      endSessions(db, user.id);
      audit(db, actorOf(req), 'password_changed', 'user', user.id);
      return startSession(db, config, req, reply, user, nextStage(reload(user.id), true));
    });
  });

  app.post('/api/account/authenticator/start', { config: { access: 'partial' } }, async (req) => {
    const user = signedIn(req, 'enrol', 'full');
    if (req.session!.stage === 'full') await confirmPassword(user, parse(z.object({ password: passwordField }), req.body).password);
    const secret = newTotpSecret();
    db.run('UPDATE users SET totp_pending=? WHERE id=?', sealText(secret), user.id);
    return { secret, uri: totpUri(secret, getBrand(db).shortName, user.username) };
  });

  app.post('/api/account/authenticator/confirm', { config: { access: 'partial' } }, async (req, reply) => {
    const user = signedIn(req, 'enrol', 'full'), { code } = parse(z.object({ code: codeField }), req.body);
    limit(db, `code:${user.id}`, 8);
    if (!user.totp_pending) return fail('Start again to get a new QR code.');
    return db.tx(() => {
      const step = checkTotp(openText(user.totp_pending!), code.replace(/\s/g, ''), 0);
      if (step === null) return fail('That code is not correct. Check that your phone sets its time automatically.', 400, 'wrong_code');
      db.run('UPDATE users SET totp_secret=totp_pending,totp_pending=NULL,totp_last_step=? WHERE id=?', step, user.id);
      const recoveryCodes = saveRecoveryCodes(user.id);
      clearLimit(db, `code:${user.id}`);
      endSessions(db, user.id);
      audit(db, actorOf(req), 'authenticator_added', 'user', user.id);
      return { ...startSession(db, config, req, reply, user, nextStage(reload(user.id), true)), recoveryCodes };
    });
  });

  app.post('/api/account/authenticator/remove', { config: { access: 'full' } }, async (req, reply) => {
    const user = req.user!;
    await confirmPassword(user, parse(z.object({ password: passwordField }), req.body).password);
    if (requiresAuthenticator(user.role)) return fail('Your role must use an authenticator app.', 403, 'forbidden');
    return db.tx(() => {
      db.run('UPDATE users SET totp_secret=NULL,totp_pending=NULL WHERE id=?', user.id);
      db.run('DELETE FROM recovery_codes WHERE user_id=?', user.id);
      endSessions(db, user.id);
      audit(db, actorOf(req), 'authenticator_removed', 'user', user.id);
      return startSession(db, config, req, reply, user, 'full');
    });
  });

  app.post('/api/account/recovery-codes', { config: { access: 'full' } }, async (req) => {
    const user = req.user!;
    await confirmPassword(user, parse(z.object({ password: passwordField }), req.body).password);
    if (!user.totp_secret) return fail('Set up an authenticator app first.');
    return db.tx(() => {
      audit(db, actorOf(req), 'recovery_codes_replaced', 'user', user.id);
      return { recoveryCodes: saveRecoveryCodes(user.id) };
    });
  });
};

import { z } from 'zod';
import type { Module } from '../app.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { hashPassword } from '../lib/crypto.ts';
import { AppError, fail } from '../lib/errors.ts';
import { idOf, list, listQuery, optionalText, parse, whole } from '../lib/input.ts';
import { requireGoodPassword } from '../lib/passwords.ts';
import { ROLES } from '../../shared/permissions.ts';
import { endSessions, type User } from './auth/sessions.ts';

const role = z.enum(ROLES, 'Choose a role.');
const newUser = z.object({
  username: z.string('Enter a username.').trim().regex(/^[\p{L}\p{N}._-]{3,60}$/u, 'Use 3 to 60 letters, numbers, dots, dashes or underscores.'),
  display_name: optionalText(120), role, student_id: whole(1).nullish(), password: z.string('Enter a password.').max(2000),
});
const PUBLIC = 'id,username,display_name,role,student_id,active,must_change_password,totp_secret IS NOT NULL has_authenticator,created_at';

export const userRoutes: Module = (app, { db }) => {
  const access = { config: { access: 'users.manage' } } as const;
  const find = (id: number) => db.one<User>('SELECT * FROM users WHERE id=?', id) ?? fail('Record not found', 404, 'not_found');
  const checkResident = (r: string, studentId: number | null) => {
    if ((r === 'resident') !== (studentId !== null))
      throw new AppError(r === 'resident' ? 'Choose the resident this account belongs to.' : 'Only a resident account is linked to a resident.', 400, 'invalid');
  };

  app.get('/api/users', access, (req) => list(db, parse(listQuery, req.query), {
    select: PUBLIC, from: 'users', search: ['username', 'display_name'],
    sorts: { username: 'username', role: 'role', created: 'id' }, defaultSort: ['username', 'asc'], id: 'id',
  }));

  app.post('/api/users', access, async (req, reply) => {
    const b = parse(newUser, req.body), studentId = b.student_id ?? null;
    checkResident(b.role, studentId);
    requireGoodPassword(b.password, b.username);
    const hash = await hashPassword(b.password);
    const id = db.tx(() => {
      const r = db.run('INSERT INTO users(username,display_name,role,student_id,password,must_change_password,created_at) VALUES(?,?,?,?,?,1,?)',
        b.username, b.display_name, b.role, studentId, hash, new Date().toISOString());
      audit(db, actorOf(req), 'create', 'user', r.id, null, { username: b.username, display_name: b.display_name, role: b.role, student_id: studentId });
      return r.id;
    });
    return reply.code(201).send({ ok: true, id });
  });

  app.put('/api/users/:id', access, (req) => {
    const id = idOf(req.params), b = parse(z.object({ display_name: optionalText(120), role, active: z.boolean() }), req.body);
    return db.tx(() => {
      const before = find(id), active = b.active ? 1 : 0;
      checkResident(b.role, before.student_id);
      const changed = before.role !== b.role || before.active !== active;
      // An owner cannot lock themselves out, so there is always at least one working owner.
      if (changed && id === req.user!.id) fail('You cannot change your own role or turn off your own account.');
      db.run('UPDATE users SET display_name=?,role=?,active=? WHERE id=?', b.display_name, b.role, active, id);
      if (changed) endSessions(db, id);
      audit(db, actorOf(req), 'update', 'user', id,
        { display_name: before.display_name, role: before.role, active: before.active }, { display_name: b.display_name, role: b.role, active });
      return { ok: true };
    });
  });

  app.post('/api/users/:id/password', access, async (req) => {
    const id = idOf(req.params), { password } = parse(z.object({ password: z.string('Enter a password.').max(2000) }), req.body);
    if (id === req.user!.id) fail('Change your own password on the My account page.');
    requireGoodPassword(password, find(id).username);
    const hash = await hashPassword(password);
    return db.tx(() => {
      db.run('UPDATE users SET password=?,must_change_password=1 WHERE id=?', hash, id);
      endSessions(db, id);
      audit(db, actorOf(req), 'password_reset', 'user', id);
      return { ok: true };
    });
  });

  app.post('/api/users/:id/authenticator-reset', access, (req) => {
    const id = idOf(req.params);
    if (id === req.user!.id) fail('Replace your own authenticator on the My account page.');
    return db.tx(() => {
      find(id);
      db.run('UPDATE users SET totp_secret=NULL,totp_pending=NULL WHERE id=?', id);
      db.run('DELETE FROM recovery_codes WHERE user_id=?', id);
      endSessions(db, id);
      audit(db, actorOf(req), 'authenticator_reset', 'user', id);
      return { ok: true };
    });
  });
};

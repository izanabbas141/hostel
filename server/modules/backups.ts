import type { Module } from '../app.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { createBackup } from '../lib/backup.ts';
import { list, listQuery, parse } from '../lib/input.ts';
import { limit } from '../lib/limits.ts';

export const backupRoutes: Module = (app, { db, config }) => {
  const access = { config: { access: 'backups.manage' } } as const;
  app.get('/api/backups', access, (req) => ({
    ...list(db, parse(listQuery, req.query), {
      select: 'id,at,reason,file,bytes,ok,offsite,error', from: 'backup_runs', search: ['file'], sorts: { at: 'id' }, defaultSort: ['at', 'desc'], id: 'id',
    }),
    folder: config.backupDir, offsiteFolder: config.offsiteDir,
  }));
  app.post('/api/backups', access, (req, reply) => {
    limit(db, 'backup:manual', 10);
    const { bytes, offsite, error } = createBackup(db, config, 'manual');
    audit(db, actorOf(req), 'create', 'backup', null, null, { bytes, offsite });
    return reply.code(201).send({ ok: true, bytes, offsite, error });
  });
};

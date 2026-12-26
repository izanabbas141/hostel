/** The public website's content, and the owner's screen that edits it. */
import sharp from 'sharp';
import { z } from 'zod';
import type { Module } from '../app.ts';
import type { Db, Row } from '../db/connection.ts';
import { actorOf, audit } from '../lib/audit.ts';
import { today } from '../lib/dates.ts';
import { AppError, fail } from '../lib/errors.ts';
import { deleteStored, readImage, storeFile, usable } from '../lib/files.ts';
import { idOf, optionalText, parse, rupees, text, whole } from '../lib/input.ts';
import { getSetting, publicSettings } from '../lib/settings.ts';
import { now } from './billing/core.ts';
import { OCCUPIED } from './units.ts';
import { photoRoute } from './uploads.ts';

const WIDTHS = [480, 960, 1600], KINDS = ['facility', 'rule', 'faq'] as const, MOST_PHOTOS = 40;
const photos = (db: Db) => db.all<Row>(`SELECT p.id,p.type_id,p.caption,p.width,p.height,p.hero,p.sort,(SELECT group_concat(DISTINCT width) FROM site_photo_files f WHERE f.photo_id=p.id) widths FROM site_photos p ORDER BY p.hero DESC,p.sort,p.id`)
  .map((p) => ({ ...p, widths: String(p.widths).split(',').map(Number).sort((a, b) => a - b) }));
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

/** Beds that are free tonight, counted from the real bookings. Rooms under maintenance are left out. */
function availability(db: Db) {
  const units = db.all<{ type: 'Hostel' | 'Flat'; type_id: number | null; capacity: number; occupied: number }>(`SELECT u.type,u.type_id,u.capacity,${OCCUPIED} occupied FROM units u WHERE u.maintenance=0`, today(), today());
  const free = (list: typeof units) => (list.length ? list.reduce((n, u) => n + Math.max(0, u.capacity - u.occupied), 0) : null);
  return { hostel: free(units.filter((u) => u.type === 'Hostel')), flat: free(units.filter((u) => u.type === 'Flat')), of: (id: number) => free(units.filter((u) => u.type_id === id)) };
}

/** Only what is published. An unpublished price is never sent, so it cannot be found in the page either. */
export function publicSite(db: Db) {
  const free = getSetting(db, 'site.show_availability') ? availability(db) : null;
  return {
    ...publicSettings(db), free: free && { hostel: free.hostel, flat: free.flat }, photos: photos(db),
    types: db.all<Row>('SELECT * FROM site_types WHERE published=1 ORDER BY kind DESC,sort,id').map((t) => ({ id: t.id, kind: t.kind, name: t.name, description: t.description, features: lines(t.features), price: t.show_price ? t.price : null, free: free?.of(t.id) ?? null })),
    items: db.all<Row>('SELECT id,kind,title,body FROM site_items WHERE published=1 ORDER BY sort,id'),
  };
}

export const websiteRoutes: Module = (app, { db, config }) => {
  const own = { config: { access: 'settings.manage' } } as const, missing = () => fail('Record not found', 404, 'not_found');
  app.get('/api/site', { config: { access: 'public' } }, () => publicSite(db));
  app.get('/api/photos/:id/:file', { config: { access: 'public' } }, (req, reply) => {
    const m = (req.params as { file: string }).file.match(/^(\d{3,4})\.(avif|webp)$/), f = m && db.one<Row>('SELECT name FROM site_photo_files WHERE photo_id=? AND width=? AND format=?', idOf(req.params), Number(m[1]), m[2]!);
    if (!f) return missing();
    return reply.header('Cache-Control', 'public, max-age=31536000, immutable').type(`image/${m[2]}`).send(readImage(config, f.name));
  });

  app.get('/api/website', own, () => ({
    types: db.all<Row>('SELECT t.*,(SELECT count(*) FROM units u WHERE u.type_id=t.id) rooms FROM site_types t ORDER BY t.kind DESC,t.sort,t.id'), items: db.all('SELECT * FROM site_items ORDER BY sort,id'), photos: photos(db),
  }));
  const flag = z.boolean().default(false).transform(Number), order = z.union([z.literal('').transform(() => 0), whole(0, 999)]).default(0);
  const typeBody = z.object({ kind: z.enum(['Hostel', 'Flat'], 'Choose hostel room or flat.'), name: text(80), description: optionalText(600), features: optionalText(600), price: z.union([z.literal('').transform(() => null), rupees]).nullish().transform((v) => v || null), show_price: flag, published: flag, sort: order });
  const itemBody = z.object({ kind: z.enum(KINDS), title: text(200), body: optionalText(2000), published: flag, sort: order });
  /** The same four actions for both lists. */
  const records = (path: string, table: 'site_types' | 'site_items', body: typeof typeBody | typeof itemBody, check: (b: Row) => void) => {
    const read = (value: unknown) => { const b = parse(body as z.ZodType<Row>, value); check(b); return b; };
    app.post(path, own, (req, reply) => {
      const b = read(req.body), keys = Object.keys(b);
      const id = db.tx(() => { const { id } = db.run(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`, ...keys.map((k) => b[k])); audit(db, actorOf(req), 'create', 'website', id, null, b); return id; });
      return reply.code(201).send({ ok: true, id });
    });
    app.put(`${path}/:id`, own, (req) => {
      const id = idOf(req.params), b = read(req.body), keys = Object.keys(b);
      return db.tx(() => {
        const before = db.one<Row>(`SELECT * FROM ${table} WHERE id=?`, id) ?? missing();
        db.run(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...keys.map((k) => b[k]), id);
        audit(db, actorOf(req), 'update', 'website', id, before, b);
        return { ok: true };
      });
    });
    app.delete(`${path}/:id`, own, (req) => {
      const id = idOf(req.params);
      return db.tx(() => {
        const before = db.one<Row>(`SELECT * FROM ${table} WHERE id=?`, id) ?? missing();
        db.run(`DELETE FROM ${table} WHERE id=?`, id);
        audit(db, actorOf(req), 'delete', 'website', id, before);
        return { ok: true };
      });
    });
  };
  records('/api/website/types', 'site_types', typeBody, (b) => { if (b.show_price && !b.price) throw new AppError('Enter the price.', 400, 'invalid', { price: 'Enter the price, or do not publish it.' }); });
  records('/api/website/items', 'site_items', itemBody, (b) => { if (b.kind === 'faq' && b.published && !b.body) throw new AppError('Write the answer.', 400, 'invalid', { body: 'Write the answer before you publish the question.' }); });

  /** Makes small, medium and large copies, so a phone never downloads a large photo. */
  app.post('/api/website/photos', { ...own, ...photoRoute }, async (req, reply) => {
    const { caption } = parse(z.object({ caption: text(160) }), req.query);
    if (!Buffer.isBuffer(req.body)) return fail('Choose a photo to add.');
    if (db.one<Row>('SELECT count(*) n FROM site_photos')!.n >= MOST_PHOTOS) return fail(`The website can have ${MOST_PHOTOS} photos. Delete one first.`);
    const upright = await usable(req.body), meta = await sharp(upright).metadata(), width = meta.width!, height = meta.height!;
    if (width < 480) return fail('This photo is too small for the website. Use one at least 480 pixels wide.');
    const files: { width: number; format: 'avif' | 'webp'; name: string }[] = [], largest = Math.max(...WIDTHS.filter((w) => w <= width));
    for (const w of WIDTHS.filter((x) => x <= width)) for (const format of ['avif', 'webp'] as const) {
      const image = sharp(upright).resize(w);
      files.push({ width: w, format, name: storeFile(config, await (format === 'avif' ? image.avif({ quality: 50, effort: 4 }) : image.webp({ quality: 74 })).toBuffer()) });
    }
    const id = db.tx(() => {
      const { id } = db.run('INSERT INTO site_photos(caption,width,height,added_at,sort) VALUES(?,?,?,?,(SELECT coalesce(max(sort),0)+1 FROM site_photos))', caption, largest, Math.round((height * largest) / width), now());
      for (const f of files) db.run('INSERT INTO site_photo_files VALUES(?,?,?,?)', id, f.width, f.format, f.name);
      audit(db, actorOf(req), 'create', 'website photo', id, null, { caption });
      return id;
    });
    return reply.code(201).send({ ok: true, id });
  });
  app.put('/api/website/photos/:id', own, (req) => {
    const id = idOf(req.params), b = parse(z.object({ caption: text(160), type_id: z.union([z.literal('').transform(() => null), whole(1)]).nullish().transform((v) => v ?? null), hero: flag, sort: order }), req.body);
    return db.tx(() => {
      const before = db.one<Row>('SELECT caption,type_id,hero,sort FROM site_photos WHERE id=?', id) ?? missing();
      if (b.type_id && !db.one('SELECT 1 x FROM site_types WHERE id=?', b.type_id)) fail('Choose an existing room type.');
      if (b.hero) db.run('UPDATE site_photos SET hero=0 WHERE hero=1');
      db.run('UPDATE site_photos SET caption=?,type_id=?,hero=?,sort=? WHERE id=?', b.caption, b.type_id, b.hero, b.sort, id);
      audit(db, actorOf(req), 'update', 'website photo', id, before, b);
      return { ok: true };
    });
  });
  app.delete('/api/website/photos/:id', own, (req) => {
    const id = idOf(req.params), names = db.all<{ name: string }>('SELECT name FROM site_photo_files WHERE photo_id=?', id);
    db.tx(() => {
      const before = db.one<Row>('SELECT caption FROM site_photos WHERE id=?', id) ?? missing();
      db.run('DELETE FROM site_photos WHERE id=?', id);
      audit(db, actorOf(req), 'delete', 'website photo', id, before);
    });
    for (const { name } of names) deleteStored(config, name);
    return { ok: true };
  });
};

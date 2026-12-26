/** Photos of bills, documents, complaints and payment proofs: checked, re-encoded, encrypted, and kept outside the website's folder. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { Config } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { hasTable } from '../db/migrate.ts';
import { open, randomToken, seal, subkey } from './crypto.ts';
import { fail } from './errors.ts';

export const MAX_UPLOAD = 10_000_000;
export const filesDir = (dataDir: string) => resolve(dataDir, 'files');
const path = (dir: string, name: string) => /^[0-9a-f]{64}$/.test(name) ? resolve(dir, name) : fail('Not found', 404, 'not_found');

/** Decodes the picture and draws it again, which drops hidden data such as the location it was taken at. */
export async function usable(bytes: Buffer, quality = 90) {
  try {
    const image = sharp(bytes, { limitInputPixels: 50_000_000, failOn: 'error' });
    if (!['jpeg', 'png', 'webp'].includes((await image.metadata()).format ?? '')) throw new Error('type');
    return await image.rotate().resize(1800, 1800, { fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer();
  } catch { return fail('This is not a photo that can be read. Use a JPEG, PNG or WebP picture.'); }
}
export async function saveImage(config: Config, bytes: Buffer) {
  const clean = await usable(bytes, 75);
  return { name: storeFile(config, clean), bytes: clean.length };
}
/** Encrypts one file into the data folder under a random name. */
export function storeFile(config: Config, clean: Buffer) {
  const dir = filesDir(config.dataDir), name = randomToken(), file = path(dir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file + '.part', seal(subkey(config.appKey, 'files'), clean));
  renameSync(file + '.part', file);
  return name;
}
export function readImage(config: Config, name: string) {
  const file = path(filesDir(config.dataDir), name);
  if (!existsSync(file)) fail('This photo is missing from the data folder.', 404, 'not_found');
  return open(subkey(config.appKey, 'files'), readFileSync(file));
}

/** Removes a document everywhere it was copied, so that deleting it means it is gone. */
export function deleteStored(config: Config, name: string) {
  for (const dir of [config.dataDir, config.backupDir, ...(config.offsiteDir ? [config.offsiteDir] : [])]) rmSync(path(filesDir(dir), name), { force: true });
}

/** Copies photos that the other folder does not have yet. They never change, so each is copied once. */
export function copyFiles(db: Db, from: string, to: string) {
  if (!hasTable(db, 'files')) return { copied: 0, missing: 0 };
  const source = hasTable(db, 'uploads') ? 'stored_files' : 'files';
  let copied = 0, missing = 0;
  for (const { name } of db.all<{ name: string }>(`SELECT name FROM ${source}`)) {
    const target = path(to, name);
    if (existsSync(target)) continue;
    if (!existsSync(path(from, name))) { missing++; continue; }
    mkdirSync(to, { recursive: true });
    copyFileSync(path(from, name), target + '.part');
    renameSync(target + '.part', target);
    copied++;
  }
  return { copied, missing };
}

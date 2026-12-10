import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { Id, PersistedSliceRow, Timestamp } from '../models';
import { BACKUP_FORMAT, BACKUP_TABLES, BACKUP_VERSION, type BackupContents, type BackupInput, type BackupManifest, type BackupRow } from './backup-tables';

/**
 * Folio backup archive (a plain .zip, readable without Folio):
 *
 *   manifest.json          format, version, creation time, schema version, counts
 *   state.json             persisted slice snapshots (settings, UI, …) without secrets
 *   tables/<name>.json     every entity table as a JSON array
 *   blobs.json             index of the binary files below
 *   files/<sha256>.pdf     the original PDFs
 *   covers/<bookId>        cover images
 *   assets/<id>            images pasted into notes
 */
export * from './backup-tables';

interface BlobIndex {
  readonly files: readonly { id: string; size: number; addedAt: Timestamp; path: string }[];
  readonly covers: readonly { bookId: Id; mime: string; updatedAt: Timestamp; path: string }[];
  readonly assets: readonly { id: Id; noteId: Id; mime: string; createdAt: Timestamp; path: string }[];
}

/** A backup that can't be restored; `message` is written for people. */
export class BackupError extends Error {
  override readonly name = 'BackupError';
}

const SAFE = /^[A-Za-z0-9_-]{1,128}$/;

function extFor(mime: string): string {
  const m = /^image\/(png|jpe?g|webp|gif|avif)$/.exec(mime);
  return m ? `.${m[1] === 'jpeg' ? 'jpg' : m[1]}` : '';
}

function safeName(id: string): string {
  return SAFE.test(id) ? id : encodeURIComponent(id).replace(/%/g, '_').slice(0, 128);
}

/** Builds the archive. JSON is deflated; PDFs and images are stored as they are (already compressed). */
export function packBackup(input: BackupInput, createdAt: Timestamp, dbVersion: number): Uint8Array {
  const zip: Zippable = {};
  const json = (value: unknown): Uint8Array => strToU8(JSON.stringify(value));
  const counts: Record<string, number> = {};

  for (const name of BACKUP_TABLES) {
    zip[`tables/${name}.json`] = json(input.tables[name]);
    counts[name] = input.tables[name].length;
  }
  zip['state.json'] = json(input.state);

  const index: BlobIndex = {
    files: input.files.map((f) => ({ id: f.id, size: f.size, addedAt: f.addedAt, path: `files/${safeName(f.id)}.pdf` })),
    covers: input.covers.map((c) => ({ bookId: c.bookId, mime: c.mime, updatedAt: c.updatedAt, path: `covers/${safeName(c.bookId)}${extFor(c.mime)}` })),
    assets: input.assets.map((a) => ({ id: a.id, noteId: a.noteId, mime: a.mime, createdAt: a.createdAt, path: `assets/${safeName(a.id)}${extFor(a.mime)}` })),
  };
  const store = (paths: readonly { path: string }[], items: readonly { bytes: Uint8Array }[]): void =>
    items.forEach((item, i) => {
      const p = paths[i];
      if (p) zip[p.path] = [item.bytes, { level: 0 }];
    });
  store(index.files, input.files);
  store(index.covers, input.covers);
  store(index.assets, input.assets);
  zip['blobs.json'] = json(index);
  counts['files'] = input.files.length;
  counts['covers'] = input.covers.length;
  counts['assets'] = input.assets.length;

  const manifest: BackupManifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt, dbVersion, counts };
  zip['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  // Zip timestamps must fall between 1980 and 2099.
  const mtime = new Date(Math.min(Math.max(createdAt, Date.UTC(1980, 1, 1)), Date.UTC(2099, 0, 1)));
  return zipSync(zip, { level: 6, mtime });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseJson(entries: Record<string, Uint8Array>, path: string): unknown {
  const raw = entries[path];
  if (!raw) throw new BackupError(`The backup is incomplete (${path} is missing).`);
  try {
    return JSON.parse(strFromU8(raw)) as unknown;
  } catch {
    throw new BackupError(`The backup is damaged (${path} can't be read).`);
  }
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Reads and checks an archive made by {@link packBackup}. Throws {@link BackupError}. */
export function unpackBackup(bytes: Uint8Array, maxDbVersion: number): BackupContents {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new BackupError("This file isn't a Folio backup (it isn't a readable .zip).");
  }

  if (!entries['manifest.json']) throw new BackupError("This .zip isn't a Folio backup (it has no manifest).");
  const m = parseJson(entries, 'manifest.json');
  if (!isRecord(m) || m['format'] !== BACKUP_FORMAT) throw new BackupError("This .zip isn't a Folio backup.");
  if (num(m['version']) > BACKUP_VERSION || num(m['dbVersion']) > maxDbVersion) {
    throw new BackupError('This backup was made by a newer version of Folio. Update Folio, then try again.');
  }
  const counts: Record<string, number> = {};
  if (isRecord(m['counts'])) for (const [k, v] of Object.entries(m['counts'])) counts[k] = num(v);
  const manifest: BackupManifest = { format: BACKUP_FORMAT, version: num(m['version']), createdAt: num(m['createdAt']), dbVersion: num(m['dbVersion']), counts };

  const tables = {} as Record<(typeof BACKUP_TABLES)[number], BackupRow[]>;
  for (const name of BACKUP_TABLES) {
    const path = `tables/${name}.json`;
    // Tables added in later backup versions may be absent from older archives.
    const rows = entries[path] ? parseJson(entries, path) : [];
    if (!Array.isArray(rows)) throw new BackupError(`The backup is damaged (${path} is not a list).`);
    tables[name] = rows.filter((r): r is BackupRow => isRecord(r) && typeof r['id'] === 'string' && r['id'] !== '');
    if (tables[name].length !== rows.length) throw new BackupError(`The backup is damaged (${path} has rows without an id).`);
  }

  const rawState = parseJson(entries, 'state.json');
  if (!Array.isArray(rawState)) throw new BackupError('The backup is damaged (state.json is not a list).');
  const state = rawState.filter(
    (r): r is PersistedSliceRow => isRecord(r) && typeof r['key'] === 'string' && typeof r['version'] === 'number' && 'data' in r,
  );

  const index = parseJson(entries, 'blobs.json');
  if (!isRecord(index)) throw new BackupError('The backup is damaged (blobs.json).');
  const list = (key: string): Record<string, unknown>[] => (Array.isArray(index[key]) ? (index[key] as unknown[]).filter(isRecord) : []);
  const blob = (path: unknown): Uint8Array => {
    const b = typeof path === 'string' ? entries[path] : undefined;
    if (!b) throw new BackupError(`The backup is incomplete (${str(path) || 'a file'} is missing).`);
    return b;
  };

  const files = list('files').map((f) => ({ id: str(f['id']), size: num(f['size']), addedAt: num(f['addedAt']), bytes: blob(f['path']) }));
  const covers = list('covers').map((c) => ({ bookId: str(c['bookId']), mime: str(c['mime']), updatedAt: num(c['updatedAt']), bytes: blob(c['path']) }));
  const assets = list('assets').map((a) => ({
    id: str(a['id']),
    noteId: str(a['noteId']),
    mime: str(a['mime']),
    createdAt: num(a['createdAt']),
    bytes: blob(a['path']),
  }));

  for (const f of files) if (f.bytes.byteLength !== f.size) throw new BackupError('The backup is damaged (a PDF has the wrong size).');
  return { manifest, tables, state, files, covers, assets };
}

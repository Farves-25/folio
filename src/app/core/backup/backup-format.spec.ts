import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BACKUP_TABLES, BackupError, packBackup, unpackBackup, type BackupInput } from './backup-format';
import { backupDue } from './backup-reminder';

const DAY = 86_400_000;

function sample(): BackupInput {
  const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, []])) as unknown as Record<(typeof BACKUP_TABLES)[number], { id: string }[]>;
  tables.books = [{ id: 'b1', title: 'A book', fileId: 'f'.repeat(64), deletedAt: null } as { id: string }];
  tables.notes = [{ id: 'n1', content: '# Héllo $x^2$ 📚' } as { id: string }];
  return {
    tables,
    state: [{ key: 'settings', version: 1, rev: 3, updatedAt: 1, origin: 't', data: { theme: 'dark' } }],
    files: [{ id: 'f'.repeat(64), size: 5, addedAt: 10, bytes: new Uint8Array([37, 80, 68, 70, 45]) }],
    covers: [{ bookId: 'b1', mime: 'image/webp', updatedAt: 11, bytes: new Uint8Array([1, 2, 3]) }],
    assets: [{ id: 'a1', noteId: 'n1', mime: 'image/png', createdAt: 12, bytes: new Uint8Array([9, 9]) }],
  };
}

describe('backup format', () => {
  it('round-trips every table, state row and binary', () => {
    const zip = packBackup(sample(), 1000, 1);
    const back = unpackBackup(zip, 1);
    expect(back.manifest).toMatchObject({ format: 'folio-backup', version: 1, createdAt: 1000, dbVersion: 1 });
    expect(back.manifest.counts).toMatchObject({ books: 1, notes: 1, files: 1, covers: 1, assets: 1 });
    expect(back.tables.notes[0]?.['content']).toBe('# Héllo $x^2$ 📚');
    expect(back.state[0]).toMatchObject({ key: 'settings', data: { theme: 'dark' } });
    expect([...(back.files[0]?.bytes ?? [])]).toEqual([37, 80, 68, 70, 45]);
    expect(back.covers[0]).toMatchObject({ bookId: 'b1', mime: 'image/webp' });
    expect([...(back.assets[0]?.bytes ?? [])]).toEqual([9, 9]);
  });

  it('is a readable zip with friendly paths', () => {
    const names = Object.keys(unzipSync(packBackup(sample(), 1000, 1)));
    expect(names).toEqual(expect.arrayContaining(['manifest.json', 'state.json', 'blobs.json', 'tables/books.json', `files/${'f'.repeat(64)}.pdf`, 'covers/b1.webp', 'assets/a1.png']));
  });

  it('rejects files that are not Folio backups', () => {
    expect(() => unpackBackup(strToU8('hello'), 1)).toThrow(BackupError);
    expect(() => unpackBackup(zipSync({ 'a.txt': strToU8('x') }), 1)).toThrow(/no manifest/);
    expect(() => unpackBackup(zipSync({ 'manifest.json': strToU8('{"format":"other"}') }), 1)).toThrow(/isn't a Folio backup/);
  });

  it('rejects backups from newer versions', () => {
    expect(() => unpackBackup(packBackup(sample(), 1, 5), 1)).toThrow(/newer version/);
  });

  it('detects missing and damaged parts', () => {
    const entries = unzipSync(packBackup(sample(), 1, 1));
    const without = (path: string): Uint8Array => zipSync(Object.fromEntries(Object.entries(entries).filter(([k]) => k !== path)));
    expect(() => unpackBackup(without(`files/${'f'.repeat(64)}.pdf`), 1)).toThrow(/incomplete/);
    expect(() => unpackBackup(zipSync({ ...entries, 'tables/notes.json': strToU8('{not json') }), 1)).toThrow(/damaged/);
    expect(() => unpackBackup(zipSync({ ...entries, 'tables/notes.json': strToU8('[{"content":"no id"}]') }), 1)).toThrow(/without an id/);
    // A table missing entirely (e.g. added in a later version) restores as empty.
    expect(unpackBackup(without('tables/vocabulary.json'), 1).tables.vocabulary).toEqual([]);
  });

  it('reminds only when a backup is due and not recently reminded', () => {
    const b = { reminderEnabled: true, intervalDays: 7, lastBackupAt: null, lastReminderAt: null };
    const now = 100 * DAY;
    expect(backupDue(b, null, now)).toBe(false); // empty library
    expect(backupDue(b, now - 2 * DAY, now)).toBe(false); // first book is recent
    expect(backupDue(b, now - 8 * DAY, now)).toBe(true);
    expect(backupDue({ ...b, lastBackupAt: now - 3 * DAY }, now - 90 * DAY, now)).toBe(false);
    expect(backupDue({ ...b, lastBackupAt: now - 10 * DAY, lastReminderAt: now - DAY }, 0, now)).toBe(false);
    expect(backupDue({ ...b, lastBackupAt: now - 10 * DAY, lastReminderAt: now - 4 * DAY }, 0, now)).toBe(true);
    expect(backupDue({ ...b, reminderEnabled: false }, 0, now)).toBe(false);
  });
});

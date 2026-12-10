import { Injectable, inject, signal } from '@angular/core';
import { DialogService } from '../../shared/services/dialog.service';
import { ToastService } from '../../shared/services/toast.service';
import { DbService } from '../db/db.service';
import type { PersistedSliceRow, Settings } from '../models';
import { PersistenceService } from '../persistence/persistence.service';
import { TabSyncService } from '../persistence/tab-sync.service';
import { AppStore } from '../store/app-store';
import { BOOT_THEME_KEY } from '../theme/theme.service';
import { formatBytes } from '../util/format';
import { BACKUP_TABLES, type BackupContents, type BackupRow } from './backup-tables';
import { backupDue } from './backup-reminder';

/** The archive code (fflate) loads only when a backup is made or restored. */
const format = (): Promise<typeof import('./backup-format')> => import('./backup-format');

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** Bytes as a BlobPart (fflate hands out views of plain ArrayBuffers). */
function part(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
    ? bytes.buffer
    : bytes.slice().buffer;
}

/**
 * Whole-library backup to a single .zip, and restore from one.
 * The AI key never leaves this browser: it is blanked in the archive and the
 * current key is kept on restore, as is this device's storage status.
 */
@Injectable({ providedIn: 'root' })
export class BackupService {
  private readonly db = inject(DbService);
  private readonly store = inject(AppStore);
  private readonly persistence = inject(PersistenceService);
  private readonly sync = inject(TabSyncService);
  private readonly dialogs = inject(DialogService);
  private readonly toasts = inject(ToastService);

  readonly busy = signal<'export' | 'restore' | null>(null);

  // ─── export ───────────────────────────────────────────────────────────────

  async exportBackup(): Promise<void> {
    if (this.busy()) return;
    this.busy.set('export');
    try {
      await this.persistence.flushAll();
      const createdAt = Date.now();
      const input = await this.collect(createdAt);
      const { packBackup } = await format();
      const zip = packBackup(input, createdAt, this.db.db.verno);
      const name = `folio-backup-${new Date(createdAt).toISOString().slice(0, 10)}.zip`;
      this.download(new Blob([part(zip)], { type: 'application/zip' }), name);
      this.store.settings.updateBackup({ lastBackupAt: createdAt });
      this.toasts.success(`Backup saved: ${name} (${formatBytes(zip.byteLength)})`);
    } catch (e) {
      console.error('[folio] backup failed', e);
      const big = e instanceof RangeError || (e instanceof Error && /memory|allocation/i.test(e.message));
      this.toasts.error(big ? "The library is too large to back up in one file in this browser." : "The backup couldn't be created.");
    } finally {
      this.busy.set(null);
    }
  }

  private async collect(createdAt: number): Promise<Omit<BackupContents, 'manifest'>> {
    const d = this.db.db;
    // A consistent snapshot of every row. Only IndexedDB requests may be awaited inside
    // the transaction (awaiting anything else commits it early), so Blobs are read after.
    const snap = await d.transaction('r', [...BACKUP_TABLES.map((t) => d.table(t)), d.appState, d.files, d.covers, d.noteAssets], async () => {
      const tables = {} as Record<(typeof BACKUP_TABLES)[number], BackupRow[]>;
      for (const name of BACKUP_TABLES) tables[name] = (await d.table(name).toArray()) as BackupRow[];
      const state = await d.appState.toArray();
      const [files, covers, assets] = await Promise.all([d.files.toArray(), d.covers.toArray(), d.noteAssets.toArray()]);
      return { tables, state, files, covers, assets };
    });
    const bytes = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer());
    return {
      tables: snap.tables,
      state: snap.state.map((row) => this.scrubForExport(row, createdAt)),
      files: await Promise.all(snap.files.map(async (f) => ({ id: f.id, size: f.size, addedAt: f.addedAt, bytes: await bytes(f.blob) }))),
      covers: await Promise.all(
        snap.covers.map(async (c) => ({ bookId: c.bookId, mime: c.blob.type || 'image/jpeg', updatedAt: c.updatedAt, bytes: await bytes(c.blob) })),
      ),
      assets: await Promise.all(
        snap.assets.map(async (a) => ({ id: a.id, noteId: a.noteId, mime: a.mime, createdAt: a.createdAt, bytes: await bytes(a.blob) })),
      ),
    };
  }

  private scrubForExport(row: PersistedSliceRow, createdAt: number): PersistedSliceRow {
    if (row.key !== 'settings' || !isRecord(row.data)) return row;
    const data = { ...row.data };
    if (isRecord(data['ai'])) data['ai'] = { ...data['ai'], apiKey: '' };
    if (isRecord(data['backup'])) data['backup'] = { ...data['backup'], lastBackupAt: createdAt };
    return { ...row, data };
  }

  private download(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // ─── restore ──────────────────────────────────────────────────────────────

  /** Opens a file picker for a backup .zip, then restores it. */
  pickAndRestore(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void this.restoreBackup(file);
    });
    input.click();
  }

  /** Asks for confirmation, then replaces everything with the backup and reloads. */
  async restoreBackup(file: File): Promise<void> {
    if (this.busy()) return;
    this.busy.set('restore');
    let contents: BackupContents;
    const { BackupError, unpackBackup } = await format();
    try {
      contents = unpackBackup(new Uint8Array(await file.arrayBuffer()), this.db.db.verno);
    } catch (e) {
      this.busy.set(null);
      if (!(e instanceof BackupError)) console.error('[folio] backup read failed', e);
      this.toasts.error(e instanceof BackupError ? e.message : "This backup couldn't be read.");
      return;
    }

    const c = contents.manifest.counts;
    const books = contents.tables.books.filter((b) => b['deletedAt'] === null || b['deletedAt'] === undefined).length;
    const when = contents.manifest.createdAt
      ? new Date(contents.manifest.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : 'an unknown date';
    const ok = await this.dialogs.confirm({
      title: 'Restore this backup?',
      message:
        `From ${when}: ${plural(books, 'book')}, ${plural(c['annotations'] ?? 0, 'annotation')}, ` +
        `${plural(c['notes'] ?? 0, 'note')} and ${plural(c['flashcards'] ?? 0, 'flashcard')}. ` +
        'Everything Folio has stored on this device will be replaced. Your AI key stays as it is.',
      confirmLabel: 'Replace and restore',
      danger: true,
    });
    if (!ok) {
      this.busy.set(null);
      return;
    }

    // Stop this tab and every other tab from writing over the restored data.
    this.persistence.disable();
    this.sync.post({ type: 'reset', origin: this.sync.tabId });
    try {
      await this.write(contents);
    } catch (e) {
      console.error('[folio] restore failed', e);
      this.toasts.error('Restoring failed and nothing was changed. Reload Folio to continue.', { duration: 0, action: { label: 'Reload', run: () => location.reload() } });
      this.busy.set(null);
      return;
    }
    this.sync.post({ type: 'reset', origin: this.sync.tabId });
    try {
      localStorage.removeItem(BOOT_THEME_KEY);
    } catch {
      /* ignore */
    }
    location.replace('/');
  }

  /** One transaction: either the whole backup lands or nothing changes. */
  private async write(b: BackupContents): Promise<void> {
    const d = this.db.db;
    const local = this.store.settings.state();
    const state = b.state.map((row) => this.keepLocal(row, local, b.manifest.createdAt));
    await d.transaction('rw', [...BACKUP_TABLES.map((t) => d.table(t)), d.appState, d.files, d.covers, d.noteAssets], async () => {
      for (const name of BACKUP_TABLES) {
        await d.table(name).clear();
        await d.table(name).bulkPut(b.tables[name]);
      }
      await Promise.all([d.appState.clear(), d.files.clear(), d.covers.clear(), d.noteAssets.clear()]);
      await d.appState.bulkPut(state);
      await d.files.bulkPut(b.files.map((f) => ({ id: f.id, size: f.size, addedAt: f.addedAt, blob: new Blob([part(f.bytes)], { type: 'application/pdf' }) })));
      await d.covers.bulkPut(b.covers.map((c) => ({ bookId: c.bookId, updatedAt: c.updatedAt, blob: new Blob([part(c.bytes)], { type: c.mime }) })));
      await d.noteAssets.bulkPut(
        b.assets.map((a) => ({ id: a.id, noteId: a.noteId, mime: a.mime, createdAt: a.createdAt, blob: new Blob([part(a.bytes)], { type: a.mime }) })),
      );
    });
  }

  private keepLocal(row: PersistedSliceRow, local: Settings, createdAt: number): PersistedSliceRow {
    const base = { ...row, rev: row.rev + 1, origin: 'restore', updatedAt: Date.now() };
    if (row.key !== 'settings' || !isRecord(row.data)) return base;
    const data: Record<string, unknown> = { ...row.data, ai: { ...(isRecord(row.data['ai']) ? row.data['ai'] : {}), apiKey: local.ai.apiKey }, storage: local.storage };
    if (isRecord(data['backup']) && createdAt) data['backup'] = { ...data['backup'], lastBackupAt: createdAt };
    return { ...base, data };
  }

  // ─── reminder ─────────────────────────────────────────────────────────────

  /** Shows the "back up your library" reminder when one is due. */
  remindIfDue(now = Date.now()): void {
    const books = this.store.library.books();
    const first = books.length ? Math.min(...books.map((b) => b.addedAt)) : null;
    const settings = this.store.settings.backup();
    if (!backupDue(settings, first, now)) return;
    this.store.settings.updateBackup({ lastReminderAt: now });
    const last = settings.lastBackupAt;
    const days = Math.floor((now - (last ?? first ?? now)) / 86_400_000);
    this.toasts.show(last ? `Your last backup was ${plural(days, 'day')} ago.` : `Your library has never been backed up.`, {
      duration: 15_000,
      action: { label: 'Back up now', run: () => void this.exportBackup() },
    });
  }
}

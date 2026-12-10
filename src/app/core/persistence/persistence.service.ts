import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { Table } from 'dexie';
import { DbService } from '../db/db.service';
import type { EntityTableName } from '../db/db';
import type { EntityMap, Id, PersistedSliceRow, SliceKey } from '../models';
import type { AnySlice, EntityBinding, EntityLike } from '../store/slice';
import { deepEqual, threeWayMerge } from '../util/object';
import { migrateSnapshot } from './migrations';
import { type EntityChangeSet, type SyncMessage, TabSyncService } from './tab-sync.service';

export const DEBOUNCE_MS = 400;
export const MAX_WAIT_MS = 2000;
const JOURNAL_KEY = 'folio:journal';
const JOURNAL_MAX_CHARS = 2_000_000;

interface EntityDiff {
  readonly table: EntityTableName;
  readonly puts: readonly EntityLike[];
  readonly deletes: readonly Id[];
}

interface SliceMeta {
  /** State as last persisted / synced. Diffing against it yields pending writes. */
  base: object;
  /** `appState` row revision this tab last saw. */
  rev: number;
  dirty: boolean;
  firstDirtyAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Serialises flushes and remote applies for this slice. */
  queue: Promise<void>;
  /** Stored data is newer than this app understands: never write it. */
  readOnly: boolean;
}

/** Synchronous emergency copy of unsaved changes, written on pagehide. */
interface JournalEntry {
  readonly key: SliceKey;
  readonly at: number;
  readonly version: number;
  readonly snapshot: unknown;
  readonly snapshotChanged: boolean;
  readonly entities: readonly EntityDiff[];
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'error';

export function diffEntities(table: EntityTableName, base: EntityMap<EntityLike>, cur: EntityMap<EntityLike>): EntityDiff {
  if (base === cur) return { table, puts: [], deletes: [] };
  const puts: EntityLike[] = [];
  const deletes: Id[] = [];
  for (const [id, entity] of Object.entries(cur)) {
    if (base[id] !== entity) puts.push(entity);
  }
  for (const id of Object.keys(base)) {
    if (!(id in cur)) deletes.push(id);
  }
  return { table, puts, deletes };
}

/**
 * Persists every store slice to IndexedDB.
 *
 *  - Hydrates all slices before first render (see `hydrateAll`).
 *  - Debounces writes (400 ms, max 2 s under continuous change) and flushes
 *    immediately when the page is hidden or unloaded.
 *  - Writes a synchronous localStorage journal on pagehide so a write the browser
 *    aborts during shutdown is replayed on the next launch.
 *  - Merges concurrent edits from other tabs (three-way merge on snapshots,
 *    row-level for entities) and broadcasts what it wrote.
 */
@Injectable({ providedIn: 'root' })
export class PersistenceService {
  private readonly dbs = inject(DbService);
  private readonly sync = inject(TabSyncService);
  private readonly slices = new Map<SliceKey, AnySlice>();
  private readonly meta = new Map<SliceKey, SliceMeta>();
  private hydrated = false;
  /** Set before the database is erased: nothing may be written again. */
  private disabled = false;
  private readonly actionLog: string[] = [];

  readonly status = signal<SaveStatus>('idle');
  readonly lastSavedAt = signal<number | null>(null);
  readonly lastError = signal<string | null>(null);
  /** Slices whose stored data came from a newer version of the app. */
  readonly readOnlySlices = signal<readonly SliceKey[]>([]);

  constructor() {
    const stopListening = this.sync.listen((msg) => this.onRemote(msg));
    const onHidden = (): void => {
      if (document.visibilityState === 'hidden') this.flushOnExit();
    };
    const onPageHide = (): void => this.flushOnExit();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onHidden);
      document.addEventListener('freeze', onPageHide);
      window.addEventListener('pagehide', onPageHide);
    }
    inject(DestroyRef).onDestroy(() => {
      stopListening();
      for (const meta of this.meta.values()) if (meta.timer !== null) clearTimeout(meta.timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onHidden);
        document.removeEventListener('freeze', onPageHide);
        window.removeEventListener('pagehide', onPageHide);
      }
    });
  }

  private get db() {
    return this.dbs.db;
  }

  register(slice: AnySlice): void {
    const key = slice.def.key;
    if (this.slices.has(key)) throw new Error(`Slice "${key}" registered twice`);
    this.slices.set(key, slice);
    this.meta.set(key, {
      base: slice.state(),
      rev: 0,
      dirty: false,
      firstDirtyAt: 0,
      timer: null,
      queue: Promise.resolve(),
      readOnly: false,
    });
  }

  logAction(key: SliceKey, action: string): void {
    this.actionLog.push(`${new Date().toISOString().slice(11, 23)} ${key}/${action}`);
    if (this.actionLog.length > 200) this.actionLog.shift();
  }

  /** Recent actions (dev mode only), handy from the console via `ng.getInjector`. */
  recentActions(): readonly string[] {
    return this.actionLog;
  }

  // ─── hydration ────────────────────────────────────────────────────────────

  async hydrateAll(): Promise<void> {
    await this.db.open();
    await this.replayJournal();

    const keys = [...this.slices.keys()];
    const rows = await this.db.appState.bulkGet(keys);
    const readOnly: SliceKey[] = [];

    for (const [i, key] of keys.entries()) {
      const slice = this.mustSlice(key);
      const meta = this.mustMeta(key);
      const def = slice.def;
      let state = def.initial();
      const row = rows[i];
      if (row) {
        const result = migrateSnapshot(def, row);
        if (result.newerThanApp) {
          meta.readOnly = true;
          readOnly.push(key);
        }
        state = def.withSnapshot(state, result.snapshot);
        meta.rev = row.rev;
      }
      for (const binding of def.entities) {
        const rows = await this.table(binding.table).toArray();
        const map: Record<Id, EntityLike> = {};
        for (const entity of rows) map[entity.id] = entity;
        state = binding.set(state, map);
      }
      slice.ɵreplace(state);
      meta.base = state;
      meta.dirty = false;
    }
    this.readOnlySlices.set(readOnly);
    this.hydrated = true;
  }

  // ─── writing ──────────────────────────────────────────────────────────────

  markDirty(key: SliceKey): void {
    const meta = this.mustMeta(key);
    if (!this.hydrated || meta.readOnly || this.disabled) return;
    const now = Date.now();
    if (!meta.dirty) {
      meta.dirty = true;
      meta.firstDirtyAt = now;
    }
    if (this.status() !== 'saving') this.status.set('pending');
    if (meta.timer !== null) clearTimeout(meta.timer);
    const waited = now - meta.firstDirtyAt;
    const delay = waited >= MAX_WAIT_MS ? 0 : Math.min(DEBOUNCE_MS, MAX_WAIT_MS - waited);
    meta.timer = setTimeout(() => void this.flush(key), delay);
  }

  /** Write one slice now (e.g. right after an import, so a crash cannot lose the book). */
  flush(key: SliceKey): Promise<void> {
    const meta = this.mustMeta(key);
    if (meta.timer !== null) {
      clearTimeout(meta.timer);
      meta.timer = null;
    }
    const run = meta.queue.then(() => this.writeSlice(key));
    meta.queue = run.catch(() => undefined);
    return run;
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.slices.keys()].map((key) => this.flush(key).catch(() => undefined)));
  }

  get hasPendingWrites(): boolean {
    return [...this.meta.values()].some((m) => m.dirty);
  }

  private async writeSlice(key: SliceKey): Promise<void> {
    const meta = this.mustMeta(key);
    if (!meta.dirty || meta.readOnly || this.disabled) return;
    const slice = this.mustSlice(key);
    const def = slice.def;

    const cur = slice.state();
    const base = meta.base;
    const snapCur = def.toSnapshot(cur);
    const snapBase = def.toSnapshot(base);
    const snapshotChanged = !deepEqual(snapCur, snapBase);
    const diffs = def.entities
      .map((b: EntityBinding<object>) => diffEntities(b.table, b.get(base), b.get(cur)))
      .filter((d) => d.puts.length > 0 || d.deletes.length > 0);

    meta.dirty = false;
    if (!snapshotChanged && diffs.length === 0) {
      meta.base = cur;
      this.settleStatus();
      return;
    }

    this.status.set('saving');
    let merged: object = snapCur;
    let rev = meta.rev;
    try {
      const tables = [this.db.appState, ...diffs.map((d) => this.table(d.table))];
      await this.db.transaction('rw', tables, async () => {
        if (snapshotChanged) {
          const row = await this.db.appState.get(key);
          const storedRev = row?.rev ?? 0;
          if (row && storedRev !== meta.rev) {
            // Another tab wrote this slice since we last synced: keep both edits.
            const remote = migrateSnapshot(def, row).snapshot;
            merged = threeWayMerge<object>(snapBase, snapCur, remote);
          }
          rev = storedRev + 1;
          const next: PersistedSliceRow = {
            key,
            version: def.version,
            rev,
            updatedAt: Date.now(),
            origin: this.sync.tabId,
            data: merged,
          };
          await this.db.appState.put(next);
        }
        for (const diff of diffs) {
          const table = this.table(diff.table);
          if (diff.puts.length) await table.bulkPut([...diff.puts]);
          if (diff.deletes.length) await table.bulkDelete([...diff.deletes]);
        }
      });
    } catch (error) {
      // Keep the changes pending and retry; the journal still protects them on exit.
      meta.dirty = true;
      this.status.set('error');
      this.lastError.set(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      meta.timer = setTimeout(() => void this.flush(key), 3000);
      throw error;
    }

    meta.rev = rev;
    let newBase: object = cur;
    if (merged !== snapCur) {
      newBase = def.withSnapshot(cur, merged);
      const live = slice.state();
      // Fold the other tab's edits into the live state, preserving anything typed meanwhile.
      slice.ɵreplace(def.withSnapshot(live, threeWayMerge<object>(snapCur, def.toSnapshot(live), merged)));
    }
    meta.base = newBase;
    this.lastSavedAt.set(Date.now());
    this.lastError.set(null);
    this.settleStatus();

    this.sync.post({
      type: 'slice-changed',
      origin: this.sync.tabId,
      key,
      rev,
      snapshot: snapshotChanged,
      entities: diffs.map<EntityChangeSet>((d) => ({
        table: d.table,
        put: d.puts.map((e) => e.id),
        del: d.deletes,
      })),
    });
  }

  private settleStatus(): void {
    if (this.status() === 'error') return;
    this.status.set(this.hasPendingWrites ? 'pending' : 'idle');
  }

  // ─── leaving the page ─────────────────────────────────────────────────────

  private flushOnExit(): void {
    if (!this.hydrated || this.disabled || !this.hasPendingWrites) return;
    this.writeJournal();
    void this.flushAll().then(() => {
      if (!this.hasPendingWrites) this.clearJournal();
    });
  }

  private writeJournal(): void {
    const entries: JournalEntry[] = [];
    for (const [key, meta] of this.meta) {
      if (!meta.dirty || meta.readOnly) continue;
      const def = this.mustSlice(key).def;
      const cur = this.mustSlice(key).state();
      const snapshot = def.toSnapshot(cur);
      entries.push({
        key,
        at: Date.now(),
        version: def.version,
        snapshot,
        snapshotChanged: !deepEqual(snapshot, def.toSnapshot(meta.base)),
        entities: def.entities
          .map((b) => diffEntities(b.table, b.get(meta.base), b.get(cur)))
          .filter((d) => d.puts.length > 0 || d.deletes.length > 0),
      });
    }
    if (!entries.length) return;
    try {
      const json = JSON.stringify(entries);
      if (json.length <= JOURNAL_MAX_CHARS) localStorage.setItem(JOURNAL_KEY, json);
    } catch {
      // Quota or privacy mode: the async flush is still under way.
    }
  }

  private clearJournal(): void {
    try {
      localStorage.removeItem(JOURNAL_KEY);
    } catch {
      /* ignore */
    }
  }

  /** Re-apply changes whose IndexedDB write may have been cut off by a closing tab. */
  private async replayJournal(): Promise<void> {
    let entries: JournalEntry[] = [];
    try {
      const raw = localStorage.getItem(JOURNAL_KEY);
      if (raw) entries = JSON.parse(raw) as JournalEntry[];
    } catch {
      entries = [];
    }
    if (!Array.isArray(entries) || !entries.length) return;

    for (const entry of entries) {
      if (!this.slices.has(entry.key)) continue;
      const tables = [this.db.appState, ...entry.entities.map((d) => this.table(d.table))];
      await this.db.transaction('rw', tables, async () => {
        const row = await this.db.appState.get(entry.key);
        const stale = row !== undefined && row.updatedAt >= entry.at;
        if (entry.snapshotChanged && !stale) {
          await this.db.appState.put({
            key: entry.key,
            version: entry.version,
            rev: (row?.rev ?? 0) + 1,
            updatedAt: entry.at,
            origin: 'journal',
            data: entry.snapshot,
          });
        }
        for (const diff of entry.entities) {
          const table = this.table(diff.table);
          const existing = await table.bulkGet(diff.puts.map((p) => p.id));
          const puts = diff.puts.filter((p, i) => {
            const current = existing[i] as { updatedAt?: number } | undefined;
            const incoming = p as { updatedAt?: number };
            // Never let an old journal entry overwrite a newer row from another tab.
            return !current || (current.updatedAt ?? 0) <= (incoming.updatedAt ?? Number.MAX_SAFE_INTEGER);
          });
          if (puts.length) await table.bulkPut(puts);
          if (!stale && diff.deletes.length) await table.bulkDelete([...diff.deletes]);
        }
      });
    }
    this.clearJournal();
  }

  // ─── other tabs ───────────────────────────────────────────────────────────

  private onRemote(msg: SyncMessage): void {
    if (msg.type === 'reset') {
      this.disable();
      location.reload();
      return;
    }
    if (!this.hydrated) return;
    const meta = this.meta.get(msg.key);
    if (!meta) return;
    meta.queue = meta.queue.then(() => this.applyRemote(msg)).catch((e: unknown) => console.error('[folio] sync failed', e));
  }

  private async applyRemote(msg: Extract<SyncMessage, { type: 'slice-changed' }>): Promise<void> {
    const slice = this.mustSlice(msg.key);
    const meta = this.mustMeta(msg.key);
    const def = slice.def;

    let remoteSnap: object | null = null;
    if (msg.snapshot && msg.rev > meta.rev) {
      const row = await this.db.appState.get(msg.key);
      if (row && row.rev > meta.rev) {
        const migrated = migrateSnapshot(def, row);
        if (migrated.newerThanApp) return;
        remoteSnap = migrated.snapshot;
        meta.rev = row.rev;
      }
    }
    const fetched = await Promise.all(
      msg.entities.map(async (set) => ({
        set,
        rows: await this.table(set.table).bulkGet([...set.put]),
      })),
    );

    let base = meta.base;
    let cur = slice.state();
    if (remoteSnap) {
      const merged = threeWayMerge<object>(def.toSnapshot(base), def.toSnapshot(cur), remoteSnap);
      base = def.withSnapshot(base, remoteSnap);
      cur = def.withSnapshot(cur, merged);
    }
    for (const { set, rows } of fetched) {
      const binding = def.entities.find((b) => b.table === set.table);
      if (!binding) continue;
      const baseMap = binding.get(base);
      const curMap = binding.get(cur);
      const nextBase: Record<Id, EntityLike> = { ...baseMap };
      const nextCur: Record<Id, EntityLike> = { ...curMap };
      const untouched = (id: Id): boolean => curMap[id] === baseMap[id];
      set.put.forEach((id, i) => {
        const row = rows[i];
        if (row) nextBase[id] = row;
        else delete nextBase[id];
        if (untouched(id)) {
          if (row) nextCur[id] = row;
          else delete nextCur[id];
        }
      });
      for (const id of set.del) {
        delete nextBase[id];
        if (untouched(id)) delete nextCur[id];
      }
      base = binding.set(base, nextBase);
      cur = binding.set(cur, nextCur);
    }
    meta.base = base;
    slice.ɵreplace(cur);
  }

  /** Stop all writes for good (used when erasing all data). */
  disable(): void {
    this.disabled = true;
    for (const meta of this.meta.values()) {
      meta.dirty = false;
      if (meta.timer !== null) clearTimeout(meta.timer);
      meta.timer = null;
    }
    this.clearJournal();
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private table(name: EntityTableName): Table<EntityLike, Id> {
    return this.db.table(name);
  }

  private mustSlice(key: SliceKey): AnySlice {
    const slice = this.slices.get(key);
    if (!slice) throw new Error(`Unknown slice "${key}"`);
    return slice;
  }

  private mustMeta(key: SliceKey): SliceMeta {
    const meta = this.meta.get(key);
    if (!meta) throw new Error(`Unknown slice "${key}"`);
    return meta;
  }
}

import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FOLIO_DB_NAME, DbService } from '../db/db.service';
import type { Book } from '../models';
import { AppStore } from '../store/app-store';
import { AnnotationsStore } from '../store/slices/annotations.store';
import { LibraryStore } from '../store/slices/library.store';
import { NotesStore } from '../store/slices/notes.store';
import { ReaderStore } from '../store/slices/reader.store';
import { SettingsStore } from '../store/slices/settings.store';
import { StudyStore } from '../store/slices/study.store';
import { UiStore } from '../store/slices/ui.store';
import { PersistenceService } from './persistence.service';
import { TabSyncService } from './tab-sync.service';

const STORE_PROVIDERS = [
  DbService,
  TabSyncService,
  PersistenceService,
  LibraryStore,
  ReaderStore,
  AnnotationsStore,
  NotesStore,
  StudyStore,
  UiStore,
  SettingsStore,
  AppStore,
];

let dbCounter = 0;

/** A fresh, fully independent app instance ("tab") over the given database. */
function openTab(dbName: string): { store: AppStore; persistence: PersistenceService; injector: EnvironmentInjector } {
  const injector = createEnvironmentInjector(
    [...STORE_PROVIDERS, { provide: FOLIO_DB_NAME, useValue: dbName }],
    TestBed.inject(EnvironmentInjector),
  );
  return { store: injector.get(AppStore), persistence: injector.get(PersistenceService), injector };
}

function makeBook(id: string, title: string): Book {
  const now = Date.now();
  return {
    id,
    fileId: `file-${id}`,
    fileName: `${title}.pdf`,
    fileSize: 10,
    title,
    author: '',
    description: '',
    tags: [],
    collectionIds: [],
    favorite: false,
    pageCount: 10,
    progress: { page: 1, maxPage: 1, percent: 0, finishedAt: null },
    cover: { kind: 'generated' },
    coverVersion: 1,
    pdf: { encrypted: false, scanned: false, hasOutline: false, pageWidth: 612, pageHeight: 792 },
    createdAt: now,
    updatedAt: now,
    addedAt: now,
    lastOpenedAt: null,
    deletedAt: null,
  };
}

/** Wait for BroadcastChannel delivery and the follow-up IndexedDB reads. */
async function settle(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for sync');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('PersistenceService', () => {
  let dbName: string;
  const opened: EnvironmentInjector[] = [];

  beforeEach(() => {
    dbName = `folio-test-${++dbCounter}-${Math.random().toString(36).slice(2)}`;
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const inj of opened.splice(0)) {
      inj.get(DbService).db.close();
      inj.destroy();
    }
  });

  function tab() {
    const t = openTab(dbName);
    opened.push(t.injector);
    return t;
  }

  it('starts from defaults when the database is empty', async () => {
    const { store } = tab();
    await store.hydrate();
    expect(store.library.books()).toEqual([]);
    expect(store.settings.state().appearance.theme).toBe('system');
  });

  it('restores snapshots and entities after a "restart"', async () => {
    const a = tab();
    await a.store.hydrate();
    a.store.library.addBook(makeBook('b1', 'Middlemarch'));
    a.store.library.setLayout('list');
    a.store.settings.setTheme('sepia');
    a.store.ui.setPanelWidth('appSidebar', 300);
    await a.persistence.flushAll();

    const b = tab();
    await b.store.hydrate();
    expect(b.store.library.book('b1')?.title).toBe('Middlemarch');
    expect(b.store.library.view().layout).toBe('list');
    expect(b.store.settings.state().appearance.theme).toBe('sepia');
    expect(b.store.ui.panels().appSidebar.width).toBe(300);
  });

  it('writes only changed entity rows and deletes removed ones', async () => {
    const a = tab();
    await a.store.hydrate();
    a.store.library.addBook(makeBook('b1', 'One'));
    a.store.library.addBook(makeBook('b2', 'Two'));
    await a.persistence.flushAll();

    const db = a.injector.get(DbService).db;
    // Spy on the Table prototype: Dexie may hand out transaction-bound table objects.
    const putSpy = vi.spyOn(Object.getPrototypeOf(db.books) as typeof db.books, 'bulkPut');
    a.store.library.updateBook('b1', { title: 'One (revised)' });
    a.store.library.purge(['b2']);
    await a.persistence.flushAll();

    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(putSpy.mock.calls[0]?.[0].map((b) => b.id)).toEqual(['b1']);
    expect((await db.books.toArray()).map((b) => b.title)).toEqual(['One (revised)']);
  });

  it('debounces writes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const a = tab();
      await a.store.hydrate();
      const db = a.injector.get(DbService).db;
      const putSpy = vi.spyOn(Object.getPrototypeOf(db.appState) as typeof db.appState, 'put');
      for (let i = 0; i < 5; i++) a.store.library.setQuery(`q${i}`);
      expect(a.persistence.status()).toBe('pending');
      expect(putSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(450);
      vi.useRealTimers();
      await settle(() => a.persistence.status() === 'idle');
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect((await db.appState.get('library'))?.data).toMatchObject({ view: { query: 'q4' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncs another tab and merges concurrent edits instead of overwriting', async () => {
    const a = tab();
    const b = tab();
    await a.store.hydrate();
    await b.store.hydrate();

    // Tab A changes the layout, tab B (not yet aware) changes the sort.
    a.store.library.setLayout('list');
    b.store.library.setSort('title');
    await a.persistence.flushAll();
    await b.persistence.flushAll();

    await settle(() => a.store.library.view().sort.field === 'title');
    expect(a.store.library.view().layout).toBe('list');
    expect(b.store.library.view().layout).toBe('list');
    expect(b.store.library.view().sort.field).toBe('title');

    const row = await a.injector.get(DbService).db.appState.get('library');
    expect(row?.data).toMatchObject({ view: { layout: 'list', sort: { field: 'title' } } });
  });

  it('propagates entity changes to other tabs', async () => {
    const a = tab();
    const b = tab();
    await a.store.hydrate();
    await b.store.hydrate();

    a.store.library.addBook(makeBook('b1', 'Shared'));
    await a.persistence.flushAll();
    await settle(() => b.store.library.book('b1') !== undefined);

    b.store.library.toggleFavorite('b1');
    await b.persistence.flushAll();
    await settle(() => a.store.library.book('b1')?.favorite === true);

    a.store.library.purge(['b1']);
    await a.persistence.flushAll();
    await settle(() => b.store.library.anyBook('b1') === undefined);
  });

  it('replays the exit journal when the last write never reached IndexedDB', async () => {
    const a = tab();
    await a.store.hydrate();
    a.store.library.addBook(makeBook('b1', 'Draft'));
    a.store.settings.setTheme('dark');

    // Simulate the tab closing: journal written, IndexedDB write "lost".
    const db = a.injector.get(DbService).db;
    vi.spyOn(db, 'transaction').mockRejectedValue(new Error('aborted by unload'));
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem('folio:journal')).toContain('Draft');
    vi.restoreAllMocks();
    db.close();

    const b = tab();
    await b.store.hydrate();
    expect(b.store.library.book('b1')?.title).toBe('Draft');
    expect(b.store.settings.state().appearance.theme).toBe('dark');
    expect(localStorage.getItem('folio:journal')).toBeNull();
  });
});

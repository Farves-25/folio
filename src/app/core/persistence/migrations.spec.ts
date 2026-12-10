import type { PersistedSliceRow } from '../models';
import type { SliceDefinition } from '../store/slice';
import { migrateSnapshot, runMigrations } from './migrations';

interface V3 {
  view: { layout: 'grid' | 'list'; density: 'cozy' | 'compact' };
  pinned: string[];
}

const def: SliceDefinition<V3, V3> = {
  key: 'library',
  version: 3,
  initial: () => ({ view: { layout: 'grid', density: 'cozy' }, pinned: [] }),
  toSnapshot: (s) => s,
  withSnapshot: (_s, p) => p,
  entities: [],
  migrations: {
    // v2: `grid: boolean` became `view.layout`
    2: (d) => {
      const old = d as { grid: boolean };
      return { view: { layout: old.grid ? 'grid' : 'list' } };
    },
    // v3: added `pinned`, renamed nothing; defaults fill `density`
    3: (d) => ({ ...(d as object), pinned: ['welcome'] }),
  },
};

const row = (version: number, data: unknown): PersistedSliceRow => ({
  key: 'library',
  version,
  rev: 1,
  updatedAt: 0,
  origin: 't',
  data,
});

describe('migrations', () => {
  it('runs each step in order', () => {
    const calls: number[] = [];
    runMigrations({}, 1, 4, { 2: (d) => (calls.push(2), d), 4: (d) => (calls.push(4), d) });
    expect(calls).toEqual([2, 4]);
  });

  it('upgrades an old snapshot and fills new defaults', () => {
    const result = migrateSnapshot(def, row(1, { grid: false }));
    expect(result.newerThanApp).toBe(false);
    expect(result.snapshot).toEqual({ view: { layout: 'list', density: 'cozy' }, pinned: ['welcome'] });
  });

  it('leaves a current snapshot untouched', () => {
    const data: V3 = { view: { layout: 'list', density: 'compact' }, pinned: ['a'] };
    expect(migrateSnapshot(def, row(3, data)).snapshot).toEqual(data);
  });

  it('flags snapshots from a newer app version as read-only', () => {
    const result = migrateSnapshot(def, row(9, { view: { layout: 'list' }, pinned: [], extra: 1 }));
    expect(result.newerThanApp).toBe(true);
    expect(result.snapshot.view.layout).toBe('list');
  });
});

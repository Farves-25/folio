import type { PersistedSliceRow } from '../models';
import type { SliceDefinition, SnapshotMigrations } from '../store/slice';
import { withDefaults } from '../util/object';

export interface MigrationResult<P> {
  readonly snapshot: P;
  /** The row was written by a newer app version; treat the slice as read-only. */
  readonly newerThanApp: boolean;
}

/**
 * Run migrations `from + 1 … to` over a stored snapshot.
 * A failing migration throws: hydration then stops with an error screen instead of
 * silently replacing user data with defaults.
 */
export function runMigrations(data: unknown, from: number, to: number, migrations: SnapshotMigrations): unknown {
  let current = data;
  for (let v = from + 1; v <= to; v++) {
    const step = migrations[v];
    if (step) current = step(current);
  }
  return current;
}

/**
 * Bring a persisted row up to the current snapshot shape:
 * migrate version by version, then fill any field the app added since with its default.
 */
export function migrateSnapshot<S, P>(def: SliceDefinition<S, P>, row: PersistedSliceRow): MigrationResult<P> {
  const defaults = def.toSnapshot(def.initial());
  if (row.version > def.version) {
    // Downgrade (e.g. an older build in another tab). Use what we can read, never write.
    return { snapshot: withDefaults(defaults, row.data), newerThanApp: true };
  }
  const migrated = runMigrations(row.data, row.version, def.version, def.migrations);
  return { snapshot: withDefaults(defaults, migrated), newerThanApp: false };
}

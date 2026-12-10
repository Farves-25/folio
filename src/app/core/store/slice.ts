import { Signal, WritableSignal, computed, inject, isDevMode, signal } from '@angular/core';
import type { EntityTableName, EntityTables } from '../db/db';
import type { EntityMap, Id, SliceKey } from '../models';
import { PersistenceService } from '../persistence/persistence.service';

export interface EntityLike {
  readonly id: Id;
}

/** Connects one entity map inside a slice to one IndexedDB table. */
export interface EntityBinding<S> {
  readonly table: EntityTableName;
  get(state: S): EntityMap<EntityLike>;
  set(state: S, map: EntityMap<EntityLike>): S;
}

/** Typed helper so slices declare bindings without casts. */
export function entityBinding<S, K extends EntityTableName>(
  table: K,
  get: (state: S) => EntityMap<EntityTables[K]>,
  set: (state: S, map: EntityMap<EntityTables[K]>) => S,
): EntityBinding<S> {
  return {
    table,
    get,
    // Rows come from IndexedDB for this exact table, so the element type is known.
    set: (state, map) => set(state, map as EntityMap<EntityTables[K]>),
  };
}

/** Migration n turns a version n-1 snapshot into a version n snapshot. */
export type SnapshotMigrations = Readonly<Record<number, (data: unknown) => unknown>>;

export interface SliceDefinition<S, P> {
  readonly key: SliceKey;
  /** Snapshot schema version. Bump it and add a migration whenever P changes shape. */
  readonly version: number;
  readonly initial: () => S;
  /** The small part of S stored as one row in `appState`. */
  toSnapshot(state: S): P;
  withSnapshot(state: S, snapshot: P): S;
  readonly entities: readonly EntityBinding<S>[];
  readonly migrations: SnapshotMigrations;
}

/**
 * A feature slice of the central store.
 * State is readable as signals; it changes only through the subclass's typed action
 * methods, which call `update`. Every update is persisted automatically.
 */
export abstract class Slice<S extends object, P extends object> {
  private readonly persistence = inject(PersistenceService);
  private readonly _state: WritableSignal<S>;
  readonly state: Signal<S>;

  protected constructor(readonly def: SliceDefinition<S, P>) {
    this._state = signal(def.initial());
    this.state = this._state.asReadonly();
    this.persistence.register(this);
  }

  /** Apply a typed action. `recipe` must return a new object for anything it changes. */
  protected update(action: string, recipe: (state: S) => S): void {
    const prev = this._state();
    const next = recipe(prev);
    if (next === prev) return;
    this._state.set(next);
    if (isDevMode()) this.persistence.logAction(this.def.key, action);
    this.persistence.markDirty(this.def.key);
  }

  /** Memoised selector. */
  protected select<R>(project: (state: S) => R): Signal<R> {
    return computed(() => project(this._state()));
  }

  /** @internal Persistence only: replace state without scheduling a write. */
  ɵreplace(next: S): void {
    this._state.set(next);
  }
}

// Variance helper for registries that hold slices of every shape.
// Slices only expose S through methods (bivariant) and readonly signals (covariant).
export type AnySlice = Slice<object, object>;

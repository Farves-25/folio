export type PlainObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is PlainObject {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Structural equality for JSON-like data (plain objects, arrays, primitives). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Three-way merge of JSON-like values.
 * `base` is the common ancestor, `local` holds this tab's edits, `remote` another tab's.
 * Plain objects merge key by key, so two tabs that changed different fields both keep
 * their edit. When both changed the same leaf, the local edit wins (it is the newer intent
 * from this tab's point of view; the other tab will receive the result and converge).
 */
export function threeWayMerge<T>(base: T, local: T, remote: T): T {
  if (deepEqual(local, base)) return remote;
  if (deepEqual(remote, base) || deepEqual(remote, local)) return local;
  if (isPlainObject(local) && isPlainObject(remote)) {
    const b: PlainObject = isPlainObject(base) ? base : {};
    const out: PlainObject = {};
    const keys = new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(b)]);
    for (const key of keys) {
      const inLocal = Object.prototype.hasOwnProperty.call(local, key);
      const inRemote = Object.prototype.hasOwnProperty.call(remote, key);
      const inBase = Object.prototype.hasOwnProperty.call(b, key);
      if (inLocal && inRemote) {
        out[key] = threeWayMerge(b[key], local[key], remote[key]);
      } else if (inLocal) {
        // Removed remotely? Keep it only if this tab changed or added it.
        if (!inBase || !deepEqual(local[key], b[key])) out[key] = local[key];
      } else if (inRemote) {
        if (!inBase || !deepEqual(remote[key], b[key])) out[key] = remote[key];
      }
    }
    return out as T;
  }
  return local;
}

/**
 * Fill in every field of `defaults` that is missing from `value`, recursively.
 * Extra fields in `value` are kept (they may come from a newer app version).
 * Used after migrations so a new setting never arrives as `undefined`.
 */
export function withDefaults<T>(defaults: T, value: unknown): T {
  if (!isPlainObject(defaults)) {
    if (value === undefined) return defaults;
    // Type mismatch (e.g. corrupted row): fall back to the default.
    if (defaults !== null && value !== null && typeof defaults !== typeof value) return defaults;
    if (Array.isArray(defaults) !== Array.isArray(value)) return defaults;
    return value as T;
  }
  if (!isPlainObject(value)) return defaults;
  const out: PlainObject = { ...value };
  for (const [key, def] of Object.entries(defaults)) {
    out[key] = withDefaults(def, value[key]);
  }
  return out as T;
}

/** Remove one key from a record without mutating it. */
export function omitKey<V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> {
  if (!(key in record)) return record as Record<string, V>;
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

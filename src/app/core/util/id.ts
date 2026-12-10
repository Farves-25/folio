import type { Id } from '../models';

export function newId(): Id {
  return crypto.randomUUID();
}

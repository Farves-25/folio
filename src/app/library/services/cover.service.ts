import { Injectable, inject } from '@angular/core';
import { DbService } from '../../core/db/db.service';
import type { Id } from '../../core/models';

/**
 * Object-URL cache for cover images. One live URL per book; requesting a newer
 * `coverVersion` revokes the previous URL so blobs are not leaked.
 */
@Injectable({ providedIn: 'root' })
export class CoverService {
  private readonly db = inject(DbService);
  private readonly cache = new Map<Id, { version: number; url: Promise<string | null> }>();

  url(bookId: Id, version: number): Promise<string | null> {
    const hit = this.cache.get(bookId);
    if (hit && hit.version === version) return hit.url;
    if (hit) void hit.url.then((u) => u && URL.revokeObjectURL(u));
    const url = this.db
      .getCover(bookId)
      .then((c) => (c ? URL.createObjectURL(c.blob) : null))
      .catch(() => null);
    this.cache.set(bookId, { version, url });
    return url;
  }

  forget(bookId: Id): void {
    const hit = this.cache.get(bookId);
    if (!hit) return;
    this.cache.delete(bookId);
    void hit.url.then((u) => u && URL.revokeObjectURL(u));
  }
}

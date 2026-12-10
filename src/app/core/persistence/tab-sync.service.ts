import { Injectable, OnDestroy } from '@angular/core';
import type { EntityTableName } from '../db/db';
import type { Id, SliceKey } from '../models';
import { newId } from '../util/id';

export interface EntityChangeSet {
  readonly table: EntityTableName;
  readonly put: readonly Id[];
  readonly del: readonly Id[];
}

export type SyncMessage =
  | {
      readonly type: 'slice-changed';
      readonly origin: string;
      readonly key: SliceKey;
      readonly rev: number;
      readonly snapshot: boolean;
      readonly entities: readonly EntityChangeSet[];
    }
  | { readonly type: 'reset'; readonly origin: string };

type Listener = (msg: SyncMessage) => void;

const CHANNEL = 'folio-sync';

/**
 * Cross-tab messaging. Every tab announces what it wrote; others re-read just
 * those rows from IndexedDB (the database stays the single source of truth).
 */
@Injectable({ providedIn: 'root' })
export class TabSyncService implements OnDestroy {
  readonly tabId = newId();
  private readonly channel: BroadcastChannel | null =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  private readonly listeners = new Set<Listener>();

  constructor() {
    this.channel?.addEventListener('message', (event: MessageEvent<SyncMessage>) => {
      const msg = event.data;
      if (!msg || msg.origin === this.tabId) return;
      for (const listener of this.listeners) listener(msg);
    });
  }

  get supported(): boolean {
    return this.channel !== null;
  }

  post(msg: SyncMessage): void {
    this.channel?.postMessage(msg);
  }

  listen(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  ngOnDestroy(): void {
    this.channel?.close();
  }
}

import { Injectable, computed, inject, signal } from '@angular/core';
import { DbService } from '../db/db.service';
import type { PersistStatus } from '../models';
import { SettingsStore } from '../store/slices/settings.store';

export interface StorageEstimateView {
  readonly usage: number;
  readonly quota: number;
  /** Bytes the app itself stores as PDFs/covers (estimate() includes everything). */
  readonly files: number;
  readonly covers: number;
}

/** Quota, usage and eviction protection (navigator.storage). */
@Injectable({ providedIn: 'root' })
export class StorageService {
  private readonly settings = inject(SettingsStore);
  private readonly db = inject(DbService);

  readonly estimate = signal<StorageEstimateView | null>(null);
  readonly usageRatio = computed(() => {
    const e = this.estimate();
    return e && e.quota > 0 ? Math.min(1, e.usage / e.quota) : 0;
  });
  readonly persistStatus = computed(() => this.settings.storage().persistStatus);

  get supported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.storage;
  }

  async refresh(): Promise<void> {
    const assets = await this.db.assetBytes().catch(() => ({ files: 0, covers: 0 }));
    let usage = assets.files + assets.covers;
    let quota = 0;
    if (this.supported && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      usage = est.usage ?? usage;
      quota = est.quota ?? 0;
    }
    this.estimate.set({ usage, quota, ...assets });
  }

  /**
   * On first launch ask the browser not to evict our data; afterwards just
   * re-check (the browser may grant it later, e.g. once the site is bookmarked).
   */
  async ensurePersistence(): Promise<PersistStatus> {
    if (!this.supported || !navigator.storage.persist || !navigator.storage.persisted) {
      this.settings.setPersistStatus('unsupported', true);
      return 'unsupported';
    }
    const already = await navigator.storage.persisted();
    if (already) {
      this.settings.setPersistStatus('granted', true);
      return 'granted';
    }
    if (!this.settings.storage().persistRequested) return this.requestPersistence();
    this.settings.setPersistStatus('denied', true);
    return 'denied';
  }

  async requestPersistence(): Promise<PersistStatus> {
    if (!this.supported || !navigator.storage.persist) {
      this.settings.setPersistStatus('unsupported', true);
      return 'unsupported';
    }
    const granted = await navigator.storage.persist().catch(() => false);
    const status: PersistStatus = granted ? 'granted' : 'denied';
    this.settings.setPersistStatus(status, true);
    return status;
  }
}

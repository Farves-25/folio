import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { DbService } from '../db/db.service';
import { AppStore } from '../store/app-store';
import { LibraryService, UNDO_WINDOW_MS } from '../../library/services/library.service';
import { StorageService } from './storage.service';
import { BackupService } from '../backup/backup.service';

/** Restorable routes. The reader and pages are fine; transient URLs are not. */
function isRestorable(url: string): boolean {
  return /^\/(library|settings|read\/|notes|highlights|vocabulary|stats|flashcards(?!\/review))/.test(url);
}

/**
 * Work that runs once the store is hydrated: storage protection, cleanup of
 * books whose undo window expired while the app was closed, and tracking the
 * current URL so the next launch reopens it.
 */
@Injectable({ providedIn: 'root' })
export class StartupService {
  private readonly store = inject(AppStore);
  private readonly storage = inject(StorageService);
  private readonly db = inject(DbService);
  private readonly library = inject(LibraryService);
  private readonly router = inject(Router);
  private readonly backup = inject(BackupService);

  /** Where `/` should go: the URL the user was on when they left. */
  restoreUrl(): string {
    const last = this.store.ui.lastUrl();
    return isRestorable(last) ? last : '/library';
  }

  start(): void {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      if (isRestorable(e.urlAfterRedirects)) this.store.ui.setLastUrl(e.urlAfterRedirects);
    });

    this.store.ui.markFirstLaunch();
    void this.storage.ensurePersistence().catch(() => undefined);
    void this.storage.refresh().catch(() => undefined);
    void this.maintenance();
    // Once things have settled, so the reminder is not part of the launch.
    setTimeout(() => this.backup.remindIfDue(), 6000);
  }

  /** One tab at a time (Web Locks), so two tabs never purge concurrently. */
  private async maintenance(): Promise<void> {
    const run = async (): Promise<void> => {
      const cutoff = Date.now() - UNDO_WINDOW_MS - 5000;
      const expired = Object.values(this.store.library.state().books)
        .filter((b) => b.deletedAt !== null && b.deletedAt < cutoff)
        .map((b) => b.id);
      if (expired.length) await this.library.purge(expired);
      await this.db.purgeOrphanFiles();
    };
    try {
      if (navigator.locks) {
        await navigator.locks.request('folio-maintenance', { ifAvailable: true }, async (lock) => {
          if (lock) await run();
        });
      } else {
        await run();
      }
    } catch (error) {
      console.warn('[folio] maintenance skipped', error);
    }
  }
}

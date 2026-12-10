import { Injectable, inject } from '@angular/core';
import { PersistenceService } from '../persistence/persistence.service';
import { AnnotationsStore } from './slices/annotations.store';
import { LibraryStore } from './slices/library.store';
import { NotesStore } from './slices/notes.store';
import { ReaderStore } from './slices/reader.store';
import { SettingsStore } from './slices/settings.store';
import { StudyStore } from './slices/study.store';
import { UiStore } from './slices/ui.store';

/**
 * Root of the central store. Instantiating it registers every slice with the
 * persistence layer, so `hydrate()` restores all of them in one pass.
 */
@Injectable({ providedIn: 'root' })
export class AppStore {
  readonly library = inject(LibraryStore);
  readonly reader = inject(ReaderStore);
  readonly annotations = inject(AnnotationsStore);
  readonly notes = inject(NotesStore);
  readonly study = inject(StudyStore);
  readonly ui = inject(UiStore);
  readonly settings = inject(SettingsStore);

  private readonly persistence = inject(PersistenceService);

  hydrate(): Promise<void> {
    return this.persistence.hydrateAll();
  }

  flushAll(): Promise<void> {
    return this.persistence.flushAll();
  }
}

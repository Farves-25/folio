import { Injectable, signal } from '@angular/core';

const DESKTOP_QUERY = '(min-width: 1024px)';

/** Transient (not persisted) layout state, e.g. the mobile navigation drawer. */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly query = typeof matchMedia === 'function' ? matchMedia(DESKTOP_QUERY) : null;
  readonly isDesktop = signal(this.query?.matches ?? true);
  readonly mobileNavOpen = signal(false);

  constructor() {
    this.query?.addEventListener('change', (e) => {
      this.isDesktop.set(e.matches);
      if (e.matches) this.mobileNavOpen.set(false);
    });
  }
}

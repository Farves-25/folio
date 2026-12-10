import { DOCUMENT, Injectable, computed, effect, inject, signal } from '@angular/core';
import type { ResolvedTheme, ThemeMode } from '../models';
import { SettingsStore } from '../store/slices/settings.store';

/** Mirrored to localStorage so index.html can theme the splash before Angular boots. */
export const BOOT_THEME_KEY = 'folio:boot';

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#f4efe6',
  dark: '#1d1c1a',
  sepia: '#efe3c8',
};

const CYCLE: readonly ThemeMode[] = ['system', 'light', 'dark', 'sepia'];

function media(query: string): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(query) : null;
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  private readonly settings = inject(SettingsStore);

  private readonly darkQuery = media('(prefers-color-scheme: dark)');
  private readonly motionQuery = media('(prefers-reduced-motion: reduce)');
  private readonly systemDark = signal(this.darkQuery?.matches ?? false);
  private readonly systemReducedMotion = signal(this.motionQuery?.matches ?? false);
  private applied = false;
  private transitionTimer: ReturnType<typeof setTimeout> | null = null;

  readonly mode = computed(() => this.settings.appearance().theme);
  readonly resolved = computed<ResolvedTheme>(() => {
    const mode = this.mode();
    if (mode === 'system') return this.systemDark() ? 'dark' : 'light';
    return mode;
  });
  readonly reducedMotion = computed(() => {
    const pref = this.settings.appearance().motion;
    return pref === 'system' ? this.systemReducedMotion() : pref === 'reduce';
  });

  constructor() {
    this.darkQuery?.addEventListener('change', (e) => this.systemDark.set(e.matches));
    this.motionQuery?.addEventListener('change', (e) => this.systemReducedMotion.set(e.matches));
    effect(() => this.apply(this.resolved(), this.reducedMotion()));
  }

  setMode(mode: ThemeMode): void {
    this.settings.setTheme(mode);
  }

  cycle(): void {
    const i = CYCLE.indexOf(this.mode());
    this.setMode(CYCLE[(i + 1) % CYCLE.length] ?? 'system');
  }

  /** Quick light/dark flip used by the toolbar button and its shortcut. */
  toggleDark(): void {
    this.setMode(this.resolved() === 'dark' ? 'light' : 'dark');
  }

  private apply(theme: ResolvedTheme, reduced: boolean): void {
    const root = this.doc.documentElement;
    const changed = root.dataset['theme'] !== theme;
    if (this.applied && changed && !reduced) {
      // Animate colours only for real switches, never on first paint.
      root.classList.add('theme-transition');
      if (this.transitionTimer) clearTimeout(this.transitionTimer);
      this.transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), 450);
    }
    root.dataset['theme'] = theme;
    root.dataset['motion'] = reduced ? 'reduce' : 'full';
    root.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
    this.doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
    this.applied = true;
    try {
      localStorage.setItem(BOOT_THEME_KEY, JSON.stringify({ theme, motion: reduced ? 'reduce' : 'full' }));
    } catch {
      /* storage disabled: splash falls back to system theme */
    }
  }
}

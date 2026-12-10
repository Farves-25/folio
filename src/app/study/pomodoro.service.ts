import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { Id, PomodoroPhase, PomodoroState, Settings, Timestamp } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { ToastService } from '../shared/services/toast.service';

type PomodoroSettings = Settings['study']['pomodoro'];

export const PHASE_LABEL: Readonly<Record<PomodoroPhase, string>> = {
  focus: 'Focus',
  'short-break': 'Short break',
  'long-break': 'Long break',
};

export function phaseMs(phase: PomodoroPhase, s: PomodoroSettings): number {
  const min = phase === 'focus' ? s.focusMinutes : phase === 'short-break' ? s.shortBreakMinutes : s.longBreakMinutes;
  return Math.max(1, min) * 60_000;
}

/** The phase after `state.phase` ends, and the focus count that goes with it. */
export function nextPhase(state: PomodoroState, s: PomodoroSettings): { phase: PomodoroPhase; completedFocus: number } {
  if (state.phase !== 'focus') return { phase: 'focus', completedFocus: state.phase === 'long-break' ? 0 : state.completedFocus };
  const completedFocus = state.completedFocus + 1;
  return { phase: completedFocus % Math.max(1, s.longBreakEvery) === 0 ? 'long-break' : 'short-break', completedFocus };
}

/**
 * Advances a stored timer to `now`. A timer that ran out while the app was
 * closed finishes its phase once (it does not run through several phases).
 */
export function settle(state: PomodoroState, s: PomodoroSettings, now: Timestamp): { state: PomodoroState; finished: PomodoroPhase | null } {
  if (state.status !== 'running' || state.endsAt === null || state.endsAt > now) return { state, finished: null };
  const next = nextPhase(state, s);
  const ms = phaseMs(next.phase, s);
  const auto = s.autoStartNext && now - state.endsAt < 60_000;
  return {
    finished: state.phase,
    state: {
      ...state,
      phase: next.phase,
      completedFocus: next.completedFocus,
      status: auto ? 'running' : 'idle',
      endsAt: auto ? now + ms : null,
      remainingMs: ms,
    },
  };
}

/**
 * The Pomodoro timer. The store keeps only timestamps; this service ticks a
 * clock while it runs and moves to the next phase when one ends.
 */
@Injectable({ providedIn: 'root' })
export class PomodoroService {
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);

  private readonly now = signal(Date.now());
  private ticker: ReturnType<typeof setInterval> | null = null;

  readonly state = this.store.study.pomodoro;
  private readonly settings = computed(() => this.store.settings.study().pomodoro);

  readonly remainingMs = computed(() => {
    const s = this.state();
    return s.status === 'running' && s.endsAt !== null ? Math.max(0, s.endsAt - this.now()) : s.remainingMs;
  });
  readonly totalMs = computed(() => phaseMs(this.state().phase, this.settings()));
  readonly progress = computed(() => 1 - this.remainingMs() / this.totalMs());
  readonly clock = computed(() => formatClock(this.remainingMs()));
  readonly running = computed(() => this.state().status === 'running');
  readonly active = computed(() => this.state().status !== 'idle');
  readonly label = computed(() => PHASE_LABEL[this.state().phase]);

  constructor() {
    // Tick only while running; settle on every tick (and on wake from another tab's change).
    effect(() => {
      const running = this.running();
      untracked(() => {
        if (running && !this.ticker) {
          this.ticker = setInterval(() => this.tick(), 1000);
          this.tick();
        } else if (!running && this.ticker) {
          clearInterval(this.ticker);
          this.ticker = null;
        }
      });
    });
    // Idle durations follow the settings.
    effect(() => {
      const ms = phaseMs(this.state().phase, this.settings());
      untracked(() => {
        const s = this.state();
        if (s.status === 'idle' && s.remainingMs !== ms) this.store.study.setPomodoro({ ...s, remainingMs: ms });
      });
    });
    document.addEventListener('visibilitychange', () => this.tick());
  }

  private tick(): void {
    const now = Date.now();
    this.now.set(now);
    const { state, finished } = settle(this.state(), this.settings(), now);
    if (!finished) return;
    this.store.study.setPomodoro(state);
    this.announce(finished, state);
  }

  start(bookId: Id | null = this.state().bookId): void {
    const s = this.state();
    if (s.status === 'running') return;
    const now = Date.now();
    this.now.set(now);
    const remaining = s.status === 'paused' ? s.remainingMs : phaseMs(s.phase, this.settings());
    this.store.study.setPomodoro({ ...s, status: 'running', endsAt: now + remaining, remainingMs: remaining, bookId });
    void this.askNotifications();
  }

  pause(): void {
    const s = this.state();
    if (s.status !== 'running' || s.endsAt === null) return;
    this.store.study.setPomodoro({ ...s, status: 'paused', endsAt: null, remainingMs: Math.max(0, s.endsAt - Date.now()) });
  }

  toggle(bookId?: Id | null): void {
    if (this.running()) this.pause();
    else this.start(bookId === undefined ? this.state().bookId : bookId);
  }

  /** Back to the start of the current phase. */
  reset(): void {
    const s = this.state();
    this.store.study.setPomodoro({ ...s, status: 'idle', endsAt: null, remainingMs: phaseMs(s.phase, this.settings()) });
  }

  /** Ends the current phase now and moves on (not counted as a completed focus). */
  skip(): void {
    const s = this.state();
    const next = s.phase === 'focus' ? { phase: 'short-break' as const, completedFocus: s.completedFocus } : nextPhase(s, this.settings());
    this.store.study.setPomodoro({ ...s, ...next, status: 'idle', endsAt: null, remainingMs: phaseMs(next.phase, this.settings()) });
  }

  private announce(finished: PomodoroPhase, next: PomodoroState): void {
    const msg = finished === 'focus' ? `Focus session done. Time for a ${next.phase === 'long-break' ? 'long' : 'short'} break.` : 'Break over. Ready to focus?';
    this.toast.show(msg, next.status === 'running' ? {} : { action: { label: finished === 'focus' ? 'Start break' : 'Start focus', run: () => this.start() }, duration: 0 });
    chime();
    if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Folio', { body: msg, tag: 'folio-pomodoro', silent: true });
    }
  }

  private async askNotifications(): Promise<void> {
    if ('Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        /* ignored */
      }
    }
  }
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** A soft two-note chime (Web Audio, no asset). */
function chime(): void {
  try {
    const ctx = new AudioContext();
    const t = ctx.currentTime;
    for (const [i, f] of [659.25, 987.77].entries()) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0, t + i * 0.18);
      gain.gain.linearRampToValueAtTime(0.12, t + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.18 + 0.9);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + i * 0.18);
      osc.stop(t + i * 0.18 + 1);
    }
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* audio unavailable */
  }
}

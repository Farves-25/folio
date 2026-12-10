import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Id } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { IconComponent } from '../../shared/ui/icon.component';
import { PopoverComponent } from '../../shared/ui/popover.component';
import { PomodoroService } from '../pomodoro.service';

/** Timer button (shows the countdown while active) with a popover of controls. */
@Component({
  selector: 'fo-pomodoro-widget',
  imports: [RouterLink, IconComponent, PopoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <fo-popover
      [label]="'Pomodoro timer' + (timer.active() ? ', ' + timer.label() : '')"
      icon="timer"
      [text]="timer.active() ? timer.clock() : ''"
      [triggerClass]="timer.active() ? 'pomo-trigger active' : 'icon-btn'"
      width="17rem"
    >
      <div class="flex flex-col items-center gap-3 p-5">
        <p class="eyebrow">{{ timer.label() }}</p>
        <div class="relative h-32 w-32">
          <svg viewBox="0 0 120 120" class="h-full w-full -rotate-90" aria-hidden="true">
            <circle cx="60" cy="60" r="54" fill="none" stroke="var(--surface-sunken)" stroke-width="7" />
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              [attr.stroke]="timer.state().phase === 'focus' ? 'var(--accent)' : 'var(--success, #3f8f6b)'"
              stroke-width="7"
              stroke-linecap="round"
              [attr.stroke-dasharray]="circ"
              [attr.stroke-dashoffset]="circ * (1 - timer.progress())"
            />
          </svg>
          <span class="absolute inset-0 flex items-center justify-center font-serif text-3xl text-ink tabular-nums" role="timer" aria-live="off">{{ timer.clock() }}</span>
        </div>
        <div class="flex items-center gap-1" [attr.aria-label]="cycleLabel()">
          @for (d of dots(); track $index) {
            <span class="h-1.5 w-1.5 rounded-full" [class.bg-accent]="d" [class.bg-line-strong]="!d"></span>
          }
        </div>
        <div class="flex items-center gap-2">
          <button type="button" class="icon-btn" aria-label="Restart this phase" title="Restart" (click)="timer.reset()"><fo-icon name="rotate-ccw" [size]="17" /></button>
          <button type="button" class="btn-primary h-10 w-28" (click)="timer.toggle(bookId())">
            <fo-icon [name]="timer.running() ? 'pause' : 'play'" [size]="16" />
            {{ timer.running() ? 'Pause' : timer.state().status === 'paused' ? 'Resume' : 'Start' }}
          </button>
          <button type="button" class="icon-btn" aria-label="Skip to next phase" title="Skip" (click)="timer.skip()"><fo-icon name="skip-forward" [size]="17" /></button>
        </div>
        <a routerLink="/settings" fragment="study" class="text-xs text-ink-faint hover:text-ink">{{ s().focusMinutes }} / {{ s().shortBreakMinutes }} / {{ s().longBreakMinutes }} min · change</a>
      </div>
    </fo-popover>
  `,
})
export class PomodoroWidgetComponent {
  protected readonly timer = inject(PomodoroService);
  private readonly store = inject(AppStore);

  /** The book being read, if any: focus time is credited to it. */
  readonly bookId = input<Id | null>(null);

  protected readonly circ = 2 * Math.PI * 54;
  protected readonly s = computed(() => this.store.settings.study().pomodoro);
  protected readonly dots = computed(() => {
    const every = Math.max(1, this.s().longBreakEvery);
    const done = this.timer.state().completedFocus % every;
    return Array.from({ length: every }, (_, i) => i < done);
  });
  protected readonly cycleLabel = computed(() => `${this.timer.state().completedFocus % Math.max(1, this.s().longBreakEvery)} of ${this.s().longBreakEvery} focus sessions before a long break`);
}

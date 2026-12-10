import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppStore } from '../core/store/app-store';
import { localDay } from '../core/util/format';
import { LayoutService } from '../layout/layout.service';
import { IconComponent } from '../shared/ui/icon.component';
import { PomodoroWidgetComponent } from './components/pomodoro-widget.component';
import { DayChartComponent } from './components/day-chart.component';
import { FlashcardService } from './flashcards.service';
import { DAY_MS } from './srs';
import { bestStreak, formatMinutes, lastDays, minutesByDay, perBook, streak } from './stats';

type Range = 14 | 30 | 90;

/** Reading time: today against the daily goal, streaks, minutes per day and per book. */
@Component({
  selector: 'fo-stats-page',
  imports: [RouterLink, IconComponent, DayChartComponent, PomodoroWidgetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-7 px-5 pt-6 pb-24 sm:px-8 lg:pt-10">
      <header class="flex items-end gap-3">
        <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
          <fo-icon name="menu" />
        </button>
        <div class="min-w-0 flex-1">
          <p class="eyebrow mb-1">Study</p>
          <h1 class="font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">Reading stats</h1>
        </div>
        <fo-pomodoro-widget />
      </header>

      <section class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
        <div class="stat-tile">
          <p class="eyebrow">Today</p>
          <p class="stat-value">{{ fmt(today()) }}</p>
          <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-label="Daily goal" [attr.aria-valuenow]="round(today())" aria-valuemin="0" [attr.aria-valuemax]="goal()">
            <div class="h-full rounded-full bg-accent" [style.width.%]="goalPct()"></div>
          </div>
          <div class="mt-2 flex items-center gap-1.5 text-xs text-ink-muted">
            @if (today() >= goal()) {
              <fo-icon name="check" [size]="13" class="text-success" /> Goal reached
            } @else {
              {{ fmt(goal() - today()) }} to your goal of
            }
            <label class="sr-only" for="goal-input">Daily goal in minutes</label>
            <input id="goal-input" type="number" min="5" max="600" step="5" class="goal-input" [value]="goal()" (change)="setGoal($event)" />
            min
          </div>
        </div>
        <div class="stat-tile">
          <p class="eyebrow">Streak</p>
          <p class="stat-value flex items-center gap-2">
            <fo-icon name="flame" [size]="22" [class.text-accent]="streakNow() > 0" [class.text-ink-faint]="!streakNow()" />
            {{ streakNow() }} {{ streakNow() === 1 ? 'day' : 'days' }}
          </p>
          <p class="mt-2 text-xs text-ink-muted">In a row meeting your goal · best {{ best() }}</p>
        </div>
        <div class="stat-tile">
          <p class="eyebrow">Last 7 days</p>
          <p class="stat-value">{{ fmt(week()) }}</p>
          <p class="mt-2 text-xs text-ink-muted">Goal met on {{ weekGoalDays() }} of 7 days</p>
        </div>
        <div class="stat-tile">
          <p class="eyebrow">Flashcards</p>
          <p class="stat-value">{{ reviewedToday() }} <span class="text-base text-ink-muted">reviewed</span></p>
          <p class="mt-2 text-xs text-ink-muted">
            @if (cards.dueCount()) {
              <a routerLink="/flashcards/review" class="text-accent hover:underline">{{ cards.dueCount() }} due now, review</a>
            } @else {
              Nothing due today
            }
          </p>
        </div>
      </section>

      <section class="chart-card" aria-labelledby="daily-h">
        <div class="mb-3 flex flex-wrap items-center gap-3">
          <div class="min-w-0 flex-1">
            <h2 id="daily-h" class="font-serif text-xl text-ink">Minutes read per day</h2>
            <p class="text-xs text-ink-muted">{{ fmt(rangeTotal()) }} in the last {{ range() }} days</p>
          </div>
          <div class="segmented" role="radiogroup" aria-label="Range">
            @for (r of ranges; track r) {
              <button type="button" role="radio" [attr.aria-checked]="range() === r" (click)="range.set(r)">{{ r }} days</button>
            }
          </div>
        </div>
        <div class="overflow-x-auto">
          <fo-day-chart [data]="days()" [goal]="goal()" />
        </div>
      </section>

      <section class="chart-card" aria-labelledby="books-h">
        <h2 id="books-h" class="font-serif text-xl text-ink">Time per book</h2>
        <p class="mb-4 text-xs text-ink-muted">Last {{ range() }} days</p>
        @if (books().length) {
          <ul class="flex flex-col gap-3" role="list">
            @for (b of books(); track b.bookId) {
              <li class="book-row" [title]="b.title + ': ' + fmt(b.minutes) + ', ' + b.pages + ' pages turned'">
                <a class="truncate text-sm text-ink hover:underline" [routerLink]="['/read', b.bookId]">{{ b.title }}</a>
                <div class="flex items-center gap-2">
                  <div class="h-3.5 min-w-[3px] rounded-r-[4px] bg-[var(--chart-1)]" [style.width.%]="b.pct"></div>
                  <span class="shrink-0 text-xs text-ink-muted tabular-nums">{{ fmt(b.minutes) }}</span>
                </div>
              </li>
            }
          </ul>
        } @else {
          <p class="py-6 text-center text-sm text-ink-muted">Open a book and read: time is counted while the page is in front of you, pausing after two idle minutes.</p>
        }
      </section>
    </div>
  `,
  styles: `
    .stat-tile {
      border-radius: 1rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 1rem 1.125rem;
    }
    .stat-value {
      margin-top: 0.375rem;
      font-family: var(--font-serif);
      font-size: 1.75rem;
      line-height: 1.15;
      color: var(--ink);
    }
    .chart-card {
      border-radius: 1.25rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 1.25rem 1.25rem 1rem;
    }
    .book-row {
      display: grid;
      grid-template-columns: minmax(8rem, 14rem) 1fr;
      align-items: center;
      gap: 1rem;
    }
    .goal-input {
      width: 3.5rem;
      border-radius: 0.375rem;
      border: 1px solid var(--line-strong);
      background: var(--surface);
      padding: 0 0.25rem;
      text-align: right;
      color: var(--ink);
    }
  `,
})
export class StatsPage {
  private readonly store = inject(AppStore);
  protected readonly cards = inject(FlashcardService);
  protected readonly layout = inject(LayoutService);

  protected readonly ranges: readonly Range[] = [14, 30, 90];
  protected readonly range = signal<Range>(30);
  private readonly now = Date.now();

  private readonly sessions = computed(() => Object.values(this.store.study.sessions()));
  private readonly byDay = computed(() => minutesByDay(this.sessions()));
  protected readonly goal = computed(() => this.store.settings.study().dailyGoalMinutes);
  protected readonly today = computed(() => this.byDay().get(localDay(this.now)) ?? 0);
  protected readonly goalPct = computed(() => Math.min(100, (this.today() / Math.max(1, this.goal())) * 100));
  protected readonly streakNow = computed(() => streak(this.byDay(), this.goal(), this.now));
  protected readonly best = computed(() => Math.max(this.streakNow(), bestStreak(this.byDay(), this.goal())));
  private readonly last7 = computed(() => lastDays(this.byDay(), 7, this.now));
  protected readonly week = computed(() => this.last7().reduce((s, d) => s + d.minutes, 0));
  protected readonly weekGoalDays = computed(() => this.last7().filter((d) => d.minutes >= this.goal()).length);
  protected readonly days = computed(() => lastDays(this.byDay(), this.range(), this.now));
  protected readonly rangeTotal = computed(() => this.days().reduce((s, d) => s + d.minutes, 0));
  protected readonly reviewedToday = computed(() => {
    const day = localDay(this.now);
    return Object.values(this.store.study.reviews()).filter((r) => localDay(r.at) === day).length;
  });

  protected readonly books = computed(() => {
    const since = new Date(this.now - (this.range() - 1) * DAY_MS);
    since.setHours(0, 0, 0, 0);
    const rows = perBook(this.sessions(), since.getTime()).slice(0, 12);
    const max = Math.max(1, ...rows.map((r) => r.minutes));
    return rows.map((r) => ({ ...r, title: this.store.library.book(r.bookId)?.title ?? 'Removed book', pct: (r.minutes / max) * 100 }));
  });

  protected fmt(min: number): string {
    return formatMinutes(min);
  }

  protected round(n: number): number {
    return Math.round(n);
  }

  protected setGoal(e: Event): void {
    const v = e.target instanceof HTMLInputElement ? Number(e.target.value) : NaN;
    if (Number.isFinite(v) && v >= 1) this.store.settings.updateStudy({ dailyGoalMinutes: Math.round(Math.min(600, v)) });
  }
}

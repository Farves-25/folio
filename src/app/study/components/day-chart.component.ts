import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { DayTotal } from '../stats';
import { formatMinutes } from '../stats';

const H = 180;
const PAD = { top: 14, right: 8, bottom: 24, left: 34 };
const MAX_BAR = 24;

/** Bar path: 4px rounded data end, square at the baseline. */
export function columnPath(x: number, y: number, w: number, h: number): string {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function niceMax(v: number): number {
  if (v <= 0) return 30;
  const step = v <= 60 ? 15 : v <= 180 ? 30 : 60;
  return Math.ceil(v / step) * step;
}

/** Minutes read per day: one series (columns), a goal line, hover tooltip and a table view. */
@Component({
  selector: 'fo-day-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="relative" (pointerleave)="hover.set(null)">
      <svg [attr.viewBox]="'0 0 ' + width() + ' ' + h" class="block h-auto w-full" role="img" [attr.aria-label]="summary()" (pointermove)="onMove($event)">
        @for (t of ticks(); track t) {
          <line [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="y(t)" [attr.y2]="y(t)" class="grid" />
          <text [attr.x]="pad.left - 6" [attr.y]="y(t) + 3.5" text-anchor="end" class="tick">{{ t }}</text>
        }
        @for (b of bars(); track b.day; let i = $index) {
          <path [attr.d]="b.path" class="bar" [class.dim]="hover() !== null && hover() !== i" />
          @if (b.label) {
            <text [attr.x]="b.cx" [attr.y]="h - 6" text-anchor="middle" class="tick">{{ b.label }}</text>
          }
        }
        @if (goal() > 0) {
          <line [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="y(goal())" [attr.y2]="y(goal())" class="goal" />
          <text [attr.x]="width() - pad.right" [attr.y]="y(goal()) - 4" text-anchor="end" class="goal-label">Goal {{ goal() }} min</text>
        }
      </svg>
      @if (hovered(); as hv) {
        <div class="chart-tip" [style.left.%]="hv.leftPct" role="status">
          <span class="text-ink-muted">{{ hv.date }}</span>
          <strong class="font-medium text-ink">{{ hv.value }}</strong>
        </div>
      }
    </div>
    <details class="mt-2 text-xs text-ink-muted">
      <summary class="cursor-pointer select-none hover:text-ink">Show as table</summary>
      <table class="mt-2 w-full max-w-xs text-left">
        <thead><tr><th class="py-1 font-medium">Day</th><th class="py-1 text-right font-medium">Reading</th></tr></thead>
        <tbody>
          @for (d of data(); track d.day) {
            <tr class="border-t border-line"><td class="py-1">{{ longDate(d.day) }}</td><td class="py-1 text-right tabular-nums">{{ fmt(d.minutes) }}</td></tr>
          }
        </tbody>
      </table>
    </details>
  `,
  styles: `
    .grid {
      stroke: var(--line);
      stroke-width: 1;
      shape-rendering: crispEdges;
    }
    .tick {
      fill: var(--ink-faint);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
    }
    .bar {
      fill: var(--chart-1);
      transition: opacity 120ms;
    }
    .bar.dim {
      opacity: 0.45;
    }
    .goal {
      stroke: var(--ink-muted);
      stroke-width: 1;
      shape-rendering: crispEdges;
    }
    .goal-label {
      fill: var(--ink-muted);
      font-size: 10px;
    }
    .chart-tip {
      position: absolute;
      top: 0;
      transform: translateX(-50%);
      display: flex;
      flex-direction: column;
      gap: 0.125rem;
      white-space: nowrap;
      border-radius: 0.5rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 0.375rem 0.625rem;
      font-size: 0.75rem;
      box-shadow: 0 6px 18px rgb(0 0 0 / 0.12);
      pointer-events: none;
    }
  `,
})
export class DayChartComponent {
  readonly data = input.required<readonly DayTotal[]>();
  readonly goal = input(0);

  protected readonly h = H;
  protected readonly pad = PAD;
  protected readonly hover = signal<number | null>(null);
  protected readonly width = computed(() => Math.max(320, this.data().length * 22 + PAD.left + PAD.right));

  private readonly max = computed(() => niceMax(Math.max(this.goal(), ...this.data().map((d) => d.minutes))));
  protected readonly ticks = computed(() => {
    const m = this.max();
    return [0, m / 3, (2 * m) / 3, m].map((v) => Math.round(v));
  });

  protected y(v: number): number {
    return PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / this.max());
  }

  private band(): number {
    return (this.width() - PAD.left - PAD.right) / Math.max(1, this.data().length);
  }

  protected readonly bars = computed(() => {
    const band = this.band();
    const w = Math.min(MAX_BAR, band - 2);
    const n = this.data().length;
    return this.data().map((d, i) => {
      const x = PAD.left + i * band + (band - w) / 2;
      const top = this.y(d.minutes);
      const date = new Date(d.day + 'T12:00:00');
      const label = n <= 10 || i === n - 1 || (n - 1 - i) % 7 === 0 ? (i === n - 1 ? 'Today' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })) : '';
      return { day: d.day, path: columnPath(x, top, w, this.y(0) - top), cx: x + w / 2, label };
    });
  });

  protected readonly hovered = computed(() => {
    const i = this.hover();
    const d = i === null ? undefined : this.data()[i];
    if (i === null || !d) return null;
    const cx = PAD.left + (i + 0.5) * this.band();
    return { leftPct: Math.min(88, Math.max(12, (cx / this.width()) * 100)), date: this.longDate(d.day), value: this.fmt(d.minutes) };
  });

  protected readonly summary = computed(() => {
    const total = this.data().reduce((s, d) => s + d.minutes, 0);
    const met = this.data().filter((d) => this.goal() > 0 && d.minutes >= this.goal()).length;
    return `Minutes read per day over the last ${this.data().length} days: ${formatMinutes(total)} in total, goal met on ${met} days.`;
  });

  protected onMove(e: PointerEvent): void {
    const svg = e.currentTarget;
    if (!(svg instanceof SVGSVGElement)) return;
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * this.width();
    const i = Math.floor((x - PAD.left) / this.band());
    this.hover.set(i >= 0 && i < this.data().length ? i : null);
  }

  protected fmt(min: number): string {
    return formatMinutes(min);
  }

  protected longDate(day: string): string {
    return new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
}

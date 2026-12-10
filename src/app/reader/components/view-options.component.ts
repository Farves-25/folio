import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { PageTheme, ReadingMode, SpreadLayout } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { ReaderController } from '../reader-controller';

const MODES: readonly { value: ReadingMode; label: string; icon: IconName; hint: string }[] = [
  { value: 'book', label: 'Book', icon: 'book-open', hint: 'Page curl' },
  { value: 'scroll', label: 'Scroll', icon: 'rows', hint: 'Continuous' },
  { value: 'single', label: 'Fast', icon: 'file-single', hint: 'No animation' },
];
const LAYOUTS: readonly { value: SpreadLayout; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'single', label: 'One page' },
  { value: 'spread', label: 'Two pages' },
];
const PAGE_THEMES: readonly { value: PageTheme; label: string; bg: string; fg: string }[] = [
  { value: 'normal', label: 'Paper', bg: '#fffdf8', fg: '#2a2520' },
  { value: 'sepia', label: 'Sepia', bg: '#f4ecd8', fg: '#3b2f22' },
  { value: 'dark', label: 'Night', bg: '#24221f', fg: '#e8e1d4' },
];

/** Reading mode, spread layout, zoom fit, page colour, brightness and warmth. */
@Component({
  selector: 'fo-view-options',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex w-[19rem] flex-col gap-4 p-4' },
  template: `
    <fieldset>
      <legend class="eyebrow mb-2">Reading mode</legend>
      <div class="segmented" role="radiogroup" aria-label="Reading mode">
        @for (m of modes; track m.value) {
          <button type="button" role="radio" [attr.aria-checked]="ctrl.mode() === m.value" [title]="m.hint" (click)="ctrl.setMode(m.value)">
            <fo-icon [name]="m.icon" [size]="15" /> {{ m.label }}
          </button>
        }
      </div>
    </fieldset>

    @if (ctrl.mode() === 'book') {
      <fieldset>
        <legend class="eyebrow mb-2">Pages</legend>
        <div class="segmented" role="radiogroup" aria-label="Page layout">
          @for (l of layouts; track l.value) {
            <button type="button" role="radio" [attr.aria-checked]="ctrl.layoutPref() === l.value" (click)="ctrl.setLayout(l.value)">{{ l.label }}</button>
          }
        </div>
      </fieldset>
    }

    <fieldset>
      <legend class="eyebrow mb-2">Fit</legend>
      <div class="segmented" role="radiogroup" aria-label="Zoom">
        <button type="button" role="radio" [attr.aria-checked]="ctrl.zoom().mode === 'fit-page'" (click)="ctrl.setZoom('fit-page')">Whole page</button>
        <button type="button" role="radio" [attr.aria-checked]="ctrl.zoom().mode === 'fit-width'" (click)="ctrl.setZoom('fit-width')">Width</button>
        <button type="button" role="radio" [attr.aria-checked]="ctrl.zoom().mode === 'custom'" (click)="ctrl.setZoom('custom', ctrl.zoomPercent())">
          {{ zoomLabel() }}
        </button>
      </div>
    </fieldset>

    <fieldset>
      <legend class="eyebrow mb-2">Page colour</legend>
      <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Page colour">
        @for (t of pageThemes; track t.value) {
          <button
            type="button"
            role="radio"
            class="flex h-12 flex-col items-center justify-center rounded-lg border text-xs font-medium transition-shadow aria-checked:ring-2 aria-checked:ring-accent"
            [style.background]="t.bg"
            [style.color]="t.fg"
            [style.border-color]="'rgb(0 0 0 / 0.08)'"
            [attr.aria-checked]="reading().pageTheme === t.value"
            (click)="store.settings.updateReading({ pageTheme: t.value })"
          >
            <span class="font-serif text-base leading-none">Aa</span>
            <span class="mt-0.5">{{ t.label }}</span>
          </button>
        }
      </div>
    </fieldset>

    <label class="flex flex-col gap-1.5">
      <span class="flex items-center justify-between text-xs text-ink-muted"><span>Brightness</span><span class="tabular-nums">{{ pct(reading().brightness) }}</span></span>
      <input #b type="range" class="range" min="0.6" max="1.2" step="0.01" [value]="reading().brightness" (input)="store.settings.updateReading({ brightness: +b.value })" (keydown)="$event.stopPropagation()" />
    </label>
    <label class="flex flex-col gap-1.5">
      <span class="flex items-center justify-between text-xs text-ink-muted"><span>Warmth</span><span class="tabular-nums">{{ pct(reading().warmth) }}</span></span>
      <input #w type="range" class="range" min="0" max="1" step="0.01" [value]="reading().warmth" (input)="store.settings.updateReading({ warmth: +w.value })" (keydown)="$event.stopPropagation()" />
    </label>

    <label class="flex items-center justify-between gap-3 text-sm text-ink">
      <span class="flex items-center gap-2"><fo-icon name="volume" [size]="16" class="text-ink-muted" /> Page-turn sound</span>
      <input type="checkbox" class="toggle" [checked]="reading().pageTurnSound" (change)="store.settings.updateReading({ pageTurnSound: !reading().pageTurnSound })" />
    </label>
  `,
})
export class ViewOptionsComponent {
  protected readonly ctrl = inject(ReaderController);
  protected readonly store = inject(AppStore);
  protected readonly modes = MODES;
  protected readonly layouts = LAYOUTS;
  protected readonly pageThemes = PAGE_THEMES;
  protected readonly reading = this.store.settings.reading;
  protected readonly zoomLabel = computed(() => `${Math.round(this.ctrl.zoomPercent() * 100)}%`);

  protected pct(v: number): string {
    return `${Math.round(v * 100)}%`;
  }
}

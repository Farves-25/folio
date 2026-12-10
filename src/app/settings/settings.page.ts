import { AI_MODELS } from '../ai/ai-models';
import { BackupService } from '../core/backup/backup.service';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DbService } from '../core/db/db.service';
import { DB_NAME } from '../core/db/db';
import { CommandService } from '../core/commands/command.service';
import type { MotionPreference, PageTheme, ReadingMode, SpreadLayout, ThemeMode } from '../core/models';
import { PersistenceService } from '../core/persistence/persistence.service';
import { TabSyncService } from '../core/persistence/tab-sync.service';
import { StorageService } from '../core/platform/storage.service';
import { AppStore } from '../core/store/app-store';
import { BOOT_THEME_KEY, ThemeService } from '../core/theme/theme.service';
import { formatBytes, formatRelative } from '../core/util/format';
import { LayoutService } from '../layout/layout.service';
import { DialogService } from '../shared/services/dialog.service';
import { ToastService } from '../shared/services/toast.service';
import { IconComponent, type IconName } from '../shared/ui/icon.component';

interface Choice<T> {
  readonly value: T;
  readonly label: string;
  readonly icon?: IconName;
}

const THEMES: readonly (Choice<ThemeMode> & { swatch: [string, string, string] })[] = [
  { value: 'system', label: 'System', icon: 'monitor', swatch: ['#f4efe6', '#1d1c1a', '#9a4f2c'] },
  { value: 'light', label: 'Light', icon: 'sun', swatch: ['#f4efe6', '#fffcf6', '#9a4f2c'] },
  { value: 'dark', label: 'Dark', icon: 'moon', swatch: ['#1d1c1a', '#2a2825', '#e2a072'] },
  { value: 'sepia', label: 'Sepia', icon: 'scroll', swatch: ['#efe3c8', '#f8f0dd', '#8a4720'] },
];
const MOTION: readonly Choice<MotionPreference>[] = [
  { value: 'system', label: 'Match system' },
  { value: 'full', label: 'Full' },
  { value: 'reduce', label: 'Reduced' },
];
const PAGE_THEMES: readonly Choice<PageTheme>[] = [
  { value: 'normal', label: 'Paper' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'dark', label: 'Night' },
];
const MODES: readonly Choice<ReadingMode>[] = [
  { value: 'book', label: 'Book (page curl)' },
  { value: 'scroll', label: 'Continuous scroll' },
  { value: 'single', label: 'Single page, instant' },
];
const LAYOUTS: readonly Choice<SpreadLayout>[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'spread', label: 'Two pages' },
  { value: 'single', label: 'One page' },
];

@Component({
  selector: 'fo-settings-page',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-10 px-5 pt-6 pb-24 sm:px-8 lg:pt-10">
      <header class="flex items-end gap-3">
        <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
          <fo-icon name="menu" />
        </button>
        <div>
          <p class="eyebrow mb-1">Preferences</p>
          <h1 class="font-serif text-3xl font-medium tracking-tight text-ink sm:text-4xl">Settings</h1>
        </div>
      </header>

      <!-- Appearance -->
      <section aria-labelledby="appearance-h" class="settings-card">
        <h2 id="appearance-h" class="settings-title">Appearance</h2>
        <div role="radiogroup" aria-label="Theme" class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          @for (t of themes; track t.value) {
            <button
              type="button"
              role="radio"
              [attr.aria-checked]="settings().appearance.theme === t.value"
              class="group flex flex-col gap-2 rounded-xl border border-line p-2 text-left transition-colors hover:border-line-strong aria-checked:border-accent aria-checked:ring-2 aria-checked:ring-accent-soft"
              (click)="theme.setMode(t.value)"
            >
              <span class="flex h-14 overflow-hidden rounded-lg border border-black/5" aria-hidden="true">
                <span class="flex-1" [style.background]="t.swatch[0]"></span>
                <span class="flex w-1/3 items-end p-1.5" [style.background]="t.swatch[1]">
                  <span class="h-1.5 w-full rounded-full" [style.background]="t.swatch[2]"></span>
                </span>
              </span>
              <span class="flex items-center gap-1.5 px-1 text-sm text-ink">
                <fo-icon [name]="t.icon ?? 'palette'" [size]="14" class="text-ink-muted" />
                {{ t.label }}
              </span>
            </button>
          }
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Motion</div>
            <p class="settings-hint">Reduced motion swaps the page curl for a fade and turns off movement.</p>
          </div>
          <select #ms class="field w-44" aria-label="Motion" (change)="setMotion(ms.value)">
            @for (m of motion; track m.value) {
              <option [value]="m.value" [selected]="settings().appearance.motion === m.value">{{ m.label }}</option>
            }
          </select>
        </div>
      </section>

      <!-- Reading -->
      <section aria-labelledby="reading-h" class="settings-card">
        <h2 id="reading-h" class="settings-title">Reading</h2>
        <div class="grid gap-6 sm:grid-cols-[1fr_11rem]">
          <div class="flex flex-col gap-5">
            <div>
              <div class="settings-label mb-2">Page colour</div>
              <div role="radiogroup" aria-label="Page colour" class="flex gap-2">
                @for (p of pageThemes; track p.value) {
                  <button type="button" role="radio" class="chip h-8" [attr.aria-checked]="reading().pageTheme === p.value" (click)="store.settings.updateReading({ pageTheme: p.value })">
                    {{ p.label }}
                  </button>
                }
              </div>
            </div>
            <label class="flex flex-col gap-2">
              <span class="flex justify-between"><span class="settings-label">Brightness</span><span class="text-xs text-ink-faint tabular-nums">{{ pct(reading().brightness) }}</span></span>
              <input #br type="range" class="range" min="0.6" max="1.2" step="0.02" [value]="reading().brightness" (input)="store.settings.updateReading({ brightness: +br.value })" />
            </label>
            <label class="flex flex-col gap-2">
              <span class="flex justify-between"><span class="settings-label">Warmth</span><span class="text-xs text-ink-faint tabular-nums">{{ pct(reading().warmth) }}</span></span>
              <input #wa type="range" class="range" min="0" max="1" step="0.02" [value]="reading().warmth" (input)="store.settings.updateReading({ warmth: +wa.value })" />
            </label>
          </div>
          <figure class="flex flex-col items-center gap-2" aria-label="Page preview">
            <div class="relative aspect-[3/4] w-full overflow-hidden rounded-md shadow-md" [style.background]="preview().bg" [style.filter]="preview().filter">
              <div class="flex flex-col gap-1.5 p-4" [style.color]="preview().ink">
                <div class="mb-1 font-serif text-[13px] font-medium">Chapter One</div>
                @for (w of previewLines; track $index) {
                  <div class="h-[3px] rounded-full bg-current opacity-60" [style.width.%]="w"></div>
                }
              </div>
              <div class="pointer-events-none absolute inset-0 mix-blend-multiply" [style.background]="preview().warm"></div>
            </div>
            <figcaption class="text-[11px] text-ink-faint">Preview</figcaption>
          </figure>
        </div>
        <div class="settings-row">
          <div class="settings-label">Default reading mode</div>
          <select #dm class="field w-52" aria-label="Default reading mode" (change)="setMode(dm.value)">
            @for (m of modes; track m.value) {
              <option [value]="m.value" [selected]="reading().defaultMode === m.value">{{ m.label }}</option>
            }
          </select>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Page layout</div>
            <p class="settings-hint">Automatic shows two pages on wide screens and one in portrait.</p>
          </div>
          <select #pl class="field w-52" aria-label="Page layout" (change)="setLayout(pl.value)">
            @for (l of layouts; track l.value) {
              <option [value]="l.value" [selected]="reading().layout === l.value">{{ l.label }}</option>
            }
          </select>
        </div>
        <label class="settings-row">
          <span class="settings-label">Page-turn sound</span>
          <input #snd type="checkbox" class="toggle" [checked]="reading().pageTurnSound" (change)="store.settings.updateReading({ pageTurnSound: snd.checked })" />
        </label>
        <label class="settings-row">
          <span>
            <span class="settings-label">Mouse wheel turns pages</span>
            <span class="settings-hint block">In book mode. Ctrl + wheel always zooms.</span>
          </span>
          <input #whl type="checkbox" class="toggle" [checked]="reading().wheelTurnsPages" (change)="store.settings.updateReading({ wheelTurnsPages: whl.checked })" />
        </label>
      </section>

      <!-- Storage -->
      <section id="study" aria-labelledby="study-h" class="settings-card scroll-mt-6">
        <h2 id="study-h" class="settings-title">Study</h2>
        <div class="settings-row">
          <div>
            <label class="settings-label" for="goal">Daily reading goal</label>
            <p class="settings-hint">Minutes per day. Days you reach it count toward your streak.</p>
          </div>
          <div class="flex items-center gap-2">
            <input id="goal" type="number" min="5" max="600" step="5" class="field h-9 w-20 text-right" [value]="study().dailyGoalMinutes" (change)="setGoal($event)" />
            <span class="text-sm text-ink-muted">min</span>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Pomodoro</div>
            <p class="settings-hint">Focus, short break and long break lengths, and how many focus sessions come before a long break.</p>
          </div>
          <div class="grid grid-cols-4 gap-2 text-center text-[11px] text-ink-muted">
            @for (p of pomodoroFields; track p.key) {
              <label class="flex flex-col gap-1">
                <input type="number" class="field h-9 w-16 text-right" [min]="p.min" [max]="p.max" [value]="pomodoro()[p.key]" (change)="setPomodoro($event, p)" />
                {{ p.label }}
              </label>
            }
          </div>
        </div>
        <label class="settings-row cursor-pointer">
          <div>
            <div class="settings-label">Start the next phase automatically</div>
            <p class="settings-hint">Breaks and focus sessions follow each other without a click.</p>
          </div>
          <input #auto type="checkbox" class="toggle" [checked]="pomodoro().autoStartNext" (change)="store.settings.updatePomodoro({ autoStartNext: auto.checked })" />
        </label>
        <label class="settings-row cursor-pointer">
          <div>
            <div class="settings-label">Dictionary lookup</div>
            <p class="settings-hint">“Define” on selected words, using the free dictionaryapi.dev service. Each word is fetched once, then kept in this browser.</p>
          </div>
          <input #dic type="checkbox" class="toggle" [checked]="store.settings.dictionary().enabled" (change)="store.settings.updateDictionary({ enabled: dic.checked })" />
        </label>
      </section>

      <section id="ai" aria-labelledby="ai-h" class="settings-card scroll-mt-6">
        <h2 id="ai-h" class="settings-title">AI study help <span class="ml-1 rounded-full bg-surface-sunken px-2 py-0.5 align-middle font-sans text-[10px] font-medium tracking-normal text-ink-muted normal-case">Optional</span></h2>
        <label class="settings-row cursor-pointer">
          <div>
            <div class="settings-label">Use Claude for summaries, explanations, quizzes and flashcards</div>
            <p class="settings-hint">The text of the pages you ask about is sent to Anthropic's API with your own key. Nothing is sent until you ask.</p>
          </div>
          <input #aion type="checkbox" class="toggle" [checked]="ai().enabled" (change)="store.settings.updateAi({ enabled: aion.checked })" />
        </label>
        @if (ai().enabled) {
          <div class="settings-row">
            <div>
              <label class="settings-label" for="ai-key">Anthropic API key</label>
              <p class="settings-hint">Create one at console.anthropic.com. It is stored only in this browser and is never included in backups.</p>
            </div>
            <div class="flex w-full max-w-xs items-center gap-1.5">
              <input id="ai-key" class="field font-mono text-xs" [type]="showKey() ? 'text' : 'password'" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" [value]="ai().apiKey" (change)="store.settings.updateAi({ apiKey: valueOf($event).trim() })" />
              <button type="button" class="icon-btn shrink-0" [attr.aria-pressed]="showKey()" [attr.aria-label]="showKey() ? 'Hide key' : 'Show key'" (click)="showKey.set(!showKey())"><fo-icon name="eye" [size]="16" /></button>
            </div>
          </div>
          <div class="settings-row">
            <div>
              <label class="settings-label" for="ai-model">Model</label>
              <p class="settings-hint">Opus gives the best answers; Haiku is fastest and costs least.</p>
            </div>
            <select id="ai-model" class="field h-9 w-auto" (change)="store.settings.updateAi({ model: valueOf($event) })">
              @for (m of aiModels; track m.id) {
                <option [value]="m.id" [selected]="ai().model === m.id">{{ m.label }}</option>
              }
            </select>
          </div>
        }
      </section>

      <section id="storage" aria-labelledby="storage-h" class="settings-card scroll-mt-6">
        <h2 id="storage-h" class="settings-title">Storage &amp; data</h2>
        <div class="flex items-start gap-4 rounded-xl p-4" [class]="persistTone()">
          <fo-icon [name]="storage.persistStatus() === 'granted' ? 'shield-check' : 'alert'" [size]="20" class="mt-0.5 shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="text-sm font-medium">{{ persistTitle() }}</div>
            <p class="mt-1 text-xs leading-relaxed opacity-85">{{ persistHint() }}</p>
            @if (checkedAt()) {
              <p class="mt-1 text-[11px] opacity-70">Checked {{ checkedAt() }}</p>
            }
          </div>
          @if (storage.persistStatus() === 'denied') {
            <button type="button" class="btn-secondary h-8 shrink-0 text-xs" (click)="requestPersist()">Ask again</button>
          }
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-baseline justify-between text-sm">
            <span class="settings-label">Space used</span>
            <span class="text-ink-muted tabular-nums">{{ usage() }}</span>
          </div>
          <div class="h-2 overflow-hidden rounded-full bg-line" role="meter" aria-label="Storage used" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="Math.round(storage.usageRatio() * 100)">
            <div class="h-full rounded-full bg-accent transition-[width] duration-500" [style.width.%]="Math.max(1, storage.usageRatio() * 100)"></div>
          </div>
          <dl class="mt-1 grid grid-cols-2 gap-y-1 text-xs sm:grid-cols-4">
            <dt class="text-ink-faint">Books</dt>
            <dd class="text-ink-muted tabular-nums">{{ store.library.books().length }}</dd>
            <dt class="text-ink-faint">PDF files</dt>
            <dd class="text-ink-muted tabular-nums">{{ bytes(storage.estimate()?.files ?? 0) }}</dd>
            <dt class="text-ink-faint">Covers</dt>
            <dd class="text-ink-muted tabular-nums">{{ bytes(storage.estimate()?.covers ?? 0) }}</dd>
            <dt class="text-ink-faint">Last saved</dt>
            <dd class="text-ink-muted">{{ lastSaved() }}</dd>
          </dl>
        </div>

        <div class="settings-row" id="backup">
          <div>
            <div class="settings-label">Back up your library</div>
            <p class="settings-hint">One .zip with every PDF, annotation, note, flashcard and setting (but not your AI key). Last backup: {{ lastBackup() }}.</p>
          </div>
          <div class="flex shrink-0 gap-2">
            <button type="button" class="btn-secondary" [disabled]="backup.busy() !== null" (click)="backup.pickAndRestore()"><fo-icon name="upload" [size]="15" /> Restore…</button>
            <button type="button" class="btn-primary" [disabled]="backup.busy() !== null" (click)="backup.exportBackup()">
              <fo-icon name="download" [size]="15" /> {{ backup.busy() === 'export' ? 'Preparing…' : 'Back up now' }}
            </button>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <label class="settings-label" for="backup-every">Backup reminder</label>
            <p class="settings-hint">Folio stores everything in this browser only. A reminder appears when a backup is this old.</p>
          </div>
          <select id="backup-every" class="field h-9 w-auto" (change)="setReminder($event)">
            @for (o of reminderOptions; track o.value) {
              <option [value]="o.value" [selected]="reminderValue() === o.value">{{ o.label }}</option>
            }
          </select>
        </div>

        <div class="settings-row">
          <div>
            <div class="settings-label">Erase everything</div>
            <p class="settings-hint">Deletes every book, annotation, note and setting on this device.</p>
          </div>
          <button type="button" class="btn-secondary text-danger" (click)="eraseAll()"><fo-icon name="trash" [size]="15" /> Erase…</button>
        </div>
      </section>

      <!-- Keyboard & about -->
      <section aria-labelledby="about-h" class="settings-card">
        <h2 id="about-h" class="settings-title">Keyboard &amp; about</h2>
        <div class="settings-row">
          <div>
            <div class="settings-label">Keyboard shortcuts</div>
            <p class="settings-hint">Press <kbd class="kbd">?</kbd> anywhere, or <kbd class="kbd">Ctrl</kbd> <kbd class="kbd">K</kbd> for the command palette.</p>
          </div>
          <button type="button" class="btn-secondary" (click)="commands.shortcutsOpen.set(true)"><fo-icon name="keyboard" [size]="15" /> Show</button>
        </div>
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-xs">
          <dt class="text-ink-faint">Database</dt>
          <dd class="text-ink-muted">{{ dbName }} · schema v{{ dbVersion }}</dd>
          <dt class="text-ink-faint">Sync between tabs</dt>
          <dd class="text-ink-muted">{{ sync.supported ? 'On (BroadcastChannel)' : 'Not supported by this browser' }}</dd>
          <dt class="text-ink-faint">Saving</dt>
          <dd class="text-ink-muted">{{ saveStatus() }}</dd>
          @if (persistence.readOnlySlices().length) {
            <dt class="text-danger">Read-only data</dt>
            <dd class="text-danger">Written by a newer version of Folio: {{ persistence.readOnlySlices().join(', ') }}. Reload to update.</dd>
          }
        </dl>
      </section>
    </div>
  `,
  styles: `
    .settings-card {
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
      border-radius: 1rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 1.5rem;
      box-shadow: var(--shadow-sm);
    }
    .settings-title {
      font-family: var(--font-serif);
      font-size: 1.25rem;
      color: var(--ink);
    }
    .settings-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      border-top: 1px solid var(--line);
      padding-top: 1.25rem;
    }
    .settings-label {
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--ink);
    }
    .settings-hint {
      margin-top: 0.125rem;
      font-size: 0.75rem;
      line-height: 1.5;
      color: var(--ink-muted);
    }
    .toggle {
      appearance: none;
      position: relative;
      width: 2.5rem;
      height: 1.5rem;
      flex-shrink: 0;
      border-radius: 999px;
      background: var(--line-strong);
      transition: background-color 180ms;
      cursor: pointer;
    }
    .toggle::after {
      content: '';
      position: absolute;
      top: 3px;
      left: 3px;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: white;
      box-shadow: var(--shadow-sm);
      transition: transform 200ms var(--ease-out-soft);
    }
    .toggle:checked {
      background: var(--accent);
    }
    .toggle:checked::after {
      transform: translateX(1rem);
    }
  `,
})
export class SettingsPage {
  protected readonly store = inject(AppStore);
  protected readonly study = computed(() => this.store.settings.study());
  protected readonly pomodoro = computed(() => this.store.settings.study().pomodoro);
  protected readonly ai = computed(() => this.store.settings.ai());
  protected readonly aiModels = AI_MODELS;
  protected readonly backup = inject(BackupService);
  protected readonly lastBackup = computed(() => {
    const at = this.store.settings.backup().lastBackupAt;
    return at ? formatRelative(at).replace(/^Just now$/, 'just now') : 'never';
  });
  protected readonly reminderOptions = [
    { value: '7', label: 'Every week' },
    { value: '14', label: 'Every 2 weeks' },
    { value: '30', label: 'Every month' },
    { value: 'off', label: 'Never' },
  ] as const;
  protected readonly reminderValue = computed(() => {
    const b = this.store.settings.backup();
    return b.reminderEnabled ? String(b.intervalDays) : 'off';
  });

  protected setReminder(e: Event): void {
    const v = this.valueOf(e);
    if (v === 'off') this.store.settings.updateBackup({ reminderEnabled: false });
    else this.store.settings.updateBackup({ reminderEnabled: true, intervalDays: Number(v) });
  }
  protected readonly showKey = signal(false);
  protected readonly pomodoroFields: readonly { key: 'focusMinutes' | 'shortBreakMinutes' | 'longBreakMinutes' | 'longBreakEvery'; label: string; min: number; max: number }[] = [
    { key: 'focusMinutes', label: 'Focus', min: 1, max: 120 },
    { key: 'shortBreakMinutes', label: 'Short', min: 1, max: 60 },
    { key: 'longBreakMinutes', label: 'Long', min: 1, max: 90 },
    { key: 'longBreakEvery', label: 'Every', min: 1, max: 12 },
  ];

  private numberOf(e: Event, min: number, max: number): number | null {
    const v = e.target instanceof HTMLInputElement ? Number(e.target.value) : NaN;
    return Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : null;
  }

  protected setGoal(e: Event): void {
    const v = this.numberOf(e, 5, 600);
    if (v !== null) this.store.settings.updateStudy({ dailyGoalMinutes: v });
  }

  protected setPomodoro(e: Event, p: (typeof this.pomodoroFields)[number]): void {
    const v = this.numberOf(e, p.min, p.max);
    if (v !== null) this.store.settings.updatePomodoro({ [p.key]: v });
  }

  protected valueOf(e: Event): string {
    const t = e.target;
    return t instanceof HTMLInputElement || t instanceof HTMLSelectElement ? t.value : '';
  }
  protected readonly theme = inject(ThemeService);
  protected readonly storage = inject(StorageService);
  protected readonly commands = inject(CommandService);
  protected readonly persistence = inject(PersistenceService);
  protected readonly sync = inject(TabSyncService);
  protected readonly layout = inject(LayoutService);
  private readonly db = inject(DbService);
  private readonly dialogs = inject(DialogService);
  private readonly toast = inject(ToastService);

  /** URL fragment (e.g. #storage), bound by the router. */
  readonly fragment = input<string>();

  protected readonly Math = Math;
  protected readonly themes = THEMES;
  protected readonly motion = MOTION;
  protected readonly pageThemes = PAGE_THEMES;
  protected readonly modes = MODES;
  protected readonly layouts = LAYOUTS;
  protected readonly previewLines = [92, 100, 96, 88, 100, 72, 0, 95, 100, 84];
  protected readonly dbName = DB_NAME;
  protected readonly dbVersion = this.db.db.verno;

  protected readonly settings = this.store.settings.state;
  protected readonly reading = this.store.settings.reading;

  protected readonly preview = computed(() => {
    const r = this.reading();
    const palette: Record<PageTheme, { bg: string; ink: string }> = {
      normal: { bg: '#fffdf8', ink: '#2a2520' },
      sepia: { bg: '#f4e8cf', ink: '#4a3a25' },
      dark: { bg: '#24221f', ink: '#d9d2c5' },
    };
    const p = palette[r.pageTheme];
    return {
      ...p,
      filter: `brightness(${r.brightness})`,
      warm: `rgba(255, 170, 80, ${r.warmth * 0.28})`,
    };
  });

  protected readonly usage = computed(() => {
    const e = this.storage.estimate();
    if (!e) return 'Calculating…';
    return e.quota ? `${formatBytes(e.usage)} of ${formatBytes(e.quota, 0)}` : formatBytes(e.usage);
  });

  protected readonly persistTitle = computed(() => {
    switch (this.storage.persistStatus()) {
      case 'granted':
        return 'Your library is protected';
      case 'denied':
        return 'The browser may clear your library';
      case 'unsupported':
        return 'Persistent storage is not supported';
      default:
        return 'Checking storage protection…';
    }
  });

  protected readonly persistHint = computed(() => {
    switch (this.storage.persistStatus()) {
      case 'granted':
        return 'The browser has agreed not to evict Folio’s data when space runs low.';
      case 'denied':
        return 'The browser did not grant persistent storage yet. It is often granted after you bookmark Folio or use it regularly. Keep a backup to be safe.';
      default:
        return 'Your data lives in this browser’s storage. Keep a backup to be safe.';
    }
  });

  protected readonly persistTone = computed(() =>
    this.storage.persistStatus() === 'granted' ? 'bg-accent-soft text-ink' : 'bg-danger-soft text-ink',
  );
  protected readonly checkedAt = computed(() => {
    const at = this.settings().storage.checkedAt;
    return at ? formatRelative(at) : '';
  });
  protected readonly lastSaved = computed(() => {
    const at = this.persistence.lastSavedAt();
    return at ? formatRelative(at) : 'This session: nothing changed yet';
  });
  protected readonly saveStatus = computed(() => {
    switch (this.persistence.status()) {
      case 'idle':
        return 'All changes saved';
      case 'pending':
      case 'saving':
        return 'Saving…';
      case 'error':
        return `Retrying: ${this.persistence.lastError() ?? 'write failed'}`;
    }
  });

  constructor() {
    void this.storage.refresh();
    effect(() => {
      const fragment = this.fragment();
      if (fragment) untracked(() => requestAnimationFrame(() => document.getElementById(fragment)?.scrollIntoView({ block: 'start' })));
    });
  }

  protected setMotion(value: string): void {
    const m = MOTION.find((c) => c.value === value);
    if (m) this.store.settings.setMotion(m.value);
  }

  protected setMode(value: string): void {
    const m = MODES.find((c) => c.value === value);
    if (m) this.store.settings.updateReading({ defaultMode: m.value });
  }

  protected setLayout(value: string): void {
    const l = LAYOUTS.find((c) => c.value === value);
    if (l) this.store.settings.updateReading({ layout: l.value });
  }

  protected pct(v: number): string {
    return `${Math.round(v * 100)}%`;
  }

  protected bytes(n: number): string {
    return formatBytes(n);
  }

  protected async requestPersist(): Promise<void> {
    const status = await this.storage.requestPersistence();
    if (status === 'granted') this.toast.success('Storage is now protected');
    else this.toast.show('The browser declined for now. Try again after bookmarking Folio.');
  }

  protected async eraseAll(): Promise<void> {
    const ok = await this.dialogs.confirm({
      title: 'Erase everything?',
      message: 'This permanently deletes every book, annotation, note, flashcard and setting stored by Folio on this device. It cannot be undone.',
      confirmLabel: 'Erase everything',
      danger: true,
    });
    if (!ok) return;
    this.persistence.disable();
    this.sync.post({ type: 'reset', origin: this.sync.tabId });
    await this.db.deleteEverything();
    try {
      localStorage.removeItem('folio:journal');
      localStorage.removeItem(BOOT_THEME_KEY);
    } catch {
      /* ignore */
    }
    location.replace('/');
  }
}

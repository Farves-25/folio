import type { AnnotationColor } from './common.model';

export type ThemeMode = 'system' | 'light' | 'dark' | 'sepia';
export type ResolvedTheme = 'light' | 'dark' | 'sepia';
export type MotionPreference = 'system' | 'reduce' | 'full';
export type PageTheme = 'normal' | 'sepia' | 'dark';

/** book = WebGL page curl, scroll = continuous vertical, single = instant page swap. */
export type ReadingMode = 'book' | 'scroll' | 'single';
export type SpreadLayout = 'auto' | 'single' | 'spread';
export type PersistStatus = 'granted' | 'denied' | 'unsupported' | 'unknown';

export interface Settings {
  readonly appearance: {
    readonly theme: ThemeMode;
    readonly motion: MotionPreference;
  };
  readonly reading: {
    readonly pageTheme: PageTheme;
    /** 0.6 – 1.2, 1 = unchanged. */
    readonly brightness: number;
    /** 0 – 1, 0 = neutral, 1 = very warm. */
    readonly warmth: number;
    readonly defaultMode: ReadingMode;
    readonly layout: SpreadLayout;
    readonly pageTurnSound: boolean;
    readonly soundVolume: number;
    readonly wheelTurnsPages: boolean;
    readonly curlQuality: 'high' | 'balanced' | 'low';
  };
  readonly annotations: {
    readonly defaultColor: AnnotationColor;
    readonly authorName: string;
  };
  readonly study: {
    readonly dailyGoalMinutes: number;
    readonly pomodoro: {
      readonly focusMinutes: number;
      readonly shortBreakMinutes: number;
      readonly longBreakMinutes: number;
      readonly longBreakEvery: number;
      readonly autoStartNext: boolean;
    };
  };
  readonly dictionary: {
    readonly enabled: boolean;
  };
  readonly backup: {
    readonly reminderEnabled: boolean;
    readonly intervalDays: number;
    readonly lastBackupAt: number | null;
    readonly lastReminderAt: number | null;
  };
  readonly ai: {
    readonly enabled: boolean;
    readonly provider: 'anthropic';
    /** Stored only in this browser's IndexedDB; never included in backups. */
    readonly apiKey: string;
    readonly model: string;
  };
  readonly storage: {
    /** Whether navigator.storage.persist() has been asked for already. */
    readonly persistRequested: boolean;
    readonly persistStatus: PersistStatus;
    readonly checkedAt: number | null;
  };
}

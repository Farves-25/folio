import { Injectable } from '@angular/core';
import type { MotionPreference, PersistStatus, Settings, SettingsState, ThemeMode } from '../../models';
import { clamp } from '../../util/object';
import { Slice } from '../slice';

export const DEFAULT_SETTINGS: Settings = {
  appearance: { theme: 'system', motion: 'system' },
  reading: {
    pageTheme: 'normal',
    brightness: 1,
    warmth: 0,
    defaultMode: 'book',
    layout: 'auto',
    pageTurnSound: false,
    soundVolume: 0.5,
    wheelTurnsPages: true,
    curlQuality: 'high',
  },
  annotations: { defaultColor: 'yellow', authorName: '' },
  study: {
    dailyGoalMinutes: 30,
    pomodoro: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4, autoStartNext: false },
  },
  dictionary: { enabled: true },
  backup: { reminderEnabled: true, intervalDays: 7, lastBackupAt: null, lastReminderAt: null },
  ai: { enabled: false, provider: 'anthropic', apiKey: '', model: 'claude-opus-5-5' },
  storage: { persistRequested: false, persistStatus: 'unknown', checkedAt: null },
};

type Section = keyof Settings;

@Injectable({ providedIn: 'root' })
export class SettingsStore extends Slice<SettingsState, SettingsState> {
  constructor() {
    super({
      key: 'settings',
      version: 1,
      initial: () => DEFAULT_SETTINGS,
      toSnapshot: (s) => s,
      withSnapshot: (_s, p) => p,
      entities: [],
      migrations: {},
    });
  }

  readonly appearance = this.select((s) => s.appearance);
  readonly reading = this.select((s) => s.reading);
  readonly storage = this.select((s) => s.storage);
  readonly backup = this.select((s) => s.backup);
  readonly study = this.select((s) => s.study);
  readonly dictionary = this.select((s) => s.dictionary);
  readonly ai = this.select((s) => s.ai);

  setTheme(theme: ThemeMode): void {
    this.patch('appearance', 'setTheme', { theme });
  }

  setMotion(motion: MotionPreference): void {
    this.patch('appearance', 'setMotion', { motion });
  }

  updateReading(patch: Partial<Settings['reading']>): void {
    const p = { ...patch };
    if (p.brightness !== undefined) p.brightness = clamp(p.brightness, 0.6, 1.2);
    if (p.warmth !== undefined) p.warmth = clamp(p.warmth, 0, 1);
    if (p.soundVolume !== undefined) p.soundVolume = clamp(p.soundVolume, 0, 1);
    this.patch('reading', 'updateReading', p);
  }

  updateAnnotations(patch: Partial<Settings['annotations']>): void {
    this.patch('annotations', 'updateAnnotations', patch);
  }

  updateStudy(patch: Partial<Omit<Settings['study'], 'pomodoro'>>): void {
    this.update('updateStudy', (s) => ({ ...s, study: { ...s.study, ...patch } }));
  }

  updatePomodoro(patch: Partial<Settings['study']['pomodoro']>): void {
    this.update('updatePomodoro', (s) => ({ ...s, study: { ...s.study, pomodoro: { ...s.study.pomodoro, ...patch } } }));
  }

  updateDictionary(patch: Partial<Settings['dictionary']>): void {
    this.update('updateDictionary', (s) => ({ ...s, dictionary: { ...s.dictionary, ...patch } }));
  }

  updateAi(patch: Partial<Settings['ai']>): void {
    this.update('updateAi', (s) => ({ ...s, ai: { ...s.ai, ...patch } }));
  }

  updateBackup(patch: Partial<Settings['backup']>): void {
    this.patch('backup', 'updateBackup', patch);
  }

  setPersistStatus(persistStatus: PersistStatus, requested: boolean): void {
    this.patch('storage', 'setPersistStatus', {
      persistStatus,
      persistRequested: requested || this.state().storage.persistRequested,
      checkedAt: Date.now(),
    });
  }

  resetSection(section: Section): void {
    this.update('resetSection', (s) => ({ ...s, [section]: DEFAULT_SETTINGS[section] }));
  }

  private patch<K extends Section>(section: K, action: string, patch: Partial<Settings[K]>): void {
    this.update(action, (s) => {
      const current = s[section];
      const keys = Object.keys(patch) as (keyof Settings[K])[];
      if (!keys.some((k) => patch[k] !== current[k])) return s;
      return { ...s, [section]: { ...current, ...patch } };
    });
  }
}

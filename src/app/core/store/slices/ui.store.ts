import { Injectable } from '@angular/core';
import type { PanelState, ReaderSidebarTab, UiSnapshot, UiState } from '../../models';
import { clamp } from '../../util/object';
import { Slice } from '../slice';

export type PanelKey = keyof UiSnapshot['panels'];

export const PANEL_LIMITS: Record<PanelKey, { min: number; max: number }> = {
  appSidebar: { min: 200, max: 400 },
  readerSidebar: { min: 220, max: 480 },
  notesPanel: { min: 300, max: 760 },
};

export const DEFAULT_UI: UiState = {
  lastUrl: '/library',
  panels: {
    appSidebar: { open: true, width: 248 },
    readerSidebar: { open: false, width: 280, tab: 'thumbnails' },
    notesPanel: { open: false, width: 420 },
  },
  focusMode: false,
  recentCommands: [],
  firstLaunchAt: null,
};

/** Chrome around the content: panels, widths, last route, recent commands. */
@Injectable({ providedIn: 'root' })
export class UiStore extends Slice<UiState, UiSnapshot> {
  constructor() {
    super({
      key: 'ui',
      version: 1,
      initial: () => DEFAULT_UI,
      toSnapshot: (s) => s,
      withSnapshot: (_s, p) => p,
      entities: [],
      migrations: {},
    });
  }

  readonly panels = this.select((s) => s.panels);
  readonly lastUrl = this.select((s) => s.lastUrl);
  readonly focusMode = this.select((s) => s.focusMode);
  readonly recentCommands = this.select((s) => s.recentCommands);

  setLastUrl(url: string): void {
    this.update('setLastUrl', (s) => (s.lastUrl === url ? s : { ...s, lastUrl: url }));
  }

  setPanelOpen(panel: PanelKey, open: boolean): void {
    this.patchPanel(panel, 'setPanelOpen', { open });
  }

  togglePanel(panel: PanelKey): void {
    this.setPanelOpen(panel, !this.state().panels[panel].open);
  }

  setPanelWidth(panel: PanelKey, width: number): void {
    const { min, max } = PANEL_LIMITS[panel];
    this.patchPanel(panel, 'setPanelWidth', { width: Math.round(clamp(width, min, max)) });
  }

  setReaderSidebarTab(tab: ReaderSidebarTab): void {
    this.update('setReaderSidebarTab', (s) => {
      const p = s.panels.readerSidebar;
      if (p.tab === tab && p.open) return s;
      return { ...s, panels: { ...s.panels, readerSidebar: { ...p, tab, open: true } } };
    });
  }

  setFocusMode(focusMode: boolean): void {
    this.update('setFocusMode', (s) => (s.focusMode === focusMode ? s : { ...s, focusMode }));
  }

  recordCommand(id: string): void {
    this.update('recordCommand', (s) => ({
      ...s,
      recentCommands: [id, ...s.recentCommands.filter((c) => c !== id)].slice(0, 8),
    }));
  }

  markFirstLaunch(): boolean {
    if (this.state().firstLaunchAt !== null) return false;
    this.update('markFirstLaunch', (s) => ({ ...s, firstLaunchAt: Date.now() }));
    return true;
  }

  private patchPanel(panel: PanelKey, action: string, patch: Partial<PanelState>): void {
    this.update(action, (s) => {
      const current = s.panels[panel];
      const changed = (Object.keys(patch) as (keyof PanelState)[]).some((k) => patch[k] !== current[k]);
      if (!changed) return s;
      return { ...s, panels: { ...s.panels, [panel]: { ...current, ...patch } } };
    });
  }
}

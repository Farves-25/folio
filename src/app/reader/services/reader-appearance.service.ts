import { Injectable, computed, inject } from '@angular/core';
import { SettingsStore } from '../../core/store/slices/settings.store';
import { DARK_PAPER, colorMatrixValues, hexToRgb, isIdentity, pageColorTransform } from '../render/paper';

export const PAGE_FILTER_ID = 'fo-page-filter';

/**
 * Page theme, brightness and warmth, expressed once and consumed by both the
 * DOM pages (an SVG colour-matrix filter) and the WebGL curl (uniforms).
 */
@Injectable({ providedIn: 'root' })
export class ReaderAppearance {
  private readonly settings = inject(SettingsStore);

  readonly pageTheme = computed(() => this.settings.reading().pageTheme);
  readonly dark = computed(() => this.pageTheme() === 'dark');
  readonly transform = computed(() => {
    const r = this.settings.reading();
    return pageColorTransform(r.pageTheme, r.brightness, r.warmth);
  });
  readonly matrix = computed(() => colorMatrixValues(this.transform()));
  readonly filterCss = computed(() => (isIdentity(this.transform()) ? null : `url(#${PAGE_FILTER_ID})`));
  /** Blank-paper colour before the transform (pages render on white; dark pages on charcoal). */
  readonly paperRgb = computed(() => (this.dark() ? hexToRgb(DARK_PAPER) : ([1, 1, 1] as [number, number, number])));
}

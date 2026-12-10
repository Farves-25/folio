import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { StorageService } from '../../core/platform/storage.service';
import { formatBytes } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'fo-storage-meter',
  imports: [IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a routerLink="/settings" fragment="storage" class="block rounded-xl px-3 py-2.5 transition-colors hover:bg-surface" [attr.aria-label]="summary()">
      <div class="flex items-center justify-between text-[11px] text-ink-muted">
        <span class="inline-flex items-center gap-1.5">
          <fo-icon name="hard-drive" [size]="13" />
          {{ used() }}
        </span>
        @if (storage.persistStatus() === 'granted') {
          <span class="inline-flex items-center gap-1 text-success" title="Protected from automatic eviction">
            <fo-icon name="shield-check" [size]="13" /> Kept
          </span>
        } @else {
          <span class="text-ink-faint">of {{ quota() }}</span>
        }
      </div>
      <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div
          class="h-full rounded-full transition-[width] duration-500"
          [class]="storage.usageRatio() > 0.85 ? 'bg-danger' : 'bg-ink-faint'"
          [style.width.%]="Math.max(2, storage.usageRatio() * 100)"
        ></div>
      </div>
    </a>
  `,
})
export class StorageMeterComponent {
  protected readonly storage = inject(StorageService);
  protected readonly Math = Math;
  protected readonly used = computed(() => `${formatBytes(this.storage.estimate()?.usage ?? 0)} used`);
  protected readonly quota = computed(() => formatBytes(this.storage.estimate()?.quota ?? 0, 0));
  protected readonly summary = computed(
    () => `Storage: ${this.used()} of ${this.quota()}. ${this.storage.persistStatus() === 'granted' ? 'Protected from eviction.' : ''}`,
  );
}

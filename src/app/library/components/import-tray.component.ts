import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { formatBytes } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { type ImportJob, ImportService } from '../services/import.service';

/** Bottom-right progress card while files import. */
@Component({
  selector: 'fo-import-tray',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visible()) {
      <section
        class="rise-in fixed right-4 bottom-4 z-[60] w-[min(92vw,22rem)] overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-lg sm:right-6 sm:bottom-6"
        aria-labelledby="import-title"
      >
        <header class="flex items-center gap-3 px-4 pt-3.5 pb-3">
          <div class="min-w-0 flex-1">
            <h2 id="import-title" class="text-sm font-semibold text-ink">
              @if (imports.busy()) {
                Importing {{ overall().done + 1 }} of {{ overall().total }}
              } @else {
                Import finished
              }
            </h2>
            <div
              class="mt-2 h-1 overflow-hidden rounded-full bg-line"
              role="progressbar"
              aria-label="Overall import progress"
              aria-valuemin="0"
              aria-valuemax="100"
              [attr.aria-valuenow]="percent()"
            >
              <div class="h-full rounded-full bg-accent transition-[width] duration-300" [style.width.%]="percent()"></div>
            </div>
          </div>
          <button type="button" class="icon-btn h-8 w-8" [attr.aria-expanded]="expanded()" aria-label="Show files" (click)="expanded.set(!expanded())">
            <fo-icon [name]="expanded() ? 'chevron-down' : 'arrow-up'" [size]="16" />
          </button>
          @if (!imports.busy()) {
            <button type="button" class="icon-btn h-8 w-8" aria-label="Close" (click)="close()">
              <fo-icon name="x" [size]="16" />
            </button>
          }
        </header>
        @if (expanded()) {
          <ul class="max-h-64 overflow-y-auto border-t border-line px-2 py-2" role="list" aria-live="polite">
            @for (job of imports.jobs(); track job.id) {
              <li class="flex items-center gap-3 rounded-lg px-2 py-2">
                <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md" [class]="iconTone(job)">
                  <fo-icon [name]="icon(job)" [size]="14" />
                </span>
                <div class="min-w-0 flex-1">
                  <div class="truncate text-[13px] text-ink" [title]="job.name">{{ job.name }}</div>
                  <div class="truncate text-[11px]" [class]="job.status === 'error' ? 'text-danger' : 'text-ink-faint'">
                    {{ job.message }} · {{ size(job.size) }}
                  </div>
                  @if (job.status !== 'done' && job.status !== 'error' && job.status !== 'duplicate') {
                    <div class="mt-1 h-0.5 overflow-hidden rounded-full bg-line">
                      <div class="h-full bg-accent transition-[width] duration-200" [style.width.%]="job.progress * 100"></div>
                    </div>
                  }
                </div>
                @if (job.bookId && (job.status === 'done' || job.status === 'duplicate')) {
                  <button type="button" class="btn-ghost h-7 px-2 text-xs" (click)="open(job.bookId)">Open</button>
                }
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
})
export class ImportTrayComponent {
  protected readonly imports = inject(ImportService);
  private readonly router = inject(Router);
  protected readonly expanded = signal(true);
  private readonly dismissed = signal(false);
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly overall = this.imports.overall;
  protected readonly percent = computed(() => Math.round(this.overall().progress * 100));
  protected readonly visible = computed(() => this.imports.jobs().length > 0 && !this.dismissed());

  constructor() {
    effect(() => {
      const busy = this.imports.busy();
      if (this.hideTimer) clearTimeout(this.hideTimer);
      if (busy) {
        this.dismissed.set(false);
        return;
      }
      const failed = this.imports.jobs().some((j) => j.status === 'error');
      // Successful batches tidy themselves away; failures stay until read.
      if (!failed) this.hideTimer = setTimeout(() => this.close(), 5000);
    });
  }

  protected close(): void {
    this.dismissed.set(true);
    this.imports.clearFinished();
  }

  protected open(bookId: string): void {
    void this.router.navigate(['/read', bookId]);
  }

  protected size(bytes: number): string {
    return formatBytes(bytes);
  }

  protected icon(job: ImportJob): 'check' | 'alert' | 'copy' | 'file' {
    switch (job.status) {
      case 'done':
        return 'check';
      case 'error':
        return 'alert';
      case 'duplicate':
        return 'copy';
      default:
        return 'file';
    }
  }

  protected iconTone(job: ImportJob): string {
    switch (job.status) {
      case 'done':
        return 'bg-accent-soft text-accent';
      case 'error':
        return 'bg-danger-soft text-danger';
      default:
        return 'bg-surface-sunken text-ink-muted';
    }
  }
}

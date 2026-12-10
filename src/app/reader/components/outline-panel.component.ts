import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IconComponent } from '../../shared/ui/icon.component';
import { ReaderController } from '../reader-controller';
import { type OutlineNode, ReaderSession } from '../reader-session';

interface Row {
  readonly node: OutlineNode;
  readonly hasChildren: boolean;
  readonly expanded: boolean;
}

/** Table of contents from the PDF's bookmarks, as an accessible tree. */
@Component({
  selector: 'fo-outline-panel',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full overflow-y-auto px-2 py-2' },
  template: `
    @if (session.outline() === null) {
      <div class="flex flex-col gap-2 p-2" aria-hidden="true">
        @for (i of [1, 2, 3, 4, 5, 6]; track i) {
          <div class="skeleton h-4 rounded" [style.width.%]="90 - i * 7"></div>
        }
      </div>
    } @else if (rows().length === 0) {
      <div class="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <fo-icon name="list-tree" [size]="28" class="text-ink-faint" />
        <p class="text-sm font-medium text-ink">No table of contents</p>
        <p class="text-xs leading-relaxed text-ink-muted">This PDF has no bookmarks. Add your own from the toolbar or with <kbd class="kbd">B</kbd>.</p>
      </div>
    } @else {
      <ul role="tree" aria-label="Contents" class="flex flex-col">
        @for (row of rows(); track row.node.id) {
          <li role="treeitem" [attr.aria-level]="row.node.depth + 1" [attr.aria-expanded]="row.hasChildren ? row.expanded : null" class="flex items-stretch">
            <span [style.width.px]="row.node.depth * 14" class="shrink-0"></span>
            @if (row.hasChildren) {
              <button type="button" class="icon-btn h-8 w-6 shrink-0" [attr.aria-label]="(row.expanded ? 'Collapse ' : 'Expand ') + row.node.title" (click)="toggle(row.node.id)">
                <fo-icon [name]="row.expanded ? 'chevron-down' : 'chevron-right'" [size]="14" />
              </button>
            } @else {
              <span class="w-6 shrink-0"></span>
            }
            <button
              type="button"
              class="flex min-h-8 flex-1 items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-[13px] leading-snug hover:bg-surface-sunken"
              [class.font-semibold]="row.node.bold || row.node.depth === 0"
              [class.italic]="row.node.italic"
              [class.text-accent]="current()?.id === row.node.id"
              [class.bg-accent-soft]="current()?.id === row.node.id"
              [attr.aria-current]="current()?.id === row.node.id ? 'location' : null"
              [disabled]="row.node.page === null && !row.node.url"
              (click)="open(row.node)"
            >
              <span class="flex-1">{{ row.node.title }}</span>
              @if (row.node.page !== null) {
                <span class="text-[11px] font-normal text-ink-faint tabular-nums">{{ row.node.page }}</span>
              }
            </button>
          </li>
        }
      </ul>
    }
  `,
})
export class OutlinePanelComponent {
  protected readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());
  private readonly expandedDeep = signal<ReadonlySet<string>>(new Set());
  protected readonly current = this.ctrl.chapter;

  protected readonly rows = computed(() => {
    const rows: Row[] = [];
    const collapsed = this.collapsed();
    const expanded = this.expandedDeep();
    const walk = (nodes: readonly OutlineNode[]): void => {
      for (const node of nodes) {
        const hasChildren = node.children.length > 0;
        // Top two levels start open; deeper levels start closed.
        const open = hasChildren && (node.depth < 1 ? !collapsed.has(node.id) : expanded.has(node.id));
        rows.push({ node, hasChildren, expanded: open });
        if (open) walk(node.children);
      }
    };
    walk(this.session.outline() ?? []);
    return rows;
  });

  protected toggle(id: string): void {
    const row = this.rows().find((r) => r.node.id === id);
    if (!row) return;
    const flip = (set: ReadonlySet<string>): Set<string> => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    };
    if (row.node.depth < 1) this.collapsed.update(flip);
    else this.expandedDeep.update(flip);
  }

  protected open(node: OutlineNode): void {
    if (node.page !== null) this.ctrl.goTo(node.page, { push: true });
    else if (node.url) window.open(node.url, '_blank', 'noopener,noreferrer');
  }
}

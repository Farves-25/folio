import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import type { Id, NoteEditorMode } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { toggleTask } from '../markdown';
import { NotesService } from '../notes.service';
import { MarkdownViewComponent } from './markdown-view.component';

type EditorMode = NoteEditorMode;

interface ToolButton {
  readonly icon: IconName;
  readonly label: string;
  readonly keys?: string;
  readonly run: () => void;
}

const LIST_ITEM = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/;

/**
 * Markdown editor for one note: formatting toolbar, write / split / preview,
 * list continuation, image paste and drop, quotes dropped from highlights.
 * Every keystroke is kept as a persisted draft with the cursor and scroll position.
 */
@Component({
  selector: 'fo-note-editor',
  imports: [IconComponent, MarkdownViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'note-editor flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-line px-2 py-1.5" role="toolbar" aria-label="Formatting">
      @if (mode() !== 'preview') {
        @for (b of tools; track b.label) {
          <button type="button" class="icon-btn h-8 w-8 shrink-0" [attr.aria-label]="b.label" [title]="b.label + (b.keys ? ' (' + b.keys + ')' : '')" (pointerdown)="$event.preventDefault()" (click)="b.run()">
            <fo-icon [name]="b.icon" [size]="16" />
          </button>
        }
      }
      <span class="flex-1"></span>
      <div class="segmented shrink-0" role="radiogroup" aria-label="Editor view">
        @for (m of modes; track m.value) {
          <button type="button" role="radio" [attr.aria-checked]="mode() === m.value" [title]="m.label" (click)="setMode(m.value)">
            <fo-icon [name]="m.icon" [size]="15" />
            <span class="sr-only">{{ m.label }}</span>
          </button>
        }
      </div>
    </div>

    <div class="note-body min-h-0 flex-1" [class.note-split]="mode() === 'split'">
      @if (mode() !== 'preview') {
        <textarea
          #ta
          class="note-textarea"
          aria-label="Note (Markdown)"
          placeholder="Write in Markdown. Drag highlights here to quote them; $x^2$ for math."
          spellcheck="true"
          (input)="onInput()"
          (keydown)="onKeydown($event)"
          (select)="saveCursor()"
          (keyup)="onKeyup($event)"
          (pointerup)="saveCursor()"
          (scroll)="onScroll()"
          (blur)="notes.commit(noteId())"
          (paste)="onPaste($event)"
          (drop)="onDrop($event)"
          (dragover)="onDragOver($event)"
        ></textarea>
      }
      @if (mode() !== 'write') {
        <div class="note-preview min-h-0 overflow-y-auto" [class.border-l]="mode() === 'split'" tabindex="0" aria-label="Preview">
          <fo-markdown-view [source]="text()" (taskToggled)="toggleTask($event)" />
        </div>
      }
    </div>
  `,
})
export class NoteEditorComponent {
  protected readonly notes = inject(NotesService);
  private readonly doc = inject(DOCUMENT);

  readonly noteId = input.required<Id>();
  /** Focus the text area when a note opens. */
  readonly autofocus = input(false);

  private readonly ta = viewChild<ElementRef<HTMLTextAreaElement>>('ta');
  private readonly store = inject(AppStore);
  protected readonly mode = this.store.notes.editorMode;
  /** What the preview shows: the live draft text. */
  protected readonly text = computed(() => this.notes.content(this.noteId()));

  protected readonly modes: readonly { value: EditorMode; label: string; icon: IconName }[] = [
    { value: 'write', label: 'Write', icon: 'pencil' },
    { value: 'split', label: 'Write and preview', icon: 'columns' },
    { value: 'preview', label: 'Preview', icon: 'eye' },
  ];

  protected readonly tools: readonly ToolButton[] = [
    { icon: 'heading', label: 'Heading', run: () => this.cycleHeading() },
    { icon: 'bold', label: 'Bold', keys: 'Ctrl+B', run: () => this.wrap('**', '**', 'bold text') },
    { icon: 'italic', label: 'Italic', keys: 'Ctrl+I', run: () => this.wrap('_', '_', 'italic text') },
    { icon: 'strikethrough', label: 'Strikethrough', run: () => this.wrap('~~', '~~', 'text') },
    { icon: 'list', label: 'Bulleted list', run: () => this.prefixLines('- ') },
    { icon: 'list-ordered', label: 'Numbered list', run: () => this.prefixLines('1. ') },
    { icon: 'list-checks', label: 'Checklist', run: () => this.prefixLines('- [ ] ') },
    { icon: 'quote', label: 'Quote', run: () => this.prefixLines('> ') },
    { icon: 'code', label: 'Code', keys: 'Ctrl+E', run: () => this.code() },
    { icon: 'sigma', label: 'Math (KaTeX)', keys: 'Ctrl+M', run: () => this.math() },
    { icon: 'link', label: 'Link', run: () => this.wrap('[', '](https://)', 'link text') },
    { icon: 'image', label: 'Insert image', run: () => this.pickImage() },
  ];

  private loadedId: Id | null = null;
  private scrollTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Load the note's text and restore cursor + scroll when the note (or the text area) changes.
    effect(() => {
      const id = this.noteId();
      const ta = this.ta()?.nativeElement;
      untracked(() => {
        if (this.loadedId && this.loadedId !== id) this.notes.commit(this.loadedId);
        this.loadedId = id;
        if (!ta) return;
        this.load(ta, id);
      });
    });

    // Text changed elsewhere (another tab, a quote appended, a task ticked in the preview).
    effect(() => {
      const value = this.text();
      const ta = this.ta()?.nativeElement;
      if (!ta || ta.value === value || this.doc.activeElement === ta) return;
      const { selectionStart, selectionEnd, scrollTop } = ta;
      ta.value = value;
      ta.setSelectionRange(Math.min(selectionStart, value.length), Math.min(selectionEnd, value.length));
      ta.scrollTop = scrollTop;
    });

    // Quotes and other inserts sent to this note.
    effect(() => {
      const req = this.notes.insert();
      if (!req || req.noteId !== this.noteId()) return;
      untracked(() => {
        this.insertBlock(req.text);
        this.notes.consumed(req.seq);
      });
    });

    afterNextRender(() => {
      if (this.autofocus()) this.ta()?.nativeElement.focus({ preventScroll: true });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.scrollTimer);
      if (this.loadedId) this.notes.commit(this.loadedId);
    });
  }

  private load(ta: HTMLTextAreaElement, id: Id): void {
    const value = this.notes.content(id);
    ta.value = value;
    const draft = this.store.notes.drafts()[id];
    const start = Math.min(draft?.selectionStart ?? value.length, value.length);
    const end = Math.min(draft?.selectionEnd ?? start, value.length);
    ta.setSelectionRange(start, end);
    const top = draft?.scrollTop ?? 0;
    requestAnimationFrame(() => (ta.scrollTop = top));
  }

  protected setMode(mode: EditorMode): void {
    this.store.notes.setEditorMode(mode);
  }

  // ── input ─────────────────────────────────────────────────────────────────

  protected onInput(): void {
    const ta = this.ta()?.nativeElement;
    if (ta) this.notes.edit(this.noteId(), ta.value, ta.selectionStart, ta.selectionEnd, ta.scrollTop);
  }

  protected saveCursor(): void {
    const ta = this.ta()?.nativeElement;
    if (ta) this.notes.saveCursor(this.noteId(), ta.selectionStart, ta.selectionEnd, ta.scrollTop);
  }

  protected onKeyup(e: KeyboardEvent): void {
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) this.saveCursor();
  }

  protected onScroll(): void {
    clearTimeout(this.scrollTimer);
    this.scrollTimer = setTimeout(() => this.saveCursor(), 250);
  }

  protected onKeydown(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      const action = k === 'b' ? () => this.wrap('**', '**', 'bold text') : k === 'i' ? () => this.wrap('_', '_', 'italic text') : k === 'e' ? () => this.code() : k === 'm' ? () => this.math() : null;
      if (action && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        action();
        return;
      }
    }
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey && !e.isComposing) this.continueList(e);
    else if (e.key === 'Tab' && !mod && !e.altKey) this.indentList(e);
    // Keep reader shortcuts (arrows, letters) out of the editor.
    if (!mod) e.stopPropagation();
  }

  // ── editing primitives (execCommand keeps the native undo stack) ─────────

  private replace(start: number, end: number, text: string, selStart?: number, selEnd?: number): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    if (!this.doc.execCommand('insertText', false, text)) {
      ta.setRangeText(text, start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (selStart !== undefined) ta.setSelectionRange(selStart, selEnd ?? selStart);
    this.onInput();
  }

  private wrap(before: string, after: string, placeholder: string): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) return;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const inner = value.slice(s, e);
    // Already wrapped: unwrap.
    if (value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
      this.replace(s - before.length, e + after.length, inner, s - before.length, e - before.length);
      return;
    }
    const body = inner || placeholder;
    this.replace(s, e, before + body + after, s + before.length, s + before.length + body.length);
  }

  private lineRange(): { start: number; end: number; lines: string[] } {
    const ta = this.ta()?.nativeElement;
    const value = ta?.value ?? '';
    const s = ta?.selectionStart ?? 0;
    const e = ta?.selectionEnd ?? 0;
    const start = value.lastIndexOf('\n', s - 1) + 1;
    let end = value.indexOf('\n', e > s && value[e - 1] === '\n' ? e - 1 : e);
    if (end < 0) end = value.length;
    return { start, end, lines: value.slice(start, end).split('\n') };
  }

  private prefixLines(prefix: string): void {
    const { start, end, lines } = this.lineRange();
    const strip = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/;
    const has = lines.every((l) => !l.trim() || l.trimStart().startsWith(prefix.trim().replace(/^1\./, '')) || (prefix === '1. ' && /^\s*\d+[.)]\s/.test(l)));
    let n = 0;
    const next = lines.map((l) => {
      if (!l.trim() && lines.length > 1) return l;
      const bare = l.replace(strip, '$1');
      if (has) return bare;
      n++;
      const p = prefix === '1. ' ? `${n}. ` : prefix;
      const indent = /^\s*/.exec(bare)?.[0] ?? '';
      return indent + p + bare.slice(indent.length);
    });
    const text = next.join('\n');
    this.replace(start, end, text, start + text.length);
  }

  private cycleHeading(): void {
    const { start, end, lines } = this.lineRange();
    const line = lines[0] ?? '';
    const m = /^(#{1,6})\s+/.exec(line);
    const level = m ? (m[1]?.length ?? 0) : 0;
    const bare = line.replace(/^#{1,6}\s+/, '');
    const nextLevel = level >= 3 ? 0 : level + 1;
    const text = (nextLevel ? '#'.repeat(nextLevel) + ' ' : '') + bare;
    this.replace(start, start + line.length > end ? end : start + line.length, text, start + text.length);
  }

  private code(): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) return;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel.includes('\n')) this.block('```\n', '\n```', sel);
    else this.wrap('`', '`', 'code');
  }

  private math(): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) return;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel.includes('\n')) this.block('$$\n', '\n$$', sel);
    else this.wrap('$', '$', 'x^2');
  }

  private block(open: string, close: string, body: string): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) return;
    const s = ta.selectionStart;
    const lead = s > 0 && ta.value[s - 1] !== '\n' ? '\n' : '';
    this.replace(s, ta.selectionEnd, lead + open + body + close + '\n', s + lead.length + open.length, s + lead.length + open.length + body.length);
  }

  /** Inserts a block (quote, image, AI text) on its own lines at the cursor. */
  insertBlock(text: string): void {
    const ta = this.ta()?.nativeElement;
    if (!ta) {
      const current = this.notes.content(this.noteId());
      this.notes.setContent(this.noteId(), current + (current && !current.endsWith('\n\n') ? '\n\n' : '') + text);
      return;
    }
    const pos = this.doc.activeElement === ta || ta.selectionStart > 0 ? ta.selectionEnd : ta.value.length;
    const before = ta.value.slice(0, pos);
    const after = ta.value.slice(pos);
    const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const body = text.endsWith('\n') ? text : text + '\n';
    const tail = after && !after.startsWith('\n') ? '\n' : '';
    const insert = lead + body + tail;
    this.replace(pos, pos, insert, pos + insert.length);
    ta.blur();
    ta.focus({ preventScroll: false });
  }

  private continueList(e: KeyboardEvent): void {
    const ta = this.ta()?.nativeElement;
    if (!ta || ta.selectionStart !== ta.selectionEnd) return;
    const pos = ta.selectionStart;
    const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
    const line = ta.value.slice(lineStart, pos);
    const m = LIST_ITEM.exec(line);
    if (!m) return;
    e.preventDefault();
    if (line.slice(m[0].length).trim() === '' && ta.value.slice(pos, ta.value.indexOf('\n', pos) < 0 ? undefined : ta.value.indexOf('\n', pos)).trim() === '') {
      // Empty item: end the list.
      this.replace(lineStart, pos, '', lineStart);
      return;
    }
    const indent = m[1] ?? '';
    const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : (m[2] ?? '-');
    const task = m[6] ? '[ ] ' : '';
    const insert = `\n${indent}${marker}${m[5] ?? ' '}${task}`;
    this.replace(pos, pos, insert, pos + insert.length);
  }

  private indentList(e: KeyboardEvent): void {
    const { start, end, lines } = this.lineRange();
    if (!lines.every((l) => LIST_ITEM.test(l))) return;
    e.preventDefault();
    const next = lines.map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l)).join('\n');
    this.replace(start, end, next, start + next.length);
  }

  protected toggleTask(index: number): void {
    const id = this.noteId();
    this.notes.setContent(id, toggleTask(this.notes.content(id), index));
  }

  // ── images and drops ──────────────────────────────────────────────────────

  protected onPaste(e: ClipboardEvent): void {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    void this.addImages(files);
  }

  protected onDragOver(e: DragEvent): void {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  }

  protected onDrop(e: DragEvent): void {
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      void this.addImages(files);
    }
    // Highlights carry their quote as text/plain: the browser inserts it at the drop point.
  }

  private pickImage(): void {
    const input = this.doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => void this.addImages(Array.from(input.files ?? []));
    input.click();
  }

  private async addImages(files: readonly File[]): Promise<void> {
    const parts: string[] = [];
    for (const f of files) {
      const id = await this.notes.addImage(this.noteId(), f);
      parts.push(`![${f.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '') || 'image'}](folio-asset://${id})`);
    }
    if (parts.length) this.insertBlock(parts.join('\n\n'));
  }
}


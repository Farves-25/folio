import { Injectable, computed, inject, signal } from '@angular/core';
import { DbService } from '../core/db/db.service';
import type { Annotation, Id, Note } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { newId } from '../core/util/id';
import { ToastService } from '../shared/services/toast.service';
import { annotationText } from '../annotations/annotation.service';
import { deriveTitle, plainText, quoteBlock } from './markdown';

/** A notebook: one per book, plus the global one. */
export type NotebookKey = Id | 'global';

export const GLOBAL: NotebookKey = 'global';

export function notebookOf(note: Note): NotebookKey {
  return note.bookId ?? GLOBAL;
}

export interface NoteHit {
  readonly note: Note;
  readonly snippet: string;
}

/** Text to put into the open editor (a quote, AI output…). */
export interface InsertRequest {
  readonly seq: number;
  readonly noteId: Id;
  readonly text: string;
}

const COMMIT_DELAY = 700;

/**
 * Notes: create, edit (through persisted drafts), pin, tag, delete with undo,
 * search across the library, images and quotes from highlights.
 */
@Injectable({ providedIn: 'root' })
export class NotesService {
  private readonly store = inject(AppStore);
  private readonly db = inject(DbService);
  private readonly toast = inject(ToastService);

  private readonly timers = new Map<Id, ReturnType<typeof setTimeout>>();
  private readonly urls = new Map<Id, Promise<string | null>>();
  private seq = 0;

  readonly insert = signal<InsertRequest | null>(null);

  readonly all = computed(() => Object.values(this.store.notes.notes()));

  /** Notes per notebook, pinned first, then newest first. */
  readonly byNotebook = computed(() => {
    const map = new Map<NotebookKey, Note[]>();
    for (const n of this.all()) {
      const k = notebookOf(n);
      const list = map.get(k);
      if (list) list.push(n);
      else map.set(k, [n]);
    }
    for (const list of map.values()) list.sort(compareNotes);
    return map;
  });

  notes(notebook: NotebookKey): readonly Note[] {
    return this.byNotebook().get(notebook) ?? [];
  }

  get(id: Id | null | undefined): Note | undefined {
    return id ? this.store.notes.notes()[id] : undefined;
  }

  activeId(notebook: NotebookKey): Id | null {
    const id = this.store.notes.activeNote()[notebook] ?? null;
    return id && this.get(id) ? id : null;
  }

  open(notebook: NotebookKey, id: Id | null): void {
    this.store.notes.setActive(notebook, id);
  }

  /** The editor's text: the draft if there is one, else the saved note. */
  content(id: Id): string {
    return this.store.notes.drafts()[id]?.content ?? this.get(id)?.content ?? '';
  }

  create(notebook: NotebookKey, content = ''): Note {
    const now = Date.now();
    const siblings = this.notes(notebook);
    const note: Note = {
      id: newId(),
      bookId: notebook === GLOBAL ? null : notebook,
      title: deriveTitle(content),
      content,
      tags: [],
      pinned: false,
      order: siblings.reduce((m, n) => Math.min(m, n.order), 0) - 1,
      createdAt: now,
      updatedAt: now,
    };
    this.store.notes.putNote(note);
    this.store.notes.setActive(notebook, note.id);
    return note;
  }

  /** Records editor state now; saves the text into the note shortly after typing stops. */
  edit(id: Id, content: string, selectionStart: number, selectionEnd: number, scrollTop: number): void {
    this.store.notes.putDraft({ noteId: id, content, selectionStart, selectionEnd, scrollTop, updatedAt: Date.now() });
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => this.commit(id), COMMIT_DELAY),
    );
  }

  /** Remembers the cursor and scroll position without changing the text. */
  saveCursor(id: Id, selectionStart: number, selectionEnd: number, scrollTop: number): void {
    const d = this.store.notes.drafts()[id];
    const content = d?.content ?? this.get(id)?.content ?? '';
    if (d && d.selectionStart === selectionStart && d.selectionEnd === selectionEnd && Math.abs(d.scrollTop - scrollTop) < 2) return;
    this.store.notes.putDraft({ noteId: id, content, selectionStart, selectionEnd, scrollTop, updatedAt: d?.updatedAt ?? Date.now() });
  }

  /** Writes the draft text into the note (also called on blur and when switching notes). */
  commit(id: Id): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const note = this.get(id);
    const draft = this.store.notes.drafts()[id];
    if (!note || !draft || draft.content === note.content) return;
    this.store.notes.putNote({ ...note, content: draft.content, title: deriveTitle(draft.content), updatedAt: Date.now() });
  }

  /** Replaces the whole text (task toggles in the preview). */
  setContent(id: Id, content: string): void {
    const d = this.store.notes.drafts()[id];
    this.edit(id, content, d?.selectionStart ?? content.length, d?.selectionEnd ?? content.length, d?.scrollTop ?? 0);
    this.commit(id);
  }

  togglePin(id: Id): void {
    const n = this.get(id);
    if (n) this.store.notes.putNote({ ...n, pinned: !n.pinned, updatedAt: Date.now() });
  }

  setTags(id: Id, tags: readonly string[]): void {
    const n = this.get(id);
    if (n) this.store.notes.putNote({ ...n, tags: [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))], updatedAt: Date.now() });
  }

  remove(id: Id): void {
    this.commit(id);
    const note = this.get(id);
    if (!note) return;
    const draft = this.store.notes.drafts()[id];
    this.store.notes.removeNote(id);
    this.toast.show(`Deleted “${note.title || 'Untitled note'}”`, {
      action: {
        label: 'Undo',
        run: () => {
          this.store.notes.putNotes([note]);
          if (draft) this.store.notes.putDraft(draft);
          this.store.notes.setActive(notebookOf(note), note.id);
        },
      },
      onExpire: () => void this.db.db.noteAssets.where('noteId').equals(id).delete(),
    });
  }

  /** Search titles, text and tags of every note in the library. */
  search(query: string, notebook?: NotebookKey): NoteHit[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const pool = notebook === undefined ? [...this.all()].sort(compareNotes) : this.notes(notebook);
    if (!terms.length) return pool.map((note) => ({ note, snippet: plainText(this.content(note.id)).slice(0, 140) }));
    const hits: NoteHit[] = [];
    for (const note of pool) {
      const text = plainText(this.content(note.id));
      const hay = `${note.title}\n${text}\n${note.tags.join(' ')}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) continue;
      const at = text.toLowerCase().indexOf(terms[0] ?? '');
      const start = Math.max(0, at - 40);
      hits.push({ note, snippet: (start > 0 ? '…' : '') + text.slice(start, start + 140) });
    }
    return hits;
  }

  // ── quotes ────────────────────────────────────────────────────────────────

  /** Markdown for a highlight, linked back to its page. */
  quoteFor(a: Annotation): string {
    const text = annotationText(a) || `${a.type === 'area' ? 'Area' : 'Mark'} on page ${a.page}`;
    return quoteBlock(text, { bookId: a.bookId, page: a.page, annotationId: a.id }, a.comment);
  }

  /** Quotes an annotation into the open note of its book (creating one if needed). */
  quote(a: Annotation): Id {
    const notebook: NotebookKey = a.bookId;
    const id = this.activeId(notebook) ?? this.create(notebook).id;
    this.send(id, this.quoteFor(a));
    return id;
  }

  /** Asks the open editor for `noteId` to insert `text` at its cursor (or appends it if no editor is open). */
  send(noteId: Id, text: string): void {
    this.insert.set({ seq: ++this.seq, noteId, text });
    const seq = this.seq;
    // No editor picked it up (e.g. the panel is closed): append to the note.
    setTimeout(() => {
      if (this.insert()?.seq !== seq) return;
      this.insert.set(null);
      const current = this.content(noteId);
      const sep = current && !current.endsWith('\n\n') ? (current.endsWith('\n') ? '\n' : '\n\n') : '';
      this.setContent(noteId, current + sep + text);
    }, 400);
  }

  /** Called by an editor once it has inserted the text. */
  consumed(seq: number): void {
    if (this.insert()?.seq === seq) this.insert.set(null);
  }

  // ── images ────────────────────────────────────────────────────────────────

  async addImage(noteId: Id, blob: Blob): Promise<Id> {
    const id = newId();
    await this.db.db.noteAssets.put({ id, noteId, blob, mime: blob.type || 'image/png', createdAt: Date.now() });
    return id;
  }

  assetUrl(id: Id): Promise<string | null> {
    let p = this.urls.get(id);
    if (!p) {
      p = this.db.db.noteAssets.get(id).then((a) => (a ? URL.createObjectURL(a.blob) : null));
      this.urls.set(id, p);
    }
    return p;
  }
}

function compareNotes(a: Note, b: Note): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return b.updatedAt - a.updatedAt || a.order - b.order;
}

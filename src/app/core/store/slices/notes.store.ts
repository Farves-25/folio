import { Injectable } from '@angular/core';
import type { Id, Note, NoteDraft, NoteEditorMode, NotesSnapshot, NotesState } from '../../models';
import { omitKey } from '../../util/object';
import { Slice, entityBinding } from '../slice';

/**
 * Notebooks (one per book plus a global one) and unsaved editor drafts.
 * Notes are written through NotesService; drafts hold the editor's latest text, cursor and scroll.
 */
@Injectable({ providedIn: 'root' })
export class NotesStore extends Slice<NotesState, NotesSnapshot> {
  constructor() {
    super({
      key: 'notes',
      version: 2,
      initial: () => ({ activeNote: {}, searchQuery: '', editorMode: 'write', notes: {}, drafts: {} }),
      toSnapshot: (s) => ({ activeNote: s.activeNote, searchQuery: s.searchQuery, editorMode: s.editorMode }),
      withSnapshot: (s, p) => ({ ...s, activeNote: p.activeNote, searchQuery: p.searchQuery, editorMode: p.editorMode }),
      entities: [
        entityBinding<NotesState, 'notes'>('notes', (s) => s.notes, (s, notes) => ({ ...s, notes })),
        entityBinding<NotesState, 'drafts'>('drafts', (s) => s.drafts, (s, drafts) => ({ ...s, drafts })),
      ],
      migrations: {
        // v2 adds the editor view mode.
        2: (data) => ({ editorMode: 'write', ...(typeof data === 'object' && data !== null ? data : {}) }),
      },
    });
  }

  readonly notes = this.select((s) => s.notes);
  readonly drafts = this.select((s) => s.drafts);
  readonly activeNote = this.select((s) => s.activeNote);
  readonly searchQuery = this.select((s) => s.searchQuery);
  readonly editorMode = this.select((s) => s.editorMode);

  setEditorMode(editorMode: NoteEditorMode): void {
    this.update('setEditorMode', (s) => (s.editorMode === editorMode ? s : { ...s, editorMode }));
  }

  putNote(note: Note): void {
    this.update('putNote', (s) => (s.notes[note.id] === note ? s : { ...s, notes: { ...s.notes, [note.id]: note } }));
  }

  /** Restores notes (undo of a delete). */
  putNotes(notes: readonly Note[]): void {
    if (!notes.length) return;
    this.update('putNotes', (s) => {
      const map = { ...s.notes };
      for (const n of notes) map[n.id] = n;
      return { ...s, notes: map };
    });
  }

  removeNote(id: Id): void {
    this.update('removeNote', (s) => {
      if (!s.notes[id]) return s;
      let activeNote = s.activeNote;
      for (const [k, v] of Object.entries(s.activeNote)) if (v === id) activeNote = omitKey(activeNote, k);
      return { ...s, notes: omitKey(s.notes, id), drafts: omitKey(s.drafts, id), activeNote };
    });
  }

  /** `notebook` is a book id or 'global'. */
  setActive(notebook: string, noteId: Id | null): void {
    this.update('setActiveNote', (s) => {
      if ((s.activeNote[notebook] ?? null) === noteId) return s;
      return { ...s, activeNote: noteId ? { ...s.activeNote, [notebook]: noteId } : omitKey(s.activeNote, notebook) };
    });
  }

  putDraft(draft: NoteDraft): void {
    this.update('putDraft', (s) => ({ ...s, drafts: { ...s.drafts, [draft.noteId]: { ...draft, id: draft.noteId } } }));
  }

  setSearch(searchQuery: string): void {
    this.update('setNotesSearch', (s) => (s.searchQuery === searchQuery ? s : { ...s, searchQuery }));
  }

  removeBooks(bookIds: readonly Id[]): void {
    const doomed = new Set<Id | null>(bookIds);
    this.update('removeBooks', (s) => {
      let notes = s.notes;
      let drafts = s.drafts;
      for (const n of Object.values(s.notes)) {
        if (doomed.has(n.bookId)) {
          notes = omitKey(notes, n.id);
          drafts = omitKey(drafts, n.id);
        }
      }
      let activeNote = s.activeNote;
      for (const id of bookIds) activeNote = omitKey(activeNote, id);
      return notes === s.notes && activeNote === s.activeNote ? s : { ...s, notes, drafts, activeNote };
    });
  }
}

import { Injectable, computed, inject, signal } from '@angular/core';
import { DbService } from '../core/db/db.service';
import type { DictionaryCacheEntry, Id, VocabularyEntry } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { newId } from '../core/util/id';
import { ToastService } from '../shared/services/toast.service';

const API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
/** Words the API didn't know are asked again after a week. */
const MISS_TTL = 7 * 86_400_000;

export interface Lookup {
  readonly word: string;
  readonly x: number;
  readonly y: number;
  readonly bookId: Id | null;
  readonly page: number | null;
  readonly context: string;
  readonly status: 'loading' | 'done' | 'offline';
  readonly entry: DictionaryCacheEntry | null;
}

/** "Running," → "running". Returns '' for anything that isn't a word or short phrase. */
export function normalizeWord(text: string): string {
  const w = text
    .trim()
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .toLowerCase();
  if (!w || w.length > 40 || w.split(/\s+/).length > 3) return '';
  return /^[\p{L}][\p{L}'’\- ]*$/u.test(w) ? w.replace(/’/g, "'") : '';
}

interface ApiEntry {
  readonly phonetic?: string;
  readonly phonetics?: readonly { readonly text?: string }[];
  readonly meanings?: readonly { readonly partOfSpeech?: string; readonly definitions?: readonly { readonly definition?: string }[] }[];
}

/** Maps the Free Dictionary API response to the cached shape. */
export function parseApi(word: string, data: unknown, now: number): DictionaryCacheEntry {
  const entries: readonly ApiEntry[] = Array.isArray(data) ? (data as ApiEntry[]) : [];
  const byPos = new Map<string, string[]>();
  let phonetic = '';
  for (const e of entries) {
    phonetic ||= e.phonetic || e.phonetics?.find((p) => p.text)?.text || '';
    for (const m of e.meanings ?? []) {
      const pos = m.partOfSpeech ?? '';
      const list = byPos.get(pos) ?? [];
      for (const d of m.definitions ?? []) if (d.definition && list.length < 3) list.push(d.definition);
      byPos.set(pos, list);
    }
  }
  const meanings = [...byPos.entries()].filter(([, defs]) => defs.length).map(([partOfSpeech, definitions]) => ({ partOfSpeech, definitions }));
  return { word, fetchedAt: now, found: meanings.length > 0, meanings, phonetic };
}

/**
 * Word lookup with the Free Dictionary API (dictionaryapi.dev), cached in
 * IndexedDB so a word is fetched once; plus the vocabulary list.
 */
@Injectable({ providedIn: 'root' })
export class DictionaryService {
  private readonly db = inject(DbService);
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);

  readonly current = signal<Lookup | null>(null);
  readonly enabled = computed(() => this.store.settings.dictionary().enabled);
  readonly vocabulary = computed(() => Object.values(this.store.study.vocabulary()).sort((a, b) => b.createdAt - a.createdAt));

  async define(word: string): Promise<DictionaryCacheEntry | null> {
    const cached = await this.db.db.dictionary.get(word);
    if (cached && (cached.found || Date.now() - cached.fetchedAt < MISS_TTL)) return cached;
    try {
      const res = await fetch(API + encodeURIComponent(word));
      if (res.status === 404) {
        const miss = parseApi(word, [], Date.now());
        await this.db.db.dictionary.put(miss);
        return miss;
      }
      if (!res.ok) return cached ?? null;
      const entry = parseApi(word, await res.json(), Date.now());
      await this.db.db.dictionary.put(entry);
      return entry;
    } catch {
      return cached ?? null;
    }
  }

  /** Opens the definition card for `text` near (x, y). */
  async open(text: string, at: { x: number; y: number }, source: { bookId: Id | null; page: number | null; context: string }): Promise<void> {
    const word = normalizeWord(text);
    if (!word) {
      this.toast.show('Select a single word (or a short phrase) to look it up.');
      return;
    }
    const base: Lookup = { word, ...at, ...source, status: 'loading', entry: null };
    this.current.set(base);
    const entry = await this.define(word);
    if (this.current()?.word !== word) return;
    this.current.set({ ...base, status: entry ? 'done' : 'offline', entry });
  }

  close(): void {
    this.current.set(null);
  }

  saved(word: string): VocabularyEntry | undefined {
    return this.vocabulary().find((v) => v.word === word);
  }

  save(l: Lookup): void {
    if (this.saved(l.word)) return;
    const now = Date.now();
    const m = l.entry?.meanings[0];
    this.store.study.putVocab({
      id: newId(),
      word: l.word,
      bookId: l.bookId,
      page: l.page,
      context: l.context.slice(0, 400),
      definition: m ? `${m.partOfSpeech ? `(${m.partOfSpeech}) ` : ''}${m.definitions[0] ?? ''}` : '',
      mastered: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  update(v: VocabularyEntry, patch: Partial<Pick<VocabularyEntry, 'mastered' | 'definition'>>): void {
    this.store.study.putVocab({ ...v, ...patch, updatedAt: Date.now() });
  }

  remove(v: VocabularyEntry): void {
    this.store.study.removeVocab(v.id);
    this.toast.show(`Removed “${v.word}”`, { action: { label: 'Undo', run: () => this.store.study.putVocab(v) } });
  }
}

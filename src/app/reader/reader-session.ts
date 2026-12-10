import { Injectable, type OnDestroy, computed, inject, signal } from '@angular/core';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

export type TextContent = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;
import { DbService } from '../core/db/db.service';
import type { Book, Id } from '../core/models';
import { PdfPasswordError, PdfService } from '../core/pdf/pdf.service';
import { AppStore } from '../core/store/app-store';
import { LibraryService } from '../library/services/library.service';
import { PageRenderer } from './render/page-renderer';

type PdfJs = typeof import('pdfjs-dist');

export type SessionStatus = 'idle' | 'loading' | 'locked' | 'ready' | 'missing' | 'error';

/** Page size in PDF points, after the page's own rotation. */
export interface PageSize {
  readonly width: number;
  readonly height: number;
  /**
   * PDF user space → viewport (CSS px at 100%, y down) affine transform [a, b, c, d, e, f].
   * Annotations are stored in user space; this maps them onto the page for any rotation or MediaBox origin.
   */
  readonly transform: readonly number[];
}

function pageSize(vp: { width: number; height: number; transform: number[] }): PageSize {
  return { width: vp.width, height: vp.height, transform: [...vp.transform] };
}

export interface OutlineNode {
  readonly id: string;
  readonly title: string;
  readonly page: number | null;
  readonly url: string | null;
  readonly depth: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly children: readonly OutlineNode[];
}

/** Plain text of a page, with the offset where each text item starts (for search and the text layer). */
export interface PageText {
  readonly text: string;
  readonly starts: readonly number[];
  readonly items: readonly string[];
}

/** Passwords live in memory only (lost on reload), never persisted. */
const sessionPasswords = new Map<Id, string>();

/**
 * The open PDF of the reader route: document handle, page sizes, outline,
 * text extraction and the render cache. Provided by the reader page, so it
 * lives exactly as long as the book is open.
 */
@Injectable()
export class ReaderSession implements OnDestroy {
  private readonly pdf = inject(PdfService);
  private readonly db = inject(DbService);
  private readonly store = inject(AppStore);
  private readonly library = inject(LibraryService);

  readonly status = signal<SessionStatus>('idle');
  readonly errorMessage = signal('');
  readonly wrongPassword = signal(false);
  readonly doc = signal<PDFDocumentProxy | null>(null);
  readonly renderer = signal<PageRenderer | null>(null);
  readonly numPages = signal(0);
  /** Sizes for every page; pages not probed yet assume the size of page 1. */
  readonly sizes = signal<readonly PageSize[]>([]);
  readonly outline = signal<readonly OutlineNode[] | null>(null);
  readonly scanned = signal(false);
  readonly lib = signal<PdfJs | null>(null);

  /** Flattened outline in reading order, for "current chapter". */
  readonly chapters = computed(() => {
    const out: OutlineNode[] = [];
    const walk = (nodes: readonly OutlineNode[]): void => {
      for (const n of nodes) {
        if (n.page !== null) out.push(n);
        walk(n.children);
      }
    };
    walk(this.outline() ?? []);
    return out.sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
  });

  private bookId: Id | null = null;
  private generation = 0;
  private readonly textContents = new Map<number, Promise<TextContent>>();
  private readonly pageTexts = new Map<number, Promise<PageText>>();

  async open(book: Book, password?: string): Promise<void> {
    const gen = ++this.generation;
    // Retrying a password keeps the gate on screen (it shows its own progress).
    const retry = password !== undefined && this.status() === 'locked' && this.bookId === book.id;
    this.close();
    this.bookId = book.id;
    if (!retry) this.status.set('loading');
    this.wrongPassword.set(false);
    try {
      const file = await this.db.getFile(book.fileId);
      if (gen !== this.generation) return;
      if (!file) {
        this.status.set('missing');
        return;
      }
      const lib = await this.pdf.load();
      this.lib.set(lib);
      const pass = password ?? sessionPasswords.get(book.id);
      let doc: PDFDocumentProxy;
      try {
        doc = await this.pdf.open(new Uint8Array(await file.blob.arrayBuffer()), pass);
      } catch (error) {
        if (gen !== this.generation) return;
        if (error instanceof PdfPasswordError) {
          this.wrongPassword.set(error.incorrect && pass !== undefined);
          if (pass !== undefined && error.incorrect) sessionPasswords.delete(book.id);
          this.status.set('locked');
          return;
        }
        throw error;
      }
      if (gen !== this.generation) {
        await this.pdf.close(doc);
        return;
      }
      if (pass !== undefined) sessionPasswords.set(book.id, pass);
      const first = await doc.getPage(1);
      const vp = first.getViewport({ scale: 1 });
      this.numPages.set(doc.numPages);
      const firstSize = pageSize(vp);
      this.sizes.set(Array.from({ length: doc.numPages }, () => firstSize));
      this.doc.set(doc);
      this.renderer.set(new PageRenderer(lib, doc));
      this.scanned.set(book.pdf.scanned);
      this.status.set('ready');
      void this.afterOpen(book, doc, gen, pass);
    } catch (error) {
      if (gen !== this.generation) return;
      console.error('[Folio] could not open PDF', error);
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
      this.status.set('error');
    }
  }

  close(): void {
    this.renderer()?.dispose();
    this.renderer.set(null);
    const doc = this.doc();
    this.doc.set(null);
    if (doc) void this.pdf.close(doc);
    this.textContents.clear();
    this.pageTexts.clear();
    this.outline.set(null);
    this.numPages.set(0);
    this.sizes.set([]);
  }

  ngOnDestroy(): void {
    this.generation++;
    this.close();
  }

  sizeOf(page: number): PageSize {
    return this.sizes()[page - 1] ?? this.sizes()[0] ?? { width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792] };
  }

  getPage(page: number): Promise<PDFPageProxy> {
    const doc = this.doc();
    if (!doc) return Promise.reject(new Error('No document is open'));
    return doc.getPage(page);
  }

  textContent(page: number): Promise<TextContent> {
    let pending = this.textContents.get(page);
    if (!pending) {
      pending = this.getPage(page).then((p) => p.getTextContent());
      pending.catch(() => this.textContents.delete(page));
      this.textContents.set(page, pending);
    }
    return pending;
  }

  pageText(page: number): Promise<PageText> {
    let pending = this.pageTexts.get(page);
    if (!pending) {
      pending = this.textContent(page).then((tc) => {
        const items: string[] = [];
        const starts: number[] = [];
        let text = '';
        for (const item of tc.items) {
          if (!('str' in item)) continue;
          starts.push(text.length);
          items.push(item.str);
          text += item.str;
          // Line ends become spaces so words across lines still match.
          if (item.hasEOL && !text.endsWith(' ')) text += ' ';
        }
        return { text, starts, items };
      });
      this.pageTexts.set(page, pending);
    }
    return pending;
  }

  /** Page number (1-based) for an outline destination, or null when unresolvable. */
  async resolveDestination(dest: unknown): Promise<number | null> {
    const doc = this.doc();
    if (!doc) return null;
    try {
      const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
      if (!Array.isArray(explicit) || explicit.length === 0) return null;
      const ref: unknown = explicit[0];
      if (typeof ref === 'number') return ref + 1;
      if (ref && typeof ref === 'object' && 'num' in ref && 'gen' in ref) {
        return (await doc.getPageIndex(ref as { num: number; gen: number })) + 1;
      }
    } catch {
      /* broken destination */
    }
    return null;
  }

  chapterAt(page: number): OutlineNode | null {
    let current: OutlineNode | null = null;
    for (const c of this.chapters()) {
      if ((c.page ?? 0) <= page) current = c;
      else break;
    }
    return current;
  }

  /** The range of pages belonging to the chapter that contains `page`. */
  chapterRange(page: number): { start: number; end: number; title: string } | null {
    const chapters = this.chapters();
    const current = this.chapterAt(page);
    if (!current || current.page === null) return null;
    const next = chapters.find((c) => (c.page ?? 0) > (current.page ?? 0) && c.depth <= current.depth);
    return { start: current.page, end: Math.max(current.page, (next?.page ?? this.numPages() + 1) - 1), title: current.title };
  }

  // ─── background work after opening ────────────────────────────────────────

  private async afterOpen(book: Book, doc: PDFDocumentProxy, gen: number, password: string | undefined): Promise<void> {
    // A locked book learns its page count, size and cover once unlocked.
    if (book.pageCount !== doc.numPages || (book.pdf.encrypted && password !== undefined && book.cover.kind === 'generated')) {
      const size = this.sizeOf(1);
      this.store.library.updateBook(
        book.id,
        {
          pageCount: doc.numPages,
          pdf: { ...book.pdf, encrypted: book.pdf.encrypted || password !== undefined, pageWidth: size.width, pageHeight: size.height },
        },
        'learnPdfFacts',
      );
      if (book.cover.kind === 'generated' && book.pdf.encrypted) {
        void this.library.setCoverFromPage(book.id, 1, password).catch(() => undefined);
      }
    }
    await this.loadOutline(doc, gen);
    await this.probeSizes(doc, gen);
  }

  private async loadOutline(doc: PDFDocumentProxy, gen: number): Promise<void> {
    try {
      const raw = await doc.getOutline();
      if (gen !== this.generation) return;
      let counter = 0;
      type RawItem = (typeof raw)[number];
      const build = async (items: readonly RawItem[], depth: number): Promise<OutlineNode[]> => {
        const out: OutlineNode[] = [];
        for (const item of items) {
          const page = item.dest ? await this.resolveDestination(item.dest) : null;
          out.push({
            id: `o${counter++}`,
            title: (item.title || 'Untitled').trim(),
            page,
            url: item.url ?? null,
            depth,
            bold: !!item.bold,
            italic: !!item.italic,
            children: await build(item.items ?? [], depth + 1),
          });
        }
        return out;
      };
      const nodes = raw ? await build(raw, 0) : [];
      if (gen === this.generation) this.outline.set(nodes);
    } catch {
      if (gen === this.generation) this.outline.set([]);
    }
  }

  /** Learn real sizes of every page in the background, in batches (500+ page books stay smooth). */
  private async probeSizes(doc: PDFDocumentProxy, gen: number): Promise<void> {
    const n = doc.numPages;
    const sizes = [...this.sizes()];
    let changed = false;
    for (let p = 2; p <= n; p++) {
      if (gen !== this.generation) return;
      try {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const prev = sizes[p - 1];
        if (!prev || prev.transform.some((v, i) => Math.abs(v - (vp.transform[i] ?? 0)) > 0.01) || Math.abs(prev.width - vp.width) > 0.5) {
          sizes[p - 1] = pageSize(vp);
          changed = true;
        }
      } catch {
        /* keep the default size */
      }
      if (p % 40 === 0 || p === n) {
        if (changed && gen === this.generation) this.sizes.set([...sizes]);
        changed = false;
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }
  }
}

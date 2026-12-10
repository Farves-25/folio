import DOMPurify from 'dompurify';
import katex from 'katex';

const mathCache = new Map<string, string>();
import { Marked, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import type { Id } from '../core/models';

/**
 * Note Markdown: GFM (tables, task lists, strikethrough) + KaTeX math
 * (`$inline$`, `$$display$$`), sanitized with DOMPurify.
 *
 * Quotes dragged from highlights are blockquotes whose first line is a link:
 *   > [!quote](folio://book/<bookId>/page/<n>#<annotationId>)
 *   > the highlighted text
 * Images live in IndexedDB and are written as `folio-asset://<id>`.
 */

const QUOTE_MARK = '!quote';

function mathHtml(tex: string, displayMode: boolean): string {
  // Typing re-renders the whole note; formulas rarely change, so reuse their output.
  const key = (displayMode ? 'D' : 'I') + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    html = katex.renderToString(tex, { displayMode, throwOnError: false, output: 'htmlAndMathml', strict: 'ignore' });
    if (mathCache.size > 2000) mathCache.clear();
    mathCache.set(key, html);
  }
  return html;
}

const mathBlock: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start: (src) => src.match(/^ {0,3}\$\$/m)?.index,
  tokenizer(src) {
    const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
    return m ? { type: 'mathBlock', raw: m[0], text: (m[1] ?? '').trim() } : undefined;
  },
  renderer: (t: Tokens.Generic) => `<div class="math-block">${mathHtml(String(t['text']), true)}</div>\n`,
};

const mathInline: TokenizerAndRendererExtension = {
  name: 'mathInline',
  level: 'inline',
  start: (src) => src.indexOf('$'),
  tokenizer(src) {
    // $…$ with no space inside the delimiters and no digit right after ("$5 and $6" stays text).
    const m = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    return m ? { type: 'mathInline', raw: m[0], text: m[1] ?? '' } : undefined;
  },
  renderer: (t: Tokens.Generic) => mathHtml(String(t['text']), false),
};

const md = new Marked({ gfm: true, breaks: true }).use({ extensions: [mathBlock, mathInline] });

const URI = /^(?:(?:https?|mailto|folio|folio-asset|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** Markdown → a sanitized fragment, ready to append. */
export function renderMarkdown(source: string, doc: Document): DocumentFragment {
  const html = md.parse(source, { async: false });
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_URI_REGEXP: URI,
    ADD_ATTR: ['target'],
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
  });
  // Sanitized above; a <template> parses it without running anything.
  const t = doc.createElement('template');
  t.innerHTML = clean;
  return t.content;
}

export interface FolioLink {
  readonly bookId: Id;
  readonly page: number;
  readonly annotationId: Id | null;
}

/** Parses `folio://book/<id>/page/<n>#<annotation>`. */
export function parseFolioLink(href: string): FolioLink | null {
  const m = /^folio:\/\/book\/([^/#?]+)\/page\/(\d+)(?:#(.+))?$/.exec(href);
  if (!m) return null;
  return { bookId: decodeURIComponent(m[1] ?? ''), page: Number(m[2]), annotationId: m[3] ? decodeURIComponent(m[3]) : null };
}

export function folioLink(bookId: Id, page: number, annotationId?: Id): string {
  return `folio://book/${encodeURIComponent(bookId)}/page/${page}${annotationId ? '#' + encodeURIComponent(annotationId) : ''}`;
}

/** The Markdown inserted when a highlight is quoted into a note. */
export function quoteBlock(text: string, link: FolioLink, comment = ''): string {
  const body = text
    .trim()
    .split(/\n+/)
    .map((l) => `> ${l.trim()}`)
    .join('\n');
  const note = comment.trim() ? `\n\n${comment.trim()}` : '';
  return `> [${QUOTE_MARK}](${folioLink(link.bookId, link.page, link.annotationId ?? undefined)})\n${body}${note}\n`;
}

export interface EnhanceOptions {
  /** "Book title · p. 12" for a quote's source line. */
  readonly describe: (link: FolioLink) => string;
  /** Object URL for a stored image. */
  readonly asset: (id: Id) => Promise<string | null>;
}

/**
 * Turns rendered note HTML into its interactive form: quote cards with a
 * source link, live task checkboxes (numbered by position), external links in
 * a new tab and stored images.
 */
export function enhance(root: HTMLElement, opts: EnhanceOptions): void {
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    const link = parseFolioLink(href);
    if (link) {
      a.classList.add('folio-link');
      a.dataset['book'] = link.bookId;
      a.dataset['page'] = String(link.page);
      if (link.annotationId) a.dataset['annotation'] = link.annotationId;
      const quote = a.textContent === QUOTE_MARK ? a.closest('blockquote') : null;
      if (quote) {
        quote.classList.add('note-quote');
        a.textContent = opts.describe(link);
        a.classList.add('quote-source');
        a.title = 'Open this page';
        // Move the source line to the end of the quote.
        const p = a.parentElement;
        const onlyLink = p && p.textContent?.trim() === a.textContent;
        const cite = root.ownerDocument.createElement('cite');
        cite.append(a);
        quote.append(cite);
        if (onlyLink) p.remove();
        else if (p?.firstChild?.nodeName === 'BR') p.firstChild.remove();
      } else if (a.textContent === href) {
        a.textContent = opts.describe(link);
      }
      return;
    }
    if (/^https?:/i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
  });
  root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box, i) => {
    box.disabled = false;
    box.dataset['task'] = String(i);
    box.setAttribute('aria-label', 'Task done');
    box.closest('li')?.classList.add('task-item');
  });
  root.querySelectorAll<HTMLImageElement>('img[src^="folio-asset:"]').forEach((img) => {
    const id = (img.getAttribute('src') ?? '').replace(/^folio-asset:\/\//, '');
    img.removeAttribute('src');
    img.classList.add('note-img', 'loading');
    void opts.asset(id).then((url) => {
      img.classList.remove('loading');
      if (url) img.src = url;
      else img.alt = `${img.alt || 'Image'} (missing)`;
    });
  });
  root.querySelectorAll('table').forEach((t) => {
    if (t.parentElement?.classList.contains('table-wrap')) return;
    const wrap = root.ownerDocument.createElement('div');
    wrap.className = 'table-wrap';
    t.replaceWith(wrap);
    wrap.append(t);
  });
}

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/;

/** Flips the n-th task checkbox (in document order, outside code fences) in the Markdown source. */
export function toggleTask(source: string, index: number): string {
  const lines = source.split('\n');
  let fence: string | null = null;
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) {
      if (fence === null) fence = f[1] ?? null;
      else if (line.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = TASK.exec(line);
    if (!m) continue;
    if (n++ === index) {
      const done = m[2] !== ' ';
      lines[i] = line.replace(TASK, `$1[${done ? ' ' : 'x'}]`);
      return lines.join('\n');
    }
  }
  return source;
}

/** Note title: its first heading or first line of text, without Markdown. */
export function deriveTitle(source: string): string {
  for (const raw of source.split('\n')) {
    const line = raw
      .replace(/^\s{0,3}(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
      .replace(/\[!quote\]\([^)]*\)/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`$]/g, '')
      .trim();
    if (line && !/^(```|~~~|-{3,}|\|)/.test(line)) return line.length > 80 ? line.slice(0, 79) + '…' : line;
  }
  return '';
}

/** Plain text of a note, for search snippets. */
export function plainText(source: string): string {
  return source
    .replace(/\[!quote\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?)/gm, '')
    .replace(/[*_~`$#|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

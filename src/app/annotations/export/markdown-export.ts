import type { Annotation, Book } from '../../core/models';
import { colorLabel } from '../annotation-colors';
import { isTextMarkup, readingOrder, typeLabel } from '../annotation.service';

export interface MarkdownOptions {
  /** Chapter title for a page, to group the export. */
  readonly chapterAt?: (page: number) => string | null;
  readonly now?: Date;
}

/** A readable study summary of a book's annotations, grouped by chapter and page. */
export function annotationsToMarkdown(book: Book, annotations: readonly Annotation[], opts: MarkdownOptions = {}): string {
  const now = opts.now ?? new Date();
  const out: string[] = [`# ${book.title}`];
  const by = [book.author ? `*${book.author}*` : '', `Annotations exported from Folio on ${now.toISOString().slice(0, 10)}`].filter(Boolean);
  out.push('', by.join(' · '));
  const sorted = [...annotations].sort(readingOrder);
  if (!sorted.length) {
    out.push('', '_No annotations yet._');
    return out.join('\n') + '\n';
  }
  const counts = countByType(sorted);
  out.push('', counts);

  let chapter: string | null | undefined;
  let page = 0;
  for (const a of sorted) {
    const ch = opts.chapterAt?.(a.page) ?? null;
    if (ch !== chapter) {
      chapter = ch;
      if (ch) out.push('', `## ${escapeInline(ch)}`);
      page = 0;
    }
    if (a.page !== page) {
      page = a.page;
      out.push('', `${ch ? '###' : '##'} Page ${a.page}`);
    }
    out.push('', ...entry(a));
  }
  return out.join('\n') + '\n';
}

function entry(a: Annotation): string[] {
  const lines: string[] = [];
  const meta = `<sub>${typeLabel(a)} · ${colorLabel(a.color).toLowerCase()} · p. ${a.page}${a.tags.length ? ' · ' + a.tags.map((t) => '#' + t).join(' ') : ''}</sub>`;
  if (isTextMarkup(a)) {
    const quote = a.type === 'strikeout' ? `~~${escapeInline(a.text)}~~` : escapeInline(a.text);
    lines.push(...blockquote(quote), '', meta);
  } else if (a.type === 'textbox' || a.type === 'sticky') {
    lines.push(`**${typeLabel(a)}:** ${escapeInline(a.text) || '_(empty)_'}`, '', meta);
  } else {
    lines.push(`*${typeLabel(a)}*`, '', meta);
  }
  if (a.comment) lines.push('', ...a.comment.split('\n').map((l) => (l ? `💬 ${l}` : '')));
  return lines;
}

function blockquote(text: string): string[] {
  return text.split('\n').map((l) => `> ${l}`);
}

function countByType(list: readonly Annotation[]): string {
  const m = new Map<string, number>();
  for (const a of list) {
    const k = isTextMarkup(a) ? 'highlights' : a.type === 'ink' ? 'drawings' : a.type === 'sticky' || a.type === 'textbox' ? 'notes' : 'marks';
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].map(([k, n]) => `${n} ${n === 1 ? k.replace(/s$/, '') : k}`).join(', ');
}

/** Keep Markdown syntax in quoted text from turning into formatting. */
function escapeInline(s: string): string {
  return s.replace(/([\\`*_[\]<>#|])/g, '\\$1');
}

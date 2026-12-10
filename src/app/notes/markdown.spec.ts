import { describe, expect, it } from 'vitest';
import { deriveTitle, enhance, parseFolioLink, plainText, quoteBlock, renderMarkdown, toggleTask } from './markdown';

function render(md: string): HTMLElement {
  const root = document.createElement('div');
  root.append(renderMarkdown(md, document));
  return root;
}

describe('note markdown', () => {
  it('renders GFM, task lists and KaTeX', () => {
    const el = render('# Title\n\n- [ ] todo\n- [x] done\n\nInline $x^2$ and\n\n$$\\int_0^1 x\\,dx$$');
    expect(el.querySelector('h1')?.textContent).toBe('Title');
    expect(el.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(el.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2);
    expect(el.querySelector('.math-block .katex-display')).not.toBeNull();
  });

  it('leaves prices alone', () => {
    expect(render('It cost $5 and $6.').querySelector('.katex')).toBeNull();
  });

  it('sanitizes scripts and javascript: links but keeps folio links', () => {
    const el = render('<script>alert(1)</script><img src=x onerror="alert(1)">\n\n[a](javascript:alert(1)) [b](folio://book/b1/page/3#a1)');
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('img')?.getAttribute('onerror')).toBeNull();
    const links = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).not.toContain('javascript:alert(1)');
    expect(links).toContain('folio://book/b1/page/3#a1');
  });

  it('turns quote blocks into linked quote cards', () => {
    const md = quoteBlock('Slow reading is\nan act of attention.', { bookId: 'b1', page: 12, annotationId: 'a9' }, 'Key idea');
    const el = render(md);
    enhance(el, { describe: (l) => `Book · p. ${l.page}`, asset: async () => null });
    const q = el.querySelector('blockquote.note-quote');
    expect(q?.textContent).toContain('an act of attention.');
    const src = q?.querySelector('cite a.quote-source');
    expect(src?.textContent).toBe('Book · p. 12');
    expect(src?.getAttribute('data-annotation')).toBe('a9');
    expect(el.textContent).toContain('Key idea');
  });

  it('parses folio links', () => {
    expect(parseFolioLink('folio://book/abc/page/7#x1')).toEqual({ bookId: 'abc', page: 7, annotationId: 'x1' });
    expect(parseFolioLink('https://example.com')).toBeNull();
  });

  it('toggles the n-th task, skipping code fences', () => {
    const src = '- [ ] a\n```\n- [ ] not a task\n```\n1. [x] b';
    expect(toggleTask(src, 1)).toBe('- [ ] a\n```\n- [ ] not a task\n```\n1. [ ] b');
    expect(toggleTask(src, 0).startsWith('- [x] a')).toBe(true);
  });

  it('derives titles and plain text', () => {
    expect(deriveTitle('\n## *Chapter* two notes\nbody')).toBe('Chapter two notes');
    expect(deriveTitle('> [!quote](folio://book/b/page/1)\n> Quoted line')).toBe('Quoted line');
    expect(plainText('**Bold** [link](https://x.y) $a$')).toBe('Bold link a');
  });
});

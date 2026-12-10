import { Injectable, computed, inject, signal } from '@angular/core';
import type Anthropic from '@anthropic-ai/sdk';
import type { Id } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { ReaderController } from '../reader/reader-controller';
import { ReaderSession } from '../reader/reader-session';

export type AiTask = 'summary-page' | 'summary-chapter' | 'explain' | 'quiz' | 'flashcards';

export interface QuizQuestion {
  readonly question: string;
  readonly answer: string;
}

export interface AiRun {
  readonly id: number;
  readonly task: AiTask;
  readonly title: string;
  /** What the text covers, e.g. "Pages 12–19". */
  readonly scope: string;
  readonly bookId: Id;
  readonly page: number;
  readonly status: 'running' | 'done' | 'error';
  /** Markdown for summaries and explanations. */
  readonly text: string;
  /** Question/answer pairs for quizzes and flashcards. */
  readonly items: readonly QuizQuestion[];
  readonly error: string;
  readonly notice: string;
}

/** Longest chapter sent in one request (pages). Longer chapters use their first pages and say so. */
const MAX_PAGES = 80;

const SYSTEM = `You are a study assistant inside Folio, a PDF reader. You help a reader understand and remember the book they are reading.
Base everything on the text you are given; if the text doesn't cover something, say so rather than guessing.
Write in the language of the book text. Use Markdown: short paragraphs, bullet lists where they help, $…$ for math (KaTeX). No preamble or sign-off.`;

const QA_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { question: { type: 'string' }, answer: { type: 'string' } },
        required: ['question', 'answer'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
} as const;

/**
 * Optional AI help for the open book (Settings → AI): summaries, explanations,
 * quiz questions and flashcards. Calls the Claude API straight from the
 * browser with the user's own key, which never leaves this device otherwise.
 */
@Injectable()
export class AiService {
  private readonly store = inject(AppStore);
  private readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);

  readonly settings = this.store.settings.ai;
  readonly ready = computed(() => this.settings().enabled && !!this.settings().apiKey.trim());
  readonly run = signal<AiRun | null>(null);
  readonly open = signal(false);

  private seq = 0;
  private abort: AbortController | null = null;

  /** Starts a task on the current page / chapter / selection. */
  async start(task: AiTask, selection = ''): Promise<void> {
    this.cancel();
    this.open.set(true);
    const id = ++this.seq;
    const page = this.ctrl.page();
    const bookId = this.ctrl.bookId();
    const base: AiRun = { id, task, title: TITLES[task], scope: '', bookId, page, status: 'running', text: '', items: [], error: '', notice: '' };
    this.run.set(base);
    if (!this.ready()) {
      this.patch(id, { status: 'error', error: 'Turn on AI and add your Anthropic API key in Settings → AI first.' });
      return;
    }

    try {
      const { text, scope, notice } = await this.source(task, page);
      if (!text.trim() && task !== 'explain') {
        this.patch(id, { status: 'error', scope, error: 'These pages have no text layer (a scanned PDF?), so there is nothing to send.' });
        return;
      }
      this.patch(id, { scope, notice });
      const book = this.ctrl.book();
      const header = `Book: “${book?.title ?? 'Untitled'}”${book?.author ? ` by ${book.author}` : ''}\n${scope}\n\n<book_text>\n${text}\n</book_text>`;
      const prompt = promptFor(task, header, selection);
      await this.call(id, prompt, task === 'quiz' || task === 'flashcards');
    } catch (e) {
      if (this.run()?.id === id) this.patch(id, { status: 'error', error: await describeError(e) });
    }
  }

  cancel(): void {
    this.abort?.abort();
    this.abort = null;
    const r = this.run();
    if (r?.status === 'running') this.patch(r.id, { status: 'error', error: 'Stopped.' });
  }

  close(): void {
    this.cancel();
    this.open.set(false);
  }

  private patch(id: number, p: Partial<AiRun>): void {
    const r = this.run();
    if (r && r.id === id) this.run.set({ ...r, ...p });
  }

  /** The book text a task works on. */
  private async source(task: AiTask, page: number): Promise<{ text: string; scope: string; notice: string }> {
    if (task === 'summary-page' || task === 'explain') {
      const pages = this.ctrl.visible().length ? [...this.ctrl.visible()] : [page];
      const texts = await Promise.all(pages.map(async (p) => `[Page ${p}]\n${(await this.session.pageText(p)).text.trim()}`));
      return { text: texts.join('\n\n'), scope: pages.length > 1 ? `Pages ${pages[0]}–${pages.at(-1)}` : `Page ${pages[0]}`, notice: '' };
    }
    const range = this.session.chapterRange(page) ?? { start: Math.max(1, page - 4), end: Math.min(this.session.numPages(), page + 5), title: '' };
    const end = Math.min(range.end, range.start + MAX_PAGES - 1);
    const pages = Array.from({ length: end - range.start + 1 }, (_, i) => range.start + i);
    const texts = await Promise.all(pages.map(async (p) => `[Page ${p}]\n${(await this.session.pageText(p)).text.trim()}`));
    const label = range.title ? `“${range.title}”, pages ${range.start}–${range.end}` : `Pages ${range.start}–${range.end} (no chapter outline, so the pages around this one)`;
    const notice = end < range.end ? `This chapter is long: only pages ${range.start}–${end} of ${range.end} were sent.` : '';
    return { text: texts.join('\n\n'), scope: label, notice };
  }

  private async call(id: number, prompt: string, structured: boolean): Promise<void> {
    const { default: AnthropicClient } = await import('@anthropic-ai/sdk');
    const s = this.settings();
    const client = new AnthropicClient({ apiKey: s.apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 2 });
    const controller = new AbortController();
    this.abort = controller;
    // Opus/Sonnet 5.5: on a policy decline the API retries on a fallback model inside the same call.
    const fallback = s.model !== 'claude-haiku-5-5';
    const stream = client.beta.messages.stream(
      {
        model: s.model,
        max_tokens: 16000,
        system: SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'medium', ...(structured ? { format: { type: 'json_schema', schema: QA_SCHEMA } } : {}) },
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      },
      { signal: controller.signal },
    );
    if (!structured) {
      stream.on('text', (delta) => {
        const r = this.run();
        if (r?.id === id) this.run.set({ ...r, text: r.text + delta });
      });
    }
    const message = await stream.finalMessage();
    if (this.abort === controller) this.abort = null;
    if (message.stop_reason === 'refusal') {
      this.patch(id, { status: 'error', error: 'Claude declined this request. Try a different passage.' });
      return;
    }
    const text = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    if (structured) {
      const items = parseItems(text);
      this.patch(id, items.length ? { status: 'done', items } : { status: 'error', error: 'The answer could not be read. Try again.' });
      return;
    }
    const cut = message.stop_reason === 'max_tokens' ? '\n\n_(The answer was cut off at the length limit.)_' : '';
    this.patch(id, { status: 'done', text: text + cut });
  }
}

const TITLES: Readonly<Record<AiTask, string>> = {
  'summary-page': 'Summary of this page',
  'summary-chapter': 'Summary of this chapter',
  explain: 'Explanation',
  quiz: 'Quiz questions',
  flashcards: 'Suggested flashcards',
};

function promptFor(task: AiTask, header: string, selection: string): string {
  switch (task) {
    case 'summary-page':
      return `${header}\n\nSummarize these pages for a reader who wants to remember them: the main points as a short bullet list, then one or two sentences on why they matter.`;
    case 'summary-chapter':
      return `${header}\n\nSummarize this chapter. Start with its central idea in one or two sentences, then the key arguments or events in order as a bullet list, then the terms worth remembering.`;
    case 'explain':
      return `${header}\n\nThe reader selected this passage and wants it explained:\n<selection>\n${selection}\n</selection>\n\nExplain what it means in plain words, using the surrounding text for context. Define any difficult terms, and if it builds on an earlier idea, say which. Keep it under 200 words.`;
    case 'quiz':
      return `${header}\n\nWrite 6 to 8 quiz questions that check real understanding of this text (not trivia about page numbers or wording). Mix recall, explanation and application. Give each a concise model answer of one to three sentences.`;
    case 'flashcards':
      return `${header}\n\nMake 8 to 12 flashcards for spaced-repetition review of this text. Each card tests one idea; the question side is specific enough to have one right answer; the answer side is short (one or two sentences). Prefer key concepts, definitions, causes and consequences over minor details.`;
  }
}

function parseItems(text: string): QuizQuestion[] {
  try {
    const data: unknown = JSON.parse(text);
    const items = typeof data === 'object' && data !== null && 'items' in data ? (data as { items: unknown }).items : null;
    if (!Array.isArray(items)) return [];
    return items
      .filter((i): i is QuizQuestion => typeof i === 'object' && i !== null && typeof (i as QuizQuestion).question === 'string' && typeof (i as QuizQuestion).answer === 'string')
      .map((i) => ({ question: i.question.trim(), answer: i.answer.trim() }))
      .filter((i) => i.question && i.answer);
  } catch {
    return [];
  }
}

async function describeError(e: unknown): Promise<string> {
  const { default: A } = await import('@anthropic-ai/sdk');
  if (e instanceof A.APIUserAbortError) return 'Stopped.';
  if (e instanceof A.AuthenticationError) return 'Your API key was rejected. Check it in Settings → AI.';
  if (e instanceof A.PermissionDeniedError) return 'This API key may not use that model. Pick another model in Settings → AI.';
  if (e instanceof A.NotFoundError) return 'The selected model was not found. Pick another model in Settings → AI.';
  if (e instanceof A.RateLimitError) return 'Rate limit reached. Wait a moment and try again.';
  if (e instanceof A.BadRequestError) return `The request was not accepted: ${e.message}`;
  if (e instanceof A.APIConnectionError) return 'Could not reach the Claude API. Check your connection.';
  if (e instanceof A.APIError) return `Claude API error ${e.status ?? ''}: ${e.message}`;
  return e instanceof Error ? e.message : 'Something went wrong.';
}

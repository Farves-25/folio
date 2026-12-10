# Folio architecture

Folio is a local-first PDF study reader. Everything (PDFs, annotations, notes, settings,
UI state) lives in the browser's IndexedDB. Nothing is uploaded.

## Folder structure

```
src/
  index.html                 static splash + pre-paint theme script (no flash of the wrong theme)
  styles.css                 Tailwind 4 + theme tokens (CSS variables) + shared component classes
  main.ts                    bootstrap; replaces the splash with a readable error if startup fails
  app/
    app.ts / app.config.ts   root component; APP_INITIALIZER hydrates the store before first render
    app.routes.ts            lazy routes; '' redirects to the last URL the user was on
    core/                    no UI: framework for the whole app
      models/                TypeScript interfaces: Book, Annotation, Note, Flashcard, Settings, slice states
      db/                    Dexie schema (db.ts) + DbService (binary assets: PDF files, covers)
      store/                 signal store: Slice base class, AppStore root, slices/*.store.ts (+ pure selectors)
      persistence/           PersistenceService (hydrate, debounce, journal, merge), migrations, TabSyncService
      pdf/                   PdfService: lazy pdf.js, one shared worker, covers, metadata
      theme/                 ThemeService: system/light/dark/sepia, reduced motion
      platform/              StorageService (quota, navigator.storage.persist), StartupService
      commands/              CommandService registry, ShortcutService, app-wide commands, fuzzy matcher
      util/                  ids, three-way merge, defaults, formatting
    shared/                  reusable UI: icon, menu (popover), toasts, dialogs, command palette,
                             shortcuts sheet, resize handle
    layout/                  shell (sidebar + content + drag/paste import), app sidebar, LayoutService
    library/                 library page, cards/rows/covers, edit dialog, import tray, import/library/cover services
    reader/                  reader page; per-book services provided by the page:
      reader-session.ts        open/unlock the PDF, page sizes, outline, cached text
      reader-controller.ts     current page, spreads, zoom, bookmarks, URL sync
      curl/                    WebGL page curl: geometry (+ CPU twin), shaders, renderer, turn animation, sound
      render/                  PageRenderer (LRU canvas cache, priorities, smart-invert dark), paper grain + colours
      views/                   book view (spreads + curl hand-off), continuous scroll view, page view
      components/              toolbar, footer scrubber, sidebar panels (pages, contents, bookmarks, search)
      services/                SearchService, ReaderChrome (sidebar/focus/fullscreen), ReaderAppearance
    settings/                settings page
    annotations/             annotation layer, tools, selection toolbar, popover, list, export
      geometry.ts              PDF ⇄ view transforms, hit-testing, pen outlines, "marks" (what to draw)
      paint.ts                 canvas painter for marks (curl textures, print)
      selection.ts             DOM text selection → per-page PDF rects + text
      annotation.service.ts    create/replace/remove as undoable steps, selection state
      export/                  pdf-lib writer (real or flattened), Markdown, print
    notes/                   notebooks (one per book + global), Markdown editor/preview, notes page
      markdown.ts              marked + KaTeX + DOMPurify pipeline, quote blocks, task toggling
      notes.service.ts         notes, drafts (cursor/scroll), search, quotes, pasted images (noteAssets)
    study/                   highlights dashboard, flashcards + review, vocabulary, stats, Pomodoro
      srs.ts                   SM-2 scheduling (pure)
      stats.ts                 minutes per day, streaks, time per book (pure)
      reading-tracker.ts       records active reading time (provided by the reader)
      dictionary.service.ts    dictionaryapi.dev lookups, cached in IndexedDB
    core/backup/             backup .zip (fflate, loaded on demand), restore, weekly reminder
    ai/                      optional Claude help (user's own key): summaries, explanations, quiz, flashcards
```

## Data models

All models live in `src/app/core/models/`. Highlights:

- **Book** (`book.model.ts`): metadata, tags, collections, favorite, page count, reading progress,
  cover source, PDF facts (encrypted, scanned, outline, page size). `fileId` is the SHA-256 of the
  PDF bytes, so duplicate books share one stored blob and re-imports are detected.
- **Annotation** (`annotation.model.ts`): discriminated union of text markup, ink, shape, text box,
  sticky, stamp and area annotations. Geometry is stored in **PDF user space** (points, bottom-left
  origin, unrotated page), so annotations survive zoom, resize and DPI changes. Undo/redo is recorded
  as reversible ops (`create` / `update` / `delete`) in a per-book `AnnotationHistory` row.
- **Note** (`note.model.ts`): Markdown source; `bookId: null` is the global notebook. `NoteDraft`
  keeps unsaved content plus selection and scroll position.
- **Flashcard** (`study.model.ts`): front/back, source (highlight, manual, AI) and SM-2 state.
  The Pomodoro timer is stored as timestamps (`endsAt`, `remainingMs`), never as a ticking counter.
- **Settings** (`settings.model.ts`): appearance, reading, annotations, study, dictionary, backup,
  AI (key stays local), storage-persistence status.
- **Slice states** (`state.model.ts`): each slice is a small *snapshot* (one `appState` row)
  plus *entity maps* (one table each).

| Slice       | Snapshot (`appState` row)                 | Entity tables                               |
|-------------|-------------------------------------------|---------------------------------------------|
| library     | view: layout, sort, shelf, query, filters | books, collections                          |
| reader      | lastBookId                                | readerStates (page, mode, zoom, scroll, bookmarks per book) |
| annotations | active tool, colour, pen sizes            | annotations, history                        |
| notes       | active note per notebook, search          | notes, drafts                               |
| study       | pomodoro, highlights filter               | flashcards, reviews, sessions, vocabulary   |
| ui          | last URL, panel open/width, focus mode    | none                                        |
| settings    | all settings                              | none                                        |

## Libraries

| Library | Why |
|---|---|
| Angular 22 (standalone, signals, zoneless, OnPush) | Signals give a fine-grained store without an extra state library. |
| Tailwind CSS 4 | Utility styling, with theme tokens kept as CSS variables so themes switch instantly. |
| pdfjs-dist 6 | The reference PDF renderer: text layer, search and outline, running in a web worker. |
| Dexie 4 | A typed, transactional IndexedDB wrapper with schema versioning and upgrade hooks. |
| pdf-lib | Writes annotations into exported PDFs (Phase 3). |
| fflate | Small, fast zip for full backups (Phase 5). |
| @fontsource-variable/newsreader + inter | Self-hosted variable fonts: serif for book titles, sans for the UI. No external CDN is needed. |
| WebGL (raw) | The page curl is a custom shader. A small hand-written helper is enough; twgl is optional. |
| Vitest + fake-indexeddb (dev) | Unit and integration tests run against a real IndexedDB implementation. |

## Store and persistence

- **Slices** extend `Slice<S, P>` (`core/store/slice.ts`). State is a read-only signal. The only way
  to change it is the slice's typed action methods, which call `update(action, recipe)`.
- **Hydration**: `provideAppInitializer` awaits `AppStore.hydrate()` before the root component renders.
  While it runs, the static splash from `index.html` stays visible, themed by the pre-paint script.
  If hydration fails, an error screen appears. The app never falls back to default state, which could
  overwrite the user's data.
- **Autosave**: `update()` marks the slice dirty. Writes are debounced to 400 ms, with a 2 s
  maximum under continuous change. Snapshots are written only when they change structurally.
  Entity maps are diffed by reference, so only changed rows are `bulkPut` or `bulkDelete`.
- **Leaving the page**: on `visibilitychange` (hidden), `pagehide` and `freeze`, the app flushes all
  slices. It also writes a synchronous localStorage journal of the pending changes. On the next launch,
  any journal entry newer than the database is replayed. Writes the browser aborted during shutdown
  are therefore not lost.
- **Tabs**: after each write the tab broadcasts what changed (`BroadcastChannel`). Other tabs re-read
  just those rows. If two tabs edit the same snapshot concurrently, the writer detects the revision
  mismatch inside the transaction and performs a **three-way merge**, so edits to different fields both
  survive. Entities merge row by row: remote rows replace local ones unless this tab has an unsaved
  edit to the same row.
- **Migrations**: two layers.
  1. Dexie `version(n)` blocks for tables and indexes. Never edit a released block; add `n + 1` with `.upgrade()`.
  2. Each slice's snapshot has `version` and `migrations: { [n]: (v(n-1)) => v(n) }`. After migrating,
     `withDefaults` fills in any field added later. A snapshot from a *newer* app version is loaded
     read-only and never overwritten.
- **Eviction**: the app calls `navigator.storage.persist()` on first launch and shows the result in
  Settings → Storage.

## Reader

**Rendering.** Static pages are DOM: a canvas from `PageRenderer` plus the pdf.js text layer (for
selection and search hits). `PageRenderer` renders through the shared worker with a priority queue
(visible page first, then neighbours) and an LRU cache bounded by pixels; pages are rendered at
device-pixel width (capped at 16 MP) so text stays sharp on HiDPI. The dark page theme is a "smart
invert": text and line art are inverted onto warm dark paper, while image areas (found from the page's
operator list) keep their colours. Sepia, brightness and warmth are one affine colour transform shared
by an SVG `feColorMatrix` (DOM pages) and shader uniforms (WebGL), so both look identical.

**Page curl.** Only a turn uses WebGL. When a turn starts, `book-view` uploads the four pages involved
(the turning sheet's front and back, the page revealed underneath and the opposite page), draws a first
frame identical to the DOM, shows the canvas and hides the DOM pages; when it ends it moves to the new
spread and hides the canvas after the next render. The sheet is a tessellated grid deformed in the vertex
shader around a cylinder whose axis is the fold line: the fold is the perpendicular bisector between the
grabbed point and the pointer, so the grabbed corner follows the cursor exactly, and the target is
constrained so the paper never stretches off the spine. The radius grows mid-turn and shrinks at the ends.
The fragment shader lights the sheet per pixel (diffuse fall-off, a sheen along the roll, occlusion
inside the curl). It also casts two shadows: the turned-over part's shadow (found by reflecting across the
fold) and the roll's own shadow on the page beneath. The geometry lives in `curl-geometry.ts` with a CPU
twin of the vertex maths under unit test. Spine shading, paper grain and the page-edge thickness are
the same in DOM and WebGL. The curl is off for reduced motion (a cross-fade is used), in the fast
"single" mode, when zoomed past fit, and without WebGL.

**Navigation.** `?page=` is kept in the URL (replaced while reading; jumps such as outline links,
search results and go-to-page push a history entry, so Back returns to where you were). Mode, layout,
zoom, scroll position, sidebar tab and last search are per-book in the store and restored on open.

**Passwords** for encrypted PDFs are held in memory only; a reload asks again.

## Annotations

Annotations are stored in PDF user space (`PdfRect` = [x1, y1, x2, y2], y up), so they stay attached
to the text at any zoom, page size or rotation. Each page's viewport transform (`PageSize.transform`)
maps them to the screen. `geometry.marksFor` turns an annotation into "marks" — SVG path strings and
text boxes in page units. The DOM layer draws them as SVG; curl textures and print draw the same strings
via `Path2D`, so a mark looks identical on a static page, on a turning page and on paper. Highlights
and marker strokes multiply onto the paper (two SVG layers: blended and opaque); on night pages they
become translucent washes, since multiply would vanish.

Every edit is a history entry of reversible operations (`create`/`update`/`delete` with before and
after), applied by `AnnotationsStore.commit`. Undo applies the inverse operations; the history is a
persisted table, so undo and redo work after a reload and in other tabs. The last 100 steps per book
are kept.

Export writes a copy of the original bytes with pdf-lib: as real annotations (Highlight/Underline/
StrikeOut/Squiggly with QuadPoints, Ink, Square/Circle/Line, Text, and FreeText/Stamp with appearance
streams so every viewer shows them), or flattened into the page content. Password-protected files can't
be rewritten in the browser; Markdown and print (rendered page images) work for every book.

## Notes and study

Notes are Markdown. The renderer runs marked (with `$…# Folio architecture

Folio is a local-first PDF study reader. Everything (PDFs, annotations, notes, settings,
UI state) lives in the browser's IndexedDB. Nothing is uploaded.

## Folder structure

```
src/
  index.html                 static splash + pre-paint theme script (no flash of the wrong theme)
  styles.css                 Tailwind 4 + theme tokens (CSS variables) + shared component classes
  main.ts                    bootstrap; replaces the splash with a readable error if startup fails
  app/
    app.ts / app.config.ts   root component; APP_INITIALIZER hydrates the store before first render
    app.routes.ts            lazy routes; '' redirects to the last URL the user was on
    core/                    no UI: framework for the whole app
      models/                TypeScript interfaces: Book, Annotation, Note, Flashcard, Settings, slice states
      db/                    Dexie schema (db.ts) + DbService (binary assets: PDF files, covers)
      store/                 signal store: Slice base class, AppStore root, slices/*.store.ts (+ pure selectors)
      persistence/           PersistenceService (hydrate, debounce, journal, merge), migrations, TabSyncService
      pdf/                   PdfService: lazy pdf.js, one shared worker, covers, metadata
      theme/                 ThemeService: system/light/dark/sepia, reduced motion
      platform/              StorageService (quota, navigator.storage.persist), StartupService
      commands/              CommandService registry, ShortcutService, app-wide commands, fuzzy matcher
      util/                  ids, three-way merge, defaults, formatting
    shared/                  reusable UI: icon, menu (popover), toasts, dialogs, command palette,
                             shortcuts sheet, resize handle
    layout/                  shell (sidebar + content + drag/paste import), app sidebar, LayoutService
    library/                 library page, cards/rows/covers, edit dialog, import tray, import/library/cover services
    reader/                  reader page; per-book services provided by the page:
      reader-session.ts        open/unlock the PDF, page sizes, outline, cached text
      reader-controller.ts     current page, spreads, zoom, bookmarks, URL sync
      curl/                    WebGL page curl: geometry (+ CPU twin), shaders, renderer, turn animation, sound
      render/                  PageRenderer (LRU canvas cache, priorities, smart-invert dark), paper grain + colours
      views/                   book view (spreads + curl hand-off), continuous scroll view, page view
      components/              toolbar, footer scrubber, sidebar panels (pages, contents, bookmarks, search)
      services/                SearchService, ReaderChrome (sidebar/focus/fullscreen), ReaderAppearance
    settings/                settings page
    annotations/             annotation layer, tools, selection toolbar, popover, list, export
      geometry.ts              PDF ⇄ view transforms, hit-testing, pen outlines, "marks" (what to draw)
      paint.ts                 canvas painter for marks (curl textures, print)
      selection.ts             DOM text selection → per-page PDF rects + text
      annotation.service.ts    create/replace/remove as undoable steps, selection state
      export/                  pdf-lib writer (real or flattened), Markdown, print
    notes/                   notebooks (one per book + global), Markdown editor/preview, notes page
      markdown.ts              marked + KaTeX + DOMPurify pipeline, quote blocks, task toggling
      notes.service.ts         notes, drafts (cursor/scroll), search, quotes, pasted images (noteAssets)
    study/                   highlights dashboard, flashcards + review, vocabulary, stats, Pomodoro
      srs.ts                   SM-2 scheduling (pure)
      stats.ts                 minutes per day, streaks, time per book (pure)
      reading-tracker.ts       records active reading time (provided by the reader)
      dictionary.service.ts    dictionaryapi.dev lookups, cached in IndexedDB
    ai/                      optional Claude help (user's own key): summaries, explanations, quiz, flashcards
```

## Data models

All models live in `src/app/core/models/`. Highlights:

- **Book** (`book.model.ts`): metadata, tags, collections, favorite, page count, reading progress,
  cover source, PDF facts (encrypted, scanned, outline, page size). `fileId` is the SHA-256 of the
  PDF bytes, so duplicate books share one stored blob and re-imports are detected.
- **Annotation** (`annotation.model.ts`): discriminated union of text markup, ink, shape, text box,
  sticky, stamp and area annotations. Geometry is stored in **PDF user space** (points, bottom-left
  origin, unrotated page), so annotations survive zoom, resize and DPI changes. Undo/redo is recorded
  as reversible ops (`create` / `update` / `delete`) in a per-book `AnnotationHistory` row.
- **Note** (`note.model.ts`): Markdown source; `bookId: null` is the global notebook. `NoteDraft`
  keeps unsaved content plus selection and scroll position.
- **Flashcard** (`study.model.ts`): front/back, source (highlight, manual, AI) and SM-2 state.
  The Pomodoro timer is stored as timestamps (`endsAt`, `remainingMs`), never as a ticking counter.
- **Settings** (`settings.model.ts`): appearance, reading, annotations, study, dictionary, backup,
  AI (key stays local), storage-persistence status.
- **Slice states** (`state.model.ts`): each slice is a small *snapshot* (one `appState` row)
  plus *entity maps* (one table each).

| Slice       | Snapshot (`appState` row)                 | Entity tables                               |
|-------------|-------------------------------------------|---------------------------------------------|
| library     | view: layout, sort, shelf, query, filters | books, collections                          |
| reader      | lastBookId                                | readerStates (page, mode, zoom, scroll, bookmarks per book) |
| annotations | active tool, colour, pen sizes            | annotations, history                        |
| notes       | active note per notebook, search          | notes, drafts                               |
| study       | pomodoro, highlights filter               | flashcards, reviews, sessions, vocabulary   |
| ui          | last URL, panel open/width, focus mode    | none                                        |
| settings    | all settings                              | none                                        |

## Libraries

| Library | Why |
|---|---|
| Angular 22 (standalone, signals, zoneless, OnPush) | Signals give a fine-grained store without an extra state library. |
| Tailwind CSS 4 | Utility styling, with theme tokens kept as CSS variables so themes switch instantly. |
| pdfjs-dist 6 | The reference PDF renderer: text layer, search and outline, running in a web worker. |
| Dexie 4 | A typed, transactional IndexedDB wrapper with schema versioning and upgrade hooks. |
| pdf-lib | Writes annotations into exported PDFs (Phase 3). |
| fflate | Small, fast zip for full backups (Phase 5). |
| @fontsource-variable/newsreader + inter | Self-hosted variable fonts: serif for book titles, sans for the UI. No external CDN is needed. |
| WebGL (raw) | The page curl is a custom shader. A small hand-written helper is enough; twgl is optional. |
| Vitest + fake-indexeddb (dev) | Unit and integration tests run against a real IndexedDB implementation. |

## Store and persistence

- **Slices** extend `Slice<S, P>` (`core/store/slice.ts`). State is a read-only signal. The only way
  to change it is the slice's typed action methods, which call `update(action, recipe)`.
- **Hydration**: `provideAppInitializer` awaits `AppStore.hydrate()` before the root component renders.
  While it runs, the static splash from `index.html` stays visible, themed by the pre-paint script.
  If hydration fails, an error screen appears. The app never falls back to default state, which could
  overwrite the user's data.
- **Autosave**: `update()` marks the slice dirty. Writes are debounced to 400 ms, with a 2 s
  maximum under continuous change. Snapshots are written only when they change structurally.
  Entity maps are diffed by reference, so only changed rows are `bulkPut` or `bulkDelete`.
- **Leaving the page**: on `visibilitychange` (hidden), `pagehide` and `freeze`, the app flushes all
  slices. It also writes a synchronous localStorage journal of the pending changes. On the next launch,
  any journal entry newer than the database is replayed. Writes the browser aborted during shutdown
  are therefore not lost.
- **Tabs**: after each write the tab broadcasts what changed (`BroadcastChannel`). Other tabs re-read
  just those rows. If two tabs edit the same snapshot concurrently, the writer detects the revision
  mismatch inside the transaction and performs a **three-way merge**, so edits to different fields both
  survive. Entities merge row by row: remote rows replace local ones unless this tab has an unsaved
  edit to the same row.
- **Migrations**: two layers.
  1. Dexie `version(n)` blocks for tables and indexes. Never edit a released block; add `n + 1` with `.upgrade()`.
  2. Each slice's snapshot has `version` and `migrations: { [n]: (v(n-1)) => v(n) }`. After migrating,
     `withDefaults` fills in any field added later. A snapshot from a *newer* app version is loaded
     read-only and never overwritten.
- **Eviction**: the app calls `navigator.storage.persist()` on first launch and shows the result in
  Settings → Storage.

## Reader

**Rendering.** Static pages are DOM: a canvas from `PageRenderer` plus the pdf.js text layer (for
selection and search hits). `PageRenderer` renders through the shared worker with a priority queue
(visible page first, then neighbours) and an LRU cache bounded by pixels; pages are rendered at
device-pixel width (capped at 16 MP) so text stays sharp on HiDPI. The dark page theme is a "smart
invert": text and line art are inverted onto warm dark paper, while image areas (found from the page's
operator list) keep their colours. Sepia, brightness and warmth are one affine colour transform shared
by an SVG `feColorMatrix` (DOM pages) and shader uniforms (WebGL), so both look identical.

**Page curl.** Only a turn uses WebGL. When a turn starts, `book-view` uploads the four pages involved
(the turning sheet's front and back, the page revealed underneath and the opposite page), draws a first
frame identical to the DOM, shows the canvas and hides the DOM pages; when it ends it moves to the new
spread and hides the canvas after the next render. The sheet is a tessellated grid deformed in the vertex
shader around a cylinder whose axis is the fold line: the fold is the perpendicular bisector between the
grabbed point and the pointer, so the grabbed corner follows the cursor exactly, and the target is
constrained so the paper never stretches off the spine. The radius grows mid-turn and shrinks at the ends.
The fragment shader lights the sheet per pixel (diffuse fall-off, a sheen along the roll, occlusion
inside the curl). It also casts two shadows: the turned-over part's shadow (found by reflecting across the
fold) and the roll's own shadow on the page beneath. The geometry lives in `curl-geometry.ts` with a CPU
twin of the vertex maths under unit test. Spine shading, paper grain and the page-edge thickness are
the same in DOM and WebGL. The curl is off for reduced motion (a cross-fade is used), in the fast
"single" mode, when zoomed past fit, and without WebGL.

**Navigation.** `?page=` is kept in the URL (replaced while reading; jumps such as outline links,
search results and go-to-page push a history entry, so Back returns to where you were). Mode, layout,
zoom, scroll position, sidebar tab and last search are per-book in the store and restored on open.

**Passwords** for encrypted PDFs are held in memory only; a reload asks again.

## Annotations

Annotations are stored in PDF user space (`PdfRect` = [x1, y1, x2, y2], y up), so they stay attached
to the text at any zoom, page size or rotation. Each page's viewport transform (`PageSize.transform`)
maps them to the screen. `geometry.marksFor` turns an annotation into "marks" — SVG path strings and
text boxes in page units. The DOM layer draws them as SVG; curl textures and print draw the same strings
via `Path2D`, so a mark looks identical on a static page, on a turning page and on paper. Highlights
and marker strokes multiply onto the paper (two SVG layers: blended and opaque); on night pages they
become translucent washes, since multiply would vanish.

Every edit is a history entry of reversible operations (`create`/`update`/`delete` with before and
after), applied by `AnnotationsStore.commit`. Undo applies the inverse operations; the history is a
persisted table, so undo and redo work after a reload and in other tabs. The last 100 steps per book
are kept.

Export writes a copy of the original bytes with pdf-lib: as real annotations (Highlight/Underline/
StrikeOut/Squiggly with QuadPoints, Ink, Square/Circle/Line, Text, and FreeText/Stamp with appearance
streams so every viewer shows them), or flattened into the page content. Password-protected files can't
be rewritten in the browser; Markdown and print (rendered page images) work for every book.

 / `$…$` extensions) → KaTeX → DOMPurify,
then `enhance()` turns quote blocks into cards. A quote is ordinary Markdown:

```
> [!quote](folio://book/<bookId>/page/<n>#<annotationId>)
> the quoted text
```

so notes stay readable when exported. `folio://` links open the book at that page and select the
highlight. Dragging a highlight sets both a custom MIME type and `text/plain` with the quote, so the
editor's native drop puts it exactly where it lands. Pasted images go to the `noteAssets` table and
are referenced as `folio-asset://<id>`. Unsaved editor text, the cursor and scroll position are kept
as a draft and committed after 700 ms of quiet.

Flashcards use SM-2 (`srs.ts`): Again (lapse, back in 10 min), Hard, Good, Easy; each review is
logged so a grade can be undone. The Pomodoro stores phase end times, not countdowns, so it survives
reloads and closed tabs. Reading time is recorded in active stretches (cut after 2 min idle) and split
at midnight. Charts use one series colour per theme (`--chart-1`), with tooltips and a table view.

The AI feature calls the Anthropic API from the browser with the user's key (`@anthropic-ai/sdk`,
loaded only when first used), streaming the answer. Quiz and flashcard requests use structured JSON
output. Chapter requests send the chapter's text (at most 80 pages).

## Backup and restore

A backup is a plain .zip: `manifest.json`, `state.json` (slice snapshots), `tables/<name>.json` for
every entity table, `blobs.json` plus `files/`, `covers/` and `assets/`. PDFs and images are stored
uncompressed (they already are); JSON is deflated. `BACKUP_TABLES` fails to compile if a new entity table
is not listed. The AI key is blanked on export, and on restore this device's key and storage status are kept.

Restore validates the whole archive first (format, versions, ids, sizes), asks for confirmation, stops
persistence in every tab, writes everything in one IndexedDB transaction (all or nothing), then reloads;
other tabs reload too. A reminder toast appears when the last backup is older than the chosen interval
(weekly by default), at most every three days.

## Accessibility and performance

Every page and overlay passes axe-core WCAG 2.1/2.2 AA checks in light, dark and sepia. Text colours are
chosen to stay above 4.5:1 on every surface they sit on. Tabs use `aria-selected`, radios `aria-checked`,
toggles `aria-pressed`. Triggers that show text put it first in their accessible name. Page turns and
search results are announced through live regions.

The startup bundle holds only the shell and the store. pdf.js, the reader, annotation geometry, Markdown
and KaTeX, the Anthropic SDK and the backup archive code all load on demand. The note preview renders
straight away, then waits for a pause in typing, and caches KaTeX output per formula.

## Commands and shortcuts

Every action is a `Command` in `CommandService`. The command palette (Ctrl/Cmd+K), the keyboard
dispatcher (including sequences such as `g l`) and the shortcuts sheet (`?`) all read the same registry.
Pages register their commands with their `DestroyRef`, so these exist only while the page is open.

## Testing

```
npm test             # Vitest: merge/migrations/selectors/fuzzy, curl geometry, spreads, search folding,
                     # page colours, annotation geometry/history/export, Markdown, SM-2, stats,
                     # Pomodoro, dictionary parsing, backup format + persistence integration
npm run build        # production build (budgets enforced)
```

The persistence integration tests run two independent app instances ("tabs") against one database.
They cover restart restore, row-level diffs, debouncing, cross-tab propagation, concurrent-edit merge,
and replay of the exit journal after a lost write.

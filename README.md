# Folio

**Live:** https://farves-folio.netlify.app

A calm, local-first PDF study reader: a bookshelf library, a book-like reader with a WebGL page curl,
annotations, notes and study tools. Everything is stored in your browser (IndexedDB). Nothing is uploaded.

## Run

```bash
npm install
npm start          # http://localhost:4200
npm test           # unit + persistence integration tests
npm run build      # production build in dist/folio
```

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Setup, store + persistence (hydration, autosave, journal, migrations, tab sync), theming, shell, library, import, storage | Done |
| 2 | Reader: PDF rendering, WebGL page curl, navigation, zoom, search, sidebar, full state restore | Done |
| 3 | Annotations, persisted undo/redo, export | Done |
| 4 | Notes (Markdown + KaTeX, quotes linked to pages), highlights dashboard, SM-2 flashcards, Pomodoro, goals/streaks/stats, dictionary + vocabulary, optional AI | Done |
| 5 | Backup/restore (.zip) with reminder, accessibility (WCAG 2.1 AA, axe-clean in all themes) and performance passes | Done |

## Tablets

Folio works with touch: swipe or drag a page corner to turn pages, pinch to zoom, long-press text to
highlight it. On touch screens buttons get larger tap targets, hover-only controls stay visible, and in
portrait the zoom, timer, focus and full-screen controls move into the reader's More (⋯) menu.

## Keyboard

Press `?` for every shortcut, or `Ctrl/Cmd+K` for the command palette.
Useful ones: `Ctrl/Cmd+O` add PDFs · `/` search · `v` grid/list · `g l` library · `g s` settings ·
`Shift+T` cycle theme · `Ctrl/Cmd+B` sidebar.

In the reader: `←/→` (also `Space`, `J/K`, `PgUp/PgDn`) turn pages · `Home/End` · `Ctrl/Cmd+G` go to page ·
`Ctrl/Cmd+F` search · `B` bookmark · `M` reading mode · `D` one/two pages · `P` page colour ·
`F` focus mode · `Shift+F` full screen · `Ctrl/Cmd +/−/0` zoom. Drag a page corner to turn it by hand.

Annotating: select text for the highlight toolbar, or `A` for the tool rail · `V` select · `H` highlight ·
`U` underline · `I` pen · `Shift+H` marker · `E` eraser · `L` lasso · `R` shapes · `T` text box · `N` sticky note ·
`S` stamp · `Shift+A` area · `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` undo/redo (kept across reloads) · `Del` delete ·
`Ctrl/Cmd+Shift+E` export or print.

Studying: `Shift+N` notes panel · `Shift+I` AI panel · `g n` notes · `g h` highlights · `g c` flashcards ·
`g v` vocabulary · `g t` stats · `Ctrl/Cmd+Shift+.` start/pause Pomodoro. In the note editor: `Ctrl/Cmd+B/I/E/M`
bold, italic, code, math. While reviewing cards: `Space` show answer, `1–4` grade, `Z` undo.
Drag a highlight (from the annotations list or the Highlights page) into a note to quote it with a link back to its page.

AI help is off by default. Turn it on in Settings → AI with your own Anthropic API key; it is stored only in
this browser, and page text is sent only when you ask for a summary, explanation, quiz or flashcards.

Back up from Settings → Storage & data (or the command palette: "Back up library now"). The .zip holds every PDF,
annotation, note, flashcard and setting, but never your AI key. Restoring replaces everything on this device.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for structure, data models and the persistence design.

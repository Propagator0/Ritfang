# Ritfang

Hesperus's personal Scrivener-like writing app for Arch Linux (KDE Plasma).
Private and strictly for his own use: don't add anything aimed at distribution,
and don't copy Scrivener's name, icons or artwork.

He writes prose and is learning to code. Comments and docs use plain language
and explain why, right where the thing happens. He judges how it feels to use;
you prove that it works.

## Decisions

- **Files are the truth.** A project is a folder with `project.json` and one HTML
  file per document, named by a random id that never changes.
- **Search reads every file, every time.** 500 documents (487,500 words) took
  about 50 ms, so there is no index to go stale. SQLite with FTS5 was the original
  plan; add it only if this ever feels slow, and only as an index that can be
  deleted without losing anything.
- **Going back to a snapshot takes a snapshot first.** Restoring a backup always
  makes a new project with its own id. Neither ever replaces anything.
- **Backups live outside the project** and are skipped if nothing changed. A failed
  backup is always reported, and never blocks opening or saving.
- **Text, synopsis and notes each have their own Autosaver**, and each can have
  several documents waiting. The status bar shows the worst of the three.
- **App-wide shortcuts are caught before the editor sees them** (Workspace.tsx),
  because TipTap has many of its own.
- **Only `core/` writes project files**, always through `safe_write`. It knows
  nothing about Tauri.
- **Every node can have both text and children.** There is no folder type.
- **Places are relative** (`before`, `after`, `inside`, `end`), never "position 7".
- **At most 50 levels.** serde_json refuses JSON nested over 128 deep, and each
  level uses two.
- **The trash is a separate list** that remembers where things were. Only things
  in the trash can be deleted, always after asking.
- **What is open or closed in the binder is only a view**, kept in localStorage.
- **Dragging follows the pointer itself.** The browser's own drag and drop goes
  through the desktop and is unreliable under Wayland.
- **Binder changes go through one queue** (`change` in Workspace.tsx), so fast key
  presses build on each other. Moving or trashing several is one step in `core`: all
  or nothing.
- **The long page is one editor** whose document is a row of `scene` nodes
  (scenes.ts). `seams` handles the keys that could cross a scene's edge, and its
  `filterTransaction` refuses anything that changes which scenes there are. Never
  weaken that second part: it's the net under everything else.
- **After an edit the cursor stays in the scene it was in.** Without that, holding
  Delete in an empty scene moved on and ate the next one.
- **Nothing may add changes on top of an undo** (steady.ts). TipTap did, and that could
  jam Ctrl+Z for good. Automatic links are off, partly for the same reason.
- **Scene titles are painted** (decorations and CSS), never part of the text.
- **`openPage` is the only way anything gets on the page.** It saves first, then
  reads, reads again if something was typed meanwhile, and swaps with `flushSync`.
  The same scene may be on the old page and the new one, so stale text here would
  mean lost words.
- **`locked` around anything that changes text from outside** (merge, going back to a
  snapshot), so nobody types into the old page in the meantime.
- **Merging keeps the originals** in the trash, and a snapshot of the first.
- **HTML for documents**, one block per line, with a UTF-8 header that `core`
  adds and removes. Whitespace is preserved exactly.
- **Text first, binder second** when adding. Unlisted documents that contain text
  are put back as "Recovered".
- **A missing document file is an error**, never an empty page.
- **One Ritfang per project**, enforced by a lock on `.lock`.
- **Unknown JSON fields are kept.** `format` goes up only when an older version
  would misread the project. It is now 2 (trash).
- **A single document has its own editor**, so undo can't cross documents. On the
  long page undo covers all of it, and starts over when the binder changes.
- **Compile (slice 7) has two stages:** Rust assembles the manuscript, then
  Pandoc (Typst for PDF) converts it. Plain text and HTML are done natively.
- The npm and Rust versions of Tauri packages must match (major.minor), or
  `tauri build` refuses. Update both together.

## Slices

Each one leaves a usable app and gets its own branch.

1. **Seed**: write in a few documents, safe saving, installable (done)
2. **Binder**: nesting, drag and drop, trash (done)
3. **Safety**: snapshots, automatic backups, inspector (synopsis,
   notes), project search, hideable panels (done)
4. **Scrivenings**: several documents as one continuous text, picking several,
   merging, and a row for the project itself in the binder (done)
5. **Views**: corkboard, outliner
6. **Finding**: collections, statistics
7. **Compile**: DOCX, PDF, EPUB, Markdown, text
8. **Homecoming**: import `.scriv` projects

Also wanted: splitting a document at the cursor, spellcheck, split view, research attachments, custom metadata,
labels and status, document templates, a quick-capture inbox.

## Before pushing

```sh
cargo test && cargo clippy --all-targets -- -D warnings && cargo fmt --check
npm test && npm run tauri build -- --no-bundle
xvfb-run -a python3 tests/robot.py /tmp/shots    # then look at the pictures
VITE_ROUNDS=500 npm test                         # after touching scenes.ts
```

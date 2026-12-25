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
- **Every node can have both text and children.** There is no folder type. Whatever has
  something inside looks like a folder. `kind` only picks the icon (and, for code, the
  letters).
- **The project's row is not a node.** It shows the overview, and with Ctrl+1 the whole
  book. A `View` remembers which (`mode`, `flow`), so pass that on when you open it again.
- **Four modes, one selection** (`Mode` in travel.ts). Cards, outline and overview load no
  text. `shelf` (localStorage) says how things with others inside them open.
- **Everything about cards and rows that can be worked out without a screen is in board.ts.**
- **Every drag goes through carry.ts**, except inside the binder and the overview. What can
  be dropped on says so with `data-drop`. The one being pulled needn't know what's there.
- **A place that depends on where things are is worked out in the queue** (`move` takes a
  function). Otherwise the second of two fast key presses starts from an old binder.
- **Goals**: a thing's own goal comes first, else what's inside it adds up. Only kinds text
  and code are the book (weigh.ts), for the day as well.
- **Words today are counted as they're typed on the page**, not by comparing the project
  with yesterday's. So moving, merging and going back to a snapshot don't count. A day ends
  at four in the morning (day.ts).
- **days.json is its own file**, because it's written all the time and can be lost without
  hurting a word. If it's damaged it's set aside and a new one is begun.
- **Words are counted in Rust and in TypeScript**, and both read tests/counting.json. Change
  one and the other's test fails.
- **A thought becomes a document in one step in `core`**, so it's never in both places or
  in neither.
- **Focus is painted**, like search marks. It never touches the text.
- **Word counts reach the binder by a context** (`Weights`), and the binder is memoized.
  Passing them down as props made every key press draw 500 rows again.
- **The middle part says how much room it has** (`data-room`, `data-tiny`), and style.css
  leaves things out. It has to work at 711 px, half of a 1422 px screen.
- **No buttons for things that don't work yet.** His design has more in it than the app.
- **A color with everything inside is said once**, on the parent (`color_inside`), and
  never copied to the children. The weaker version is worked out when drawing (tree.ts).
- **The eye is only a view** (localStorage). It must never decide what gets compiled.
- **Indents and tab stops are CSS in the document file**, in cm times `--zoom`. Only that
  exact shape is read back, so indents pasted from elsewhere stay out.
- **A tab stop is a `tab-size` for one single tab** (shape.ts), measured after each edit.
  WebKit counts from where the line starts, also when its first line is indented.
- **Zoom is `--zoom`, never CSS `zoom` or `transform`**, because those confuse the editor
  about where things are. So every size on the page is multiplied by it.
- **Ctrl+Shift+V reads the clipboard in Rust** (clipboard.rs): WebKit only hands over
  plain text there. It goes through the same function as an ordinary paste.
- **Raw line ends**: a block of code turned into text keeps "\n" until it's reopened. It
  is saved as `<br>`, so nothing is lost, but the fuzzer has to know.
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
  would misread the project. It is still 3: goals, thoughts and color names are only
  additions.
- **A single document has its own editor**, so undo can't cross documents. On the
  long page undo covers all of it, and starts over when the binder changes.
- **Compile (slice 8) has two stages:** Rust assembles the manuscript, then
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
5. **Comfort**: his first long list of wishes: the overview with sticky notes, ruler, zoom,
   paste options, emojis, colors, status, kinds, the eye, and his logo (done)
6. **Views**: his own design (seven screens, December 2026) became the desk: rail, cards,
   outline, goals and the triangle, focus, Ctrl+P, stray thoughts (done)
7. **Finding**: collections, more statistics
8. **Compile**: DOCX, PDF, EPUB, Markdown, text
9. **Homecoming**: import `.scriv` projects

From his design and still to come: Weave (threads through the scenes), the book maker
(with slice 8), tabs, comments, tracked changes, footnotes, links between documents, a cast.

Also wanted: splitting a document at the cursor, spellcheck, split view, research
attachments, custom metadata, document templates, a quick-capture inbox. He has more
ideas and will send them.

## Before pushing

```sh
cargo test && cargo clippy --all-targets -- -D warnings && cargo fmt --check
npm test && npm run tauri build -- --no-bundle
xvfb-run -a python3 tests/robot.py /tmp/shots    # then look at the pictures
VITE_ROUNDS=300 npm test                         # after touching scenes.ts
```

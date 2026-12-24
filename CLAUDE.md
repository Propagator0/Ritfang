# Ritfang

Hesperus's personal Scrivener-like writing app for Arch Linux (KDE Plasma).
Private and strictly for his own use: don't add anything aimed at distribution,
and don't copy Scrivener's name, icons or artwork.

He writes prose and is learning to code. Comments and docs use plain language
and explain why, right where the thing happens. He judges how it feels to use;
you prove that it works.

## Decisions

- **Files are the truth.** A project is a folder with `project.json` and one HTML
  file per document, named by a random id that never changes. SQLite (FTS5, trigram tokenizer) arrives in slice 6 as an
  index only: deleting it must never lose anything.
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
  presses build on each other.
- **HTML for documents**, one block per line, with a UTF-8 header that `core`
  adds and removes. Whitespace is preserved exactly.
- **Text first, binder second** when adding. Unlisted documents that contain text
  are put back as "Recovered".
- **A missing document file is an error**, never an empty page.
- **One Ritfang per project**, enforced by a lock on `.lock`.
- **Unknown JSON fields are kept.** `format` goes up only when an older version
  would misread the project. It is now 2 (trash).
- **Each document has its own editor**, so undo can't cross documents.
- **Compile (slice 7) has two stages:** Rust assembles the manuscript, then
  Pandoc (Typst for PDF) converts it. Plain text and HTML are done natively.
- The npm and Rust versions of Tauri packages must match (major.minor), or
  `tauri build` refuses. Update both together.

## Slices

Each one leaves a usable app and gets its own branch.

1. **Seed**: write in a few documents, safe saving, installable (done)
2. **Binder**: nesting, drag and drop, trash (done)
3. **Safety**: snapshots, automatic backups, inspector (synopsis, notes)
4. **Scrivenings**: several documents as one continuous text
5. **Views**: corkboard, outliner
6. **Finding**: search, collections, statistics
7. **Compile**: DOCX, PDF, EPUB, Markdown, text
8. **Homecoming**: import `.scriv` projects

Also wanted: spellcheck, split view, research attachments, custom metadata,
labels and status, document templates, a quick-capture inbox.

## Before pushing

```sh
cargo test && cargo clippy --all-targets -- -D warnings && cargo fmt --check
npm test && npm run tauri build -- --no-bundle
xvfb-run -a python3 tests/robot.py /tmp/shots    # then look at the pictures
```

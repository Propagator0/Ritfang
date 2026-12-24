# Ritfang

A writing app that treats a book as many small documents instead of one enormous
one. Made for one person's own use, on Arch Linux.

## Install

```sh
cd packaging
makepkg -si
```

The first build takes a few minutes. After that, Ritfang is in your app menu.

## Update

```sh
git pull
cd packaging
makepkg -si
```

## Where your writing lives

In `Documents/Ritfang`, unless you choose another place. One project is one
ordinary folder:

```
Tina.ritfang/
  project.json       the binder and the trash: titles, order, nesting
  docs/<id>.html     one file per document
  notes/<id>.txt     your notes about a document
  snapshots/<id>/    older versions of a document
```

The long names in `docs` are random on purpose. You can rename, move or nest a
document as much as you like and its file never has to change. `project.json`
says which title belongs to which file.

Any browser or text editor can open those files. If you edit a document in Kate, close the project in Ritfang first, or
Ritfang will save its own version over yours.

## Never losing anything

- **Saving** happens by itself, every second while you type.
- **Snapshots** are older versions of one document. Take one before you tear a
  scene apart. You can see what changed since, and go back. Going back first
  takes a snapshot of what you have now.
- **Backups** are zip files of the whole project, made when you open or close it
  and every half hour if anything changed. They are in
  `~/.local/share/is.ritfang.app/backups` until you choose another folder. That is
  the same disk as your projects, so an external drive or a synced folder is
  safer: Backups, at the bottom of the binder, then Change. If that drive isn't
  plugged in, backups go in the normal place until it is.
- **To get a backup back**, choose "Open a copy" in Backups, or "Open a backup" on
  the first screen. It becomes a new project and never replaces the old one.

## Keys

Anywhere:

| Keys | What they do |
|---|---|
| Ctrl+N | New document below this one |
| Ctrl+Shift+N | New document inside this one |
| Ctrl+F | Search the whole project |
| F9 | Show or hide the binder |
| F10 | Show or hide the inspector |
| Ctrl+Shift+S | Take a snapshot |
| Ctrl+S | Save now (it also saves by itself, every second while you type) |
| Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic, underline |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |

In the binder:

| Keys | What they do |
|---|---|
| Up, Down | Previous or next document |
| Right, Left | Open or close what's inside |
| Ctrl+Up, Ctrl+Down | Move it up or down |
| Ctrl+Right, Ctrl+Left | Move it into the one above, or back out |
| F2, or double-click | Rename |
| Delete | Move to trash (in the trash: delete forever, after asking) |
| Ctrl+Z | Undo a move or a trip to the trash |
| Enter, or just start typing | Go to the text |

When you drag, the middle of a row means "inside it" and the edges mean
"between". At the end of a nested part, pull left to come back out a level.

## If the window opens blank

That is usually WebKitGTK and the graphics driver disagreeing. Try:

```sh
WEBKIT_DISABLE_DMABUF_RENDERER=1 ritfang
```

## Finding your way around the code

```
core/        owns your writing: files, saving, the binder. No windows in here.
src-tauri/   the window, and the list of things the interface may ask core to do
src/         what you see (React and TypeScript)
  api.ts        every question the interface can ask
  autosave.ts   when to save
  Search.tsx    the search box and its results
  Inspector.tsx synopsis, notes and snapshots
  Workspace.tsx holds everything together: what's open, saving, undo
  Binder.tsx    the tree on the left: clicking, dragging, keys
  tree.ts       the thinking behind it: what would dropping here do?
  Editor.tsx    the page and its toolbar
  style.css     colors are at the top
tests/       a robot that uses the finished app
packaging/   turns it into an Arch package
```

## Tests

```sh
cargo test
npm test
```

You never need these to use Ritfang. They are for checking the code after a
change.

One test starts a small program that saves as fast as it can, then kills it at
a random moment, over and over, and checks that nothing already saved was lost.
It does that 60 times. To be extra cruel, say how many:

```sh
MURDERS=500 cargo test
```

The robot's instructions are at the top of `tests/robot.py`.

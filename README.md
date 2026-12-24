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
  project.json       the binder: titles and order
  docs/<id>.html     one file per document
```

Any browser or text editor can open those files. To back up a project, copy its
folder. If you edit a document in Kate, close the project in Ritfang first, or
Ritfang will save its own version over yours.

## Keys

| Keys | What they do |
|---|---|
| Ctrl+N | New document |
| Ctrl+S | Save now (it also saves by itself, every second while you type) |
| Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic, underline |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |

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
  Workspace.tsx binder, title, status bar
  Editor.tsx    the page and its toolbar
  style.css     colors are at the top
tests/       a robot that uses the finished app
packaging/   turns it into an Arch package
```

## Tests

```sh
cargo test                # files and saving, including killing it mid-save
npm test                  # autosave timing, and that reopening changes nothing
MURDERS=500 cargo test    # more killing
```

The robot's instructions are at the top of `tests/robot.py`.

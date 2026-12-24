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
  project.json       the binder and the trash: titles, order, nesting, colors,
                     status, synopses and sticky notes
  docs/<id>.html     one file per document
  notes/<id>.txt     your notes about a document
  snapshots/<id>/    older versions of a document
```

The long names in `docs` are random on purpose. You can rename, move or nest a
document as much as you like and its file never has to change. `project.json`
says which title belongs to which file.

Any browser or text editor can open those files. If you edit a document in Kate,
close the project in Ritfang first, or Ritfang will save its own version over yours.

## The overview

Click the project's name at the top of the binder. The whole book is there as a tree
that grows to the right, with the synopses on it. Click something to go there, pull it
somewhere else, or right-click it. Point at a card and a little yellow corner appears:
that sticks a note on the branch.

## Many scenes as one text

Press Ctrl+1 in the overview and the whole book is one long page. Or pick a few scenes
with Ctrl+click or Shift+click, and those are.

Press **Ctrl+1** in a scene to go out to everything around it, and again to come
back in. The cursor stays at the same word. A click on a scene's faint title goes
in too. Once you've gone out this way, clicking a chapter shows everything inside
it, until you come back in.

Every scene is still its own document and saves to its own file. Backspace at the
start of one does nothing: scenes only become one when you say so. To do that, pick
them, right-click, and choose Merge. The others go to the trash, still whole.

Ctrl+A selects the scene, and a second time the whole page.

Point at something in the binder and an eye appears. Shut it, and that document stays
out of the long page, along with everything inside it. Nothing else happens to it, and
its own page still opens when you click it.

## Colors, status and kinds

They are in the right-click menu, for one document or for several you've picked.

- **Color**, for just that one or with everything inside it. What's inside gets a weaker
  version, also things you move in there later. Something with a color of its own keeps
  it, if you give it one afterwards.
- **Status** is a circle that fills up: draft, first draft, revised, done.
- **Kind** changes the icon: text, code, research, person, place or idea. Code is also
  shown in the kind of letters code is written in.

## The ruler

It works like the one in LibreOffice Writer, and it's about the paragraph the cursor is
in, or all that you've selected.

- The lower handle on the left moves the whole paragraph in. The upper one moves only
  its first line, also out to the left, for lists like "1.", Tab, and the text.
- Click in the ruler to add a tab stop. Pull it off to remove it.
- The ends of the light part set how wide the text is, for the whole project.
- Hold Shift for smaller steps. Double-click a handle to put it back.

With several paragraphs selected, Tab moves them in and Shift+Tab moves them out.

## Pasting

Ctrl+V keeps bold, italics, headings and lists, and leaves the fonts, colors and other
junk from Word and the web behind. Ctrl+Shift+V asks how you want it (like the page, as
Markdown, or as plain text) and shows it first. It can take the emojis out too, and so
can the menu with the three dots, for text that's already on the page.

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
| Ctrl+1 | Out to everything around this document as one text, and back in |
| Ctrl+F | Search the whole project |
| Ctrl+Shift+V | Paste options |
| Ctrl++, Ctrl+-, Ctrl+0 | Larger, smaller, back to 100% (so does Ctrl with the mouse wheel) |
| Ctrl+Shift+R | Show or hide the ruler |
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
| Shift+Up, Shift+Down | Pick several |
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
  Editor.tsx    the page for one document, and the toolbar
  Flow.tsx      the long page for many
  Overview.tsx  the big tree with the sticky notes
  Ruler.tsx     the ruler, and shape.ts what it does to a paragraph
  paste.ts      the paste options, tidy.ts the cleaning, emoji.ts the emojis
  scenes.ts     what keeps the scenes on it apart, whatever you do
  style.css     colors are at the top
branding/    the mark and the wordmark, and the script that draws them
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

Another one throws random typing, cutting, pasting and undoing at the long page and
checks after every move that no scene lost a word it shouldn't have:

```sh
VITE_ROUNDS=300 npm test
```

(Much more than that at once needs a lot of memory. `VITE_FIRST=1000` starts somewhere
else and so tries other moves.)

The robot's instructions are at the top of `tests/robot.py`.

// The long page: many documents in one editor.
//
// Each document sits in its own `scene`, and the page is nothing but scenes in
// a row. Everything here is about one promise: whatever you type, paste, cut or
// undo, every word stays in the scene it belongs to, and there are always
// exactly the same scenes, in the same order.
//
// It is kept twice. First, the keys that could break it are handled properly.
// Second, in case one was missed, `seams` refuses any edit that would add, lose,
// join or reorder scenes. Refusing means nothing happens, which is annoying at
// worst. The alternative is a chapter quietly eaten.

import { type Editor, Extension, type Extensions, getSchema, Node } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Fragment, type Node as Doc, type ResolvedPos, Slice } from "@tiptap/pm/model";
import {
  AllSelection,
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { readInto, sharedExtensions, starterOptions, toHtml } from "./html";

export interface SceneText {
  id: string;
  html: string;
}

export interface SceneTitle {
  title: string;
  /** 0 for the outermost ones on this page. */
  level: number;
  /** Code looks like code here too. */
  kind: string;
}

const Page = Node.create({ name: "doc", topNode: true, content: "scene+" });

const Scene = Node.create({
  name: "scene",
  content: "block+",
  // ProseMirror's word for "edits don't cross my edges".
  isolating: true,
  selectable: false,
  addAttributes: () => ({
    id: { default: null, renderHTML: (a) => ({ "data-scene": a.id }) },
  }),
  // Pasted text can never bring a scene with it.
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ["section", { class: "scene", ...HTMLAttributes }, 0],
});

/** Where a scene is on the page. `start` and `end` are the inside of it. */
export interface Spot {
  id: string;
  node: Doc;
  start: number;
  end: number;
}

export function sceneSpots(doc: Doc): Spot[] {
  const spots: Spot[] = [];
  doc.forEach((node, offset) => {
    const start = offset + 1;
    spots.push({ id: node.attrs.id, node, start, end: start + node.content.size });
  });
  return spots;
}

/** The scene the cursor is in. */
export function sceneHere(state: EditorState): Spot | undefined {
  const { head } = state.selection;
  return sceneSpots(state.doc).find((s) => head <= s.end);
}

const sameScenes = (a: Doc, b: Doc) =>
  a.childCount === b.childCount &&
  a.children.every((scene, i) => scene.attrs.id === b.child(i).attrs.id);

/** The scenes whose text is different now. Untouched ones are the very same object. */
export function changedScenes(before: Doc, after: Doc): Doc[] {
  return after.children.filter((scene, i) => scene !== before.child(i) && !scene.eq(before.child(i)));
}

/** Does the selection reach from one scene into another? */
export function spansScenes({ selection: { $from, $to, empty } }: EditorState): boolean {
  if (empty) return false;
  return !$from.depth || !$to.depth || $from.index(0) !== $to.index(0);
}

/** Is every bit of one scene selected? */
function takesAll({ doc, selection: { from, to, empty } }: EditorState): boolean {
  return !empty && sceneSpots(doc).some((s) => coversScene(doc, s, from, to));
}

const coversScene = (doc: Doc, spot: Spot, from: number, to: number) =>
  from <= edgeOf(doc, spot, "start").from && to >= edgeOf(doc, spot, "end").to;

/**
 * Delete a selection that reaches across scenes: from each scene its own part,
 * and never a scene itself. One that was selected whole is left empty.
 */
export function deleteAcross(state: EditorState): Transaction {
  const { tr, doc, schema } = state;
  const { from, to } = state.selection;
  // Backwards, so deleting doesn't shift what still has to be deleted.
  for (const spot of sceneSpots(doc).reverse()) {
    const a = Math.max(from, spot.start);
    const b = Math.min(to, spot.end);
    if (a >= b) continue;
    if (coversScene(doc, spot, from, to)) {
      tr.replaceWith(spot.start, spot.end, schema.nodes.paragraph!.create());
    } else if (doc.textBetween(a, b, "\n", "x")) {
      // There's something in it, and not just the seam itself.
      tr.delete(a, b);
    }
  }
  const at = tr.doc.resolve(tr.mapping.map(from, -1));
  return tr.setSelection(Selection.near(at, 1)).scrollIntoView();
}

/** Is the cursor at the very first (or last) spot of its scene? */
function atSeam({ selection: { $head, empty } }: EditorState, side: "start" | "end"): boolean {
  if (!empty || !$head.parent.isTextblock) return false;
  const edge = side === "start" ? 0 : $head.parent.content.size;
  if ($head.parentOffset !== edge) return false;
  for (let depth = $head.depth - 1; depth > 0; depth--) {
    if ($head.index(depth) !== (side === "start" ? 0 : $head.node(depth).childCount - 1)) return false;
  }
  return true;
}

/** The first or last place for the cursor in a scene. */
function edgeOf(doc: Doc, spot: Spot, side: "start" | "end"): Selection {
  return side === "start"
    ? Selection.near(doc.resolve(spot.start), 1)
    : Selection.near(doc.resolve(spot.end), -1);
}

/** Ctrl+A takes this scene first, and everything the second time. */
function selectMore(view: EditorView): boolean {
  const { doc, selection, tr } = view.state;
  const here = sceneHere(view.state);
  if (!here) return false;
  const scene = TextSelection.between(
    edgeOf(doc, here, "start").$from,
    edgeOf(doc, here, "end").$to,
  );
  const hasIt = selection.from <= scene.from && selection.to >= scene.to;
  view.dispatch(tr.setSelection(hasIt ? new AllSelection(doc) : scene));
  return true;
}

/** Take the scenes off a piece of text that was copied or dragged. */
export function withoutScenes(slice: Slice): Slice {
  const blocks: Doc[] = [];
  let found = false;
  slice.content.forEach((node) => {
    if (node.type.name !== "scene") return void blocks.push(node);
    found = true;
    blocks.push(...node.children);
  });
  if (!found) return slice;
  // `open` counts how many levels are cut through at each end. One is gone now.
  const open = (n: number) => Math.max(0, n - 1);
  return new Slice(Fragment.from(blocks), open(slice.openStart), open(slice.openEnd));
}

const EDITING_KEYS = ["Backspace", "Delete", "Enter", "Dead", "Process", "Unidentified"];

const seams = () =>
  new Plugin({
    filterTransaction: (tr, state) => !tr.docChanged || sameScenes(state.doc, tr.doc),
    // An edit never carries the cursor off into a scene it wasn't in. Only undo may,
    // because it goes to wherever the thing it undoes is.
    appendTransaction(done, before, now) {
      if (!done.some((tr) => tr.docChanged) || done.some(isHistoryTransaction)) return null;
      const spots = sceneSpots(now.doc);
      const sceneAt = ($pos: ResolvedPos) => Math.min($pos.index(0), spots.length - 1);
      const [first, last] = [sceneAt(before.selection.$from), sceneAt(before.selection.$to)];
      const at = sceneAt(now.selection.$head);
      if (at >= first && at <= last) return null;
      const back = at > last ? edgeOf(now.doc, spots[last]!, "end") : edgeOf(now.doc, spots[first]!, "start");
      return now.tr.setSelection(back);
    },
    props: {
      transformPasted: withoutScenes,
      handleKeyDown(view, event) {
        if (event.key.toLowerCase() === "a" && event.ctrlKey && !event.altKey && !event.shiftKey) {
          return selectMore(view);
        }
        // At the end of a scene, Delete has nothing left to delete. Without this it
        // could move on into the next one, and holding it down would eat that too.
        if (event.key === "Delete" && atSeam(view.state, "end")) return true;
        const deletes = event.key === "Backspace" || event.key === "Delete";
        const ours = spansScenes(view.state) || (deletes && takesAll(view.state));
        if (!EDITING_KEYS.includes(event.key) || !ours) return false;
        view.dispatch(deleteAcross(view.state));
        // Backspace and Delete are done. The others go on to do their usual work,
        // now with an ordinary cursor.
        return deletes;
      },
      handleTextInput(view, _from, _to, text) {
        if (!spansScenes(view.state)) return false;
        view.dispatch(deleteAcross(view.state).insertText(text));
        return true;
      },
      handlePaste(view) {
        if (spansScenes(view.state)) view.dispatch(deleteAcross(view.state));
        return false;
      },
      handleDOMEvents: {
        cut(view, event) {
          const ours = spansScenes(view.state) || takesAll(view.state);
          if (!ours || !event.clipboardData) return false;
          const { dom, text } = view.serializeForClipboard(view.state.selection.content());
          event.preventDefault();
          event.clipboardData.clearData();
          event.clipboardData.setData("text/html", dom.innerHTML);
          event.clipboardData.setData("text/plain", text);
          view.dispatch(deleteAcross(view.state));
          return true;
        },
        dragstart(view, event) {
          // Dragging text that reaches across scenes has no sensible meaning.
          if (!spansScenes(view.state)) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });

/**
 * The last to be asked about a key. At the start of a scene, Backspace may still
 * have something to do, like turning a heading into plain text. But if nobody
 * wanted it, the browser would join the scene to the one above all by itself.
 */
const lastWord = () =>
  new Plugin({
    props: {
      handleKeyDown(view, { key }) {
        if (key !== "Backspace" || !atSeam(view.state, "start")) return false;
        const { tr, schema, selection } = view.state;
        const { parent } = selection.$head;
        const plain = schema.nodes.paragraph!;
        // An empty heading or a code block becomes ordinary text, as it would at the
        // top of a page. TipTap only does that for the top of the whole page.
        if (parent.type !== plain && (!parent.content.size || parent.type.spec.code)) {
          view.dispatch(tr.setBlockType(selection.from, selection.to, plain));
        }
        return true;
      },
    },
  });

// The faint titles between scenes are painted on, like search marks: they are
// never part of the text.

type Titles = ReadonlyMap<string, SceneTitle>;
const titleKey = new PluginKey<{ titles: Titles; painted: DecorationSet }>("titles");

function paintTitles(doc: Doc, titles: Titles) {
  const painted = sceneSpots(doc).map((s) => {
    const { title, level, kind } = titles.get(s.id) ?? { title: "", level: 0, kind: "text" };
    return Decoration.node(s.start - 1, s.end + 1, {
      "data-title": title,
      "data-level": String(Math.min(level, 2)),
      "data-kind": kind,
    });
  });
  return { titles, painted: DecorationSet.create(doc, painted) };
}

const titles = () =>
  new Plugin({
    key: titleKey,
    state: {
      init: () => ({ titles: new Map() as Titles, painted: DecorationSet.empty }),
      apply(tr, now) {
        const fresh: Titles | undefined = tr.getMeta(titleKey);
        if (fresh) return paintTitles(tr.doc, fresh);
        if (!tr.docChanged) return now;
        // Moving them along is quick, but a change that replaces a scene from edge to
        // edge, as some undos do, takes its title off. Then paint them again.
        const painted = now.painted.map(tr.mapping, tr.doc);
        const spots = sceneSpots(tr.doc);
        const there = new Set(painted.find().map((d) => `${d.from} ${d.to}`));
        const all = spots.every((s) => there.has(`${s.start - 1} ${s.end + 1}`));
        return all ? { ...now, painted } : paintTitles(tr.doc, now.titles);
      },
    },
    props: { decorations: (state) => titleKey.getState(state)?.painted },
  });

export function setTitles(editor: Editor, titles: Titles) {
  editor.view.dispatch(editor.state.tr.setMeta(titleKey, titles).setMeta("addToHistory", false));
}

export const flowExtensions: Extensions = [
  StarterKit.configure({ ...starterOptions, document: false, trailingNode: false }),
  Page,
  Scene,
  ...sharedExtensions,
  Extension.create({ name: "seams", priority: 1000, addProseMirrorPlugins: () => [seams(), titles()] }),
  Extension.create({ name: "lastWord", priority: 1, addProseMirrorPlugins: () => [lastWord()] }),
];

const schema = getSchema(flowExtensions);

/** Put documents next to each other as the contents of one long page. */
export function joinScenes(scenes: SceneText[]) {
  const scene = schema.nodes.scene!;
  const content = scenes.map(({ id, html }) => readInto(scene.create({ id }), html));
  return { type: "doc", content };
}

/** What to write to a scene's own file. The same as if it had been open alone. */
export const sceneHtml = (scene: Doc) => toHtml(scene);

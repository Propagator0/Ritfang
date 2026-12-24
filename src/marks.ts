// Lights up what you searched for in the open document. These marks are only
// painted on top: they are never part of your text and never saved.

import { Extension, type Editor } from "@tiptap/core";
import type { Node as Doc } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const key = new PluginKey<{ query: string; marks: DecorationSet }>("search");

/** Everywhere `query` is in the document, by the same rules as core/src/search.rs. */
export function findAll(doc: Doc, query: string): { from: number; to: number }[] {
  const words = query.trim();
  if (!words) return [];
  const pattern = new RegExp(words.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "giu");
  const found: { from: number; to: number }[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    // A line break takes up one position, so it has to be one letter here.
    const text = node.textBetween(0, node.content.size, undefined, "\n");
    for (const match of text.matchAll(pattern)) {
      const from = position + 1 + match.index;
      found.push({ from, to: from + match[0].length });
    }
    return false;
  });
  return found;
}

function paint(doc: Doc, query: string) {
  const marks = findAll(doc, query).map((f) => Decoration.inline(f.from, f.to, { class: "found" }));
  return { query, marks: DecorationSet.create(doc, marks) };
}

export const SearchMarks = Extension.create({
  name: "searchMarks",
  addProseMirrorPlugins: () => [
    new Plugin({
      key,
      state: {
        init: () => ({ query: "", marks: DecorationSet.empty }),
        apply(tr, now) {
          const query: string = tr.getMeta(key) ?? now.query;
          return tr.docChanged || query !== now.query ? paint(tr.doc, query) : now;
        },
      },
      props: { decorations: (state) => key.getState(state)?.marks },
    }),
  ],
});

export function markAll(editor: Editor, query: string) {
  if (key.getState(editor.state)?.query === query) return;
  editor.view.dispatch(editor.state.tr.setMeta(key, query).setMeta("addToHistory", false));
}

/**
 * Select the next place after the cursor, starting over at the end. `within` keeps it
 * to one part of the page. Returns false if there is nothing to go to.
 */
export function goToNext(
  editor: Editor,
  query: string,
  { fromStart = false, within = { start: 0, end: Infinity } } = {},
): boolean {
  const inside = (f: { from: number }) => f.from >= within.start && f.from < within.end;
  const all = findAll(editor.state.doc, query).filter(inside);
  const after = fromStart ? -1 : editor.state.selection.from;
  const next = all.find((f) => f.from > after) ?? all[0];
  if (!next) return false;
  const { tr, doc } = editor.state;
  editor.view.dispatch(tr.setSelection(TextSelection.create(doc, next.from, next.to)));
  center(editor, next.from);
  return true;
}

/** Scroll a place to the middle, where there is something to read around it. */
export function center(editor: Editor, position: number) {
  const { node } = editor.view.domAtPos(position);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  element?.scrollIntoView({ block: "center" });
}

// Focus: only the words. The paragraph you're in is bright and the rest steps back, and
// the line you write on stays at the same height while the page moves under it.
//
// Like search marks, this is only painted on. It never touches your text.

import { type Editor, Extension } from "@tiptap/core";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

const key = new PluginKey<boolean>("focus");

/** The block the cursor is in: a paragraph, or a whole list or quote. On the long page
 * blocks are one level deeper, because each scene is a box of its own. */
function paint(state: EditorState) {
  if (!key.getState(state)) return null;
  const { $head } = state.selection;
  const depth = state.schema.nodes.scene ? 2 : 1;
  if ($head.depth < depth) return null;
  const from = $head.before(depth);
  return DecorationSet.create(state.doc, [
    Decoration.node(from, from + $head.node(depth).nodeSize, { class: "now" }),
  ]);
}

/** Bring the line with the cursor to a bit above the middle. */
function level(view: EditorView) {
  const page = view.dom.closest(".scroll");
  if (!page) return;
  const line = view.coordsAtPos(view.state.selection.head);
  const box = page.getBoundingClientRect();
  page.scrollTop += (line.top + line.bottom) / 2 - (box.top + box.height * 0.46);
}

export const Focus = Extension.create({
  name: "focusMode",
  addProseMirrorPlugins() {
    // When you click somewhere, the page must not run away from under the mouse.
    let byMouse = false;
    return [
      new Plugin({
        key,
        state: { init: () => false, apply: (tr, on) => tr.getMeta(key) ?? on },
        props: {
          decorations: paint,
          handleDOMEvents: {
            mousedown: () => void (byMouse = true),
            keydown: () => void (byMouse = false),
          },
        },
        view: () => ({
          update(view, before) {
            const on = key.getState(view.state);
            if (!on || (byMouse && view.state.doc.eq(before.doc))) return;
            const moved = !view.state.selection.eq(before.selection) || !view.state.doc.eq(before.doc);
            if (moved || !key.getState(before)) level(view);
          },
        }),
      }),
    ];
  },
});

export function setFocus(editor: Editor, on: boolean) {
  if (!!key.getState(editor.state) === on) return;
  editor.view.dispatch(editor.state.tr.setMeta(key, on).setMeta("addToHistory", false));
}

// Two things TipTap does that a page for writing can't live with. Both were found by
// the fuzzer in scenes.test.ts.

import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, TextSelection } from "@tiptap/pm/state";

/**
 * Undo and redo do exactly what they say, and nothing gets added on top.
 *
 * TipTap has a housekeeping rule: when a whole page was selected and is empty now,
 * tidy up what's left. It also did that right after an undo. The undo history doesn't
 * know about such an extra change, so the older steps in it no longer fit, and
 * Ctrl+Z could get stuck for good.
 */
export const SteadyUndo = Extension.create({
  name: "steadyUndo",
  dispatchTransaction({ transaction, next }) {
    if (isHistoryTransaction(transaction)) transaction.setMeta("preventClearDocument", true);
    next(transaction);
  },
});

/**
 * Enter over several paragraphs deletes them and starts a new line. TipTap tries to do
 * both in one go, and when a list is only partly selected it fails and does nothing.
 */
export const SteadyEnter = Extension.create({
  name: "steadyEnter",
  priority: 900,
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        handleKeyDown(view, { key }) {
          const { selection, tr } = view.state;
          if (key !== "Enter" || !(selection instanceof TextSelection)) return false;
          if (!selection.$from.sameParent(selection.$to)) view.dispatch(tr.deleteSelection());
          return false; // now the usual Enter, with an ordinary cursor
        },
      },
    }),
  ],
});

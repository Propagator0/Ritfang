// The three ways to paste something with Ctrl+Shift+V.

import { type Editor, getHTMLFromFragment } from "@tiptap/core";
import type { Slice } from "@tiptap/pm/model";
import * as view from "@tiptap/pm/view";
import { marked } from "marked";
import type { Copied } from "./api";
import { withoutEmojis } from "./emoji";
import { deleteAcross, spansScenes } from "./scenes";

export type Way = "match" | "markdown" | "plain";

// The very function that an ordinary paste goes through. ProseMirror shares it, but
// forgets to mention it in its types.
const { __parseFromClipboard: parse } = view as unknown as {
  __parseFromClipboard: (
    view: view.EditorView,
    text: string,
    html: string | null,
    plain: boolean,
    context: Editor["state"]["selection"]["$from"],
  ) => Slice | null;
};

/** Does this look like it was written in Markdown? One sign could be a coincidence,
 * unless it's one that nobody writes by accident. */
export function looksLikeMarkdown(text: string): boolean {
  if (/^#{1,6} \S|^```|\*\*[^\s*][^*\n]*\*\*|\[[^\]\n]+\]\(https?:/m.test(text)) return true;
  const signs = text.match(/^(?:[-*+] |\d+\. |> )\S|(?<![\w*])[*_][^\s*_][^*_\n]*[*_](?![\w*])/gm);
  return (signs?.length ?? 0) > 1;
}

/** The way you most likely want. */
export function likelyWay({ text, html }: Copied): Way {
  // Chat windows and code editors also send HTML along, so look at the text first.
  if (text && looksLikeMarkdown(text)) return "markdown";
  return html ? "match" : "plain";
}

/** Turn what was copied into something that fits where the cursor is. */
export function prepare(
  editor: Editor,
  { text, html }: Copied,
  way: Way,
  noEmojis: boolean,
): Slice | null {
  const plain = (text ?? "").replace(/(?:\r?\n)+$/, "");
  const { $from } = editor.state.selection;
  const slice =
    way === "match" && html
      ? parse(editor.view, plain, html, false, $from)
      : way === "markdown" && !$from.parent.type.spec.code
        ? parse(editor.view, "", marked.parse(plain, { async: false }), false, $from)
        : parse(editor.view, plain, null, true, $from);
  return slice && noEmojis ? withoutEmojis(slice, editor.schema) : slice;
}

/** What it will look like. It has been through the editor's own rules, so there's
 * nothing in it that the page itself couldn't have. */
export const preview = (editor: Editor, slice: Slice) =>
  getHTMLFromFragment(slice.content, editor.schema);

export function insert(editor: Editor, slice: Slice) {
  if (spansScenes(editor.state)) editor.view.dispatch(deleteAcross(editor.state));
  // Without the mark of an ordinary paste, because that makes TipTap look for
  // Markdown and web addresses in it. You have just said how you want it.
  editor.view.dispatch(editor.state.tr.replaceSelection(slice).scrollIntoView());
}

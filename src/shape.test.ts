import { Editor as TipTap, type EditorOptions } from "@tiptap/core";
import { afterEach, expect, test } from "vitest";
import { extensions, parseOptions, toHtml } from "./html";
import { nextStop, reshape, shapeOf } from "./shape";

const opened: TipTap[] = [];
afterEach(() => opened.splice(0).forEach((e) => e.destroy()));
class Editor extends TipTap {
  constructor(options: Partial<EditorOptions>) {
    super(options);
    opened.push(this);
  }
}

const open = (content: string) => new Editor({ extensions, content, parseOptions });
const html = (e: Editor) => toHtml(e.state.doc);
const press = (e: Editor, key: string, shiftKey = false) =>
  e.view.someProp("handleKeyDown", (f) => f(e.view, new KeyboardEvent("keydown", { key, shiftKey })));

test("indents and tab stops are still there after closing and opening", () => {
  const editor = open("<p>eitt</p><h2>tvö</h2><p>þrjú</p>");
  editor.commands.setTextSelection({ from: 2, to: 8 });
  reshape(editor, () => ({ left: 1.25, first: -0.5, tabs: [6, 2.5, 6] }));
  const saved = html(editor);
  expect(saved).toContain('data-tabs="2.5 6"');
  expect(saved).toContain("<p>þrjú</p>");
  const again = open(saved);
  expect(html(again)).toBe(saved);
  for (const at of [0, 1]) {
    expect(shapeOf(again.state.doc.child(at))).toEqual({ left: 1.25, first: -0.5, right: 0, tabs: [2.5, 6] });
  }
  // Back to nothing means back to an ordinary paragraph.
  again.commands.setTextSelection({ from: 2, to: 8 });
  reshape(again, () => ({ left: 0, first: 0, tabs: [] }));
  expect(html(again)).toBe("<p>eitt</p>\n<h2>tvö</h2>\n<p>þrjú</p>\n");
});

test("somebody else's indents stay out", () => {
  const editor = open('<p style="margin-left: 3cm; text-indent: -18pt">Word</p>');
  expect(html(editor)).toBe("<p>Word</p>\n");
});

test("tab", () => {
  const editor = open("<p>eitt</p><p>tvö</p>");
  editor.commands.setTextSelection(3);
  expect(press(editor, "Tab")).toBe(true);
  expect(html(editor)).toBe("<p>ei\ttt</p>\n<p>tvö</p>\n");
  press(editor, "Tab", true);
  expect(html(editor)).toBe("<p>eitt</p>\n<p>tvö</p>\n");
  // Over several paragraphs it moves them all in, and Shift+Tab moves them out.
  editor.commands.selectAll();
  press(editor, "Tab");
  expect(shapeOf(editor.state.doc.child(1)).left).toBe(1.25);
  press(editor, "Tab", true);
  press(editor, "Tab", true);
  expect(html(editor)).toBe("<p>eitt</p>\n<p>tvö</p>\n");
});

test("in a list, tab means one level deeper", () => {
  const editor = open("<ul><li><p>a</p></li><li><p>b</p></li></ul>");
  editor.commands.setTextSelection(8);
  press(editor, "Tab");
  expect(html(editor).replaceAll("\n", "")).toContain("<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>");
  press(editor, "Tab"); // no deeper than that, but the cursor stays in the text
  expect(html(editor)).not.toContain("\t");
});

test("the next tab stop", () => {
  expect(nextStop([], 0)).toBe(1.25);
  expect(nextStop([], 1.2)).toBe(2.5); // too close to the first one to see
  expect(nextStop([3, 7], 0)).toBe(3);
  expect(nextStop([3, 7], 3)).toBe(7);
  expect(nextStop([3, 7], 7)).toBe(7.5);
  expect(nextStop([3, 7], -1)).toBe(0); // "1.", Tab, and then the text
});

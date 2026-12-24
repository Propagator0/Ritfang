import { Editor as TipTap, type EditorOptions } from "@tiptap/core";
import { afterEach, expect, test } from "vitest";
import { countWords, extensions, htmlToText, openHtml, parseOptions, toHtml } from "./html";
import { findAll, goToNext, markAll } from "./marks";

const opened: TipTap[] = [];
afterEach(() => opened.splice(0).forEach((e) => e.destroy()));
class Editor extends TipTap {
  constructor(options: Partial<EditorOptions>) {
    super(options);
    opened.push(this);
  }
}

const load = (content: string) => new Editor({ extensions, content: openHtml(content) }).state.doc;

test("saving and reopening changes nothing", () => {
  const html =
    "<pre><code>\n</code></pre>\n" +
    "<h2>Kafli  eitt</h2>\n" +
    "<p>Tvö  bil,   þrjú bil og <strong>feitt </strong><em> hallað</em> &lt;/p&gt; ðæþö</p>\n" +
    "<p></p>\n" +
    "<p>line<br>break</p>\n" +
    "<hr>\n" +
    "<blockquote><p>quote</p>\n</blockquote>\n" +
    "<ul><li><p>one</p>\n</li>\n<li><p>two</p>\n</li>\n</ul>\n";
  const once = load(html);
  expect(toHtml(once)).toBe(html);
  expect(load(toHtml(once)).toJSON()).toEqual(once.toJSON());
});

test("line breaks survive when code becomes ordinary text", () => {
  const html = "<pre><code>eitt\n  tvö</code></pre>\n<p>þrjú</p>\n";
  const editor = new Editor({ extensions, content: openHtml(html) });
  expect(toHtml(editor.state.doc)).toBe(html);
  editor.commands.setTextSelection(3);
  editor.commands.clearNodes();
  expect(toHtml(editor.state.doc)).toBe("<p>eitt<br>  tvö</p>\n<p>þrjú</p>\n");
});

test("enter over part of a list and what follows deletes it and starts a new line", () => {
  const editor = new Editor({ extensions, content: "<ul><li><p>eitt</p></li><li><p>tvö</p></li></ul><p>þrjú</p>", parseOptions });
  editor.commands.setTextSelection({ from: 5, to: 20 });
  editor.view.someProp("handleKeyDown", (f) =>
    f(editor.view, new KeyboardEvent("keydown", { key: "Enter" })),
  );
  expect(htmlToText(toHtml(editor.state.doc))).toBe("ei\njú");
});

test("counts words the way a writer would", () => {
  expect(countWords("")).toBe(0);
  expect(countWords("  Það var — einu sinni …\nKartafla don't ")).toBe(6);
});

test("finds words across bold, breaks and capitals, at the right positions", () => {
  const doc = load("<p>a<br>ÞJÓ<strong>fur</strong> þjófur</p><ul><li><p>Þjófur?</p></li></ul>");
  const found = findAll(doc, " þjófur ");
  expect(found.map((f) => doc.textBetween(f.from, f.to))).toEqual(["ÞJÓfur", "þjófur", "Þjófur"]);
  expect(findAll(doc, "?").length).toBe(1);
  expect(findAll(doc, "  ")).toEqual([]);
});

test("search marks never touch the text, and next goes round", () => {
  Element.prototype.scrollIntoView = () => {}; // the pretend browser has no scrolling
  const editor = new Editor({ extensions, content: "<p>x og x</p>", parseOptions });
  const before = toHtml(editor.state.doc);
  markAll(editor, "x");
  expect(editor.view.dom.querySelectorAll(".found").length).toBe(2);
  expect(toHtml(editor.state.doc)).toBe(before);
  const at = [true, false, false].map((fresh) => {
    goToNext(editor, "x", { fromStart: fresh });
    return editor.state.selection.from;
  });
  expect(at).toEqual([1, 6, 1]);
});

test("old versions are compared as plain words", () => {
  expect(htmlToText("<p>a <b>b</b><br>c</p>\n<p></p>\n<p>d &amp; e</p>\n")).toBe("a b\nc\nd & e");
});

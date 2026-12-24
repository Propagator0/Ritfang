import { Editor } from "@tiptap/core";
import { expect, test } from "vitest";
import { countWords, extensions, parseOptions, toHtml } from "./html";

const load = (content: string) => new Editor({ extensions, content, parseOptions }).state.doc;

test("saving and reopening changes nothing", () => {
  const html =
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

test("counts words the way a writer would", () => {
  expect(countWords("")).toBe(0);
  expect(countWords("  Það var — einu sinni …\nKartafla don't ")).toBe(6);
});

import { Editor as TipTap, type EditorOptions } from "@tiptap/core";
import { afterEach, expect, test } from "vitest";
import type { Copied } from "./api";
import { emojiParts, removeEmojis } from "./emoji";
import { extensions, parseOptions, toHtml } from "./html";
import { insert, likelyWay, looksLikeMarkdown, prepare, type Way } from "./paste";
import { flowExtensions, joinScenes, sceneHtml } from "./scenes";
import { tidyHtml } from "./tidy";

const opened: TipTap[] = [];
afterEach(() => opened.splice(0).forEach((e) => e.destroy()));
class Editor extends TipTap {
  constructor(options: Partial<EditorOptions>) {
    super(options);
    opened.push(this);
  }
}

function pasteInto(content: string, at: number, copied: Partial<Copied>, way: Way, noEmojis = false) {
  const editor = new Editor({ extensions, content, parseOptions });
  editor.commands.setTextSelection(at);
  const slice = prepare(editor, { text: null, html: null, ...copied }, way, noEmojis);
  if (slice) insert(editor, slice);
  // After a list there's always an empty line, so you can get out of it.
  return toHtml(editor.state.doc).trim().replace(/(<\/ul>\n)<p><\/p>$/, "$1").trim();
}

const cut = (line: string) =>
  emojiParts(line)
    .reverse()
    .reduce((l, [a, b]) => l.slice(0, a) + l.slice(b), line);

test("emojis go, and the space they stood in goes too", () => {
  expect(cut("Halló 😀 heimur")).toBe("Halló heimur");
  expect(cut("🚀 Af stað")).toBe("Af stað");
  expect(cut("Búið! 🎉🎉 🎊")).toBe("Búið!");
  expect(cut("a😀b")).toBe("ab");
  expect(cut("Jæja 😀, þá")).toBe("Jæja, þá");
  // Many signs that are one picture: a family, a flag, a skin tone, a keycap.
  expect(cut("x 👨‍👩‍👧‍👦 🇮🇸 👍🏽 1️⃣ ❤️ ⚠️ y")).toBe("x y");
  // And signs that belong in a text.
  const fine = "© 2026 ™ 1 # * → ★ ❦ — „Þetta“ … ½ é";
  expect(cut(fine)).toBe(fine);
});

test("a paragraph with only emojis disappears, but never the last one", () => {
  const editor = new Editor({
    extensions,
    content: "<p>eitt</p><p>🎉 🎉</p><ul><li><p>a</p></li><li><p>✅</p></li></ul><p><strong>🚀</strong> tvö</p>",
    parseOptions,
  });
  const { tr } = editor.state;
  expect(removeEmojis(tr)).toBe(3);
  editor.view.dispatch(tr);
  expect(toHtml(editor.state.doc).replaceAll("\n", "")).toBe(
    "<p>eitt</p><ul><li><p>a</p></li></ul><p>tvö</p>",
  );
  editor.commands.undo();
  expect(toHtml(editor.state.doc)).toContain("🚀");
  const alone = new Editor({ extensions, content: "<p>🎉</p>", parseOptions });
  const { tr: last } = alone.state;
  removeEmojis(last);
  expect(toHtml(last.doc)).toBe("<p></p>\n");
});

test("remove emojis in every scene of the long page, and only in the selection", () => {
  const scenes = [
    { id: "a", html: "<p>🎉</p>" },
    { id: "b", html: "<p>x 🎉 y</p><p>🎉 z</p>" },
  ];
  const editor = new Editor({ extensions: flowExtensions, content: joinScenes(scenes) });
  const { tr } = editor.state;
  removeEmojis(tr);
  editor.view.dispatch(tr);
  expect(editor.state.doc.children.map((s) => sceneHtml(s))).toEqual(["<p></p>\n", "<p>x y</p>\n<p>z</p>\n"]);
  editor.commands.undo();
  const part = editor.state.tr;
  removeEmojis(part, 7, 12);
  expect(part.doc.children.map((s) => sceneHtml(s))).toEqual(["<p>🎉</p>\n", "<p>x y</p>\n<p>🎉 z</p>\n"]);
});

test("the three ways to paste", () => {
  const text = "# Hattur\n\nHann er **blár** og _gamall_.\n\n- eitt\n- tvö\n";
  expect(pasteInto("<p></p>", 1, { text }, "markdown").replaceAll("\n", "")).toBe(
    "<h1>Hattur</h1><p>Hann er <strong>blár</strong> og <em>gamall</em>.</p><ul><li><p>eitt</p></li><li><p>tvö</p></li></ul>",
  );
  // Plain is plain: not even **this** becomes bold, and a web address is only letters.
  expect(pasteInto("<p>ab</p>", 2, { text: "**x** https://a.is" }, "plain")).toBe("<p>a**x** https://a.isb</p>");
  expect(pasteInto("<p>ab</p>", 2, { text: "x  y\nz\n" }, "plain")).toBe("<p>ax  y</p>\n<p>zb</p>");
  const html = '<p style="color:red;font-family:Comic Sans MS"><b>x</b> <font size=7>y</font></p>';
  expect(pasteInto("<p>ab</p>", 2, { text: "x y", html }, "match")).toBe("<p>a<strong>x</strong> yb</p>");
  expect(pasteInto("<p>ab</p>", 2, { text: "🚀 **x** 🎉" }, "markdown", true)).toBe("<p>a<strong>x</strong>b</p>");
  expect(pasteInto("<p>ab</p>", 2, { text: "" }, "plain")).toBe("<p>ab</p>");
  // A script is only something to throw away.
  expect(pasteInto("<p></p>", 1, { text: "a <img src=x onerror=alert(1)><script>b</script>" }, "markdown")).toBe("<p>a</p>");
});

test("guess the way", () => {
  expect(looksLikeMarkdown("Hann sagði - og hló - að 2 * 3 * 4 væri 24")).toBe(false);
  expect(looksLikeMarkdown("## Kafli")).toBe(true);
  expect(looksLikeMarkdown("- eitt\n- tvö")).toBe(true);
  expect(looksLikeMarkdown("- Hvað?\nHún leit upp.")).toBe(false);
  expect(looksLikeMarkdown("snake_case_name og __init__")).toBe(false);
  expect(likelyWay({ text: "a", html: "<b>a</b>" })).toBe("match");
  expect(likelyWay({ text: "a", html: null })).toBe("plain");
});

test("what Word and Google Docs leave on the clipboard", () => {
  const word = `<html><head><style>p.MsoNormal {margin:0cm}</style></head><body><!--StartFragment-->
<p class=MsoNormal>Fyrsta lína<br>
sem heldur&nbsp;áfram<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span
style='font-family:Symbol'><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp; </span></span></span><![endif]>eitt</p>
<p class=MsoListParagraphCxSpMiddle style='text-indent:-18.0pt;mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>a)<span>&nbsp;</span></span>dýpra</p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>tvö</p>
<!--EndFragment--></body></html>`;
  const clean = pasteInto("<p></p>", 1, { text: "x", html: word }, "match").replaceAll("\n", "");
  expect(clean).toBe(
    "<p>Fyrsta lína<br>sem heldur áfram</p><ul><li><p>eitt</p><ol><li><p>dýpra</p></li></ol></li><li><p>tvö</p></li></ul>",
  );
  const docs = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-size:11pt;font-weight:400;">Eitt</span></p><br><p dir="ltr"><span style="font-weight:700;">Tvö</span></p></b>`;
  expect(pasteInto("<p></p>", 1, { text: "x", html: docs }, "match")).toBe("<p>Eitt</p>\n<p><strong>Tvö</strong></p>");
});

test("what was copied in Ritfang itself is left alone", () => {
  const own = '<p data-pm-slice="1 1 []">a\u00A0 b</p><p></p>';
  expect(tidyHtml(own)).toBe(own);
});

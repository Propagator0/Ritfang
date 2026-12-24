import { type Content, Editor, type Extensions } from "@tiptap/core";
import { undoDepth } from "@tiptap/pm/history";
import { type Node as Doc, Slice } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, test, vi } from "vitest";
import { removeEmojis } from "./emoji";
import { extensions, openHtml, starterOptions, toHtml } from "./html";
import { insert, prepare, type Way } from "./paste";
import { changedScenes, flowExtensions, joinScenes, sceneHtml, sceneSpots, setTitles } from "./scenes";
import { reshape } from "./shape";

const BOOK = [
  { id: "a", html: "<p>Það var einu sinni</p>\n<p>kartafla.</p>\n" },
  { id: "b", html: "<p>Hún hét <strong>Tína</strong>.</p>\n" },
  { id: "empty", html: "" },
  { id: "c", html: "<h2>Kafli</h2>\n<ul><li><p>eitt</p>\n</li>\n<li><p>tvö</p>\n</li>\n</ul>\n" },
  { id: "d", html: "<blockquote><p>tilvitnun</p>\n</blockquote>\n<hr>\n<p>eftir<br>línu</p>\n" },
  { id: "e", html: "<p>Endir  með   bilum </p>\n" },
];

const opened: Editor[] = [];
afterEach(() => {
  opened.splice(0).forEach((e) => e.destroy());
  vi.useRealTimers();
});
function edit(extensions: Extensions, content: Content): Editor {
  if (typeof content === "string") content = openHtml(content);
  opened.push(new Editor({ extensions, content }));
  return opened.at(-1)!;
}

const page = (scenes = BOOK) => edit(flowExtensions, joinScenes(scenes));
const ids = (e: Editor) => sceneSpots(e.state.doc).map((s) => s.id);
const texts = (e: Editor) => sceneSpots(e.state.doc).map((s) => sceneHtml(s.node));
const spot = (e: Editor, id: string) => sceneSpots(e.state.doc).find((s) => s.id === id)!;
const letters = (doc: Doc, from: number, to: number) => doc.textBetween(from, to, "", "¶");

const atEndOf = (e: Editor, at: number) => at === Selection.atEnd(e.state.doc).to;

/** Press a key the way the browser would tell the editor about it. */
function press(e: Editor, key: string, mods: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", { key, ...mods });
  return !!e.view.someProp("handleKeyDown", (f) => f(e.view, event));
}

function type(e: Editor, text: string) {
  const { from, to } = e.state.selection;
  const usual = () => e.state.tr.insertText(text);
  const handled = e.view.someProp("handleTextInput", (f) => f(e.view, from, to, text, usual));
  if (!handled) e.view.dispatch(usual());
}

function paste(e: Editor, slice: Slice) {
  e.view.someProp("transformPasted", (f) => void (slice = f(slice, e.view, false)));
  const event = new Event("paste") as ClipboardEvent;
  if (e.view.someProp("handlePaste", (f) => f(e.view, event, slice, false))) return;
  e.view.dispatch(e.state.tr.replaceSelection(slice));
}

function cut(e: Editor): Record<string, string> {
  const clipboard: Record<string, string> = {};
  const clipboardData = {
    clearData() {},
    setData: (kind: string, data: string) => void (clipboard[kind] = data),
  };
  const event = { clipboardData, preventDefault() {} } as unknown as ClipboardEvent;
  const handled = e.view.someProp("handleDOMEvents", (h) => h.cut?.(e.view, event));
  if (!handled) e.view.dispatch(e.state.tr.deleteSelection()); // what the editor does by itself
  return clipboard;
}

const select = (e: Editor, from: number, to = from) =>
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, from, to)));

test("a text is read the same on the long page as alone", () => {
  const e = page();
  expect(ids(e)).toEqual(["a", "b", "empty", "c", "d", "e"]);
  e.state.doc.check();
  for (const { id, html } of BOOK) {
    const alone = edit(extensions, html);
    expect(sceneHtml(spot(e, id).node)).toBe(toHtml(alone.state.doc));
  }
});

test("only the scene you typed in needs saving", () => {
  const e = page();
  const before = e.state.doc;
  select(e, spot(e, "b").start + 1);
  type(e, "!");
  expect(changedScenes(before, e.state.doc).map((s) => s.attrs.id)).toEqual(["b"]);
  e.commands.undo();
  expect(changedScenes(before, e.state.doc)).toEqual([]);
});

test("backspace and delete stop at a seam", () => {
  const e = page();
  const before = e.state.doc;
  for (const { id } of BOOK) {
    const { start, end } = spot(e, id);
    e.view.dispatch(e.state.tr.setSelection(Selection.near(e.state.doc.resolve(end), -1)));
    if (e.state.selection instanceof TextSelection) {
      expect(press(e, "Delete")).toBe(true);
      expect(press(e, "Delete", { ctrlKey: true })).toBe(true);
    }
    e.view.dispatch(e.state.tr.setSelection(Selection.near(e.state.doc.resolve(start), 1)));
    expect(press(e, "Backspace", { ctrlKey: true })).toBe(true);
    expect(press(e, "Backspace")).toBe(true);
  }
  expect(ids(e)).toEqual(BOOK.map((s) => s.id));
  // The words are all there. (A list or quote may have become plain text.)
  expect(letters(e.state.doc, 0, e.state.doc.content.size)).toBe(
    letters(before, 0, before.content.size),
  );
});

test("holding down delete in an empty scene leaves the next one alone", () => {
  const e = page();
  const before = texts(e);
  select(e, spot(e, "empty").start + 1);
  for (let i = 0; i < 10; i++) press(e, "Delete");
  type(e, "hér");
  expect(texts(e)).toEqual(before.map((t, i) => (i === 2 ? "<p>hér</p>\n" : t)));
});

test("typing over several scenes keeps each one, and one undo brings it all back", () => {
  const e = page();
  const before = texts(e);
  select(e, spot(e, "a").start + 9, spot(e, "e").start + 6);
  type(e, "X");
  expect(texts(e)).toEqual([
    "<p>Það var X</p>\n",
    "<p></p>\n",
    "<p></p>\n",
    "<p></p>\n",
    "<p></p>\n",
    "<p>  með   bilum </p>\n",
  ]);
  expect(e.state.selection.empty).toBe(true);
  type(e, "Y"); // the cursor is right behind it
  expect(texts(e)[0]).toBe("<p>Það var XY</p>\n");
  e.commands.undo();
  expect(texts(e)).toEqual(before);
});

test("ctrl+A takes the scene first, then the book, and even that can be undone", () => {
  const e = page();
  const before = texts(e);
  select(e, spot(e, "c").start + 3);
  press(e, "a", { ctrlKey: true });
  expect(letters(e.state.doc, e.state.selection.from, e.state.selection.to)).toBe("Kaflieitttvö");
  press(e, "a", { ctrlKey: true });
  expect(e.state.selection).toBeInstanceOf(AllSelection);
  press(e, "Backspace");
  expect(ids(e)).toEqual(BOOK.map((s) => s.id));
  expect(texts(e)).toEqual(BOOK.map(() => "<p></p>\n"));
  e.commands.undo();
  expect(texts(e)).toEqual(before);
});

test("cut and paste across scenes moves the words and leaves the scenes", () => {
  const e = page();
  const from = spot(e, "a").start + 9;
  const to = spot(e, "b").start + 5;
  select(e, from, to);
  const copied = e.state.selection.content();
  const clipboard = cut(e);
  expect(clipboard["text/plain"]).toContain("kartafla.");
  expect(texts(e).slice(0, 2)).toEqual(["<p>Það var </p>\n", "<p>hét <strong>Tína</strong>.</p>\n"]);
  select(e, spot(e, "e").start + 1);
  paste(e, copied);
  expect(ids(e)).toEqual(BOOK.map((s) => s.id));
  expect(texts(e)[5]).toBe("<p>einu sinni</p>\n<p>kartafla.</p>\n<p>Hún Endir  með   bilum </p>\n");
});

test("titles are painted on and never saved", () => {
  const e = page();
  const before = texts(e);
  const names = (list: string[]) => new Map(BOOK.map((s, i) => [s.id, { title: list[i]!, level: i, kind: "text" }]));
  setTitles(e, names(["1", "2", "3", "4", "5", "6"]));
  const shown = () =>
    [...e.view.dom.children].map((s) => `${s.getAttribute("data-title")}${s.getAttribute("data-level")}`);
  expect(shown()).toEqual(["10", "21", "32", "42", "52", "62"]);
  select(e, spot(e, "a").start + 1, spot(e, "e").start + 1);
  press(e, "Backspace");
  type(e, "z");
  expect(shown()).toEqual(["10", "21", "32", "42", "52", "62"]);
  e.commands.undo();
  expect(texts(e)).toEqual(before);
});

test("the guard refuses what nobody thought of", () => {
  const e = page();
  const before = e.state.doc;
  const { schema, tr } = e.state;
  const b = spot(e, "b");
  const bad = [
    e.state.tr.delete(b.start - 1, b.end + 1),
    e.state.tr.delete(b.start - 3, b.start + 3),
    e.state.tr.join(b.start - 1),
    e.state.tr.insert(0, schema.nodes.scene!.create({ id: "new" }, schema.nodes.paragraph!.create())),
    e.state.tr.insert(e.state.doc.content.size, b.node),
    tr.replaceWith(b.start - 1, b.end + 1, spot(e, "a").node),
    e.state.tr.setNodeMarkup(b.start - 1, null, { id: "other" }),
  ];
  for (const t of bad) {
    expect(t.docChanged).toBe(true);
    e.view.dispatch(t);
    expect(e.state.doc).toBe(before);
  }
});

// ---------------------------------------------------------------------------
// The fuzzer. Random hands on the keyboard, checked after every single move.

function randomizer(seed: number) {
  // A small, repeatable source of randomness, so a failure can be replayed.
  return (n: number) => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) % Math.max(n, 1);
  };
}

type Random = ReturnType<typeof randomizer>;

const COMMANDS: Record<string, (e: Editor) => void> = {
  bold: (e) => e.commands.toggleBold(),
  strike: (e) => e.commands.toggleStrike(),
  heading: (e) => e.commands.toggleHeading({ level: 2 }),
  quote: (e) => e.commands.toggleBlockquote(),
  bullets: (e) => e.commands.toggleBulletList(),
  numbers: (e) => e.commands.toggleOrderedList(),
  rule: (e) => e.commands.setHorizontalRule(),
  code: (e) => e.commands.toggleCodeBlock(),
};

/**
 * Undo takes keys pressed within half a second of each other together, so time matters.
 * Here it's made up: sometimes a flurry of keys and sometimes a pause.
 */
function passTime(random: Random) {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"], now: 0 });
  vi.setSystemTime(Date.now() + [0, 40, 300, 900][random(4)]!);
}

/** TipTap itself gives up on a few odd moves. Then nothing may have changed. */
function move(...args: Parameters<typeof reallyMove>): string {
  const { doc } = args[0].state;
  try {
    return reallyMove(...args);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    expect(args[0].state.doc.eq(doc), error.message).toBe(true);
    return "gave up";
  }
}

const COPIED: [string, Way][] = [
  ["eitt\n\ntvö 🎉", "plain"],
  ["# 🎉\n\n- a\n- **b**\n\n```\nc\n```", "markdown"],
  ["<ul><li>a<li><p>🎉</p></ul><h2>b</h2><hr>", "match"],
  ["<i>c</i> 🎉", "match"],
];

/** Do something. Returns what it was, for the report when it goes wrong. */
function reallyMove(e: Editor, random: Random, clipboard: { slice?: unknown }, plain = false): string {
  // Some keys with Ctrl are left to the browser, which isn't here to do its part.
  const mods = { ctrlKey: random(4) === 0 && !plain, shiftKey: random(4) === 0 && !plain };
  switch (random(13)) {
    case 0:
    case 1: {
      const key = ["Backspace", "Delete"][random(2)]!;
      press(e, key, mods);
      return `${key} ${JSON.stringify(mods)}`;
    }
    case 2:
      press(e, "Enter", { shiftKey: mods.shiftKey });
      return "Enter";
    case 3:
      type(e, ["x", "þ", "-", " ", "🎉"][random(5)]!);
      return "type";
    case 4:
      clipboard.slice = e.state.selection.content().toJSON();
      return "copy";
    case 5:
      if (!e.state.selection.empty) clipboard.slice = e.state.selection.content().toJSON();
      cut(e);
      return "cut";
    case 6:
      if (clipboard.slice) paste(e, Slice.fromJSON(e.schema, clipboard.slice));
      return "paste";
    case 7:
      press(e, "Tab", { shiftKey: mods.shiftKey });
      return "Tab";
    case 8: {
      const [left, first, stop] = [random(4), random(3), random(3)];
      reshape(e, () => ({ left, first, tabs: stop ? [stop] : [] }));
      return "ruler";
    }
    case 9: {
      const { tr, selection } = e.state;
      if (removeEmojis(tr, selection.from, selection.to)) e.view.dispatch(tr);
      return "no emojis";
    }
    case 10: {
      const [text, way] = COPIED[random(COPIED.length)]!;
      const slice = prepare(e, { text, html: text }, way, random(2) === 0);
      if (slice) insert(e, slice);
      return `paste as ${way}`;
    }
    default: {
      const names = Object.keys(COMMANDS).filter((n) => !plain || n !== "code");
      const name = names[random(names.length)]!;
      COMMANDS[name]!(e);
      return name;
    }
  }
}

/** Back to the very beginning. An undo that does nothing must not count as one. */
function undoAll(e: Editor, what: string) {
  while (e.can().undo()) {
    const left = undoDepth(e.state);
    e.commands.undo();
    expect(undoDepth(e.state), `${what}: undo is stuck`).toBeLessThan(left);
  }
}

/** Put the cursor, or a selection, somewhere at random between two positions. */
function grab(e: Editor, random: Random, from: number, to: number) {
  const { doc, tr } = e.state;
  const places: number[] = [];
  const rules: number[] = [];
  for (let at = from; at <= to; at++) {
    const $at = doc.resolve(at);
    if ($at.parent.isTextblock) places.push(at);
    else if ($at.nodeAfter?.type.name === "horizontalRule" && at < to) rules.push(at);
  }
  const [one, two, kind] = [random(places.length), random(places.length), random(20)];
  if (kind === 0 && rules.length) {
    e.view.dispatch(tr.setSelection(NodeSelection.create(doc, rules[one % rules.length]!)));
  } else if (places.length) {
    const head = places[kind < 9 ? one : two]!;
    e.view.dispatch(tr.setSelection(TextSelection.create(doc, places[one]!, head)));
  }
}

// To let it run longer: VITE_ROUNDS=500 npm test. A different VITE_FIRST tries other moves.
const FIRST = Number(import.meta.env.VITE_FIRST ?? 1);
const LAST = FIRST + Number(import.meta.env.VITE_ROUNDS ?? 25) - 1;

test("random hands can't eat a scene", { timeout: 600_000 }, () => {
  for (let seed = FIRST; seed <= LAST; seed++) {
    const random = randomizer(seed);
    const e = page();
    setTitles(e, new Map());
    const clipboard = {};
    const log: string[] = [];
    for (let i = 0; i < 80; i++) {
      passTime(random);
      grab(e, random, 0, e.state.doc.content.size);
      if (random(25) === 0) press(e, "a", { ctrlKey: true });
      const { doc, selection } = e.state;
      const { from, to } = selection;
      const across = doc.resolve(from).index(0) !== doc.resolve(to).index(0);
      log.push(`${from}-${to}`, move(e, random, clipboard));
      const what = `seed ${seed}: ${log.slice(-6).join(", ")}`;

      const after = e.state.doc;
      // The cursor is still somewhere the selection was.
      const scene = Math.min(e.state.selection.$head.index(0), BOOK.length - 1);
      expect(scene, `${what}, cursor`).toBeGreaterThanOrEqual(doc.resolve(from).index(0));
      expect(scene, `${what}, cursor`).toBeLessThanOrEqual(doc.resolve(to).index(0));
      expect(ids(e), what).toEqual(BOOK.map((s) => s.id));
      after.check();
      expect(e.view.dom.querySelectorAll(".scene[data-title]").length, `${what}, titles`).toBe(BOOK.length);
      sceneSpots(doc).forEach((s, n) => {
        const now = after.child(n);
        // A scene the selection didn't touch is exactly as it was.
        if (s.end < from || s.start > to) expect(now.eq(s.node), `${what}, scene ${s.id}`).toBe(true);
        // Deleting across scenes takes what was selected and not a letter more.
        if (across && /^(Backspace|Delete|cut)/.test(log.at(-1)!)) {
          const kept =
            letters(doc, s.start, Math.min(Math.max(from, s.start), s.end)) +
            letters(doc, Math.max(Math.min(to, s.end), s.start), s.end);
          expect(letters(now, 0, now.content.size), `${what}, scene ${s.id}`).toBe(kept);
        }
      });

      if (random(6) === 0) {
        while (e.can().undo() && random(3)) e.commands.undo();
        expect(ids(e), `${what}, undo`).toEqual(BOOK.map((s) => s.id));
        if (random(2)) while (e.can().redo()) e.commands.redo();
        e.state.doc.check();
      }
    }
    undoAll(e, `seed ${seed}`);
    expect(texts(e), `seed ${seed}: undo everything`).toEqual(texts(page()));
    e.destroy();
  }
});

test("undo always finds the way back, on an ordinary page too", { timeout: 600_000 }, () => {
  for (let seed = FIRST; seed <= LAST; seed++) {
    const random = randomizer(seed * 3);
    const { html } = BOOK[seed % BOOK.length]!;
    const e = edit(extensions, html);
    const before = toHtml(e.state.doc);
    const clipboard = {};
    for (let i = 0; i < 80; i++) {
      passTime(random);
      grab(e, random, 0, e.state.doc.content.size);
      if (random(12) === 0) press(e, "a", { ctrlKey: true });
      move(e, random, clipboard);
      if (random(6) === 0) {
        while (e.can().undo() && random(3)) e.commands.undo();
        if (random(2)) while (e.can().redo()) e.commands.redo();
      }
    }
    undoAll(e, `seed ${seed}`);
    // Empty lines at the very end, like the one that lets you leave a list, may be
    // there or not.
    expect(toHtml(e.state.doc).replace(/(<p><\/p>\n)+$/, ""), `seed ${seed}`).toBe(
      before.replace(/(<p><\/p>\n)+$/, ""),
    );
    opened.splice(0).forEach((x) => x.destroy());
  }
});

test("editing inside a scene is the same as editing it alone", { timeout: 600_000 }, () => {
  // The ordinary page, minus the empty last line it adds after a list.
  const plain: Extensions = [
    StarterKit.configure({ ...starterOptions, trailingNode: false }),
    ...extensions.slice(1),
  ];
  for (let seed = FIRST; seed <= LAST; seed++) {
    const which = BOOK[seed % BOOK.length]!;
    const flow = page();
    const open = (content: string) => {
      if (opened.length > 1) opened.pop()!.destroy(); // the one it replaces
      return edit(plain, content);
    };
    let alone = open(which.html);
    const [r1, r2] = [randomizer(seed * 7), randomizer(seed * 7)];
    const [c1, c2] = [{}, {}];
    const log: string[] = [];
    for (let i = 0; i < 60; i++) {
      const s = spot(flow, which.id);
      grab(flow, r1, s.start, s.end);
      grab(alone, r2, 0, alone.state.doc.content.size);
      const { from, to, empty } = alone.state.selection;
      const all = !empty && from === Selection.atStart(alone.state.doc).from && atEndOf(alone, to);
      const inText = alone.state.selection instanceof TextSelection;
      const before = toHtml(alone.state.doc);
      const atEnd = empty && atEndOf(alone, to);
      log.push(`${from}-${to}`, move(flow, r1, c1, true));
      move(alone, r2, c2, true);
      // Known differences: Delete does nothing at a seam, and TipTap has its own ideas
      // when a whole page is selected. Start over from there.
      if (all || (atEnd && log.at(-1)!.startsWith("Delete"))) {
        alone = open(sceneHtml(spot(flow, which.id).node));
        continue;
      }
      const what = `seed ${seed} in ${which.id}: ${log.slice(-6).join(", ")}, from ${before}`;
      const scene = spot(flow, which.id);
      const op = log.at(-1)!;
      // The words must always be the same.
      const words = (doc: Doc) => letters(doc, 0, doc.content.size).replace(/[\s¶]/g, "");
      expect(words(scene.node), what).toBe(words(alone.state.doc));
      // For ordinary writing, everything else too. Moves that reshape blocks may leave
      // an empty line in another shape, because TipTap treats the very top of a page
      // a little differently. Then both go on from the same text.
      // A line break that came out of a block of code is still a plain "\n" until the
      // page is opened again. It looks the same and is saved the same, but it counts
      // as a letter that can be bold.
      let fresh = false;
      scene.node.descendants((n, _, parent) => {
        if (n.text?.includes("\n") && !parent!.type.spec.code) fresh = true;
      });
      const writing =
        !fresh &&
        (["type", "bold", "strike", "heading", "ruler"].includes(op) || (op === "Enter" && empty));
      // (Whether a line break itself is bold is something nobody can see.)
      const seen = (doc: Doc) =>
        toHtml(doc)
          .replace(/((?:<\/?(?:strong|em|s|u)>)+)<br>/g, "<br>$1")
          .replace(/<\/(strong|em|s|u)><\1>|<(strong|em|s|u)><\/\2>/g, "");
      if (writing && inText) expect(seen(scene.node), what).toBe(seen(alone.state.doc));
      if (!writing || sceneHtml(scene.node) !== toHtml(alone.state.doc)) {
        alone = open(sceneHtml(scene.node));
      }
    }
    opened.splice(0).forEach((e) => e.destroy());
  }
});

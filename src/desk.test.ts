import { describe, expect, it } from "vitest";
import sample from "../tests/counting.json";
import type { Manifest, Node } from "./api";
import { boardSections, outlineRows } from "./board";
import { daysUpTo, finishDay, pace, writersDay } from "./day";
import { best, match } from "./find";
import { countWords, extensions, openHtml } from "./html";
import { arrive, nextStop, NOWHERE, noteAt, type Stop, type Trail } from "./travel";
import { documentsText, PROJECT } from "./tree";
import { inTheBook, readNumber, weighAll } from "./weigh";
import { Editor } from "@tiptap/core";

const node = (id: string, more: Partial<Node> = {}): Node => ({ id, title: id, kind: "text", ...more });
const book = (binder: Node[], more: Partial<Manifest> = {}): Manifest => ({
  id: "p",
  title: "Bók",
  binder,
  ...more,
});

describe("words", () => {
  it("are counted the same here as in core", () => {
    // core/tests/desk.rs reads the same list.
    for (const [html, words] of sample as [string, number][]) {
      const editor = new Editor({ extensions, content: openHtml(html) });
      expect([html, countWords(editor.getText({ blockSeparator: "\n" }))]).toEqual([html, words]);
      editor.destroy();
    }
  });

  it("add up from the scenes to the book", () => {
    const m = book([
      node("one", { children: [node("a", { goal: 100 }), node("b", { goal: 50 })] }),
      node("two", { goal: 1000, children: [node("c", { goal: 10 })] }),
      node("notes", { kind: "research", goal: 7, children: [node("d")] }),
    ]);
    const counts = new Map(Object.entries({ one: 1, a: 20, b: 30, two: 5, c: 6, notes: 400, d: 40 }));
    const all = weighAll(m, counts);
    expect(all.get("one")).toEqual({ words: 51, goal: 150 });
    expect(all.get("two")).toEqual({ words: 11, goal: 1000 }); // its own goal comes first
    expect(all.get("notes")).toEqual({ words: 440, goal: 7 });
    expect(all.get(PROJECT)).toEqual({ words: 62, goal: 1150 }); // research isn't the book
    expect([...inTheBook(m)]).toEqual(["one", "a", "b", "two", "c"]); // and for the day, too
    expect(weighAll({ ...m, goal: 9 }, counts).get(PROJECT)!.goal).toBe(9);
    expect(weighAll(book([]), counts).get(PROJECT)).toEqual({ words: 0, goal: null });
  });

  it("come from documents, in parts if there are any", () => {
    expect(documentsText([])).toBe("0 documents");
    expect(documentsText([node("a")])).toBe("1 document");
    expect(documentsText([node("a", { children: [node("b"), node("c")] })])).toBe("2 documents in 1 part");
  });

  it("can be typed as a goal in more than one way", () => {
    for (const text of ["1000", "1,000", "1.000", " 1 000 ", "1k", "1K"]) {
      expect(readNumber(text)).toBe(1000);
    }
    for (const text of ["", "0", "-5", "many", "1e9x"]) expect(readNumber(text)).toBe(null);
  });
});

describe("back and forward", () => {
  const at = (id: string, mode: Stop["mode"] = "write"): Stop => ({ picked: [id], mode, flow: false, at: null });
  const walk = (...stops: Stop[]) => stops.reduce(arrive, NOWHERE);
  const ids = (t: Trail) => t.stops.map((s) => s.picked[0]);
  const all = () => true;

  it("remembers the way and forgets what was ahead", () => {
    let trail = walk(at("a"), at("b"), at("c"));
    trail = { ...trail, now: nextStop(trail, -1, all) };
    expect(trail.stops[trail.now]!.picked).toEqual(["b"]);
    expect(nextStop(trail, 1, all)).toBe(2);
    trail = arrive(trail, at("d"));
    expect(ids(trail)).toEqual(["a", "b", "d"]);
    expect(nextStop(trail, 1, all)).toBe(-1);
  });

  it("doesn't count the same place twice, but another view of it is another place", () => {
    const trail = walk(at("a"), at("a"), at("a", "cards"), at("a", "cards"));
    expect(trail.stops.map((s) => s.mode)).toEqual(["write", "cards"]);
    expect(noteAt(trail, "x").stops[1]!.at).toBe("x");
    expect(noteAt(NOWHERE, "x")).toEqual(NOWHERE);
  });

  it("skips what's gone, and never ends up where it already is", () => {
    const trail = walk(at("a"), at("gone"), at("a"));
    expect(nextStop(trail, -1, (s) => s.picked[0] !== "gone")).toBe(-1);
    expect(nextStop(trail, -1, all)).toBe(1);
  });

  it("doesn't grow forever", () => {
    const trail = walk(...Array.from({ length: 250 }, (_, i) => at(String(i))));
    expect([trail.stops.length, trail.now, ids(trail).at(-1)]).toEqual([100, 99, "249"]);
  });
});

describe("a day", () => {
  it("lasts until four in the morning", () => {
    expect(writersDay(new Date(2026, 11, 26, 1, 30))).toBe("2026-12-25");
    expect(writersDay(new Date(2026, 11, 26, 4, 0))).toBe("2026-12-26");
    expect(writersDay(new Date(2027, 0, 1, 0, 5))).toBe("2026-12-31");
  });

  it("has other days before it", () => {
    expect(daysUpTo("2027-01-02", 4)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(daysUpTo("2027-03-30", 5)[0]).toBe("2027-03-26");
  });

  it("gives you a pace, and an end in sight", () => {
    const today = "2026-12-25";
    expect(pace({}, today)).toBe(0);
    expect(pace({ [today]: 300 }, today)).toBe(300); // you began today
    expect(pace({ "2026-12-24": 100, [today]: 300 }, today)).toBe(200);
    expect(pace({ "2026-01-01": 9999, [today]: 700 }, today)).toBe(100);
    expect(pace({ [today]: -50 }, today)).toBe(0);
    expect(finishDay(1000, 100, today)!.getDate()).toBe(4);
    expect(finishDay(0, 100, today)).toBe(null);
    expect(finishDay(1000, 0, today)).toBe(null);
  });
});

describe("the board", () => {
  const m = book([
    node("loose"),
    node("one", { color: "green", color_inside: true, children: [node("a", { status: "done" }), node("b", { color: "red" })] }),
    node("two", { children: [node("c", { status: "done", children: [node("deep")] })] }),
    node("after"),
    node("last"),
  ]);
  const none: ReadonlySet<string> = new Set();
  const cards = (s: ReturnType<typeof boardSections>) => s.map((x) => x.cards.map((c) => c.node.id).join(" "));

  it("makes headings of what has something inside, and keeps the order of the book", () => {
    const all = boardSections(m, [PROJECT], "part", none);
    expect(all.map((s) => s.part?.node.id)).toEqual([undefined, "one", "two", undefined]);
    expect(cards(all)).toEqual(["loose", "a b", "c", "after last"]);
    expect(all.flatMap((s) => s.cards.map((c) => c.nth))).toEqual([1, 2, 3, 4, 5, 6]);
    // A new card at the end of the first row goes after it, not at the end of the book.
    expect(all.map((s) => s.end)).toEqual([
      { after: "loose" },
      { inside: "one" },
      { inside: "two" },
      { after: "last" },
    ]);
  });

  it("has somewhere to put the first card", () => {
    expect(cards(boardSections(book([]), [PROJECT], "part", none))).toEqual([""]);
    expect(boardSections(m, ["a"], "part", none)).toMatchObject([{ cards: [], end: { inside: "a" } }]);
  });

  it("shows several picked things as cards, also the ones with something inside", () => {
    expect(cards(boardSections(m, ["last", "one"], "part", none))).toEqual(["one last"]);
  });

  it("knows a color that was given to the parent", () => {
    const all = boardSections(m, [PROJECT], "color", none);
    expect(all.map((s) => s.color)).toEqual(["red", "green", null]);
    expect(cards(all)).toEqual(["b", "a", "loose c after last"]);
    // A color you gave a name to is there from the start, so you can drop things on it.
    const named = boardSections({ ...m, color_names: { blue: "Ást" } }, [PROJECT], "color", none);
    expect(named.find((s) => s.color === "blue")!.cards).toEqual([]);
  });

  it("always shows every status, and loses no card", () => {
    const all = boardSections(m, [PROJECT], "status", none);
    expect(all.length).toBe(5);
    expect(all.find((s) => s.status === "done")!.cards.map((c) => c.node.id)).toEqual(["a", "c"]);
    expect(all.flatMap((s) => s.cards).length).toBe(6);
  });

  it("lays out the same things as an outline", () => {
    const weights = weighAll(m, new Map(Object.entries({ a: 5, b: 50, last: 20 })));
    const rows = (order: Parameters<typeof outlineRows>[2], folded: string[] = []) =>
      outlineRows(m, [PROJECT], order, new Set(folded), none, weights, new Map([["c", "x"], ["b", "2026-01-02T03:04:05Z"]]));
    expect(rows("book").map((r) => `${r.depth}${r.node.id}`)).toEqual([
      "0loose", "0one", "1a", "1b", "0two", "1c", "2deep", "0after", "0last",
    ]);
    // What's folded away keeps its number, so the rest don't change theirs.
    expect(rows("book", ["one"]).map((r) => [r.node.id, r.nth])).toContainEqual(["after", 5]);
    // In any other order it's only the scenes, also the folded ones.
    expect(rows("words", ["one"]).map((r) => r.node.id)).toEqual(["b", "last", "a", "loose", "deep", "after"]);
    expect(rows("touched")[0]!.node.id).toBe("b");
    expect(rows("status")[0]!.node.id).toBe("a");
  });
});

describe("go to", () => {
  it("finds things without the accents", () => {
    expect(match("atridi", "Atriði 3")).toBeGreaterThan(0);
    expect(match("thjofur aefing", "Æfing með þjófur")).toBeGreaterThan(0);
    expect(match("éa", "Ea")).toBeGreaterThan(0);
    expect(match("nothing", "Atriði 3")).toBe(0);
    expect(match("3 xyz", "Atriði 3")).toBe(0); // every word has to be there
  });

  it("puts the closest first and leaves the rest in order", () => {
    const names = ["The Potato", "Potato", "Hot potatoes", "Potato Thief", "A repotatoed field"];
    expect(best("potato", names, (n) => n, 9)).toEqual([
      "Potato", "Potato Thief", "The Potato", "Hot potatoes", "A repotatoed field",
    ]);
    expect(best("", names, (n) => n, 2)).toEqual(names.slice(0, 2));
  });
});

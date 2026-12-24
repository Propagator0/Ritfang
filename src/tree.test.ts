import { expect, test } from "vitest";
import type { Manifest, Node } from "./api";
import {
  binderRows,
  dropAt,
  neighbor,
  outermost,
  pageFor,
  placesOf,
  PROJECT,
  PROJECT_CLOSED,
  rowsBetween,
  step,
  trashRows,
} from "./tree";

const node = (id: string, ...children: Node[]): Node => ({ id, title: id, kind: "text", children });

// a
//   b
//   c
//     d
// e
const manifest: Manifest = {
  id: "m",
  title: "m",
  binder: [node("a", node("b"), node("c", node("d"))), node("e")],
  trash: [{ node: node("x", node("y")) }],
};
const rows = binderRows(manifest, new Set(["a", "c"]));
const none = new Set<string>();

test("closed nodes hide what is inside them", () => {
  expect(rows.map((r) => `${r.id}${r.depth}`)).toEqual(["project0", "a1", "b2", "c2", "d3", "e1"]);
  expect(binderRows(manifest, new Set(["c"])).map((r) => r.id)).toEqual([PROJECT, "a", "e"]);
  expect(binderRows(manifest, new Set([PROJECT_CLOSED])).map((r) => r.id)).toEqual([PROJECT]);
  expect(trashRows(manifest, none).map((r) => r.id)).toEqual(["trash"]);
  expect(trashRows(manifest, new Set(["trash"])).map((r) => r.id)).toEqual(["trash", "x"]);
});

test("tree lines run past and end in the right places", () => {
  const draw = (r: (typeof rows)[number]) =>
    r.trail.map((on) => (on ? "│ " : "  ")).join("") + (r.depth ? (r.last ? "└ " : "├ ") : "");
  const m = { ...manifest, binder: [node("a", node("b", node("c")), node("d", node("e")))] };
  const all = binderRows(m, new Set(["a", "b", "d"]));
  expect(all.map((r) => draw(r) + r.id)).toEqual(["project", "└ a", "  ├ b", "  │ └ c", "  └ d", "    └ e"]);
});

test("the middle of a row is inside it, the edges are between", () => {
  expect(dropAt(rows, 2, 0.5, 1, none)?.place).toEqual({ inside: "b" });
  expect(dropAt(rows, 2, 0.1, 1, none)?.place).toEqual({ before: "b" });
  expect(dropAt(rows, 2, 0.9, 1, none)?.place).toEqual({ before: "c" });
  // Just under an open parent means first inside it.
  expect(dropAt(rows, 1, 0.9, 1, none)?.place).toEqual({ before: "b" });
  expect(dropAt(rows, 6, 0, 1, none)?.place).toEqual({ after: "e" });
});

test("the project's row takes things in, and nothing goes above it", () => {
  expect(dropAt(rows, 0, 0.5, 1, none)).toEqual({ place: "end", into: PROJECT });
  for (const y of [0, 0.1, 0.9]) {
    expect(dropAt(rows, 0, y, 0, none)).toEqual({ place: { before: "a" }, line: { gap: 1, depth: 1 } });
  }
  const empty = binderRows({ ...manifest, binder: [] }, none);
  expect(dropAt(empty, 1, 0, 0, none)?.place).toBe("end");
});

test("under a nested part, going sideways picks the level", () => {
  const under = (level: number) => dropAt(rows, 4, 0.9, level, none);
  expect(under(6)).toEqual({ place: { after: "d" }, line: { gap: 5, depth: 3 } });
  expect(under(3)?.place).toEqual({ after: "d" });
  expect(under(2)?.place).toEqual({ after: "c" });
  expect(under(1)?.place).toEqual({ before: "e" });
  expect(under(-3)?.place).toEqual({ before: "e" });
});

test("nothing can be dropped inside itself, but it can step out", () => {
  const c = new Set(["c", "d"]);
  expect(dropAt(rows, 4, 0.5, 1, c)).toBeNull();
  expect(dropAt(rows, 3, 0.9, 1, c)).toBeNull();
  expect(dropAt(rows, 4, 0.9, 3, c)?.place).toEqual({ after: "c" });
  expect(dropAt(rows, 4, 0.9, 1, c)?.place).toEqual({ before: "e" });
  // With a shallower one dragged along, it's still about the one right above.
  expect(dropAt(rows, 4, 0.9, 3, new Set(["c", "d", "e"]))).toBeNull();
});

test("ctrl and arrows", () => {
  expect(step(manifest, "c", "ArrowUp")).toEqual({ before: "b" });
  expect(step(manifest, "c", "ArrowDown")).toBeNull();
  expect(step(manifest, "c", "ArrowRight")).toEqual({ inside: "b" });
  expect(step(manifest, "c", "ArrowLeft")).toEqual({ after: "a" });
  expect(step(manifest, "a", "ArrowLeft")).toBeNull();
  expect(step(manifest, "x", "ArrowUp")).toBeNull();
});

test("where things are, in words that still work when putting them back", () => {
  expect(placesOf(manifest, ["b"])).toEqual([{ id: "b", place: { before: "c" } }]);
  expect(placesOf(manifest, ["c"])).toEqual([{ id: "c", place: { after: "b" } }]);
  expect(placesOf(manifest, ["d"])).toEqual([{ id: "d", place: { inside: "c" } }]);
  expect(placesOf(manifest, ["x"])).toEqual([]);
  // b's old neighbor c is gone too, so b can only say who it was inside of.
  expect(placesOf(manifest, ["b", "c"])).toEqual([
    { id: "b", place: { inside: "a" } },
    { id: "c", place: { after: "b" } },
  ]);
  expect(placesOf(manifest, ["a", "e"])).toEqual([
    { id: "a", place: "end" },
    { id: "e", place: { after: "a" } },
  ]);
});

test("who to show when something disappears", () => {
  expect(neighbor(rows, ["a"])).toBe("e");
  expect(neighbor(rows, ["e"])).toBe("d");
  expect(neighbor(rows, ["b", "c", "d"])).toBe("e");
  expect(neighbor(rows, ["a", "b", "c", "d", "e"])).toBeNull();
  expect(neighbor(binderRows({ ...manifest, binder: [node("a")] }, none), ["a"])).toBeNull();
});

test("what belongs on the page", () => {
  const page = (picked: string[], flow = false, ...hidden: string[]) =>
    pageFor(manifest, picked, flow, new Set(hidden)).join("");
  expect(page(["a"])).toBe("a");
  expect(page(["a"], true)).toBe("abcd");
  expect(page(["b"], true)).toBe("b");
  expect(page([PROJECT], true)).toBe("abcde");
  expect(page([PROJECT])).toBe(""); // the overview has no text on it
  // Several, in binder order whatever order you clicked in.
  expect(page(["e", "b"])).toBe("be");
  expect(page(["e", "c"])).toBe("cde");
  // Picked inside it yourself? Then exactly that.
  expect(page(["a", "d"])).toBe("ad");
  expect(page(["x"], true)).toBe("xy");
  expect(page(["gone"])).toBe("");

  // The eye takes something out, with all that's in it, unless you point right at it.
  expect(page([PROJECT], true, "b")).toBe("acde");
  expect(page([PROJECT], true, "c")).toBe("abe");
  expect(page([PROJECT], true, "a", "e")).toBe("");
  expect(page(["a"], true, "c")).toBe("ab");
  expect(page(["c"], true, "a", "c")).toBe("cd");
  expect(page(["c", "e"], true, "c", "d")).toBe("ce");
});

test("colors and eyes reach down to what's inside", () => {
  const paint = (n: Node): Node => ({
    ...n,
    children: n.children?.map(paint),
    ...(n.id === "a" ? { color: "blue" as const, color_inside: true } : {}),
    ...(n.id === "c" ? { color: "red" as const } : {}),
  });
  const painted = { ...manifest, binder: manifest.binder.map(paint) };
  const all = binderRows(painted, new Set(["a", "c"]), new Set(["c"]));
  const look = (id: string) => {
    const { color, weak, hidden } = all.find((r) => r.id === id)!;
    return [color, !!weak, hidden];
  };
  expect(look("a")).toEqual(["blue", false, undefined]);
  expect(look("b")).toEqual(["blue", true, undefined]);
  expect(look("c")).toEqual(["red", false, "itself"]);
  expect(look("d")).toEqual([undefined, false, "along"]);
  expect(look("e")).toEqual([undefined, false, undefined]);
});

test("picking a range, and what comes along by itself", () => {
  expect(rowsBetween(rows, "d", "b")).toEqual(["b", "c", "d"]);
  expect(rowsBetween(rows, PROJECT, "b")).toEqual(["a", "b"]);
  expect(outermost(manifest, ["e", "d", "c"])).toEqual(["c", "e"]);
});

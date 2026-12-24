import { expect, test } from "vitest";
import type { Manifest, Node } from "./api";
import { binderRows, dropAt, neighbor, placeOf, step, trashRows } from "./tree";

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
  expect(rows.map((r) => `${r.id}${r.depth}`)).toEqual(["a0", "b1", "c1", "d2", "e0"]);
  expect(binderRows(manifest, new Set(["c"])).map((r) => r.id)).toEqual(["a", "e"]);
  expect(trashRows(manifest, none).map((r) => r.id)).toEqual(["trash"]);
  expect(trashRows(manifest, new Set(["trash"])).map((r) => r.id)).toEqual(["trash", "x"]);
});

test("tree lines run past and end in the right places", () => {
  const draw = (r: (typeof rows)[number]) =>
    r.trail.map((on) => (on ? "│ " : "  ")).join("") + (r.depth ? (r.last ? "└ " : "├ ") : "");
  const m = { ...manifest, binder: [node("a", node("b", node("c")), node("d", node("e")))] };
  const all = binderRows(m, new Set(["a", "b", "d"]));
  expect(all.map((r) => draw(r) + r.id)).toEqual(["a", "├ b", "│ └ c", "└ d", "  └ e"]);
});

test("the middle of a row is inside it, the edges are between", () => {
  expect(dropAt(rows, 1, 0.5, 0, none)?.place).toEqual({ inside: "b" });
  expect(dropAt(rows, 1, 0.1, 0, none)?.place).toEqual({ before: "b" });
  expect(dropAt(rows, 1, 0.9, 0, none)?.place).toEqual({ before: "c" });
  // Just under an open parent means first inside it.
  expect(dropAt(rows, 0, 0.9, 0, none)?.place).toEqual({ before: "b" });
  expect(dropAt(rows, 5, 0, 0, none)?.place).toEqual({ after: "e" });
  expect(dropAt([], 0, 0, 0, none)?.place).toBe("end");
});

test("under a nested part, going sideways picks the level", () => {
  const under = (level: number) => dropAt(rows, 3, 0.9, level, none);
  expect(under(5)).toEqual({ place: { after: "d" }, line: { gap: 4, depth: 2 } });
  expect(under(2)?.place).toEqual({ after: "d" });
  expect(under(1)?.place).toEqual({ after: "c" });
  expect(under(0)?.place).toEqual({ before: "e" });
  expect(under(-3)?.place).toEqual({ before: "e" });
});

test("nothing can be dropped inside itself, but it can step out", () => {
  const c = new Set(["c", "d"]);
  expect(dropAt(rows, 3, 0.5, 0, c)).toBeNull();
  expect(dropAt(rows, 2, 0.9, 0, c)).toBeNull();
  expect(dropAt(rows, 3, 0.9, 2, c)?.place).toEqual({ after: "c" });
  expect(dropAt(rows, 3, 0.9, 0, c)?.place).toEqual({ before: "e" });
});

test("ctrl and arrows", () => {
  expect(step(manifest, "c", "ArrowUp")).toEqual({ before: "b" });
  expect(step(manifest, "c", "ArrowDown")).toBeNull();
  expect(step(manifest, "c", "ArrowRight")).toEqual({ inside: "b" });
  expect(step(manifest, "c", "ArrowLeft")).toEqual({ after: "a" });
  expect(step(manifest, "a", "ArrowLeft")).toBeNull();
  expect(step(manifest, "x", "ArrowUp")).toBeNull();
});

test("where things are and who is next to them", () => {
  expect(placeOf(manifest, "b")).toEqual({ before: "c" });
  expect(placeOf(manifest, "c")).toEqual({ after: "b" });
  expect(placeOf(manifest, "d")).toEqual({ inside: "c" });
  expect(placeOf(manifest, "x")).toBeNull();
  expect(neighbor(rows, "a")).toBe("e");
  expect(neighbor(rows, "e")).toBe("d");
  expect(neighbor(binderRows({ ...manifest, binder: [node("a")] }, none), "a")).toBeNull();
});

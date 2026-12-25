// Which cards are on the board, and which rows are in the outline. No screen needed.

import type { Color, Manifest, Node, Place, Status } from "./api";
import { COLORS, STATUS_ORDER, statusRank } from "./labels";
import { colorOf, findNode, inOrder, PROJECT } from "./tree";
import type { Weight } from "./weigh";

/** A node, and what it takes over from the ones it's inside. */
export interface Thing {
  node: Node;
  /** Which one it is, counted the way the book goes. */
  nth: number;
  color?: Color;
  weak?: boolean;
  hidden?: boolean;
}

export type Group = "part" | "color" | "status";

export interface Section {
  key: string;
  /** What the heading is about. A run of loose cards between two parts has none. */
  part?: Thing;
  /** On a board by color or by status: which one. Null is "none". */
  color?: Color | null;
  status?: Status | null;
  cards: Thing[];
  /** Where a new card at the end of it goes. */
  end: Place;
}

/** Colors and shut eyes are said once, on whatever they're about. Work out what that
 * means for everything inside. */
export function paintAll(manifest: Manifest, hidden: ReadonlySet<string>): Map<string, Omit<Thing, "nth">> {
  const all = new Map<string, Omit<Thing, "nth">>();
  function paint(nodes: Node[], around: Color | undefined, shut: boolean) {
    for (const node of nodes) {
      const { color, weak, inside } = colorOf(node, around);
      const isHidden = shut || hidden.has(node.id);
      all.set(node.id, { node, color, weak, hidden: isHidden });
      paint(node.children ?? [], inside, isHidden);
    }
  }
  paint(manifest.binder, undefined, false);
  return all;
}

/** The things to lay out when these are picked: what's inside the one, or the several. */
export function thingsIn(manifest: Manifest, picked: string[]): { nodes: Node[]; end: Place } {
  if (picked.includes(PROJECT)) return { nodes: manifest.binder, end: "end" };
  if (picked.length === 1) {
    const id = picked[0]!;
    return { nodes: findNode(manifest, id)?.children ?? [], end: { inside: id } };
  }
  const nodes = inOrder(manifest, picked).flatMap((id) => findNode(manifest, id) ?? []);
  const last = nodes.at(-1);
  return { nodes, end: last ? { after: last.id } : "end" };
}

/**
 * The board. Whatever has something inside becomes a heading with its cards below it.
 * What lies loose between two of those is a row of cards without a heading.
 */
export function boardSections(
  manifest: Manifest,
  picked: string[],
  group: Group,
  hidden: ReadonlySet<string>,
): Section[] {
  const { nodes, end } = thingsIn(manifest, picked);
  const painted = paintAll(manifest, hidden);
  let count = 0;
  const thing = (node: Node, nth: number): Thing => ({ ...painted.get(node.id)!, nth });

  const parts: Section[] = [];
  const several = picked.length > 1;
  for (const node of nodes) {
    if (node.children?.length && !several) {
      parts.push({
        key: node.id,
        part: thing(node, 0),
        cards: node.children.map((child) => thing(child, ++count)),
        end: { inside: node.id },
      });
      continue;
    }
    let loose = parts.at(-1);
    if (!loose || loose.part) {
      loose = { key: `loose ${node.id}`, cards: [], end };
      parts.push(loose);
    }
    loose.cards.push(thing(node, ++count));
    loose.end = { after: node.id };
  }
  if (!parts.length) parts.push({ key: "loose", cards: [], end });
  if (group === "part") return parts;

  const cards = parts.flatMap((p) => p.cards);
  if (group === "status") {
    return [...STATUS_ORDER, null].map((status) => ({
      key: `status ${status}`,
      status,
      cards: cards.filter((c) => (c.node.status ?? null) === status),
      end,
    }));
  }
  const used = COLORS.filter((c) => manifest.color_names?.[c] || cards.some((card) => card.color === c));
  return [...used, null].map((color) => ({
    key: `color ${color}`,
    color,
    cards: cards.filter((c) => (c.color ?? null) === color),
    end,
  }));
}

export type Order = "book" | "words" | "status" | "touched";

export interface OutlineRow extends Thing {
  /** 0 is the outermost here. */
  depth: number;
  hasChildren: boolean;
  open: boolean;
  /** What it's inside, for when the rows are out of order. */
  within?: string;
}

/** The outline. In the order of the book it's a tree; in any other, a list of scenes. */
export function outlineRows(
  manifest: Manifest,
  picked: string[],
  order: Order,
  folded: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
  weights: ReadonlyMap<string, Weight>,
  touched: ReadonlyMap<string, string>,
): OutlineRow[] {
  const { nodes } = thingsIn(manifest, picked);
  const painted = paintAll(manifest, hidden);
  const deep = picked.length < 2;
  let count = 0;
  const rows: (OutlineRow & { shown: boolean })[] = [];
  function add(list: Node[], depth: number, shown: boolean, within?: string) {
    for (const node of list) {
      const children = deep ? (node.children ?? []) : [];
      const hasChildren = children.length > 0;
      const open = hasChildren && !folded.has(node.id);
      const nth = hasChildren ? 0 : ++count;
      rows.push({ ...painted.get(node.id)!, nth, depth, hasChildren, open, within, shown });
      add(children, depth + 1, shown && open, node.title);
    }
  }
  add(nodes, 0, true);
  if (order === "book") return rows.filter((r) => r.shown);

  const value = (r: OutlineRow) =>
    order === "words"
      ? (weights.get(r.node.id)?.words ?? 0)
      : order === "status"
        ? statusRank(r.node.status)
        : Date.parse(touched.get(r.node.id) ?? "") || 0;
  return rows
    .filter((r) => !r.hasChildren)
    .map((r) => ({ ...r, depth: 0 }))
    .sort((a, b) => value(b) - value(a) || a.nth - b.nth);
}

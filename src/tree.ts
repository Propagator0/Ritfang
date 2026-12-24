// Everything about the shape of the binder that can be worked out without a
// screen: which rows are visible, and what dropping something here would mean.

import type { Manifest, Node, Place } from "./api";

export const TRASH = "trash";

/** One visible line in the binder. */
export interface Row {
  id: string;
  title: string;
  /** 0 is the top level. */
  depth: number;
  parent: string | null;
  hasChildren: boolean;
  open: boolean;
  inTrash: boolean;
  /** The last one among its siblings, so its tree line ends here. */
  last: boolean;
  /** For each column further left: does an ancestor's tree line pass through? */
  trail: boolean[];
}

/** The tree flattened into the lines you see. Closed nodes hide what's inside. */
export function binderRows(manifest: Manifest, open: ReadonlySet<string>): Row[] {
  return flatten(manifest.binder, open, 0, null, false, []);
}

/** The trash's own line, and what's in it if it is open. */
export function trashRows(manifest: Manifest, open: ReadonlySet<string>): Row[] {
  const nodes = (manifest.trash ?? []).map((t) => t.node);
  const isOpen = nodes.length > 0 && open.has(TRASH);
  const top: Row = {
    id: TRASH,
    title: "Trash",
    depth: 0,
    parent: null,
    hasChildren: nodes.length > 0,
    open: isOpen,
    inTrash: true,
    last: true,
    trail: [],
  };
  return isOpen ? [top, ...flatten(nodes, open, 1, TRASH, true, [])] : [top];
}

function flatten(
  nodes: Node[],
  open: ReadonlySet<string>,
  depth: number,
  parent: string | null,
  inTrash: boolean,
  trail: boolean[],
): Row[] {
  return nodes.flatMap((n, i) => {
    const children = n.children ?? [];
    const hasChildren = children.length > 0;
    const isOpen = hasChildren && open.has(n.id);
    const last = i === nodes.length - 1;
    const row = {
      id: n.id,
      title: n.title,
      depth,
      parent,
      hasChildren,
      open: isOpen,
      inTrash,
      last,
      trail,
    };
    if (!isOpen) return [row];
    const below = depth ? [...trail, !last] : trail; // the top level has no lines
    return [row, ...flatten(children, open, depth + 1, n.id, inTrash, below)];
  });
}

/** The way to a node, from the top down to the node itself. Empty if it isn't there. */
export function pathTo(nodes: Node[], id: string): Node[] {
  for (const node of nodes) {
    if (node.id === id) return [node];
    const below = pathTo(node.children ?? [], id);
    if (below.length) return [node, ...below];
  }
  return [];
}

export const trashedNodes = (m: Manifest) => (m.trash ?? []).map((t) => t.node);

export function findNode(manifest: Manifest, id: string): Node | undefined {
  return pathTo([...manifest.binder, ...trashedNodes(manifest)], id).at(-1);
}

export const isTrashed = (m: Manifest, id: string) => pathTo(trashedNodes(m), id).length > 0;

/** A node's id and the ids of everything inside it. */
export function idsIn(node: Node): string[] {
  return [node.id, ...(node.children ?? []).flatMap(idsIn)];
}

function family(manifest: Manifest, id: string) {
  const path = pathTo(manifest.binder, id);
  if (!path.length) return null;
  const parent = path.at(-2);
  const siblings = parent?.children ?? manifest.binder;
  const index = siblings.findIndex((n) => n.id === id);
  return { parent, before: siblings[index - 1], after: siblings[index + 1] };
}

/** Words for where a node is now, so it can be put back there. Null if it isn't in the binder. */
export function placeOf(manifest: Manifest, id: string): Place | null {
  const f = family(manifest, id);
  if (!f) return null;
  if (f.before) return { after: f.before.id };
  if (f.after) return { before: f.after.id };
  return f.parent ? { inside: f.parent.id } : "end";
}

/** Where Ctrl+arrow moves a node. Null if it can't go that way. */
export function step(manifest: Manifest, id: string, key: string): Place | null {
  const f = family(manifest, id);
  if (!f) return null;
  switch (key) {
    case "ArrowUp":
      return f.before ? { before: f.before.id } : null;
    case "ArrowDown":
      return f.after ? { after: f.after.id } : null;
    case "ArrowRight":
      return f.before ? { inside: f.before.id } : null;
    case "ArrowLeft":
      return f.parent ? { after: f.parent.id } : null;
    default:
      return null;
  }
}

/** What to show when `id` disappears: the next line, or else the one above. */
export function neighbor(rows: Row[], id: string): string | null {
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0) return null;
  const depth = rows[at]!.depth;
  const next = rows.slice(at + 1).find((r) => r.depth <= depth);
  return next?.id ?? rows[at - 1]?.id ?? null;
}

export interface Drop {
  place: Place;
  /** Dropping into a node lights it up. */
  into?: string;
  /** Dropping between lines draws a line above row `gap`, indented to `depth`. */
  line?: { gap: number; depth: number };
}

/**
 * What would dropping here do?
 *
 * The middle of a row means "inside it"; the edges mean "between". Below the
 * last line of a nested part there are several honest answers: in there with
 * the others, or back out next to the parent. `level` decides, and it follows
 * the mouse sideways.
 *
 * @param index  the row under the mouse; rows.length means below them all
 * @param y      how far down that row, from 0 to 1
 * @param level  how deep the mouse is asking for
 * @param moving the dragged node and everything inside it
 */
export function dropAt(
  rows: Row[],
  index: number,
  y: number,
  level: number,
  moving: ReadonlySet<string>,
): Drop | null {
  const row = rows[index];
  if (row && y > 0.25 && y < 0.75) {
    return moving.has(row.id) ? null : { place: { inside: row.id }, into: row.id };
  }
  const gap = row && y >= 0.75 ? index + 1 : index;
  const above = rows[gap - 1];
  const below = rows[gap];

  // Inside the thing being dragged there's nowhere to go.
  if (below && moving.has(below.id) && above && moving.has(above.id)) return null;

  const shallowest = below?.depth ?? 0;
  let deepest = Math.max(shallowest, above?.depth ?? 0);
  if (above && moving.has(above.id)) {
    // Right under the dragged thing: no deeper than the thing itself.
    deepest = Math.max(shallowest, Math.min(...rows.filter((r) => moving.has(r.id)).map((r) => r.depth)));
  }
  const depth = Math.min(Math.max(level, shallowest), deepest);
  const line = { gap, depth };
  if (below && depth === below.depth) return { place: { before: below.id }, line };

  // Climb from the row above to whichever ancestor sits on that level.
  let anchor = above;
  while (anchor && anchor.depth > depth) {
    const parent: string | null = anchor.parent;
    anchor = rows.find((r) => r.id === parent);
  }
  return { place: anchor ? { after: anchor.id } : "end", line };
}

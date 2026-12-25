// Everything about the shape of the binder that can be worked out without a
// screen: which rows are visible, and what dropping something here would mean.

import type { Color, Kind, Manifest, Node, Place, Status } from "./api";

export const TRASH = "trash";
/** The project itself, at the top of the binder. Picking it shows the whole book. */
export const PROJECT = "project";
/** In the set of open rows, this means the project's row is closed. */
export const PROJECT_CLOSED = "project-closed";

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
  kind: Kind;
  status?: Status;
  /** Its own color, or a weaker one from something it's inside. */
  color?: Color;
  weak?: boolean;
  /** Left out of the long page: this one itself, or something it's inside. */
  hidden?: "itself" | "along";
}

const NOTHING: ReadonlySet<string> = new Set();

/** What a row takes over from the ones it's inside. */
interface Around {
  color?: Color;
  hidden?: boolean;
}

/** The color of a node, and what it hands on to the ones inside it. */
export function colorOf(node: Node, around: Color | undefined) {
  const color = node.color ?? around;
  return {
    color,
    weak: !!color && !node.color,
    inside: node.color ? (node.color_inside ? node.color : undefined) : around,
  };
}

/** The project's own line, and below it the tree flattened into the lines you see.
 * Closed nodes hide what's inside. */
export function binderRows(
  manifest: Manifest,
  open: ReadonlySet<string>,
  hidden: ReadonlySet<string> = NOTHING,
): Row[] {
  const hasChildren = manifest.binder.length > 0;
  const top: Row = {
    id: PROJECT,
    title: manifest.title,
    depth: 0,
    parent: null,
    hasChildren,
    open: hasChildren && !open.has(PROJECT_CLOSED),
    inTrash: false,
    last: true,
    trail: [],
    kind: "text",
  };
  return top.open ? [top, ...flatten(manifest.binder, open, 1, PROJECT, false, [], hidden)] : [top];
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
    kind: "text",
  };
  return isOpen ? [top, ...flatten(nodes, open, 1, TRASH, true, [], NOTHING)] : [top];
}

function flatten(
  nodes: Node[],
  open: ReadonlySet<string>,
  depth: number,
  parent: string | null,
  inTrash: boolean,
  trail: boolean[],
  hidden: ReadonlySet<string>,
  around: Around = {},
): Row[] {
  return nodes.flatMap((n, i) => {
    const children = n.children ?? [];
    const hasChildren = children.length > 0;
    const isOpen = hasChildren && open.has(n.id);
    const last = i === nodes.length - 1;
    const { color, weak, inside } = colorOf(n, around.color);
    const itself = hidden.has(n.id);
    const row: Row = {
      id: n.id,
      title: n.title,
      depth,
      parent,
      hasChildren,
      open: isOpen,
      inTrash,
      last,
      trail,
      kind: n.kind,
      status: n.status,
      color,
      weak,
      hidden: itself ? "itself" : around.hidden ? "along" : undefined,
    };
    if (!isOpen) return [row];
    const next = { color: inside, hidden: itself || around.hidden };
    return [
      row,
      ...flatten(children, open, depth + 1, n.id, inTrash, [...trail, !last], hidden, next),
    ];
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

/** "7 documents in 2 parts". A part is whatever has something inside, like a folder. */
export function documentsText(nodes: Node[]): string {
  let scenes = 0;
  let parts = 0;
  (function look(list: Node[]) {
    for (const { children } of list) {
      if (children?.length) parts += 1;
      else scenes += 1;
      look(children ?? []);
    }
  })(nodes);
  const some = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  return some(scenes, "document") + (parts ? ` in ${some(parts, "part")}` : "");
}

const everyId = (nodes: Node[]) => nodes.flatMap(idsIn);

/** The same ids, in the order of the binder. */
export function inOrder(manifest: Manifest, ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  return everyId(manifest.binder).filter((id) => wanted.has(id));
}

/**
 * Which documents belong on the page when these are picked in the binder?
 *
 * One is just itself, or with everything inside it if `flow` is on. The project is
 * everything, or nothing if `flow` is off, because then it shows the overview. When
 * you pick several, each brings what's inside it, unless you picked something in
 * there yourself: then it's exactly what you picked.
 *
 * What's `hidden` with the eye stays out, along with everything inside it. But what
 * you picked yourself is always there: you're pointing right at it.
 */
export function pageFor(
  manifest: Manifest,
  picked: string[],
  flow: boolean,
  hidden: ReadonlySet<string> = NOTHING,
): string[] {
  const shown = (nodes: Node[]): string[] =>
    nodes.flatMap((n) => (hidden.has(n.id) ? [] : [n.id, ...shown(n.children ?? [])]));
  if (picked.includes(PROJECT)) return flow ? shown(manifest.binder) : [];
  if (picked.length === 1) {
    const node = findNode(manifest, picked[0]!);
    return !node ? [] : flow ? [node.id, ...shown(node.children ?? [])] : [node.id];
  }
  const all = picked.flatMap((id) => {
    const node = findNode(manifest, id);
    if (!node) return [];
    if (idsIn(node).some((i) => i !== id && picked.includes(i))) return [id];
    return [id, ...shown(node.children ?? [])];
  });
  return inOrder(manifest, all);
}

/** Drop what is inside something else on the list, because it comes along anyway. */
export function outermost(manifest: Manifest, ids: string[]): string[] {
  const inside = new Set(
    ids.flatMap((id) => {
      const node = findNode(manifest, id);
      return node ? idsIn(node).slice(1) : [];
    }),
  );
  return inOrder(manifest, ids).filter((id) => !inside.has(id));
}

/** The rows from one to another, whichever comes first, without the project's own. */
export function rowsBetween(rows: Row[], from: string, to: string): string[] {
  const [a, b] = [from, to].map((id) => rows.findIndex((r) => r.id === id));
  if (a === undefined || b === undefined || a < 0 || b < 0) return [to];
  return rows
    .slice(Math.min(a, b), Math.max(a, b) + 1)
    .map((r) => r.id)
    .filter((id) => id !== PROJECT);
}

/** A node's parent, the sibling before it, and all siblings after it. */
function family(manifest: Manifest, id: string) {
  const path = pathTo(manifest.binder, id);
  if (!path.length) return null;
  const parent = path.at(-2);
  const siblings = parent?.children ?? manifest.binder;
  const index = siblings.findIndex((n) => n.id === id);
  return { parent, before: siblings[index - 1], after: siblings.slice(index + 1) };
}

/** Something and where it goes. */
export interface Step {
  id: string;
  place: Place;
}

/**
 * Words for where these are now, so they can be put back there, one after the other
 * in this order. The one before may be on the list itself, because by then it's
 * back already. The one after may not. Leaves out what isn't in the binder.
 */
export function placesOf(manifest: Manifest, ids: string[]): Step[] {
  return ids.flatMap((id): Step[] => {
    const f = family(manifest, id);
    if (!f) return [];
    if (f.before) return [{ id, place: { after: f.before.id } }];
    const next = f.after.find((n) => !ids.includes(n.id));
    if (next) return [{ id, place: { before: next.id } }];
    return [{ id, place: f.parent ? { inside: f.parent.id } : "end" }];
  });
}

export const isInBinder = (m: Manifest, id: string) => pathTo(m.binder, id).length > 0;

/** Where Ctrl+arrow moves a node. Null if it can't go that way. */
export function step(manifest: Manifest, id: string, key: string): Place | null {
  const f = family(manifest, id);
  if (!f) return null;
  switch (key) {
    case "ArrowUp":
      return f.before ? { before: f.before.id } : null;
    case "ArrowDown":
      return f.after[0] ? { after: f.after[0].id } : null;
    case "ArrowRight":
      return f.before ? { inside: f.before.id } : null;
    case "ArrowLeft":
      return f.parent ? { after: f.parent.id } : null;
    default:
      return null;
  }
}

/** What to show when these disappear: the next line, or else the one above. */
export function neighbor(rows: Row[], gone: string[]): string | null {
  const at = rows.findIndex((r) => gone.includes(r.id));
  if (at < 0) return null;
  const stays = (r: Row) => r.id !== PROJECT && !gone.includes(r.id);
  const next = rows.slice(at).find((r) => stays(r) && r.depth <= rows[at]!.depth);
  return (next ?? rows.slice(0, at).findLast(stays))?.id ?? null;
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
 * @param moving the dragged nodes and everything inside them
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
    if (moving.has(row.id)) return null;
    return { place: row.id === PROJECT ? "end" : { inside: row.id }, into: row.id };
  }
  // Nothing goes above the project's own row.
  const gap = Math.max(1, row && y >= 0.75 ? index + 1 : index);
  const above = rows[gap - 1];
  const below = rows[gap];

  // Inside the thing being dragged there's nowhere to go.
  if (below && moving.has(below.id) && above && moving.has(above.id)) return null;

  const shallowest = below?.depth ?? 1;
  let deepest = Math.max(shallowest, above?.depth ?? 0);
  if (above && moving.has(above.id)) {
    // Right under something dragged: no deeper than that thing itself.
    let top = above;
    for (;;) {
      const parent = rows.find((r) => r.id === top.parent);
      if (!parent || !moving.has(parent.id)) break;
      top = parent;
    }
    deepest = Math.max(shallowest, top.depth);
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
  return { place: anchor && anchor.id !== PROJECT ? { after: anchor.id } : "end", line };
}

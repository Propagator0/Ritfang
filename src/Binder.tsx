import { createContext, memo, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Manifest, Place } from "./api";
import { useCarry } from "./carry";
import { Icon } from "./Icon";
import { iconOf, type LabelActions, labelChoices, StatusMark } from "./labels";
import { Menu, type MenuEntry } from "./Menu";
import { RenameBox } from "./Pieces";
import {
  binderRows,
  type Drop,
  dropAt,
  findNode,
  idsIn,
  inOrder,
  isInBinder,
  isTrashed,
  outermost,
  PROJECT,
  PROJECT_CLOSED,
  type Row,
  rowsBetween,
  step,
  TRASH,
  trashRows,
} from "./tree";
import { many, type Weight } from "./weigh";

const INDENT = 16; // the same number is in style.css as --indent

/** What the binder can ask for. Workspace does the actual work. */
export interface BinderActions extends LabelActions {
  /** Show these. One, or several as one continuous text. */
  pick: (ids: string[]) => void;
  /** Show the text of this one, whatever you were looking at. */
  open: (id: string) => void;
  /** Put the cursor in the text. */
  write: () => void;
  add: (place: Place) => void;
  rename: (id: string, title: string) => void;
  /** Somewhere exact, or a way to work out where. That way is asked when its turn comes,
   * so when you press a key twice, the second time starts from where the first one ended. */
  move: (ids: string[], place: Place | ((now: Manifest) => Place | null)) => void;
  trash: (ids: string[]) => void;
  merge: (ids: string[]) => void;
  putBack: (id: string) => void;
  deleteForever: (id: string) => void;
  emptyTrash: () => void;
  undo: () => void;
  /** Show the whole book as one text. */
  read: () => void;
  /** The eye: leave these out of the long page, or let them back in. */
  hide: (ids: string[], hidden: boolean) => void;
}

interface Props {
  manifest: Manifest;
  /** What's picked, in the order of the binder. */
  picked: string[];
  /** The document the cursor is in. On a long page it's one of many. */
  here: string | null;
  open: ReadonlySet<string>;
  setOpen: (id: string, open: boolean) => void;
  /** What the eye leaves out of the long page. */
  hidden: ReadonlySet<string>;
  actions: BinderActions;
}

interface Drag {
  ids: string[];
  title: string;
  x: number;
  y: number;
  drop: Drop | typeof TRASH | null;
}

/** How many words everything has. That changes with every key you press, and hundreds of
 * rows don't, so it takes its own way to the few numbers that show it. */
export const Weights = createContext<ReadonlyMap<string, Weight>>(new Map());

function Words({ id }: { id: string }) {
  return <small>{many(useContext(Weights).get(id)?.words ?? 0)}</small>;
}

/** Drawn again only when something in it has changed, and not while you're writing. */
export const Binder = memo(function Binder(props: Props) {
  const { manifest, picked, here, open, setOpen, hidden, actions } = props;
  const inBinder = binderRows(manifest, open, hidden);
  const inTrash = trashRows(manifest, open);
  const rows = [...inBinder, ...inTrash];

  const several = picked.length > 1;

  // The row the keyboard is on. Usually one that's picked, but it can also be the
  // trash itself, which has no text to open.
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    setActive((now) => (now && picked.includes(now) ? now : (picked[0] ?? null)));
  }, [picked]);
  // Where picking a range with Shift starts from.
  const anchor = useRef<string | null>(null);
  const activeId = rows.some((r) => r.id === active) ? active : (rows[0]?.id ?? null);

  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const tree = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rowElement = (id: string) =>
    tree.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);

  // Rows come and go. If the one with the keyboard vanishes, the browser drops
  // the keyboard on the floor. Pick it up, unless you had moved on yourself.
  const hasKeyboard = useRef(false);
  useEffect(() => {
    const moved = (e: Event) => {
      const at = e.target as Element;
      if (at.closest?.("dialog")) return; // "Delete forever?" is only a visit
      hasKeyboard.current = tree.current?.contains(at) ?? false;
    };
    window.addEventListener("focusin", moved);
    window.addEventListener("pointerdown", moved, true);
    return () => {
      window.removeEventListener("focusin", moved);
      window.removeEventListener("pointerdown", moved, true);
    };
  }, []);
  useEffect(() => {
    if (hasKeyboard.current && activeId && document.activeElement === document.body) {
      rowElement(activeId)?.focus();
    }
  });

  function putKeyboardOn(id: string) {
    setActive(id);
    rowElement(id)?.focus();
  }

  function goTo(id: string) {
    putKeyboardOn(id);
    if (id === TRASH) return;
    anchor.current = id;
    // The project can be on the page in two ways, so there it's always worth asking.
    if (several || picked[0] !== id || id === PROJECT) actions.pick([id]);
  }

  /** Ctrl+click: add this one, or take it off again. */
  function pickToo(id: string) {
    // The trash and the project itself don't mix with other picks.
    const mixes = [...picked, id].every((p) => isInBinder(manifest, p));
    if (!mixes) return goTo(id);
    const now = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
    if (!now.length) return;
    // After taking one off, go on from one that's still picked.
    const from = now.includes(id) ? id : now.at(-1)!;
    putKeyboardOn(from);
    anchor.current = from;
    actions.pick(inOrder(manifest, now));
  }

  /** Shift+click: everything from where you started up to here. */
  function pickUpTo(id: string) {
    const from = anchor.current ?? picked[0];
    if (!from || !isInBinder(manifest, id) || !isInBinder(manifest, from)) return goTo(id);
    putKeyboardOn(id);
    actions.pick(rowsBetween(inBinder, from, id));
  }

  // The project's row is open unless you close it, so it's remembered the other way
  // round from the rest.
  const toggle = (id: string, isOpen: boolean) =>
    id === PROJECT ? setOpen(PROJECT_CLOSED, !isOpen) : setOpen(id, isOpen);
  /** The things a command is about: all that's picked if this is one of them. */
  const allWith = (id: string) => (several && picked.includes(id) ? picked : [id]);

  const { drag, startDrag, wasDragged } = useDrag({
    manifest,
    rows: inBinder,
    list,
    tree,
    onHover: (id) => toggle(id, true),
    onDrop: (ids, drop) => {
      if (drop === TRASH) actions.trash(ids);
      else actions.move(ids, drop.place);
    },
  });

  function onKeyDown(e: React.KeyboardEvent) {
    const at = rows.findIndex((r) => r.id === activeId);
    const row = rows[at];
    if (!row || renaming) return;
    const editable = row.id !== TRASH;

    if (e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (e.key.startsWith("Arrow")) {
        // One step at a time only makes sense for one at a time.
        const { key } = e;
        if (allWith(row.id).length === 1) actions.move([row.id], (now) => step(now, row.id, key));
      } else if (e.key.toLowerCase() === "z") actions.undo();
      else return;
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const next = inBinder[at + (e.key === "ArrowUp" ? -1 : 1)];
      if (next && next.id !== PROJECT) pickUpTo(next.id);
      return e.preventDefault();
    }

    switch (e.key) {
      case "ArrowDown":
        if (rows[at + 1]) goTo(rows[at + 1]!.id);
        break;
      case "ArrowUp":
        if (rows[at - 1]) goTo(rows[at - 1]!.id);
        break;
      case "Home":
        goTo(rows[0]!.id);
        break;
      case "End":
        goTo(rows.at(-1)!.id);
        break;
      case "ArrowRight":
        if (row.hasChildren && !row.open) toggle(row.id, true);
        else if (row.open) goTo(rows[at + 1]!.id);
        break;
      case "ArrowLeft":
        if (row.open) toggle(row.id, false);
        else if (row.parent) goTo(row.parent);
        break;
      case "F2":
        if (editable) setRenaming(row.id);
        break;
      case "Delete":
        if (!editable || row.id === PROJECT) break;
        if (row.inTrash) actions.deleteForever(row.id);
        else actions.trash(allWith(row.id));
        break;
      case "Enter":
        if (editable) actions.write();
        else setOpen(TRASH, !row.open);
        break;
      default:
        // Just start typing: move to the text and let this very key land there.
        if (editable && (e.key.length === 1 || e.key === "Dead")) actions.write();
        return;
    }
    e.preventDefault();
  }

  function openMenu(e: React.MouseEvent) {
    e.preventDefault();
    const element = (e.target as Element).closest<HTMLElement>("[data-id]");
    const id = element?.dataset.id ?? null;
    // On one of several that are picked, the menu is about all of them.
    if (id && allWith(id).length > 1) putKeyboardOn(id);
    else if (id && !several && picked[0] === id) putKeyboardOn(id);
    else if (id) goTo(id);
    // The keyboard's menu key gives no position, so use the row's.
    const box = e.clientX || e.clientY ? null : element?.getBoundingClientRect();
    setMenu({ x: box ? box.left + 32 : e.clientX, y: box ? box.bottom : e.clientY, id });
  }

  function menuFor(id: string | null): MenuEntry[] {
    if (id === null) return [{ label: "New document", run: () => actions.add("end") }];
    if (id === PROJECT) {
      return [
        { label: "New document", run: () => actions.add("end") },
        { label: "Read it all as one text", keys: "Ctrl+1", run: actions.read },
        { label: "Rename project", keys: "F2", run: () => setRenaming(PROJECT) },
      ];
    }
    const ids = allWith(id);
    if (ids.length > 1) {
      return [
        { label: `Merge ${ids.length} documents`, run: () => actions.merge(ids) },
        null,
        ...labelChoices(manifest, ids, actions),
        null,
        { label: `Move ${ids.length} to trash`, keys: "Del", run: () => actions.trash(ids) },
      ];
    }
    if (id === TRASH) return [{ label: "Empty trash", run: actions.emptyTrash }];
    if (isTrashed(manifest, id)) {
      return [
        { label: "Put back", run: () => actions.putBack(id) },
        { label: "Rename", keys: "F2", run: () => setRenaming(id) },
        null,
        { label: "Delete forever", keys: "Del", run: () => actions.deleteForever(id) },
      ];
    }
    return [
      { label: "New document below", keys: "Ctrl+N", run: () => actions.add({ after: id }) },
      { label: "New document inside", keys: "Ctrl+Shift+N", run: () => actions.add({ inside: id }) },
      null,
      ...labelChoices(manifest, [id], actions),
      null,
      { label: "Rename", keys: "F2", run: () => setRenaming(id) },
      {
        label: hidden.has(id) ? "Show in the long page" : "Hide from the long page",
        run: () => actions.hide([id], !hidden.has(id)),
      },
      { label: "Move to trash", keys: "Del", run: () => actions.trash([id]) },
    ];
  }

  // Something carried here from the cards, the outline or the inbox.
  const carried = useCarry((c) => (c?.spot?.kind === "branch" ? `${c.spot.where} ${c.spot.over}` : ""));

  const drop = drag?.drop;
  const line = drop && drop !== TRASH ? drop.line : undefined;
  const into = drop === TRASH ? TRASH : drop?.into;

  function renderRow(row: Row, index: number) {
    const lineHere =
      line?.gap === index
        ? "above"
        : line?.gap === index + 1 && index === inBinder.length - 1
          ? "below"
          : undefined;
    const isTrash = row.id === TRASH;
    const under = (where: string) => carried === `${where} ${row.id}`;
    return (
      <div
        key={row.id}
        className="row-item"
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={row.hasChildren ? row.open : undefined}
        aria-selected={picked.includes(row.id)}
        data-here={(row.id === here && !picked.includes(row.id)) || undefined}
        tabIndex={row.id === activeId ? 0 : -1}
        data-id={row.id}
        data-drop={!row.inTrash || isTrash ? row.id : undefined}
        data-drop-kind="branch"
        data-drop-first={row.open ? rows[index + 1]?.id : undefined}
        data-into={row.id === into || under("inside") || undefined}
        data-line={
          row.inTrash ? undefined : (lineHere ?? (under("before") ? "above" : under("after") ? "below" : undefined))
        }
        data-moving={drag?.ids.includes(row.id) || undefined}
        data-color={row.color}
        data-weak={row.weak || undefined}
        data-hidden={row.hidden}
        data-part={(row.hasChildren && !isTrash) || undefined}
        style={
          {
            "--depth": row.depth,
            // Below an open one is inside it, and that's one step further in.
            "--line": line?.depth ?? row.depth + (row.open && under("after") ? 1 : 0),
          } as React.CSSProperties
        }
        onClick={(e) => {
          if (wasDragged() || renaming === row.id) return;
          if (e.shiftKey) pickUpTo(row.id);
          else if (e.ctrlKey) pickToo(row.id);
          else goTo(row.id);
        }}
        onDoubleClick={() => (isTrash ? setOpen(TRASH, !row.open) : setRenaming(row.id))}
        onPointerDown={(e) => {
          const still = isTrash || row.id === PROJECT || renaming === row.id;
          if (!still) startDrag(e, row, outermost(manifest, allWith(row.id)));
        }}
      >
        {row.trail.map((on, column) => on && <Guide key={column} column={column} />)}
        {row.depth > 0 && (
          <Guide column={row.depth - 1} end={row.last} branch={row.hasChildren ? "short" : "long"} />
        )}
        <button
          className="twist"
          tabIndex={-1}
          aria-hidden="true"
          data-open={row.open || undefined}
          hidden={!row.hasChildren}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            toggle(row.id, !row.open);
          }}
        >
          <Icon name="chevron" />
        </button>
        <Icon name={iconFor(row)} />
        {renaming === row.id ? (
          <RenameBox
            title={row.title}
            onDone={(title) => {
              setRenaming(null);
              if (title && title !== row.title) actions.rename(row.id, title);
            }}
            onKey={() => rowElement(row.id)?.focus()}
          />
        ) : (
          <span>{row.title}</span>
        )}
        {isTrash && row.hasChildren && <small>{manifest.trash!.length}</small>}
        {row.hasChildren && !row.inTrash && <Words id={row.id} />}
        {row.status && <StatusMark status={row.status} />}
        {!row.inTrash && row.id !== PROJECT && (
          <button
            className="eye"
            tabIndex={-1}
            // Shut because of something around it? Then that's the eye to open.
            disabled={row.hidden === "along"}
            aria-pressed={!!row.hidden}
            title={
              row.hidden === "along"
                ? "Hidden along with what it's inside"
                : row.hidden
                  ? "Show in the long page again"
                  : "Hide from the long page (Ctrl+1)"
            }
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              actions.hide(allWith(row.id), !row.hidden);
            }}
          >
            <Icon name={row.hidden ? "eyeShut" : "eye"} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="tree"
      ref={tree}
      role="tree"
      aria-label="Binder"
      aria-multiselectable="true"
      onKeyDown={onKeyDown}
      onContextMenu={openMenu}
      data-dragging={drag ? "" : undefined}
    >
      <div className="rows" ref={list}>
        {inBinder.map(renderRow)}
      </div>
      <div className="rows trash">{inTrash.map(renderRow)}</div>

      {drag && (
        <div className="ghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
          {drag.title}
        </div>
      )}
      {menu && <Menu x={menu.x} y={menu.y} items={menuFor(menu.id)} onClose={closeMenu} />}
    </div>
  );
});

const iconFor = (row: Row) =>
  row.id === TRASH ? "trash" : row.id === PROJECT ? "book" : iconOf(row.kind, row.hasChildren);

/** One piece of the tree lines: │, ├ or └. */
function Guide(props: { column: number; end?: boolean; branch?: "short" | "long" }) {
  return (
    <i
      className="guide"
      data-end={props.end || undefined}
      data-branch={props.branch}
      style={{ "--column": props.column } as React.CSSProperties}
    />
  );
}

/**
 * Dragging rows. This follows the mouse itself and doesn't use the browser's own
 * drag and drop, which belongs to the desktop and is moody under Wayland.
 */
function useDrag(options: {
  manifest: Manifest;
  rows: Row[];
  list: React.RefObject<HTMLDivElement | null>;
  tree: React.RefObject<HTMLDivElement | null>;
  onHover: (id: string) => void;
  onDrop: (ids: string[], drop: Drop | typeof TRASH) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  // The listeners below outlive a redraw, so they look here for fresh values.
  const latest = useRef(options);
  latest.current = options;
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    // Letting go after a drag also makes a "click", which should be ignored. That
    // click comes right after the button goes up, so forget the drag just after it.
    const released = () => setTimeout(() => (dragged.current = false));
    window.addEventListener("pointerup", released);
    return () => {
      window.removeEventListener("pointerup", released);
      stop.current?.();
    };
  }, []);

  /** Start dragging `ids`, held by `row`. */
  function startDrag(down: React.PointerEvent, row: Row, ids: string[]) {
    dragged.current = false;
    if (down.button !== 0) return;
    stop.current?.();
    // From the trash there's only ever one, and it isn't in the binder's order.
    if (!ids.length) ids = [row.id];
    const nodes = ids.map((id) => findNode(options.manifest, id)).filter((n) => n !== undefined);
    const moving = new Set(nodes.flatMap(idsIn));
    const title = ids.length > 1 ? `${ids.length} documents` : row.title;
    const start = { x: down.clientX, y: down.clientY };
    let now = start;
    let drop: Drag["drop"] = null;
    let hover: { id: string; timer: number } | null = null;
    let frame = 0;

    function look() {
      const { rows, list, tree } = latest.current;
      const box = list.current!.getBoundingClientRect();
      const trash = tree.current!.querySelector(".trash")!.getBoundingClientRect();
      const inside = now.x > box.left - 40 && now.x < box.right + 40;
      if (!inside) drop = null;
      else if (now.y >= trash.top) drop = row.inTrash ? null : TRASH;
      else {
        const elements = [...list.current!.children];
        const found = elements.findIndex((el) => now.y < el.getBoundingClientRect().bottom);
        const index = found < 0 ? elements.length : found;
        const at = elements[index]?.getBoundingClientRect();
        const y = at ? (now.y - at.top) / at.height : 0;
        // It keeps its own level unless you pull it sideways.
        const level = row.depth + Math.round((now.x - start.x) / INDENT);
        drop = dropAt(rows, index, y, level, moving);
      }

      // Wait on a closed node and it opens.
      const into = drop && drop !== TRASH ? drop.into : undefined;
      if (hover?.id !== into) {
        clearTimeout(hover?.timer);
        const closed = into && rows.some((r) => r.id === into && r.hasChildren && !r.open);
        hover = closed
          ? { id: into, timer: window.setTimeout(() => latest.current.onHover(into), 600) }
          : null;
      }
      setDrag({ ids, title, ...now, drop });
    }

    // Near the top or bottom edge, the binder scrolls along.
    function scroll() {
      const el = latest.current.list.current;
      if (el) {
        const box = el.getBoundingClientRect();
        const by = now.y < box.top + 24 ? -6 : now.y > box.bottom - 24 && now.y < box.bottom ? 6 : 0;
        const before = el.scrollTop;
        el.scrollTop += by;
        if (el.scrollTop !== before) look();
      }
      frame = requestAnimationFrame(scroll);
    }

    function move(e: PointerEvent) {
      now = { x: e.clientX, y: e.clientY };
      if (!dragged.current) {
        // A shaky click is still a click.
        if (Math.hypot(now.x - start.x, now.y - start.y) < 5) return;
        dragged.current = true;
        frame = requestAnimationFrame(scroll);
      }
      look();
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", key, true);
      cancelAnimationFrame(frame);
      clearTimeout(hover?.timer);
      stop.current = null;
      setDrag(null);
    }
    function up() {
      const result = dragged.current ? drop : null;
      end();
      if (result) latest.current.onDrop(ids, result);
    }
    function key(e: KeyboardEvent) {
      if (!dragged.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") end();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  }

  return { drag, startDrag, wasDragged: () => dragged.current };
}

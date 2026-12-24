import { useCallback, useEffect, useRef, useState } from "react";
import type { Manifest, Place } from "./api";
import { Icon } from "./Icon";
import { Menu, type MenuItem } from "./Menu";
import {
  binderRows,
  type Drop,
  dropAt,
  findNode,
  idsIn,
  isTrashed,
  type Row,
  step,
  TRASH,
  trashRows,
} from "./tree";

const INDENT = 16; // the same number is in style.css as --indent

/** What the binder can ask for. Workspace does the actual work. */
export interface BinderActions {
  show: (id: string) => void;
  /** Put the cursor in the text. */
  write: () => void;
  add: (place: Place) => void;
  rename: (id: string, title: string) => void;
  move: (id: string, place: Place) => void;
  trash: (id: string) => void;
  putBack: (id: string) => void;
  deleteForever: (id: string) => void;
  emptyTrash: () => void;
  undo: () => void;
}

interface Props {
  manifest: Manifest;
  current: string | null;
  open: ReadonlySet<string>;
  setOpen: (id: string, open: boolean) => void;
  actions: BinderActions;
}

interface Drag {
  id: string;
  title: string;
  x: number;
  y: number;
  drop: Drop | typeof TRASH | null;
}

export function Binder({ manifest, current, open, setOpen, actions }: Props) {
  const inBinder = binderRows(manifest, open);
  const inTrash = trashRows(manifest, open);
  const rows = [...inBinder, ...inTrash];

  // The row the keyboard is on. Usually the open document, but it can also be
  // the trash itself, which has no text to open.
  const [active, setActive] = useState(current);
  useEffect(() => setActive(current), [current]);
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

  function goTo(id: string) {
    setActive(id);
    rowElement(id)?.focus();
    if (id !== TRASH && id !== current) actions.show(id);
  }

  const { drag, startDrag, wasDragged } = useDrag({
    manifest,
    rows: inBinder,
    list,
    tree,
    onHover: (id) => setOpen(id, true),
    onDrop: (id, drop) => {
      if (drop === TRASH) actions.trash(id);
      else actions.move(id, drop.place);
    },
  });

  function onKeyDown(e: React.KeyboardEvent) {
    const at = rows.findIndex((r) => r.id === activeId);
    const row = rows[at];
    if (!row || renaming) return;
    const editable = row.id !== TRASH;

    if (e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (e.key.startsWith("Arrow")) {
        const place = step(manifest, row.id, e.key);
        if (place) actions.move(row.id, place);
      } else if (e.key.toLowerCase() === "z") actions.undo();
      else return;
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;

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
        if (row.hasChildren && !row.open) setOpen(row.id, true);
        else if (row.open) goTo(rows[at + 1]!.id);
        break;
      case "ArrowLeft":
        if (row.open) setOpen(row.id, false);
        else if (row.parent) goTo(row.parent);
        break;
      case "F2":
        if (editable) setRenaming(row.id);
        break;
      case "Delete":
        if (!editable) break;
        if (row.inTrash) actions.deleteForever(row.id);
        else actions.trash(row.id);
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
    if (id) goTo(id);
    // The keyboard's menu key gives no position, so use the row's.
    const box = e.clientX || e.clientY ? null : element?.getBoundingClientRect();
    setMenu({ x: box ? box.left + 32 : e.clientX, y: box ? box.bottom : e.clientY, id });
  }

  function menuFor(id: string | null): (MenuItem | null)[] {
    if (id === null) return [{ label: "New document", run: () => actions.add("end") }];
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
      { label: "Rename", keys: "F2", run: () => setRenaming(id) },
      { label: "Move to trash", keys: "Del", run: () => actions.trash(id) },
    ];
  }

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
    return (
      <div
        key={row.id}
        className="row-item"
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={row.hasChildren ? row.open : undefined}
        aria-selected={row.id === current}
        tabIndex={row.id === activeId ? 0 : -1}
        data-id={row.id}
        data-into={row.id === into || undefined}
        data-line={!row.inTrash ? lineHere : undefined}
        data-moving={drag?.id === row.id || undefined}
        style={{ "--depth": row.depth, "--line": line?.depth } as React.CSSProperties}
        onClick={() => {
          if (!wasDragged() && renaming !== row.id) goTo(row.id);
        }}
        onDoubleClick={() => (isTrash ? setOpen(TRASH, !row.open) : setRenaming(row.id))}
        onPointerDown={(e) => !isTrash && renaming !== row.id && startDrag(e, row)}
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
            setOpen(row.id, !row.open);
          }}
        >
          <Icon name="chevron" />
        </button>
        <Icon name={isTrash ? "trash" : row.hasChildren ? "pages" : "page"} />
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
      </div>
    );
  }

  return (
    <div
      className="tree"
      ref={tree}
      role="tree"
      aria-label="Binder"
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
}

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

function RenameBox(props: { title: string; onDone: (title: string | null) => void; onKey: () => void }) {
  const cancelled = useRef(false);
  return (
    <input
      aria-label="New title"
      defaultValue={props.title}
      ref={(el) => {
        // Only when it appears. React calls this again on every redraw.
        if (el && !el.dataset.ready) {
          el.dataset.ready = "yes";
          el.focus();
          el.select();
        }
      }}
      onBlur={(e) => props.onDone(cancelled.current ? null : e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        cancelled.current = e.key === "Escape";
        props.onKey(); // moves the cursor to the row, which ends the renaming
      }}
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
  onDrop: (id: string, drop: Drop | typeof TRASH) => void;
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

  function startDrag(down: React.PointerEvent, row: Row) {
    dragged.current = false;
    if (down.button !== 0) return;
    stop.current?.();
    const node = findNode(options.manifest, row.id);
    if (!node) return;
    const moving = new Set(idsIn(node));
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
      setDrag({ id: row.id, title: row.title, ...now, drop });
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
      if (result) latest.current.onDrop(row.id, result);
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

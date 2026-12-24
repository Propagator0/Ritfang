import { type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Color, Manifest, Node, Place } from "./api";
import type { BinderActions } from "./Binder";
import { Icon } from "./Icon";
import { iconOf, labelChoices, StatusMark } from "./labels";
import { LookContext } from "./look";
import { Menu, type MenuEntry } from "./Menu";
import { colorOf, findNode, idsIn, isInBinder, PROJECT } from "./tree";

interface Props {
  manifest: Manifest;
  hidden: ReadonlySet<string>;
  actions: BinderActions;
  /** The text of the sticky notes that aren't saved yet. */
  unsaved: (id: string) => string | undefined;
  onSticky: (id: string, text: string) => void;
  before: ReactNode;
  after: ReactNode;
}

type Where = "before" | "inside" | "after";

/** The whole project at a glance: a tree that grows to the right, with room for
 * notes on every branch. */
export function Overview({ manifest, hidden, actions, unsaved, onSticky, before, after }: Props) {
  const { zoom } = useContext(LookContext);
  const [folded, setFolded] = useState(() => loadFolded(manifest.id));
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Which note is being written, so an empty one doesn't vanish under your hands.
  const [writing, setWriting] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over?: string; where?: Where } | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const fold = (ids: string[], shut: boolean) =>
    setFolded((now) => {
      const next = new Set(now);
      for (const id of ids) shut ? next.add(id) : next.delete(id);
      localStorage.setItem(`folded:${manifest.id}`, JSON.stringify([...next]));
      return next;
    });
  const parents = manifest.binder.flatMap(function find(n: Node): string[] {
    return n.children?.length ? [n.id, ...n.children.flatMap(find)] : [];
  });
  const count = manifest.binder.flatMap(idsIn).length;

  /** Pull a card onto another one, or between two. The same as in the binder. */
  function startDrag(down: React.PointerEvent, id: string) {
    dragged.current = false;
    if (down.button !== 0) return;
    const moving = new Set(idsIn(findNode(manifest, id)!));
    let found: { over: string; where: Where } | null = null;

    function move(e: PointerEvent) {
      if (!dragged.current && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      dragged.current = true;
      const card = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-card]");
      const over = card?.dataset.card;
      found = null;
      if (card && over && tree.current?.contains(card) && !moving.has(over)) {
        const box = card.getBoundingClientRect();
        const y = (e.clientY - box.top) / box.height;
        const where = over === PROJECT || (y > 0.28 && y < 0.72) ? "inside" : y < 0.5 ? "before" : "after";
        found = { over, where };
      }
      setDrag({ id, x: e.clientX, y: e.clientY, ...found });
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      setDrag(null);
    }
    function up() {
      const drop = dragged.current ? found : null;
      end();
      // The click that follows belongs to the drag.
      setTimeout(() => (dragged.current = false));
      if (!drop) return;
      const place = drop.over === PROJECT ? "end" : ({ [drop.where]: drop.over } as unknown as Place);
      actions.move([id], place);
      if (drop.where === "inside") fold([drop.over], false);
    }
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape" || !dragged.current) return;
      e.preventDefault();
      e.stopPropagation();
      end();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const cards = [...tree.current!.querySelectorAll<HTMLElement>("button.open-card")];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLTextAreaElement)) {
      actions.undo();
      return e.preventDefault();
    }
    if (at < 0 || e.ctrlKey || e.altKey) return;
    const id = cards[at]!.closest<HTMLElement>("[data-card]")!.dataset.card!;
    const canFold = parents.includes(id);
    if (e.key === "ArrowDown") cards[at + 1]?.focus();
    else if (e.key === "ArrowUp") cards[at - 1]?.focus();
    else if (e.key === "ArrowRight" && canFold && folded.has(id)) fold([id], false);
    else if (e.key === "ArrowLeft" && canFold && !folded.has(id)) fold([id], true);
    else return;
    e.preventDefault();
  }

  function openMenu(e: React.MouseEvent) {
    const card = (e.target as Element).closest<HTMLElement>("[data-card]");
    if (!card || (e.target as Element).matches("textarea")) return;
    e.preventDefault();
    const box = e.clientX || e.clientY ? null : card.getBoundingClientRect();
    setMenu({ x: box ? box.left + 20 : e.clientX, y: box ? box.bottom : e.clientY, id: card.dataset.card! });
  }

  function menuFor(id: string): MenuEntry[] {
    const note = { label: "Sticky note", run: () => setWriting(id) };
    if (id === PROJECT) return [{ label: "New document", run: () => actions.add("end") }, note];
    return [
      { label: "Open", run: () => actions.pick([id]) },
      { label: "New document inside", run: () => actions.add({ inside: id }) },
      note,
      null,
      ...labelChoices(manifest, [id], actions),
      null,
      {
        label: hidden.has(id) ? "Show in the long page" : "Hide from the long page",
        run: () => actions.hide([id], !hidden.has(id)),
      },
      { label: "Move to trash", run: () => actions.trash([id]) },
    ];
  }

  function branch(node: Node, around: Color | undefined, shut: boolean): ReactNode {
    const children = node.children ?? [];
    const isRoot = node.id === PROJECT;
    const isFolded = folded.has(node.id) && children.length > 0;
    const { color, weak, inside } = colorOf(node, around);
    const isHidden = shut || hidden.has(node.id);
    const note = unsaved(node.id) ?? node.sticky ?? "";
    const over = drag?.over === node.id ? drag.where : undefined;
    return (
      <li key={node.id} className="branch">
        <div className="leaf">
          <div
            className="card"
            data-card={node.id}
            data-color={color}
            data-weak={weak || undefined}
            data-hidden={isHidden || undefined}
            data-moving={drag?.id === node.id || undefined}
            data-over={over}
            data-root={isRoot || undefined}
          >
            <button
              className="open-card"
              title={isRoot ? "Read it all as one text (Ctrl+1)" : "Open"}
              onPointerDown={(e) => !isRoot && startDrag(e, node.id)}
              onClick={() => {
                if (dragged.current) return;
                if (isRoot) actions.read();
                else actions.pick([node.id]);
              }}
            >
              <strong>
                <Icon name={isRoot ? "book" : iconOf(node.kind, children.length > 0)} />
                {node.status && <StatusMark status={node.status} />}
                <span>{node.title}</span>
                {isHidden && <Icon name="eyeShut" />}
              </strong>
              {isRoot && <small>{count === 1 ? "1 document" : `${count} documents`}</small>}
              {node.synopsis && <p>{node.synopsis}</p>}
            </button>
            {!note && writing !== node.id && (
              <button className="add-note" title="Stick a note here" onClick={() => setWriting(node.id)}>
                <Icon name="sticky" />
              </button>
            )}
            {children.length > 0 && !isRoot && (
              <button
                className="fold"
                title={isFolded ? "Unfold" : "Fold"}
                aria-expanded={!isFolded}
                onClick={() => fold([node.id], !isFolded)}
              >
                {isFolded ? idsIn(node).length - 1 : "−"}
              </button>
            )}
          </div>
          {(note || writing === node.id) && (
            <Sticky
              text={note}
              focus={writing === node.id}
              onChange={(text) => onSticky(node.id, text)}
              onFocus={() => setWriting(node.id)}
              onDone={() => setWriting((now) => (now === node.id ? null : now))}
            />
          )}
        </div>
        {children.length > 0 && !isFolded && (
          <ul>{children.map((child) => branch(child, inside, isHidden))}</ul>
        )}
      </li>
    );
  }

  const root: Node = {
    id: PROJECT,
    title: manifest.title,
    kind: "text",
    sticky: manifest.sticky,
    children: manifest.binder,
  };

  return (
    <>
      <div className="toolbar">
        {before}
        <span className="push" />
        {parents.length > 0 && (
          <button className="link" onClick={() => fold(parents, !parents.every((p) => folded.has(p)))}>
            {parents.every((p) => folded.has(p)) ? "Unfold all" : "Fold all"}
          </button>
        )}
        {after}
      </div>
      <div className="overview" ref={tree} onKeyDown={onKeyDown} onContextMenu={openMenu} data-dragging={drag ? "" : undefined}>
        <ul style={{ fontSize: `${(14 * zoom) / 100}px` }}>{branch(root, undefined, false)}</ul>
        {count === 0 && <p className="hint">Nothing in it yet. Ctrl+N makes the first document.</p>}
        {drag && isInBinder(manifest, drag.id) && (
          <div className="ghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
            {findNode(manifest, drag.id)!.title}
          </div>
        )}
        {menu && <Menu x={menu.x} y={menu.y} items={menuFor(menu.id)} onClose={closeMenu} />}
      </div>
    </>
  );
}

function Sticky(props: {
  text: string;
  focus: boolean;
  onChange: (text: string) => void;
  onFocus: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState(props.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (props.focus && document.activeElement !== box.current) box.current?.focus();
  }, [props.focus]);
  // Changed from somewhere else, like when two documents are merged.
  useEffect(() => {
    if (document.activeElement !== box.current) setText(props.text);
  }, [props.text]);
  return (
    // The same words lie invisibly behind the box and make it as tall as they are.
    <div className="sticky" data-text={`${text} `}>
      <textarea
        ref={box}
        rows={1}
        aria-label="Sticky note"
        placeholder="Note"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          props.onChange(e.target.value);
        }}
        onFocus={props.onFocus}
        onBlur={props.onDone}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </div>
  );
}

function loadFolded(projectId: string): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(`folded:${projectId}`) ?? "[]"));
  } catch {
    return new Set();
  }
}

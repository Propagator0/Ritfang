import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Order, type OutlineRow, outlineRows } from "./board";
import { useCarry, useCarrying, useDropMark } from "./carry";
import { Icon } from "./Icon";
import { colorChoices, colorName, iconOf, statusChoices, StatusMark, statusName } from "./labels";
import { LookContext } from "./look";
import { Menu } from "./Menu";
import { Bar, Jot, loadSet, MenuButton, RenameBox, Segments, useChoice, WordsButton } from "./Pieces";
import { alongWith, labelFor, nextOf, type ShelfProps, shelfMenu, useChosen } from "./shelf";
import { findNode, pathTo, PROJECT, step } from "./tree";
import { many, NO_WEIGHT, share, type Weight } from "./weigh";
import { when } from "./when";

const ORDERS: [Order, string][] = [
  ["book", "As in the book"],
  ["words", "Words"],
  ["status", "Status"],
  ["touched", "Last touched"],
];

type Column = "synopsis" | "color" | "status" | "words" | "goal" | "touched";
const COLUMNS: [Column, string][] = [
  ["synopsis", "Synopsis"],
  ["color", "Color"],
  ["status", "Status"],
  ["words", "Words"],
  ["goal", "Goal"],
  ["touched", "Last touched"],
];

/** Everything as a table: the whole book on one sheet, with a sum at the bottom. */
export function Outline(props: ShelfProps & { onNew: () => void }) {
  const { manifest, picked, hidden, weights, touched, naming, setNaming, actions, unsaved } = props;
  const { zoom } = useContext(LookContext);
  const [order, setOrder] = useChoice<Order>("outline-order", ["book", "words", "status", "touched"]);
  const [folded, setFolded] = useStoredSet(`outline-folded:${manifest.id}`);
  // Remembered as what's left out, so a column that's new one day is there by itself.
  const [without, setWithout] = useStoredSet("outline-without", ["touched"]);
  const columns = COLUMNS.filter(([c]) => !without.has(c));

  const rows = useMemo(
    () => outlineRows(manifest, picked, order, folded, hidden, weights, touched),
    [manifest, picked, order, folded, hidden, weights, touched],
  );
  const ids = rows.map((r) => r.node.id);
  const { chosen, choose, allWith } = useChosen(props, ids);
  const [writing, setWriting] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const { pickUp, wasDragged } = useCarrying();
  const active = chosen.at(-1) ?? ids[0] ?? null;

  const sheet = useRef<HTMLDivElement>(null);
  const rowOf = (id: string | null) =>
    id ? sheet.current?.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`) : null;
  const focusRow = (id: string | null) => {
    rowOf(id)?.focus({ preventScroll: true });
    rowOf(id)?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (props.here && !naming) rowOf(props.here)?.scrollIntoView({ block: "center" });
    if (document.activeElement === document.body) focusRow(active);
  }, []);
  const hadKeyboard = useRef(false);
  useEffect(() => {
    if (hadKeyboard.current && document.activeElement === document.body && !naming) focusRow(active);
  });

  const isPart = (id: string) => rows.some((r) => r.node.id === id && r.hasChildren);
  const fold = (some: string[], shut: boolean) =>
    setFolded((now) => {
      const next = new Set(now);
      for (const id of some) shut ? next.add(id) : next.delete(id);
      return next;
    });
  useEffect(() => {
    if (!naming) return;
    if (ids.includes(naming)) return rowOf(naming)?.scrollIntoView({ block: "nearest" });
    // It's inside something folded. If it's not even that, it isn't in this outline.
    const above = pathTo(manifest.binder, naming).slice(0, -1).map((n) => n.id);
    if (order === "book" && above.some((id) => folded.has(id))) fold(above, false);
    else setNaming(null);
  }, [naming, folded]);
  const parts = useMemo(() => {
    const all = outlineRows(manifest, picked, "book", new Set(), hidden, weights, touched);
    return all.filter((r) => r.hasChildren).map((r) => r.node.id);
  }, [manifest, picked, hidden, weights, touched]);
  const allFolded = parts.length > 0 && parts.every((p) => folded.has(p));

  function moveTo(id: string | undefined, e?: { shiftKey: boolean }) {
    if (!id) return;
    choose(id, { shiftKey: e?.shiftKey });
    focusRow(id);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
      actions.undo();
      return e.preventDefault();
    }
    const row = e.target as HTMLElement;
    const id = row.dataset.id;
    if (!id || !row.matches("tr") || e.altKey) return;
    if (e.ctrlKey) {
      const { key } = e;
      if (!key.startsWith("Arrow")) return;
      if (order === "book") actions.move([id], (now) => step(now, id, key));
      e.preventDefault();
      return;
    }
    const at = ids.indexOf(id);
    switch (e.key) {
      case "ArrowDown":
        moveTo(ids[at + 1], e);
        break;
      case "ArrowUp":
        moveTo(ids[at - 1], e);
        break;
      case "Home":
        moveTo(ids[0], e);
        break;
      case "End":
        moveTo(ids.at(-1), e);
        break;
      case "ArrowRight":
        if (isPart(id)) fold([id], false);
        break;
      case "ArrowLeft":
        if (isPart(id) && !folded.has(id)) fold([id], true);
        else moveTo(ids.slice(0, at).findLast((i) => rows[ids.indexOf(i)]!.depth < rows[at]!.depth));
        break;
      case "Enter":
        actions.open(id);
        break;
      case "F2":
        setNaming(id);
        break;
      case "Delete": {
        const gone = allWith(id);
        props.setHere(nextOf(ids, gone));
        actions.trash(gone);
        break;
      }
      case "Escape":
        choose(null);
        break;
      default:
        if ((e.key.length === 1 || e.key === "Dead") && !without.has("synopsis")) {
          flushSync(() => setWriting(id));
        }
        return;
    }
    e.preventDefault();
  }

  const single = picked.length === 1 ? picked[0]! : null;
  const total = single
    ? (weights.get(single) ?? NO_WEIGHT)
    : { words: picked.reduce((n, id) => n + (weights.get(id)?.words ?? 0), 0), goal: null };
  const name = single === PROJECT ? manifest.title : single ? findNode(manifest, single)?.title : "Together";
  const setTotal = (goal: number | null) =>
    single === PROJECT ? actions.bigGoals(goal, manifest.day_goal ?? null) : single && actions.goal([single], goal);

  return (
    <>
      <div className="toolbar" role="toolbar" aria-label="Outline">
        <button className="icon" title="Undo a move (Ctrl+Z)" onClick={actions.undo}>
          <Icon name="undo" />
        </button>
        <hr />
        <span className="word">Order</span>
        <Segments label="Order" options={ORDERS} value={order} onPick={setOrder} />
        <MenuButton
          className="quiet"
          title="Which columns to show"
          items={() =>
            COLUMNS.map(([column, label]) => ({
              label,
              on: !without.has(column),
              run: () =>
                setWithout((now) => {
                  const next = new Set(now);
                  if (!next.delete(column)) next.add(column);
                  return next;
                }),
            }))
          }
        >
          <Icon name="table" /> Columns
        </MenuButton>
        {parts.length > 0 && order === "book" && (
          <button className="quiet" onClick={() => fold(parts, !allFolded)}>
            <Icon name="foldAll" /> {allFolded ? "Unfold all" : "Fold all"}
          </button>
        )}
        <span className="push" />
        <button className="outlined" title="New document (Ctrl+N)" onClick={props.onNew}>
          <Icon name="plus" /> New
        </button>
      </div>
      <div
        className="outline"
        ref={sheet}
        style={{ fontSize: `${(14 * zoom) / 100}px` }}
        onKeyDown={onKeyDown}
        onFocus={() => (hadKeyboard.current = true)}
        onBlur={(e) => {
          if (e.relatedTarget && !sheet.current?.contains(e.relatedTarget)) hadKeyboard.current = false;
        }}
        onContextMenu={(e) => {
          const row = (e.target as Element).closest<HTMLElement>("tr[data-id]");
          if (!row || (e.target as Element).matches("textarea, input")) return;
          e.preventDefault();
          const id = row.dataset.id!;
          if (!chosen.includes(id)) choose(id);
          focusRow(id);
          const box = e.clientX || e.clientY ? null : row.getBoundingClientRect();
          setMenu({ x: box ? box.left + 40 : e.clientX, y: box ? box.bottom : e.clientY, id });
        }}
      >
        <table role="treegrid" aria-label="Outline" aria-multiselectable="true">
          <thead>
            <tr>
              <th scope="col">Title</th>
              {columns.map(([column, label]) => (
                <th key={column} scope="col" data-column={column}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { node } = row;
              const { id } = node;
              return (
                <Row
                  key={id}
                  row={row}
                  sorted={order !== "book"}
                  chosen={chosen.includes(id)}
                  active={id === active}
                  onPointerDown={(e) => {
                    const moving = allWith(id);
                    pickUp(e, {
                      ids: moving,
                      label: labelFor(manifest, moving),
                      moving: alongWith(manifest, moving),
                      onDrop: (spot) => actions.dropped(moving, spot),
                    });
                  }}
                  onClick={(e) => {
                    if (wasDragged()) return;
                    choose(id, e);
                    if (!document.activeElement?.matches(".jot textarea, input")) focusRow(id);
                  }}
                  onOpen={() => actions.open(id)}
                  onFold={() => fold([id], row.open)}
                  title={
                    naming === id ? (
                      <RenameBox
                        title={node.title}
                        onDone={(title) => {
                          setNaming(null);
                          if (title && title !== node.title) actions.rename(id, title);
                        }}
                        onKey={() => focusRow(id)}
                      />
                    ) : (
                      <span>
                        {node.title || "Untitled"}
                        {order !== "book" && row.within && <small>{row.within}</small>}
                      </span>
                    )
                  }
                >
                  {columns.map(([column]) => (
                    <td key={column} data-column={column}>
                      {column === "synopsis" ? (
                        <Jot
                          text={unsaved("synopsis", id) ?? node.synopsis ?? ""}
                          label={`Synopsis of ${node.title}`}
                          placeholder={"What happens here?"}
                          writing={writing === id}
                          setWriting={(on) => {
                            if (on && wasDragged()) return;
                            setWriting((now) => (on ? id : now === id ? null : now));
                            if (on) choose(id);
                          }}
                          onChange={(text) => props.onType("synopsis", id, text)}
                          onTab={(by) => {
                            const next = ids[ids.indexOf(id) + by];
                            setWriting(next ?? null);
                            if (next) choose(next);
                            else focusRow(id);
                          }}
                          onLeave={() => {
                            setWriting(null);
                            requestAnimationFrame(() => focusRow(id));
                          }}
                        />
                      ) : column === "color" ? (
                        <MenuButton
                          className="cell"
                          title="Change the color"
                          label={`Color of ${node.title}: ${row.color ? colorName(manifest, row.color) : "none"}`}
                          tabIndex={-1}
                          items={() => [
                            colorChoices(manifest, allWith(id), actions),
                            ...(row.hasChildren ? [colorChoices(manifest, allWith(id), actions, true)] : []),
                          ]}
                        >
                          {row.color && (
                            <>
                              <i className="swatch" data-color={row.color} data-weak={row.weak || undefined} />
                              <span>{colorName(manifest, row.color)}</span>
                            </>
                          )}
                        </MenuButton>
                      ) : column === "status" ? (
                        <MenuButton
                          className="cell"
                          title="Change the status"
                          label={`Status of ${node.title}: ${statusName(node.status)}`}
                          tabIndex={-1}
                          items={() => [statusChoices(manifest, allWith(id), actions)]}
                        >
                          {node.status && (
                            <>
                              <StatusMark status={node.status} />
                              <span>{statusName(node.status)}</span>
                            </>
                          )}
                        </MenuButton>
                      ) : column === "words" ? (
                        many(weights.get(id)?.words ?? 0)
                      ) : column === "goal" ? (
                        <Goal
                          title={node.title}
                          weight={weights.get(id) ?? NO_WEIGHT}
                          own={node.goal}
                          onGoal={(goal) => actions.goal([id], goal)}
                        />
                      ) : touched.get(id) ? (
                        when(touched.get(id)!)
                      ) : (
                        ""
                      )}
                    </td>
                  ))}
                </Row>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{name}</th>
              {columns.map(([column]) => (
                <td key={column} data-column={column}>
                  {column === "words" && many(total.words)}
                  {column === "goal" && single && (
                    <Goal
                      title={name ?? ""}
                      weight={total}
                      own={single === PROJECT ? manifest.goal : findNode(manifest, single)?.goal}
                      onGoal={setTotal}
                    />
                  )}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
        {!rows.length && <p className="hint">Nothing in it yet. Ctrl+N makes the first one.</p>}
        {menu && (
          <Menu
            x={menu.x}
            y={menu.y}
            items={shelfMenu(props, ids, allWith(menu.id))}
            onClose={() => setMenu(null)}
          />
        )}
      </div>
    </>
  );
}

function Row(props: {
  row: OutlineRow;
  /** Out of order, so there's no place to drop anything. */
  sorted: boolean;
  chosen: boolean;
  active: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onClick: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onFold: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
}) {
  const { row } = props;
  const { node } = row;
  const mark = useDropMark("row", node.id);
  const moving = useCarry((c) => !!c?.ids.includes(node.id));
  return (
    <tr
      data-id={node.id}
      {...(props.sorted ? {} : { "data-drop": node.id, "data-drop-kind": "row" })}
      data-drop-first={row.open ? node.children?.[0]?.id : undefined}
      data-part={row.hasChildren || undefined}
      data-color={row.color}
      data-weak={row.weak || undefined}
      data-hidden={row.hidden || undefined}
      data-moving={moving || undefined}
      data-mark={mark}
      aria-level={row.depth + 1}
      aria-expanded={row.hasChildren ? row.open : undefined}
      aria-selected={props.chosen}
      tabIndex={props.active ? 0 : -1}
      style={{ "--depth": row.depth } as React.CSSProperties}
      onPointerDown={props.onPointerDown}
      onClick={props.onClick}
      onDoubleClick={props.onOpen}
    >
      <th scope="row">
        <div>
          {row.hasChildren ? (
            <button
              className="twist"
              tabIndex={-1}
              aria-hidden="true"
              data-open={row.open || undefined}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                props.onFold();
              }}
            >
              <Icon name="chevron" />
            </button>
          ) : (
            <span className="nth">{row.nth}</span>
          )}
          {(row.hasChildren || node.kind !== "text") && <Icon name={iconOf(node.kind, row.hasChildren)} />}
          {props.title}
          {row.hidden && <Icon name="eyeShut" />}
        </div>
      </th>
      {props.children}
    </tr>
  );
}

function Goal(props: {
  title: string;
  weight: Weight;
  own: number | undefined;
  onGoal: (goal: number | null) => void;
}) {
  const { weight } = props;
  return (
    <WordsButton {...props}>
      {weight.goal ? (
        <>
          <Bar weight={weight} />
          <small>{Math.round(share(weight) * 100)}%</small>
        </>
      ) : (
        <small className="unset">Set a goal</small>
      )}
    </WordsButton>
  );
}

/** A set of names that is remembered between visits. */
function useStoredSet(name: string, atFirst: string[] = []) {
  const [now, setNow] = useState<ReadonlySet<string>>(() =>
    localStorage.getItem(name) ? loadSet(name) : new Set(atFirst),
  );
  useEffect(() => localStorage.setItem(name, JSON.stringify([...now])), [name, now]);
  return [now, setNow] as const;
}

import { memo, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Color, Manifest, Place } from "./api";
import { boardSections, type Group, type Section, type Thing } from "./board";
import { useCarry, useCarrying, useDropMark } from "./carry";
import { Icon } from "./Icon";
import { colorName, COLORS, iconOf, kindName, statusChoices, StatusMark, statusName } from "./labels";
import { LookContext } from "./look";
import { Menu } from "./Menu";
import { Bar, Jot, MenuButton, RenameBox, Segments, useChoice, useSwitch, WordsButton } from "./Pieces";
import { alongWith, labelFor, nextOf, type ShelfProps, shelfMenu, useChosen } from "./shelf";
import { Sticky } from "./Sticky";
import { findNode, PROJECT, step } from "./tree";
import { many, NO_WEIGHT, type Weight, wordsText } from "./weigh";

const GROUPS: [Group, string][] = [
  ["part", "Part"],
  ["color", "Color"],
  ["status", "Status"],
];

/** Everything as cards you can shuffle. */
export function Board(props: ShelfProps & { onNew: () => void }) {
  const { manifest, picked, hidden, weights, naming, setNaming, actions, unsaved } = props;
  const { zoom } = useContext(LookContext);
  const [group, setGroup] = useChoice<Group>("board-group", ["part", "color", "status"]);
  const [notes, setNotes] = useSwitch("board-notes");
  const sections = useMemo(
    () => boardSections(manifest, picked, group, hidden),
    [manifest, picked, group, hidden],
  );
  const order = sections.flatMap((s) => s.cards.map((c) => c.node.id));
  const { chosen, choose, allWith } = useChosen(props, order);
  // Which synopsis or sticky note is being written.
  const [writing, setWriting] = useState<string | null>(null);
  const [noting, setNoting] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const { pickUp, wasDragged } = useCarrying();

  const board = useRef<HTMLDivElement>(null);
  const cardOf = (id: string | null) =>
    id ? board.current?.querySelector<HTMLElement>(`.index-card[data-id="${CSS.escape(id)}"]`) : null;
  const focusCard = (id: string | null) => {
    cardOf(id)?.focus({ preventScroll: true });
    cardOf(id)?.scrollIntoView({ block: "nearest" });
  };
  // The one card the Tab key stops at.
  const active = chosen.at(-1) ?? order[0] ?? null;

  // Come in with the card you were at in view. And after something moves or goes, the
  // keyboard stays on the board.
  useEffect(() => {
    const id = props.here;
    if (id && !naming) cardOf(id)?.scrollIntoView({ block: "center" });
    if (document.activeElement === document.body) focusCard(active);
  }, []);
  const hadKeyboard = useRef(false);
  useEffect(() => {
    if (hadKeyboard.current && document.activeElement === document.body && !naming) focusCard(active);
  });
  useEffect(() => {
    if (!naming) return;
    if (order.includes(naming)) cardOf(naming)?.scrollIntoView({ block: "nearest" });
    // It went somewhere that isn't on this board, like inside one of the cards.
    else setNaming(null);
  }, [naming]);

  function moveTo(id: string | undefined, e?: { shiftKey: boolean }) {
    if (!id) return;
    choose(id, { shiftKey: e?.shiftKey });
    focusCard(id);
  }

  /** The card right above or below this one, wherever the rows break. */
  function vertical(from: string, direction: 1 | -1): string | undefined {
    const box = cardOf(from)!.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    let best: { id: string; far: number } | undefined;
    for (const id of order) {
      const other = cardOf(id)!.getBoundingClientRect();
      const down = (other.top - box.top) * direction;
      if (down < box.height / 2) continue;
      const far = down * 10 + Math.abs(other.left + other.width / 2 - middle);
      if (!best || far < best.far) best = { id, far };
    }
    return best?.id;
  }

  function trash(ids: string[]) {
    props.setHere(nextOf(order, ids));
    actions.trash(ids);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const id = (e.target as Element).closest<HTMLElement>(".index-card")?.dataset.id;
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
      actions.undo();
      return e.preventDefault();
    }
    // Only when the card itself has the keyboard, and not a button on it.
    if (!id || !(e.target as Element).matches(".index-card") || e.altKey) return;
    const at = order.indexOf(id);
    if (e.ctrlKey) {
      const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
      const on = e.key === "ArrowRight" || e.key === "ArrowDown";
      if ((!back && !on) || group !== "part") return;
      actions.move([id], (now) => step(now, id, back ? "ArrowUp" : "ArrowDown"));
      return e.preventDefault();
    }
    switch (e.key) {
      case "ArrowRight":
        moveTo(order[at + 1], e);
        break;
      case "ArrowLeft":
        moveTo(order[at - 1], e);
        break;
      case "ArrowDown":
        moveTo(vertical(id, 1), e);
        break;
      case "ArrowUp":
        moveTo(vertical(id, -1), e);
        break;
      case "Home":
        moveTo(order[0], e);
        break;
      case "End":
        moveTo(order.at(-1), e);
        break;
      case "Enter":
        actions.open(id);
        break;
      case "F2":
        setNaming(id);
        break;
      case "Delete":
        trash(allWith(id));
        break;
      case "Escape":
        choose(null);
        break;
      default:
        // Just start typing: that's what the card is for. This very key lands there.
        if (e.key.length === 1 || e.key === "Dead") flushSync(() => setWriting(id));
        return;
    }
    e.preventDefault();
  }

  // The cards get the same bundle of answers every time, so that typing on one card
  // doesn't mean drawing three hundred others again.
  const tools = useRef<Tools>(null!);
  tools.current = {
    manifest,
    actions,
    choose: (id, e) => {
      if (wasDragged()) return;
      choose(id, e);
      if (!(document.activeElement as Element)?.matches(".jot textarea, input")) focusCard(id);
    },
    grab: (id, e) => {
      const ids = allWith(id);
      const label = labelFor(manifest, ids);
      const moving = alongWith(manifest, ids);
      pickUp(e, { ids, label, moving, onDrop: (spot) => actions.dropped(ids, spot) });
    },
    wasDragged,
    write: (id, on) => {
      // The box on the card before may only now notice that it lost the cursor.
      setWriting((now) => (on ? id : now === id ? null : now));
      if (on) choose(id);
    },
    tab: (id, by) => {
      const next = order[order.indexOf(id) + by];
      setWriting(next ?? null);
      if (next) choose(next);
      else focusCard(id);
    },
    leave: (id) => {
      setWriting(null);
      requestAnimationFrame(() => focusCard(id));
    },
    rename: (id, title) => {
      setNaming(null);
      if (title && title !== findNode(manifest, id)?.title) actions.rename(id, title);
    },
    focus: focusCard,
    note: setNoting,
    noted: (id) => setNoting((now) => (now === id ? null : now)),
    typeSynopsis: (id, text) => props.onType("synopsis", id, text),
    typeSticky: (id, text) => props.onType("sticky", id, text),
  };

  // Always in the same order, so they don't trade places when you move a card.
  const seen = new Set(sections.flatMap((s) => s.cards.map((c) => c.color)));
  const inUse = COLORS.filter((c) => seen.has(c) || manifest.color_names?.[c]);

  return (
    <>
      <div className="toolbar" role="toolbar" aria-label="Cards">
        <button className="icon" title="Undo a move (Ctrl+Z)" onClick={actions.undo}>
          <Icon name="undo" />
        </button>
        <hr />
        <span className="word">Group by</span>
        <Segments label="Group by" options={GROUPS} value={group} onPick={setGroup} />
        <button className="quiet" aria-pressed={notes} onClick={() => setNotes(!notes)}>
          <Icon name="sticky" /> Notes
        </button>
        <span className="push" />
        {group !== "color" && (
          <div className="legend">
            {inUse.map((color) => (
              <ColorTag key={color} color={color} manifest={manifest} onName={actions.nameColor} />
            ))}
          </div>
        )}
        <button className="outlined" title="New card (Ctrl+N)" onClick={props.onNew}>
          <Icon name="plus" /> New card
        </button>
      </div>
      <div
        className="board"
        ref={board}
        data-notes={notes || undefined}
        style={{ fontSize: `${(14 * zoom) / 100}px` }}
        onKeyDown={onKeyDown}
        onFocus={() => (hadKeyboard.current = true)}
        onBlur={(e) => {
          // Going somewhere else is leaving. A card that vanishes is not.
          if (e.relatedTarget && !board.current?.contains(e.relatedTarget)) hadKeyboard.current = false;
        }}
        onPointerDown={(e) => {
          // On the empty part of the board: let go of everything.
          if ((e.target as Element).closest(".index-card, button, input, .menu")) return;
          choose(null);
        }}
        onContextMenu={(e) => {
          const card = (e.target as Element).closest<HTMLElement>(".index-card");
          if (!card || (e.target as Element).matches("textarea")) return;
          e.preventDefault();
          const id = card.dataset.id!;
          if (!chosen.includes(id)) choose(id);
          focusCard(id);
          const box = e.clientX || e.clientY ? null : card.getBoundingClientRect();
          setMenu({ x: box ? box.left + 20 : e.clientX, y: box ? box.top + 40 : e.clientY, id });
        }}
      >
        {sections.map((section, i) => (
          <SectionView
            key={section.key}
            section={section}
            weights={weights}
            manifest={manifest}
            actions={actions}
            hasNew={group === "part" && i === sections.length - 1}
            onNew={() => actions.addHere(section.end)}
          >
            {section.cards.map((card) => (
              <IndexCard
                key={card.node.id}
                card={card}
                tools={tools}
                chosen={chosen.includes(card.node.id)}
                active={active === card.node.id}
                naming={naming === card.node.id}
                writing={writing === card.node.id}
                noting={noting === card.node.id}
                weight={weights.get(card.node.id) ?? NO_WEIGHT}
                synopsis={unsaved("synopsis", card.node.id) ?? card.node.synopsis ?? ""}
                sticky={unsaved("sticky", card.node.id) ?? card.node.sticky ?? ""}
              />
            ))}
          </SectionView>
        ))}
        {menu && (
          <Menu
            x={menu.x}
            y={menu.y}
            items={shelfMenu(props, order, allWith(menu.id))}
            onClose={() => setMenu(null)}
          />
        )}
      </div>
    </>
  );
}

const place = (end: Place) => {
  if (end === "end") return { "data-drop-into": PROJECT };
  if ("inside" in end) return { "data-drop-into": end.inside };
  return { "data-drop-after": Object.values(end)[0] };
};

function SectionView(props: {
  section: Section;
  weights: ReadonlyMap<string, Weight>;
  manifest: Manifest;
  actions: ShelfProps["actions"];
  hasNew: boolean;
  onNew: () => void;
  children: ReactNode;
}) {
  const { section, manifest, actions } = props;
  const { part, color, status, cards } = section;
  const dropKind = color !== undefined ? "color" : status !== undefined ? "status" : "end";
  const byMark = dropKind !== "end";
  const mark = useDropMark(dropKind, `section ${section.key}`);
  const sum = part
    ? (props.weights.get(part.node.id) ?? NO_WEIGHT)
    : { words: cards.reduce((n, c) => n + (props.weights.get(c.node.id)?.words ?? 0), 0), goal: null };
  const count = cards.length === 1 ? "1 card" : `${cards.length} cards`;

  return (
    <section
      data-drop={`section ${section.key}`}
      data-drop-kind={dropKind}
      {...(byMark ? { "data-drop-into": color ?? status ?? "" } : place(section.end))}
      data-lit={(byMark && mark) || undefined}
      aria-label={part?.node.title}
    >
      {part && (
        <header>
          <h2>
            <button title="Show only this" onClick={() => actions.pick([part.node.id])}>
              {part.node.title || "Untitled"}
            </button>
          </h2>
          {part.node.status && <StatusMark status={part.node.status} />}
          <WordsButton
            title={part.node.title}
            weight={sum}
            own={part.node.goal}
            onGoal={(goal) => actions.goal([part.node.id], goal)}
          >
            {sum.goal ? `${many(sum.words)} of ${wordsText(sum.goal)}` : wordsText(sum.words)}
          </WordsButton>
          <button className="icon" title={`New card in “${part.node.title}”`} onClick={props.onNew}>
            <Icon name="plus" />
          </button>
        </header>
      )}
      {byMark && (
        <header>
          <h2>
            {color ? (
              <ColorTag color={color} manifest={manifest} onName={actions.nameColor} />
            ) : (
              <span>
                {status && <StatusMark status={status} />}
                {color === null ? "No color" : statusName(status ?? undefined)}
              </span>
            )}
          </h2>
          <small>
            {count}, {wordsText(sum.words)}
          </small>
        </header>
      )}
      <ul>
        {props.children}
        {!byMark && mark && !props.hasNew && <li className="landing" aria-hidden="true" />}
        {props.hasNew && (
          <li>
            <button className="new-card" data-lit={mark || undefined} onClick={props.onNew}>
              <Icon name="plus" />
              New card
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

/** A color and its name in this book. Click it to say what it stands for. */
function ColorTag(props: {
  color: Color;
  manifest: Manifest;
  onName: (color: Color, name: string) => void;
}) {
  const { color, manifest } = props;
  const [asking, setAsking] = useState(false);
  const name = colorName(manifest, color);
  if (asking) {
    return (
      <span className="color-tag">
        <i className="swatch" data-color={color} />
        <RenameBox
          title={name}
          label={`What does ${color} stand for?`}
          onDone={(next) => {
            setAsking(false);
            if (next !== null && next !== name) props.onName(color, next);
          }}
          onKey={() => {}}
        />
      </span>
    );
  }
  return (
    <button className="color-tag" title={`Say what ${color} stands for`} onClick={() => setAsking(true)}>
      <i className="swatch" data-color={color} />
      {name}
    </button>
  );
}

interface Tools {
  manifest: Manifest;
  actions: ShelfProps["actions"];
  choose: (id: string, e: { ctrlKey: boolean; shiftKey: boolean }) => void;
  grab: (id: string, e: React.PointerEvent) => void;
  wasDragged: () => boolean;
  write: (id: string, on: boolean) => void;
  tab: (id: string, by: 1 | -1) => void;
  leave: (id: string) => void;
  rename: (id: string, title: string | null) => void;
  focus: (id: string) => void;
  note: (id: string) => void;
  noted: (id: string) => void;
  typeSynopsis: (id: string, text: string) => void;
  typeSticky: (id: string, text: string) => void;
}

const IndexCard = memo(function IndexCard(props: {
  card: Thing;
  tools: React.RefObject<Tools>;
  chosen: boolean;
  active: boolean;
  naming: boolean;
  writing: boolean;
  noting: boolean;
  weight: Weight;
  synopsis: string;
  sticky: string;
}) {
  const { card, weight, sticky } = props;
  const { node } = card;
  const { id } = node;
  // Always asked at the moment itself. What this card was drawn with may be old news.
  const tools = () => props.tools.current;
  const mark = useDropMark("card", id);
  const moving = useCarry((c) => !!c?.ids.includes(id));
  const inside = node.children?.length ?? 0;
  const title = node.title || "Untitled";
  return (
    <li
      className="index-card"
      data-id={id}
      data-drop={id}
      data-drop-kind="card"
      data-color={card.color}
      data-weak={card.weak || undefined}
      data-hidden={card.hidden || undefined}
      data-moving={moving || undefined}
      data-mark={mark}
      aria-label={`${card.nth}. ${title}`}
      aria-current={props.chosen || undefined}
      tabIndex={props.active ? 0 : -1}
      onPointerDown={(e) => tools().grab(id, e)}
      onClick={(e) => tools().choose(id, e)}
      onDoubleClick={() => tools().actions.open(id)}
    >
      <div className="face">
        <header>
          <span className="nth">{card.nth}</span>
          {props.naming ? (
            <RenameBox
              title={node.title}
              onDone={(t) => tools().rename(id, t)}
              onKey={() => tools().focus(id)}
            />
          ) : (
            <strong>{title}</strong>
          )}
          {node.kind !== "text" && (
            <span className="kind" title={kindName(node.kind)}>
              <Icon name={iconOf(node.kind, false)} />
            </span>
          )}
          {card.hidden && <Icon name="eyeShut" />}
          <MenuButton
            className="status-button"
            title={`${statusName(node.status)}. Click to change.`}
            label={`Status of ${title}: ${statusName(node.status)}`}
            tabIndex={-1}
            items={() => [statusChoices(tools().manifest, [id], tools().actions)]}
          >
            {node.status ? <StatusMark status={node.status} /> : <i className="no-status" />}
          </MenuButton>
        </header>
        <Jot
          text={props.synopsis}
          label={`Synopsis of ${title}`}
          placeholder="What happens here?"
          writing={props.writing}
          setWriting={(on) => {
            if (on && tools().wasDragged()) return;
            tools().write(id, on);
          }}
          onChange={(text) => tools().typeSynopsis(id, text)}
          onTab={(by) => tools().tab(id, by)}
          onLeave={() => tools().leave(id)}
        />
        <footer>
          <button
            className="open-text"
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              tools().actions.open(id);
            }}
          >
            Open
          </button>
          {inside > 0 && (
            <button
              className="inside"
              tabIndex={-1}
              title="Show the cards inside it"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                tools().actions.pick([id]);
              }}
            >
              <Icon name="cards" /> {inside} inside
            </button>
          )}
          <span className="push" />
          <WordsButton
            title={title}
            weight={weight}
            own={node.goal}
            onGoal={(goal) => tools().actions.goal([id], goal)}
          >
            {weight.goal !== null && <Bar weight={weight} />}
            {many(weight.words)}
          </WordsButton>
        </footer>
      </div>
      {!sticky && !props.noting && (
        <button
          className="add-note"
          title="Stick a note here"
          tabIndex={-1}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            tools().note(id);
          }}
        >
          <Icon name="sticky" />
        </button>
      )}
      {(sticky || props.noting) && (
        <div
          className="stuck"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Sticky
            text={sticky}
            focus={props.noting}
            onChange={(text) => tools().typeSticky(id, text)}
            onFocus={() => tools().note(id)}
            onDone={() => tools().noted(id)}
          />
        </div>
      )}
    </li>
  );
});

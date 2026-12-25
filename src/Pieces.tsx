// Small things that several parts of the desk are made of.

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCarry } from "./carry";
import { Menu, type MenuEntry } from "./Menu";
import { many, readNumber, share, type Weight, wordsText } from "./weigh";

/** The box for a new name. It takes the cursor as soon as it appears. */
export function RenameBox(props: {
  title: string;
  label?: string;
  onDone: (title: string | null) => void;
  /** Enter or Escape: put the cursor somewhere else, and that ends it. */
  onKey: () => void;
}) {
  const cancelled = useRef(false);
  return (
    <input
      className="rename"
      aria-label={props.label ?? "New title"}
      defaultValue={props.title}
      autoComplete="off"
      ref={(el) => {
        // Only when it appears. React calls this again on every redraw.
        if (el && !el.dataset.ready) {
          el.dataset.ready = "yes";
          el.focus();
          el.select();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => props.onDone(cancelled.current ? null : e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        cancelled.current = e.key === "Escape";
        const box = e.currentTarget;
        props.onKey();
        if (document.activeElement === box) box.blur();
      }}
    />
  );
}

/**
 * A few lines that turn into a box when you click them, with the cursor where you
 * clicked. Until then they are ordinary text, so you can grab a card by its synopsis.
 */
export function Jot(props: {
  text: string;
  label: string;
  placeholder: string;
  /** Someone else says it's time to write here, like the Tab key on the card before. */
  writing: boolean;
  setWriting: (writing: boolean) => void;
  onChange: (text: string) => void;
  /** Tab and Shift+Tab. */
  onTab?: (step: 1 | -1) => void;
  /** Escape. */
  onLeave: () => void;
}) {
  const { text, writing } = props;
  const [now, setNow] = useState(text);
  const box = useRef<HTMLTextAreaElement>(null);
  const at = useRef<number | null>(null);

  // Before anything else happens, or the key that started it would land nowhere.
  useLayoutEffect(() => {
    if (!writing) return;
    setNow(text);
    const el = box.current!;
    el.focus();
    const end = at.current ?? text.length;
    el.setSelectionRange(end, end);
    at.current = null;
    // Only when the writing starts. After that the box knows best.
  }, [writing]);

  if (!writing) {
    return (
      <p
        className="jot"
        data-empty={!text || undefined}
        onClick={(e) => {
          if (e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
          at.current = text ? letterAt(e.clientX, e.clientY, e.currentTarget) : 0;
          props.setWriting(true);
        }}
      >
        {text || props.placeholder}
      </p>
    );
  }
  return (
    // The same words lie invisibly behind the box and make it as tall as they are.
    <div className="jot" data-text={`${now} `} onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        ref={box}
        rows={1}
        aria-label={props.label}
        placeholder={props.placeholder}
        spellCheck={false}
        value={now}
        onChange={(e) => {
          setNow(e.target.value);
          props.onChange(e.target.value);
        }}
        onBlur={() => props.setWriting(false)}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") props.onLeave();
          else if (e.key === "Tab" && props.onTab) props.onTab(e.shiftKey ? -1 : 1);
          else return;
          e.preventDefault();
        }}
      />
    </div>
  );
}

/** Which letter of this text is under the mouse? */
function letterAt(x: number, y: number, inside: HTMLElement): number | null {
  const range = document.caretRangeFromPoint?.(x, y);
  return range && inside.contains(range.startContainer) ? range.startOffset : null;
}

/** How far along, as a line that fills up. */
export function Bar({ weight }: { weight: Weight }) {
  const full = share(weight);
  return (
    <i className="bar" data-full={full >= 1 || undefined} aria-hidden="true">
      <i style={{ width: `${Math.min(1, Math.max(0, full)) * 100}%` }} />
    </i>
  );
}

/** The number of words, and the goal if there is one. Click it to set the goal. */
export function WordsButton(props: {
  title: string;
  weight: Weight;
  /** The goal set on this very thing, and not added up from what's inside it. */
  own: number | undefined;
  onGoal: (goal: number | null) => void;
  /** What it looks like until you click it. */
  children: ReactNode;
}) {
  const { weight, own } = props;
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (asking) {
    return (
      <span className="goal-box">
        <NumberBox
          label={`Word goal for ${props.title}`}
          value={own}
          autoFocus
          onDone={(goal) => {
            setAsking(false);
            if (goal !== (own ?? null)) props.onGoal(goal);
          }}
          onKey={() => requestAnimationFrame(() => button.current?.focus())}
        />
      </span>
    );
  }
  const text = weight.goal ? `${many(weight.words)} of ${wordsText(weight.goal)}` : wordsText(weight.words);
  return (
    <button
      ref={button}
      className="words"
      tabIndex={-1}
      title={`${text}. Click to set a goal.`}
      aria-label={`${text}${weight.goal ? `, ${Math.round(share(weight) * 100)}%` : ""}. Set a goal.`}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        setAsking(true);
      }}
    >
      {props.children}
    </button>
  );
}

/** A box for a number of words. Empty means no goal. */
export function NumberBox(props: {
  label: string;
  id?: string;
  value: number | undefined;
  /** What the scenes inside add up to. It holds until you say something else here. */
  sum?: number | null;
  autoFocus?: boolean;
  onDone: (n: number | null) => void;
  onKey?: () => void;
}) {
  const shown = props.value ? many(props.value) : "";
  const cancelled = useRef(false);
  return (
    <input
      key={shown}
      id={props.id}
      className="number"
      inputMode="numeric"
      aria-label={props.id ? undefined : props.label}
      placeholder={props.sum ? `${many(props.sum)} in all` : "No goal"}
      autoComplete="off"
      defaultValue={shown}
      ref={(el) => {
        if (el && props.autoFocus && !el.dataset.ready) {
          el.dataset.ready = "yes";
          el.focus();
          el.select();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const text = e.target.value.trim();
        const n = readNumber(text);
        // Something that isn't a number changes nothing.
        const keep = cancelled.current || (n === null && text !== "" && !/^0+$/.test(text));
        cancelled.current = false;
        const next = keep ? (props.value ?? null) : n;
        e.target.value = next ? many(next) : "";
        props.onDone(next);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        cancelled.current = e.key === "Escape";
        props.onKey?.();
        e.currentTarget.blur();
      }}
    />
  );
}

const quiet = (e: React.SyntheticEvent) => e.stopPropagation();

/** A button that opens a menu right below itself. */
export function MenuButton(props: {
  className?: string;
  title: string;
  label?: string;
  tabIndex?: number;
  items: () => MenuEntry[];
  children: ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  return (
    <>
      <button
        className={props.className}
        title={props.title}
        aria-label={props.label ?? props.title}
        aria-haspopup="menu"
        aria-expanded={!!at}
        tabIndex={props.tabIndex}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom + 3 });
        }}
      >
        {props.children}
      </button>
      {at && (
        // What happens in the menu is no business of the card or row it hangs from.
        <span onPointerDown={quiet} onClick={quiet} onDoubleClick={quiet}>
          <Menu {...at} items={props.items()} onClose={close} />
        </span>
      )}
    </>
  );
}

/** A row of buttons of which one is on. */
export function Segments<T extends string>(props: {
  label: string;
  options: [T, string][];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={props.label}>
      {props.options.map(([value, name]) => (
        <button key={value} aria-pressed={value === props.value} onClick={() => props.onPick(value)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** What you're carrying, next to the mouse. */
export function Ghost() {
  const carry = useCarry((c) => c);
  if (!carry) return null;
  return (
    <div
      className="ghost"
      data-thought={!!carry.thought || undefined}
      style={{ left: carry.x + 14, top: carry.y + 10 }}
    >
      {carry.label}
    </div>
  );
}

/** A yes or no that is remembered between visits. */
export function useSwitch(name: string, atFirst = true) {
  const [on, setOn] = useState(() => {
    const saved = localStorage.getItem(name);
    return saved ? saved === "yes" : atFirst;
  });
  useEffect(() => localStorage.setItem(name, on ? "yes" : "no"), [name, on]);
  return [on, setOn] as const;
}

/** One of a few words, remembered between visits. */
export function useChoice<T extends string>(name: string, options: readonly T[]) {
  const [now, setNow] = useState<T>(() => {
    const saved = localStorage.getItem(name) as T | null;
    return saved && options.includes(saved) ? saved : options[0]!;
  });
  useEffect(() => localStorage.setItem(name, now), [name, now]);
  return [now, setNow] as const;
}

/** Which nodes are open, or folded, or hidden. Only a view, so it's kept on this
 * computer and not in the project. */
export function loadSet(name: string): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(name) ?? "[]"));
  } catch {
    return new Set();
  }
}

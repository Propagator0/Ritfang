import type { Editor as TipTap } from "@tiptap/react";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LookContext, WIDTH } from "./look";
import { canShape, CM, nextStop, reshape, type Shape, shapeOf } from "./shape";

/** Where things are right now, in pixels from the left end of the ruler. */
interface Spot {
  /** The column of text. */
  left: number;
  right: number;
  /** The paragraph the cursor is in, without its own indents. In a list or a quote
   * it's narrower than the column. */
  from: number;
  to: number;
  /** Its shape, or null if it can't have one, like a block of code. */
  shape: Shape | null;
}

type Handle = "left" | "first" | "right" | "margin" | "tab";

interface Drag {
  handle: Handle;
  /** Where the line over the page is, in pixels from the left of the window. */
  x: number;
  cm: number;
  shape: Shape | null;
  width: number;
  /** Which tab stop, and whether it's been pulled off the ruler. */
  tab?: number;
  gone?: boolean;
}

/** It snaps to a quarter of a centimeter, or with Shift to half a millimeter. */
const snap = (cm: number, fine: boolean) => {
  const step = fine ? 0.05 : 0.25;
  return Math.round(Math.round(cm / step) * step * 100) / 100;
};
const clamp = (n: number, least: number, most: number) => Math.min(Math.max(n, least), most);

const NAMES: Record<Handle, string> = {
  left: "Indent",
  first: "First line",
  right: "Indent from the right",
  margin: "Text width",
  tab: "Tab stop",
};

/** What the last page's ruler looked like. A new page starts with that, because it can't
 * be measured until it's on the screen, and an empty ruler in between would blink. */
let lastSpot: Spot | null = null;

/**
 * The ruler above the page. It never touches the page itself: it looks where the
 * paragraph with the cursor is, and draws its own little handles above that.
 */
export function Ruler({ editor }: { editor: TipTap }) {
  const { zoom, width, setWidth } = useContext(LookContext);
  const cm = (CM * zoom) / 100;
  const bar = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState(lastSpot);
  const [drag, setDrag] = useState<Drag | null>(null);
  const stop = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    let frame = 0;
    function look() {
      if (editor.isDestroyed || !bar.current || !editor.view.dom.isConnected) return;
      const { left } = bar.current.getBoundingClientRect();
      const page = editor.view.dom.getBoundingClientRect();
      const { $head } = editor.state.selection;
      const block = $head.parent.isTextblock && $head.depth ? editor.view.nodeDOM($head.before()) : null;
      const column = { left: page.left - left, right: page.right - left };
      let next: Spot = { ...column, from: column.left, to: column.right, shape: null };
      if (block instanceof HTMLElement && canShape($head.parent)) {
        const box = block.getBoundingClientRect();
        const shape = shapeOf($head.parent);
        next = {
          ...column,
          from: box.left - left - shape.left * cm,
          to: box.right - left + shape.right * cm,
          shape,
        };
      }
      const flat = { left: 0, first: 0, right: 0, tabs: [] };
      lastSpot = { ...column, from: column.left, to: column.right, shape: flat };
      // Most key presses change nothing here, and then nothing needs drawing.
      setSpot((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    }
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look);
    };
    look();
    soon(); // the page itself may only come on the screen after this
    editor.on("transaction", soon);
    const resized = new ResizeObserver(soon);
    resized.observe(editor.view.dom);
    resized.observe(bar.current!);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", soon);
      resized.disconnect();
    };
  }, [editor, cm, width]);

  useEffect(() => () => stop.current?.(), []);

  function start(down: React.PointerEvent, handle: Handle, tab?: number) {
    if (down.button !== 0 || !spot) return;
    down.preventDefault(); // the cursor stays in the text
    down.stopPropagation();
    stop.current?.();
    const { shape } = spot;
    const bounds = bar.current!.getBoundingClientRect();
    const middle = (spot.left + spot.right) / 2;
    const room = (spot.to - spot.from) / cm;
    // New stops appear right where you press, and can be pulled along at once.
    const isNew = handle === "tab" && tab === undefined;
    const begin = down.clientX;
    let latest: Drag | null = null;

    function look(x: number, y: number, fine: boolean) {
      const px = x - bounds.left;
      const at = (px - spot!.from) / cm;
      const base = { handle, x, cm: 0, shape, width, tab };
      if (handle === "margin") {
        const half = Math.abs(px - middle) / cm;
        const wide = clamp(snap(half * 2, fine), WIDTH.least, WIDTH.most);
        latest = { ...base, width: wide, cm: wide, x: bounds.left + middle + Math.sign(px - middle) * (wide / 2) * cm };
      } else if (shape) {
        const next = { ...shape };
        let line = 0;
        if (handle === "left") {
          // The first line comes along, and must stay on the page too.
          next.left = clamp(snap(at, fine), Math.max(0, -shape.first), room - shape.right - 1);
          [latest, line] = [{ ...base, cm: next.left }, next.left];
        } else if (handle === "first") {
          line = clamp(snap(at, fine), 0, room - shape.right - 1);
          next.first = line - shape.left;
          latest = { ...base, cm: next.first };
        } else if (handle === "right") {
          const least = Math.max(shape.left, shape.left + shape.first) + 1;
          next.right = clamp(snap(room - at, fine), 0, room - least);
          [latest, line] = [{ ...base, cm: next.right }, room - next.right];
        } else {
          const place = clamp(snap(at - shape.left, fine), 0.25, Math.max(0.25, room - shape.left - shape.right));
          const others = shape.tabs.filter((_, i) => i !== tab);
          const gone = y > bounds.bottom + 24 || y < bounds.top - 24;
          next.tabs = gone ? others : [...others, place];
          [latest, line] = [{ ...base, cm: place, gone }, shape.left + place];
        }
        latest = { ...latest, shape: next, x: bounds.left + spot!.from + line * cm };
      }
      setDrag(latest);
    }
    function move(e: PointerEvent) {
      // A shaky click is still a click.
      if (!latest && Math.abs(e.clientX - begin) < 3 && Math.abs(e.clientY - down.clientY) < 24) return;
      look(e.clientX, e.clientY, e.shiftKey);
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
      const done = latest;
      end();
      if (!done) return;
      if (handle === "margin") return setWidth(done.width);
      const { left, first, right, tabs } = done.shape!;
      // Only what you dragged. Several selected paragraphs keep their other sides.
      reshape(editor, () =>
        handle === "left" ? { left } : handle === "first" ? { first } : handle === "right" ? { right } : { tabs },
      );
      editor.view.focus();
    }
    function key(e: KeyboardEvent) {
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
    if (isNew) look(down.clientX, down.clientY, down.shiftKey);
  }

  function reset(handle: Handle, tab?: number) {
    if (handle === "margin") return setWidth(WIDTH.normal);
    reshape(editor, (s) =>
      handle === "tab" ? { tabs: s.tabs.filter((_, i) => i !== tab) } : { [handle]: 0 },
    );
    editor.view.focus();
  }

  const shape = drag?.shape ?? spot?.shape;
  // While you drag a margin, both sides move.
  const half = drag?.handle === "margin" ? (drag.width * cm) / 2 : null;
  const middle = spot ? (spot.left + spot.right) / 2 : 0;
  const left = half === null ? (spot?.left ?? 0) : middle - half;
  const right = half === null ? (spot?.right ?? 0) : middle + half;

  const handle = (kind: Handle, x: number, picture: string, tab?: number) => (
    <button
      key={`${kind}${tab ?? ""}`}
      className="handle"
      tabIndex={-1}
      data-handle={kind}
      title={`${NAMES[kind]}. ${kind === "tab" ? "Pull it off the ruler to remove it." : "Double-click for none."}`}
      style={{ left: x }}
      onPointerDown={(e) => start(e, kind, tab)}
      onDoubleClick={() => reset(kind, tab)}
    >
      <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true">
        <path d={picture} />
      </svg>
    </button>
  );

  return (
    <div className="ruler" ref={bar} data-dragging={drag ? "" : undefined}>
      {spot && (
        <>
          <div
            className="scale"
            title={shape ? "Click to add a tab stop" : undefined}
            style={{ left, width: right - left }}
            onPointerDown={(e) => shape && start(e, "tab")}
          >
            <Marks cm={cm} width={right - left} />
          </div>
          {[left, right].map((x, i) => (
            <button
              key={i}
              className="margin"
              tabIndex={-1}
              data-side={i ? "right" : "left"}
              title="Text width. Double-click for the normal width."
              style={{ left: x }}
              onPointerDown={(e) => start(e, "margin")}
              onDoubleClick={() => reset("margin")}
            />
          ))}
          {shape && (
            <>
              {ordinaryStops(shape, (spot.to - spot.from) / cm).map((t) => (
                <i key={t} className="ordinary" style={{ left: spot.from + (shape.left + t) * cm }} />
              ))}
              {shape.tabs.map((t, i) =>
                handle("tab", spot.from + (shape.left + t) * cm, "M6 0v6.5h5", i),
              )}
              {handle("left", spot.from + shape.left * cm, "M6 0l5 5v3H1V5z")}
              {handle("right", spot.to - shape.right * cm, "M6 0l5 5v3H1V5z")}
              {handle("first", spot.from + (shape.left + shape.first) * cm, "M6 8L1 3V0h10v3z")}
            </>
          )}
        </>
      )}
      {drag && (
        <div className="plumb" data-gone={drag.gone || undefined} style={{ left: drag.x }}>
          <span>{drag.gone ? "Remove" : `${NAMES[drag.handle]} ${drag.cm.toFixed(2)} cm`}</span>
        </div>
      )}
    </div>
  );
}

/** The even stops that come after your own. */
function ordinaryStops(shape: Shape, room: number): number[] {
  const stops: number[] = [];
  let at = shape.tabs.length ? Math.max(...shape.tabs) : 0;
  while ((at = nextStop([], at)) < room - shape.left - shape.right) stops.push(at);
  return stops;
}

function Marks({ cm, width }: { cm: number; width: number }) {
  const halves = Array.from({ length: Math.floor((width / cm) * 2) }, (_, i) => (i + 1) / 2);
  return (
    <svg width={width} height="18" aria-hidden="true">
      {halves.map((at) =>
        at % 1 ? (
          <path key={at} d={`M${at * cm} 6v6`} />
        ) : at * cm < width - 6 ? (
          <text key={at} x={at * cm} y="12.5">
            {at}
          </text>
        ) : null,
      )}
    </svg>
  );
}

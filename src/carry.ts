// Carrying something with the mouse, from one part of the window to another: a card
// along the board, a row in the outline, or a stray thought from the inbox to either.
//
// What's being carried is kept here and not in React, so that while you drag only the
// few things that change are drawn again, and not every card on the board.

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Color, Place, Status } from "./api";
import { PROJECT, TRASH } from "./tree";

/** Where letting go would put it. */
export interface Spot {
  /** The thing under the mouse, by its `data-drop`... */
  over: string;
  /** ...and its `data-drop-kind`, because a card and its row in the binder have the
   * same name. */
  kind: string;
  where: "before" | "after" | "inside";
  place?: Place;
  /** On a board sorted by color or status, a drop changes that and moves nothing. */
  mark?: { color: Color | null } | { status: Status | null };
  /** Onto the trash. */
  trash?: true;
}

export interface Carry {
  /** The documents, or none if it's a thought. */
  ids: string[];
  thought?: string;
  label: string;
  x: number;
  y: number;
  spot: Spot | null;
}

let carry: Carry | null = null;
const listeners = new Set<() => void>();
function set(next: Carry | null) {
  carry = next;
  for (const tell of listeners) tell();
}
function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}

/** Look at what's being carried. Give back something simple, like a word: you're only
 * drawn again when that changes. */
export function useCarry<T>(look: (carry: Carry | null) => T): T {
  return useSyncExternalStore(subscribe, () => look(carry));
}

/** For something with `data-drop={id}`: how would a drop land on it? */
export const useDropMark = (kind: string, id: string) =>
  useCarry((c) => (c?.spot?.over === id && c.spot.kind === kind ? c.spot.where : undefined));

/** What's under the mouse? The things you can drop on say so themselves:
 *   data-drop       a name for it
 *   data-drop-kind  "card" (side by side), "row" (above each other, and in the binder
 *                   that's called "branch"), "end" (at the end
 *                   of what `data-drop-into` says, or behind `data-drop-after`),
 *                   "color" or "status"
 *   data-drop-first for an open row: the first thing inside it */
function spotAt(x: number, y: number, moving: ReadonlySet<string>, isThought: boolean): Spot | null {
  const thing = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
  if (!thing) return null;
  const { drop, dropKind, dropInto, dropAfter, dropFirst } = thing.dataset;
  const [over, kind] = [drop!, dropKind!];
  const box = thing.getBoundingClientRect();
  const inside = { over, kind, where: "inside" as const };

  if (kind === "color") return { ...inside, mark: { color: (dropInto || null) as Color | null } };
  if (kind === "status") return { ...inside, mark: { status: (dropInto || null) as Status | null } };
  if (kind === "end") {
    if (dropAfter) return { ...inside, place: { after: dropAfter } };
    if (moving.has(dropInto!)) return null;
    return { ...inside, place: dropInto === PROJECT ? "end" : { inside: dropInto! } };
  }
  if (over === TRASH) return isThought ? null : { ...inside, trash: true };
  if (over === PROJECT) return { ...inside, place: "end" };
  if (moving.has(over)) return null;
  const before: Spot = { over, kind, where: "before", place: { before: over } };
  if (kind === "card") {
    return x < box.left + box.width / 2 ? before : { over, kind, where: "after", place: { after: over } };
  }
  const part = (y - box.top) / box.height;
  if (part > 0.28 && part < 0.72) return { ...inside, place: { inside: over } };
  if (part < 0.5) return before;
  // Right below an open row is above the first thing in it.
  return { over, kind, where: "after", place: dropFirst ? { before: dropFirst } : { after: over } };
}

export interface Load {
  ids: string[];
  thought?: string;
  label: string;
  /** What can't be dropped onto: the things themselves, and all that's in them. */
  moving: ReadonlySet<string>;
  onDrop: (spot: Spot) => void;
}

/** Near its top or bottom edge, whatever you're over scrolls along. */
function scrollAlong(x: number, y: number) {
  let el = document.elementFromPoint(x, y);
  while (el) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      const box = el.getBoundingClientRect();
      const by = y < box.top + 36 ? -9 : y > box.bottom - 36 ? 9 : 0;
      const before = el.scrollTop;
      el.scrollTop += by;
      return el.scrollTop !== before;
    }
    el = el.parentElement;
  }
  return false;
}

/** Gives you `pickUp`, for when a button of the mouse goes down on something. */
export function useCarrying() {
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    // Letting go also makes a "click", which should be ignored. It comes right after
    // the button goes up, so forget the drag just after that.
    const released = () => setTimeout(() => (dragged.current = false));
    window.addEventListener("pointerup", released);
    return () => {
      window.removeEventListener("pointerup", released);
      stop.current?.();
    };
  }, []);

  function pickUp(down: React.PointerEvent, load: Load) {
    dragged.current = false;
    if (down.button !== 0) return;
    stop.current?.();
    let now = { x: down.clientX, y: down.clientY };
    let frame = 0;

    const look = () =>
      set({
        ids: load.ids,
        thought: load.thought,
        label: load.label,
        ...now,
        spot: spotAt(now.x, now.y, load.moving, !!load.thought),
      });
    function scroll() {
      if (scrollAlong(now.x, now.y)) look();
      frame = requestAnimationFrame(scroll);
    }
    function move(e: PointerEvent) {
      now = { x: e.clientX, y: e.clientY };
      if (!dragged.current) {
        // A shaky click is still a click.
        if (Math.hypot(now.x - down.clientX, now.y - down.clientY) < 5) return;
        dragged.current = true;
        document.documentElement.dataset.carrying = "";
        getSelection()?.removeAllRanges();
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
      delete document.documentElement.dataset.carrying;
      stop.current = null;
      set(null);
    }
    function up() {
      const spot = dragged.current ? carry?.spot : null;
      end();
      if (spot) load.onDrop(spot);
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

  return { pickUp, wasDragged: () => dragged.current };
}

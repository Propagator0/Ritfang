// Back and forward: the places you've been, like in a browser.

/** The ways to look at things. "write" is the text itself. */
export type Mode = "write" | "cards" | "outline" | "overview";

/** Enough to come back to a place. */
export interface Stop {
  picked: string[];
  mode: Mode;
  /** The text, with everything inside it as one long page. */
  flow: boolean;
  /** The document you were at. */
  at: string | null;
}

export interface Trail {
  stops: Stop[];
  /** Which of them you're at. -1 if you haven't been anywhere. */
  now: number;
}

export const NOWHERE: Trail = { stops: [], now: -1 };
const LONGEST = 100;

const isSame = (a: Stop | undefined, b: Stop) =>
  !!a &&
  a.mode === b.mode &&
  a.flow === b.flow &&
  a.picked.length === b.picked.length &&
  a.picked.every((id, i) => id === b.picked[i]);

/** You went somewhere. Whatever was ahead of you is forgotten. Showing the same place
 * again, because the binder changed for example, doesn't count as going. */
export function arrive({ stops, now }: Trail, stop: Stop): Trail {
  if (isSame(stops[now], stop)) {
    return { stops: stops.with(now, stop), now };
  }
  const next = [...stops.slice(0, now + 1), stop].slice(-LONGEST);
  return { stops: next, now: next.length - 1 };
}

/** Before leaving: which document were you at? */
export function noteAt({ stops, now }: Trail, at: string | null): Trail {
  const here = stops[now];
  return here ? { stops: stops.with(now, { ...here, at }), now } : { stops, now };
}

/** The next place in that direction that's still there, or -1. What you deleted since is
 * skipped, and so is a place that looks the same as where you are. */
export function nextStop(
  { stops, now }: Trail,
  step: 1 | -1,
  isThere: (stop: Stop) => boolean,
): number {
  for (let i = now + step; stops[i]; i += step) {
    if (isThere(stops[i]!) && !isSame(stops[now], stops[i]!)) return i;
  }
  return -1;
}

// How many words something has with everything inside it, and how many you wanted.

import type { Kind, Manifest, Node } from "./api";
import { PROJECT } from "./tree";

export interface Weight {
  words: number;
  /** Null if nobody set one. */
  goal: number | null;
}

export const NO_WEIGHT: Weight = { words: 0, goal: null };

/** Your notes about a person or a place are in the binder, but not in the book. */
export const isInBook = (kind: Kind) => kind === "text" || kind === "code";

/**
 * The weight of everything in the binder, and of the project itself.
 *
 * A goal is for a thing with all that's inside it. If a part has none of its own,
 * it gets what its scenes add up to. What isn't part of the book (research, people,
 * places, ideas) has its own words, but doesn't add to what it's inside.
 */
export function weighAll(
  manifest: Manifest,
  counts: ReadonlyMap<string, number>,
): Map<string, Weight> {
  const all = new Map<string, Weight>();
  function add(nodes: Node[], own: number, goal: number | undefined): Weight {
    let words = own;
    let wanted = 0;
    for (const node of nodes) {
      const weight = add(node.children ?? [], counts.get(node.id) ?? 0, node.goal);
      all.set(node.id, weight);
      if (!isInBook(node.kind)) continue;
      words += weight.words;
      wanted += weight.goal ?? 0;
    }
    return { words, goal: goal ?? (wanted || null) };
  }
  all.set(PROJECT, add(manifest.binder, 0, manifest.goal));
  return all;
}

/** Everything that is part of the book. What lies inside a research note isn't either. */
export function inTheBook(manifest: Manifest): Set<string> {
  const all = new Set<string>();
  (function look(nodes: Node[]) {
    for (const node of nodes) {
      if (!isInBook(node.kind)) continue;
      all.add(node.id);
      look(node.children ?? []);
    }
  })(manifest.binder);
  return all;
}

/** How far along, from 0 up. More than 1 is more than you wanted. */
export const share = ({ words, goal }: Weight) => (goal ? words / goal : 0);

/** 7165 is "7,165". */
export const many = (n: number) => n.toLocaleString("en");
export const wordsText = (n: number) => `${many(n)} ${n === 1 ? "word" : "words"}`;

/** Read a number someone typed, like "1,000", "1.000", "1 000" or "80k". Null if it's
 * empty or not a number, which both mean no goal. */
export function readNumber(text: string): number | null {
  const found = /^(\d+)\s*(k?)$/i.exec(text.replace(/[\s.,]/g, ""));
  if (!found) return null;
  const n = Number(found[1]) * (found[2] ? 1000 : 1);
  return n > 0 ? Math.min(n, 100_000_000) : null;
}

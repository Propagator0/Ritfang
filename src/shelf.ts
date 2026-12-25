// What the cards and the outline have in common: picking things, and what they may ask.

import { useEffect, useRef, useState } from "react";
import type { Color, Manifest, Place } from "./api";
import type { BinderActions } from "./Binder";
import type { Spot } from "./carry";
import { type LabelActions, labelChoices } from "./labels";
import type { MenuEntry } from "./Menu";
import { findNode, idsIn, outermost } from "./tree";
import type { Weight } from "./weigh";

export interface ShelfActions extends BinderActions, LabelActions {
  /** A new document that stays here to get its title, and isn't opened. */
  addHere: (place: Place) => void;
  goal: (ids: string[], goal: number | null) => void;
  /** For the whole book, and for a day. */
  bigGoals: (book: number | null, day: number | null) => void;
  nameColor: (color: Color, name: string) => void;
  /** Something was dropped somewhere, whichever part of the window it came from. */
  dropped: (ids: string[], spot: Spot) => void;
}

export interface ShelfProps {
  manifest: Manifest;
  /** What it shows: the project, one thing, or several. */
  picked: string[];
  hidden: ReadonlySet<string>;
  weights: ReadonlyMap<string, Weight>;
  /** When each text was last saved. */
  touched: ReadonlyMap<string, string>;
  /** The one the inspector is about. */
  here: string | null;
  setHere: (id: string | null) => void;
  /** This one was just made, and wants a name. */
  naming: string | null;
  setNaming: (id: string | null) => void;
  actions: ShelfActions;
  /** What was typed but isn't saved yet. */
  unsaved: (part: "synopsis" | "sticky", id: string) => string | undefined;
  onType: (part: "synopsis" | "sticky", id: string, text: string) => void;
}

/** Which ones are chosen. One is the same as `here`; Ctrl and Shift add more. */
export function useChosen({ here, setHere }: Pick<ShelfProps, "here" | "setHere">, order: string[]) {
  const [chosen, setChosen] = useState<string[]>(here ? [here] : []);
  const anchor = useRef(here);
  const now = chosen.filter((id) => order.includes(id));

  // Something else said which one it is now, like the neighbor of one you threw away.
  useEffect(() => {
    if (here !== null && chosen.includes(here)) return;
    anchor.current = here;
    setChosen(here === null ? [] : [here]);
  }, [here]);

  function choose(id: string | null, how: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
    let next = id === null ? [] : [id];
    if (id !== null && how.shiftKey && anchor.current && order.includes(anchor.current)) {
      const [a, b] = [order.indexOf(anchor.current), order.indexOf(id)];
      next = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    } else if (id !== null && how.ctrlKey) {
      next = now.includes(id) ? now.filter((c) => c !== id) : [...now, id];
      anchor.current = id;
    } else anchor.current = id;
    setChosen(next);
    setHere(id !== null && next.includes(id) ? id : (next.at(-1) ?? null));
  }

  /** What a command on this one is about: all that's chosen, if it's one of them. */
  const allWith = (id: string) =>
    now.length > 1 && now.includes(id) ? order.filter((o) => now.includes(o)) : [id];

  return { chosen: now, choose, allWith };
}

/** Everything that would come along if you moved these. */
export function alongWith(manifest: Manifest, ids: string[]): Set<string> {
  return new Set(ids.flatMap((id) => findNode(manifest, id) ?? []).flatMap(idsIn));
}

export const labelFor = (manifest: Manifest, ids: string[]) =>
  ids.length > 1 ? `${ids.length} documents` : (findNode(manifest, ids[0]!)?.title ?? "");

/** After these are gone, which one is next? */
export function nextOf(order: string[], gone: string[]): string | null {
  const at = order.findIndex((id) => gone.includes(id));
  const stays = (id: string) => !gone.includes(id);
  return order.slice(at).find(stays) ?? order.slice(0, at).findLast(stays) ?? null;
}

/** The right-click menu of a card or a row. */
export function shelfMenu(
  { manifest, hidden, actions, setNaming, setHere }: ShelfProps,
  order: string[],
  ids: string[],
): MenuEntry[] {
  const trash = () => {
    setHere(nextOf(order, ids));
    actions.trash(ids);
  };
  if (ids.length > 1) {
    const loose = outermost(manifest, ids);
    return [
      { label: `Merge ${ids.length} documents`, run: () => actions.merge(ids) },
      null,
      ...labelChoices(manifest, ids, actions),
      null,
      { label: `Move ${loose.length} to trash`, keys: "Del", run: trash },
    ];
  }
  const id = ids[0]!;
  const inside = findNode(manifest, id)?.children?.length;
  return [
    { label: "Open the text", keys: "Enter", run: () => actions.open(id) },
    ...(inside ? [{ label: "Show what's inside it", run: () => actions.pick([id]) }] : []),
    { label: "New document after", keys: "Ctrl+N", run: () => actions.addHere({ after: id }) },
    { label: "New document inside", keys: "Ctrl+Shift+N", run: () => actions.addHere({ inside: id }) },
    null,
    ...labelChoices(manifest, [id], actions),
    null,
    { label: "Rename", keys: "F2", run: () => setNaming(id) },
    {
      label: hidden.has(id) ? "Show in the long page" : "Hide from the long page",
      run: () => actions.hide([id], !hidden.has(id)),
    },
    { label: "Move to trash", keys: "Del", run: trash },
  ];
}


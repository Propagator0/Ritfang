// The marks you can put on a document: a color, how far along it is, and what kind
// of thing it is. All three are only names in project.json. How they look is here
// and in style.css.

import type { Color, Kind, Manifest, Status } from "./api";
import { Icon, type IconName } from "./Icon";
import type { Choices } from "./Menu";
import { findNode } from "./tree";

export const COLORS: Color[] = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];

const STATUSES: [Status, string][] = [
  ["draft", "Draft"],
  ["first-draft", "First draft"],
  ["revised", "Revised"],
  ["done", "Done"],
];

const KINDS: [Kind, string, IconName][] = [
  ["text", "Text", "page"],
  ["code", "Code", "code"],
  ["research", "Research", "flask"],
  ["person", "Person", "person"],
  ["place", "Place", "place"],
  ["idea", "Idea", "idea"],
];

/** What's inside something makes it a folder, whatever else it is. But if you said
 * it's a person or a place, that says more. */
export function iconOf(kind: Kind, hasChildren: boolean): IconName {
  if (kind === "text") return hasChildren ? "folder" : "page";
  return KINDS.find(([k]) => k === kind)?.[2] ?? "page";
}

/** A circle that fills up as the writing gets on: empty, a third, two thirds, full. */
export function StatusMark({ status }: { status: Status }) {
  const at = STATUSES.findIndex(([s]) => s === status);
  // A circle drawn with a pen as wide as itself is a pie, and a dash is a slice of it.
  const slice = (at / 3) * 2 * Math.PI * 2.5;
  return (
    <svg className="status-mark" data-status={status} viewBox="0 0 14 14" width="14" height="14" role="img">
      <title>{STATUSES[at]?.[1]}</title>
      <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      {at > 0 && at < 3 && (
        <circle
          cx="7"
          cy="7"
          r="2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="5"
          strokeDasharray={`${slice} 99`}
          transform="rotate(-90 7 7)"
        />
      )}
      {at === 3 && (
        <>
          <circle cx="7" cy="7" r="5" fill="currentColor" />
          <path d="M4.6 7.2l1.7 1.7 3.2-3.6" fill="none" stroke="var(--page)" strokeWidth="1.4" />
        </>
      )}
    </svg>
  );
}

export interface LabelActions {
  color: (ids: string[], color: Color | null, inside: boolean) => void;
  status: (ids: string[], status: Status | null) => void;
  kind: (ids: string[], kind: Kind) => void;
}

/** What a color is called in this book. Without a name it's only a color. */
export function colorName(manifest: Manifest, color: Color): string {
  return manifest.color_names?.[color] ?? color[0]!.toUpperCase() + color.slice(1);
}

export const statusName = (status: Status | undefined) =>
  STATUSES.find(([s]) => s === status)?.[1] ?? "No status";
/** 0 for a draft up to 3 for done, and -1 for nothing at all. */
export const statusRank = (status: Status | undefined) => STATUSES.findIndex(([s]) => s === status);
export const kindName = (kind: Kind) => KINDS.find(([k]) => k === kind)?.[1] ?? "Text";
export const STATUS_ORDER = STATUSES.map(([status]) => status);

const none = <Icon name="none" />;
const nodesOf = (manifest: Manifest, ids: string[]) => ids.flatMap((id) => findNode(manifest, id) ?? []);

export function colorChoices(
  manifest: Manifest,
  ids: string[],
  actions: LabelActions,
  inside = false,
): Choices {
  const nodes = nodesOf(manifest, ids);
  return {
    label: inside ? "Color, with everything inside" : "Color",
    options: [
      {
        name: "No color",
        icon: none,
        on: nodes.every((n) => !n.color),
        run: () => actions.color(ids, null, inside),
      },
      ...COLORS.map((color) => ({
        name: colorName(manifest, color),
        icon: <i className="swatch" data-color={color} />,
        on: nodes.every((n) => n.color === color && !!n.color_inside === inside),
        run: () => actions.color(ids, color, inside),
      })),
    ],
  };
}

export function statusChoices(manifest: Manifest, ids: string[], actions: LabelActions): Choices {
  const nodes = nodesOf(manifest, ids);
  return {
    label: "Status",
    options: [
      { name: "No status", icon: none, on: nodes.every((n) => !n.status), run: () => actions.status(ids, null) },
      ...STATUSES.map(([status, name]) => ({
        name,
        icon: <StatusMark status={status} />,
        on: nodes.every((n) => n.status === status),
        run: () => actions.status(ids, status),
      })),
    ],
  };
}

export function kindChoices(manifest: Manifest, ids: string[], actions: LabelActions): Choices {
  const nodes = nodesOf(manifest, ids);
  return {
    label: "Kind",
    options: KINDS.map(([kind, name, icon]) => ({
      name,
      icon: <Icon name={icon} />,
      on: nodes.every((n) => n.kind === kind),
      run: () => actions.kind(ids, kind),
    })),
  };
}

/** The part of a right-click menu with all of these marks in it. */
export function labelChoices(manifest: Manifest, ids: string[], actions: LabelActions): Choices[] {
  const hasInside = nodesOf(manifest, ids).some((n) => n.children?.length);
  return [
    colorChoices(manifest, ids, actions),
    ...(hasInside ? [colorChoices(manifest, ids, actions, true)] : []),
    statusChoices(manifest, ids, actions),
    kindChoices(manifest, ids, actions),
  ];
}

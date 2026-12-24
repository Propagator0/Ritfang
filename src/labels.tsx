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

/** The part of a right-click menu with all of these marks in it. */
export function labelChoices(manifest: Manifest, ids: string[], actions: LabelActions): Choices[] {
  const nodes = ids.flatMap((id) => findNode(manifest, id) ?? []);
  const all = (test: (n: (typeof nodes)[number]) => boolean) => nodes.every(test);
  const none = <Icon name="none" />;

  const colors = (label: string, inside: boolean): Choices => ({
    label,
    options: [
      {
        name: "No color",
        icon: none,
        on: all((n) => !n.color),
        run: () => actions.color(ids, null, inside),
      },
      ...COLORS.map((color) => ({
        name: color[0]!.toUpperCase() + color.slice(1),
        icon: <i className="swatch" data-color={color} />,
        on: all((n) => n.color === color && !!n.color_inside === inside),
        run: () => actions.color(ids, color, inside),
      })),
    ],
  });

  return [
    colors("Color", false),
    ...(nodes.some((n) => n.children?.length) ? [colors("Color, with everything inside", true)] : []),
    {
      label: "Status",
      options: [
        { name: "No status", icon: none, on: all((n) => !n.status), run: () => actions.status(ids, null) },
        ...STATUSES.map(([status, name]) => ({
          name,
          icon: <StatusMark status={status} />,
          on: all((n) => n.status === status),
          run: () => actions.status(ids, status),
        })),
      ],
    },
    {
      label: "Kind",
      options: KINDS.map(([kind, name, icon]) => ({
        name,
        icon: <Icon name={icon} />,
        on: all((n) => n.kind === kind),
        run: () => actions.kind(ids, kind),
      })),
    },
  ];
}

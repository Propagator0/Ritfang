import { Icon } from "./Icon";
import type { MenuEntry } from "./Menu";
import { MenuButton } from "./Pieces";

export type Side = "binder" | "inbox";

/** The strip on the far left. The things in it never move, so your hand can learn them. */
export function Rail(props: {
  /** Which panel is next to it, or null if it's hidden. */
  side: Side | null;
  onSide: (side: Side) => void;
  thoughts: number;
  project: () => MenuEntry[];
  onBackups: (() => void) | null;
  onTheme: () => void;
}) {
  const { side, onSide, thoughts } = props;
  const inbox = `Inbox${thoughts ? `, ${thoughts === 1 ? "1 stray thought" : `${thoughts} stray thoughts`}` : ""}`;
  return (
    <nav className="rail" aria-label="Ritfang">
      <MenuButton className="icon logo" title="Project" items={props.project}>
        {/* branding/mark.svg. It's drawn with whatever ink the theme has. */}
        <svg viewBox="0 0 1294 1077" width="21" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M647 0 1294 1077H0ZM970.5 538.5H323.5L647 1077L970.5 538.5Z"
          />
        </svg>
      </MenuButton>
      <button
        className="icon"
        title="Binder (F9)"
        aria-pressed={side === "binder"}
        onClick={() => onSide("binder")}
      >
        <Icon name="book" />
      </button>
      <button
        className="icon"
        title={inbox}
        aria-label={inbox}
        aria-pressed={side === "inbox"}
        onClick={() => onSide("inbox")}
      >
        <Icon name="inbox" />
        {thoughts > 0 && <b aria-hidden="true">{thoughts > 99 ? "99" : thoughts}</b>}
      </button>
      <span className="push" />
      <button
        className="icon"
        title="Backups"
        disabled={!props.onBackups}
        onClick={() => props.onBackups?.()}
      >
        <Icon name="shield" />
      </button>
      <button className="icon" title="Light or dark" onClick={props.onTheme}>
        <Icon name="contrast" />
      </button>
    </nav>
  );
}

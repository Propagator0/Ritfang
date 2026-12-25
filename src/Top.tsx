import { Icon, type IconName } from "./Icon";
import type { Mode } from "./travel";

const MODES: [Mode, string, IconName, string][] = [
  ["write", "Write", "pen", "Ctrl+1"],
  ["cards", "Cards", "cards", "Ctrl+2"],
  ["outline", "Outline", "table", "Ctrl+3"],
  ["overview", "Overview", "tree", "Ctrl+4"],
];

export interface Crumb {
  id: string;
  title: string;
}

/** The row above everything: where you are, how you got there, and how to look at it. */
export function Top(props: {
  mode: Mode | null;
  onMode: (mode: Mode) => void;
  /** From the project down to where you are. */
  crumbs: Crumb[];
  onCrumb: (id: string) => void;
  onBack: (() => void) | null;
  onForward: (() => void) | null;
  binder: boolean;
  onBinder: () => void;
  inspector: boolean;
  onInspector: () => void;
  onPalette: () => void;
}) {
  const { crumbs, mode } = props;
  return (
    <div className="top">
      <button
        className="icon"
        title={`${props.binder ? "Hide" : "Show"} the binder (F9)`}
        aria-pressed={props.binder}
        onClick={props.onBinder}
      >
        <Icon name="left" />
      </button>
      <button
        className="icon slim"
        title="Back (Alt+Left)"
        disabled={!props.onBack}
        onClick={() => props.onBack?.()}
      >
        <Icon name="back" />
      </button>
      <button
        className="icon slim"
        title="Forward (Alt+Right)"
        disabled={!props.onForward}
        onClick={() => props.onForward?.()}
      >
        <Icon name="forward" />
      </button>
      <nav className="crumbs" aria-label="Where you are">
        <ol>
          {crumbs.map(({ id, title }, i) =>
            i === crumbs.length - 1 ? (
              <li key={id} aria-current="page">
                {title || "Untitled"}
              </li>
            ) : (
              <li key={id}>
                <button title={title} onClick={() => props.onCrumb(id)}>
                  {title || "Untitled"}
                </button>
                <Icon name="chevron" />
              </li>
            ),
          )}
        </ol>
      </nav>
      <div className="views" role="group" aria-label="View">
        {MODES.map(([name, label, icon, keys]) => (
          <button
            key={name}
            title={`${label} (${keys})`}
            aria-label={label}
            aria-pressed={mode === name}
            onClick={() => props.onMode(name)}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <button className="go" title="Go to a document, or do anything (Ctrl+P)" onClick={props.onPalette}>
        <Icon name="search" />
        <span>Go to or do</span>
        <kbd>Ctrl+P</kbd>
      </button>
      <button
        className="icon"
        title={`${props.inspector ? "Hide" : "Show"} the inspector (F10)`}
        aria-pressed={props.inspector}
        onClick={props.onInspector}
      >
        <Icon name="right" />
      </button>
    </div>
  );
}

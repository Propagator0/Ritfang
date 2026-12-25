import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface MenuItem {
  label: string;
  keys?: string;
  /** For something that is on or off: a check mark, or room for one. */
  on?: boolean;
  run: () => void;
}

/** A row of little buttons, for picking one of a few things you know by sight. */
export interface Choices {
  label: string;
  options: { name: string; icon: ReactNode; on: boolean; run: () => void }[];
}

export type MenuEntry = MenuItem | Choices | null;

interface Props {
  x: number;
  y: number;
  /** null draws a line between groups */
  items: MenuEntry[];
  onClose: () => void;
}

/** A right-click menu. */
export function Menu({ x, y, items, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = menu.current!;
    // Keep all of it on the screen.
    el.style.left = `${Math.max(4, Math.min(x, innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(y, innerHeight - el.offsetHeight - 4))}px`;
    const before = document.activeElement;
    el.querySelector("button")?.focus();
    return () => {
      // Hand the cursor back, unless the chosen item already put it elsewhere.
      if (before instanceof HTMLElement && el.contains(document.activeElement)) before.focus();
    };
  }, [x, y]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Element)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  function onKeyDown(e: React.KeyboardEvent) {
    e.stopPropagation();
    // Up and down go from line to line, left and right along a row of choices.
    const lines = [...menu.current!.querySelectorAll<HTMLElement>("[data-line]")];
    const now = document.activeElement as HTMLElement;
    const at = lines.findIndex((l) => l.contains(now));
    const goTo = (line: HTMLElement | undefined) =>
      (line?.matches("button") ? line : line?.querySelector("button"))?.focus();
    if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key === "ArrowDown") goTo(lines[(at + 1) % lines.length]);
    else if (e.key === "ArrowUp") goTo(lines.at(at - 1));
    else if (e.key === "ArrowRight") (now.nextElementSibling as HTMLElement | null)?.focus();
    else if (e.key === "ArrowLeft") (now.previousElementSibling as HTMLElement | null)?.focus();
    else return;
    e.preventDefault();
  }

  return (
    <div ref={menu} className="menu" role="menu" onKeyDown={onKeyDown}>
      {items.map((item, i) =>
        !item ? (
          <hr key={i} />
        ) : "options" in item ? (
          <ChoiceRow key={item.label} {...item} onClose={onClose} />
        ) : (
          <button
            key={item.label}
            role={item.on === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={item.on}
            data-line
            onPointerEnter={(e) => e.currentTarget.focus()}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <span>
              {item.on !== undefined && (
                <i className="tick">{item.on && <Icon name="check" />}</i>
              )}
              {item.label}
            </span>
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

function ChoiceRow({ label, options, onClose }: Choices & { onClose: () => void }) {
  // Pictures alone would be a guessing game, so the one you're on says its name.
  const [on, setOn] = useState("");
  const chosen = options.find((o) => o.on)?.name ?? "";
  return (
    <div className="choices" role="group" aria-label={label} data-line>
      <span>
        {label} <small>{on || chosen}</small>
      </span>
      <div>
        {options.map((option) => (
          <button
            key={option.name}
            role="menuitemradio"
            aria-checked={option.on}
            aria-label={option.name}
            onPointerEnter={(e) => e.currentTarget.focus()}
            onFocus={() => setOn(option.name)}
            onBlur={() => setOn("")}
            onClick={() => {
              onClose();
              option.run();
            }}
          >
            {option.icon}
          </button>
        ))}
      </div>
    </div>
  );
}

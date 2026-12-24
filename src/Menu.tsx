import { useEffect, useLayoutEffect, useRef } from "react";

export interface MenuItem {
  label: string;
  keys?: string;
  run: () => void;
}

interface Props {
  x: number;
  y: number;
  /** null draws a line between groups */
  items: (MenuItem | null)[];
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
    const buttons = [...menu.current!.querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key === "ArrowDown") buttons[(at + 1) % buttons.length]?.focus();
    else if (e.key === "ArrowUp") buttons.at(at - 1)?.focus();
    else return;
    e.preventDefault();
  }

  return (
    <div ref={menu} className="menu" role="menu" onKeyDown={onKeyDown}>
      {items.map((item, i) =>
        item ? (
          <button
            key={item.label}
            role="menuitem"
            onPointerEnter={(e) => e.currentTarget.focus()}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.label}
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        ) : (
          <hr key={i} />
        ),
      )}
    </div>
  );
}

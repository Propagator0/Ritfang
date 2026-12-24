import { useEffect, useRef, useState } from "react";
import * as api from "./api";
import { Icon } from "./Icon";

export function SearchBox(props: {
  query: string;
  setQuery: (query: string) => void;
  /** Escape in an empty box, or Down with nothing to go to. */
  onLeave: () => void;
}) {
  return (
    <div className="search">
      <Icon name="search" />
      <input
        id="search"
        type="text"
        aria-label="Search project"
        title="Ctrl+F"
        placeholder="Search project"
        autoComplete="off"
        spellCheck={false}
        value={props.query}
        onChange={(e) => props.setQuery(e.target.value)}
        onKeyDown={(e) => {
          const results = document.querySelectorAll<HTMLElement>(".results button");
          if (e.key === "Escape") {
            props.setQuery("");
            props.onLeave();
          } else if (e.key === "ArrowDown") {
            results[0] ? results[0].focus() : props.onLeave();
          } else if (e.key === "Enter") results[0]?.click();
          else return;
          e.preventDefault();
        }}
      />
      {props.query && (
        <button className="icon" title="Clear (Esc)" onClick={() => props.setQuery("")}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

interface Props {
  query: string;
  current: string | null;
  /** Changes whenever there might be something new to find. */
  fresh: unknown;
  /** Make sure what you just typed is on the disk, where the search looks. */
  save: () => Promise<unknown>;
  onPick: (id: string) => void;
  onLeave: () => void;
}

export function Results({ query, current, fresh, save, onPick, onLeave }: Props) {
  const [found, setFound] = useState<api.Found[] | null>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let old = false;
    const timer = setTimeout(async () => {
      await save();
      const result = await api.search(query).catch(() => []);
      if (!old) setFound(result); // a newer search may already be running
    }, 100);
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [query, fresh, save]);

  if (!found) return <div className="tree" />;
  if (!found.length) return <p className="tree hint">Nothing in this project matches.</p>;

  function onKeyDown(e: React.KeyboardEvent) {
    const buttons = [...list.current!.querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") buttons[at + 1]?.focus();
    else if (e.key === "ArrowUp") (buttons[at - 1] ?? document.getElementById("search"))?.focus();
    else if (e.key === "Escape") onLeave();
    else return;
    e.preventDefault();
  }

  return (
    <ul className="tree results" ref={list} onKeyDown={onKeyDown} aria-label="Search results">
      {found.map((f) => (
        <li key={f.id}>
          <button
            aria-current={f.id === current || undefined}
            // Picking the same one again goes to the next place in it.
            onClick={() => onPick(f.id)}
          >
            <strong>{f.title}</strong>
            {f.count > 1 && <small>{f.count}</small>}
            {f.snippet && (
              <span>
                {f.snippet.place !== "text" && (
                  <em>{f.snippet.place === "sticky" ? "sticky note" : f.snippet.place}: </em>
                )}
                {f.snippet.before}
                <mark>{f.snippet.hit}</mark>
                {f.snippet.after}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

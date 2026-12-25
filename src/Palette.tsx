import { useMemo, useRef, useState } from "react";
import type { Manifest, Node } from "./api";
import { best } from "./find";
import { Icon, type IconName } from "./Icon";
import { iconOf } from "./labels";

export interface Command {
  name: string;
  keys?: string;
  icon?: IconName;
  run: () => void;
}

interface Choice {
  key: string;
  icon: IconName;
  name: string;
  /** Where it is, or which keys do the same. */
  side: string;
  run: () => void;
}

/** Ctrl+P: type a few letters to go to a document or do anything Ritfang can do. */
export function Palette(props: {
  manifest: Manifest;
  /** Where you've been, newest first. That's what you see before you type. */
  recent: string[];
  commands: Command[];
  onOpen: (id: string) => void;
  onSearch: (query: string) => void;
  onClose: () => void;
}) {
  const { manifest, recent, commands, onOpen, onSearch, onClose } = props;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const documents = useMemo(() => {
    const all: { node: Node; path: string }[] = [];
    (function look(nodes: Node[], path: string[]) {
      for (const node of nodes) {
        all.push({ node, path: path.join(" › ") });
        look(node.children ?? [], [...path, node.title]);
      }
    })(manifest.binder, []);
    return all;
  }, [manifest]);

  const toDocument = ({ node, path }: (typeof documents)[number]): Choice => ({
    key: node.id,
    icon: iconOf(node.kind, !!node.children?.length),
    name: node.title || "Untitled",
    side: path,
    run: () => onOpen(node.id),
  });
  const toCommand = (c: Command): Choice => ({
    key: `do ${c.name}`,
    icon: c.icon ?? "forward",
    name: c.name,
    side: c.keys ?? "",
    run: c.run,
  });

  const typed = query.trim();
  const groups: [string, Choice[]][] = typed
    ? [
        ["Go to", best(typed, documents, (d) => d.node.title, 8).map(toDocument)],
        ["Do", best(typed, commands, (c) => c.name, 6).map(toCommand)],
        [
          "In the text",
          [{ key: "search", icon: "search", name: `Search for “${typed}”`, side: "Ctrl+F", run: () => onSearch(typed) }],
        ],
      ]
    : [
        ["Where you were", recent.flatMap((id) => documents.find((d) => d.node.id === id) ?? []).slice(0, 5).map(toDocument)],
        ["Do", commands.map(toCommand)],
      ];
  const flat = groups.flatMap(([, choices]) => choices);
  const now = Math.min(at, flat.length - 1);

  function go(choice: Choice | undefined) {
    if (!choice) return;
    onClose();
    choice.run();
  }

  let index = -1;
  return (
    <dialog
      className="palette"
      aria-label="Go to or do"
      ref={(d) => {
        if (d && !d.open) d.showModal();
      }}
      onClose={onClose}
      onPointerDown={(e) => {
        // A press beside the box, on the dark part, is a way out.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="palette-box">
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={flat[now] ? `choice-${now}` : undefined}
          aria-label="Go to a document, or do something"
          placeholder="Go to a document, or do something"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            const move = (to: number) => {
              setAt(to);
              list.current?.querySelector(`#choice-${to}`)?.scrollIntoView({ block: "nearest" });
            };
            if (e.key === "ArrowDown") move((now + 1) % flat.length);
            else if (e.key === "ArrowUp") move((now - 1 + flat.length) % flat.length);
            else if (e.key === "Enter") go(flat[now]);
            else return;
            e.preventDefault();
          }}
        />
        <div id="palette-list" role="listbox" aria-label="Choices" ref={list}>
          {groups.map(
            ([label, choices]) =>
              choices.length > 0 && (
                <div key={label} role="group" aria-label={label}>
                  <h2 aria-hidden="true">{label}</h2>
                    {choices.map((choice) => {
                      const i = ++index;
                      return (
                        <div
                          key={choice.key}
                          id={`choice-${i}`}
                          role="option"
                          aria-selected={i === now}
                          onPointerMove={() => i !== now && setAt(i)}
                          onClick={() => go(choice)}
                        >
                          <Icon name={choice.icon} />
                          <span>{choice.name}</span>
                          <small>{choice.side}</small>
                        </div>
                      );
                    })}
                </div>
              ),
          )}
        </div>
      </div>
    </dialog>
  );
}

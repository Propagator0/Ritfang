import { useState } from "react";
import type { Manifest, Thought } from "./api";
import { type Spot, useCarrying } from "./carry";
import { Icon } from "./Icon";
import { Jot } from "./Pieces";
import { when } from "./when";

interface Props {
  manifest: Manifest;
  onWrite: () => void;
  onEdit: (id: string, text: string) => void;
  onDrop: (thought: Thought) => void;
  /** Make a document of it: at the end of the book, or where you dropped it. */
  onPlant: (thought: Thought, spot: Spot | null) => void;
}

/** Stray thoughts, on yellow paper, until you know where they belong. */
export function Inbox({ manifest, onWrite, onEdit, onDrop, onPlant }: Props) {
  const thoughts = manifest.inbox ?? [];
  return (
    <div className="inbox">
      <p className="hint">
        {thoughts.length
          ? "Pull one onto the cards, the outline or the binder, and it becomes a document."
          : "Nothing here. Ctrl+Space writes down a stray thought, wherever you are in Ritfang."}
      </p>
      <ul>
        {thoughts.map((thought) => (
          <Paper
            key={thought.id}
            thought={thought}
            onEdit={(text) => onEdit(thought.id, text)}
            onDrop={() => onDrop(thought)}
            onPlant={(spot) => onPlant(thought, spot)}
          />
        ))}
      </ul>
      <button className="outlined" onClick={onWrite}>
        <Icon name="plus" /> Stray thought
      </button>
    </div>
  );
}

function Paper(props: {
  thought: Thought;
  onEdit: (text: string) => void;
  onDrop: () => void;
  onPlant: (spot: Spot | null) => void;
}) {
  const { thought } = props;
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState(thought.text);
  const { pickUp, wasDragged } = useCarrying();
  return (
    <li
      className="thought"
      onPointerDown={(e) => {
        if ((e.target as Element).closest("button, textarea")) return;
        pickUp(e, {
          ids: [],
          thought: thought.id,
          label: text,
          moving: new Set(),
          onDrop: props.onPlant,
        });
      }}
    >
      <Jot
        text={text}
        label="Stray thought"
        placeholder="Empty"
        writing={writing}
        setWriting={(on) => {
          if (on && wasDragged()) return;
          setWriting(on);
          if (!on && text.trim() && text !== thought.text) props.onEdit(text);
          if (!on && !text.trim()) setText(thought.text); // throwing away has its own button
        }}
        onChange={setText}
        onLeave={() => (document.activeElement as HTMLElement | null)?.blur()}
      />
      <footer>
        <small>{when(thought.at)}</small>
        <button className="icon" title="Make a document of it" onClick={() => props.onPlant(null)}>
          <Icon name="page" />
        </button>
        <button className="icon" title="Throw it away" onClick={props.onDrop}>
          <Icon name="trash" />
        </button>
      </footer>
    </li>
  );
}

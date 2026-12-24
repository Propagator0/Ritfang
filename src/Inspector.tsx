import { useEffect, useState } from "react";
import * as api from "./api";
import { Icon } from "./Icon";
import { SnapshotView } from "./SnapshotView";
import { when } from "./when";

interface Props {
  id: string;
  synopsis: string;
  /** null while they are being read. */
  notes: string | null;
  /** Changes whenever the texts here come from the disk again. */
  fresh: number;
  onSynopsis: (text: string) => void;
  onNotes: (text: string) => void;
  /** Goes up when a snapshot is taken from somewhere else. */
  taken: number;
  onTake: (label: string) => Promise<unknown>;
  /** The text as it is now, for comparing. */
  readNow: () => Promise<string>;
  onRestore: (key: string) => void;
  onError: (error: unknown) => void;
}

/** The panel on the right: everything about a document that isn't its text. */
export function Inspector(props: Props) {
  return (
    <aside className="inspector" aria-label="Inspector">
      <label htmlFor="synopsis">Synopsis</label>
      <textarea
        key={`s${props.id} ${props.fresh}`}
        id="synopsis"
        defaultValue={props.synopsis}
        placeholder="What happens here, in a line or two"
        onChange={(e) => props.onSynopsis(e.target.value)}
      />
      <label htmlFor="notes">Notes</label>
      <textarea
        // Until the notes are here you can't type, or that would replace them.
        key={`n${props.id} ${props.fresh} ${props.notes === null}`}
        id="notes"
        disabled={props.notes === null}
        defaultValue={props.notes ?? ""}
        placeholder="Anything to remember. This never ends up in the book."
        onChange={(e) => props.onNotes(e.target.value)}
      />
      <Snapshots key={props.id} {...props} />
    </aside>
  );
}

function Snapshots({ id, taken, onTake, readNow, onRestore, onError }: Props) {
  const [list, setList] = useState<api.Snapshot[]>([]);
  const [label, setLabel] = useState("");
  const [viewing, setViewing] = useState<api.Snapshot | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    let old = false;
    api.listSnapshots(id).then((l) => !old && setList(l), onError);
    return () => void (old = true);
  }, [id, taken, changes, onError]);

  return (
    <section>
      <label htmlFor="snapshot">Snapshots</label>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void onTake(label).then(() => setLabel(""));
        }}
      >
        <input
          id="snapshot"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Name (optional)"
          autoComplete="off"
        />
        <button title="Take a snapshot (Ctrl+Shift+S)">
          <Icon name="camera" /> Take
        </button>
      </form>
      {list.length === 0 && (
        <p className="hint">
          A snapshot keeps this version, so you can tear the text apart and still go back.
        </p>
      )}
      <ul>
        {list.map((s) => (
          <li key={s.key}>
            <button onClick={() => setViewing(s)}>
              {s.label && <strong>{s.label}</strong>}
              <span>{when(s.taken)}</span>
            </button>
          </li>
        ))}
      </ul>
      {viewing && (
        <SnapshotView
          id={id}
          snapshot={viewing}
          readNow={readNow}
          onClose={() => setViewing(null)}
          onRestore={() => {
            setViewing(null);
            onRestore(viewing.key);
          }}
          onDelete={() => {
            setViewing(null);
            api.deleteSnapshot(id, viewing.key).then(() => setChanges((c) => c + 1), onError);
          }}
        />
      )}
    </section>
  );
}

import { diffWordsWithSpace } from "diff";
import { useEffect, useMemo, useState } from "react";
import * as api from "./api";
import { Modal } from "./Dialog";
import { htmlToText } from "./html";
import { when } from "./when";

interface Props {
  id: string;
  snapshot: api.Snapshot;
  readNow: () => Promise<string>;
  onClose: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

/** One old version, next to what you have now. */
export function SnapshotView({ id, snapshot, readNow, onClose, onRestore, onDelete }: Props) {
  const [texts, setTexts] = useState<{ then: string; now: string } | null>(null);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState(true);
  const [sure, setSure] = useState(false);

  useEffect(() => {
    Promise.all([api.readSnapshot(id, snapshot.key), readNow()]).then(
      ([then, now]) => setTexts({ then: htmlToText(then), now: htmlToText(now) }),
      (e) => setError(String(e)),
    );
  }, [id, snapshot, readNow]);

  const parts = useMemo(() => (texts ? diffWordsWithSpace(texts.then, texts.now) : []), [texts]);
  const same = texts && texts.then === texts.now;

  return (
    <Modal wide onClose={onClose}>
      <h2>{snapshot.label || "Snapshot"}</h2>
      <p className="hint">{when(snapshot.taken)}</p>

      <div className="choice" role="group" aria-label="Show">
        <button aria-pressed={compare} onClick={() => setCompare(true)}>
          What changed since
        </button>
        <button aria-pressed={!compare} onClick={() => setCompare(false)}>
          The text back then
        </button>
      </div>

      <div className="old-text" tabIndex={0}>
        {error && <p role="alert">{error}</p>}
        {texts && !compare && (texts.then || <p className="hint">It was empty.</p>)}
        {texts && compare && same && <p className="hint">The words are the same as now.</p>}
        {texts &&
          compare &&
          !same &&
          parts.map((p, i) =>
            p.added ? (
              <ins key={i}>{p.value}</ins>
            ) : p.removed ? (
              <del key={i}>{p.value}</del>
            ) : (
              <span key={i}>{p.value}</span>
            ),
          )}
      </div>

      <div className="row">
        <button className="primary" onClick={onClose}>
          Close
        </button>
        <button onClick={onRestore}>Go back to this version</button>
        <button className="push" onClick={() => (sure ? onDelete() : setSure(true))}>
          {sure ? "Really delete it?" : "Delete"}
        </button>
      </div>
      <p className="hint">If you go back, the text you have now is kept as a snapshot too.</p>
    </Modal>
  );
}

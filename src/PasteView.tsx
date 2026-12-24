import type { Editor as TipTap } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import { Modal } from "./Dialog";
import { insert, likelyWay, prepare, preview, type Way } from "./paste";

const WAYS: [Way, string, string][] = [
  ["match", "Match the page", "Keeps bold, italics, headings and lists. Fonts, sizes and colors stay behind."],
  ["markdown", "Markdown", "Turns signs like **bold** and # Heading into the real thing."],
  ["plain", "Plain text", "Only the letters, exactly as they are."],
];

/** Ctrl+Shift+V: choose how to paste, and see it first. */
export function PasteView({ editor, onClose }: { editor: TipTap; onClose: () => void }) {
  const [copied, setCopied] = useState<api.Copied | null>(null);
  const [error, setError] = useState("");
  const [way, setWay] = useState<Way>("match");
  const [noEmojis, setNoEmojis] = useState(() => localStorage.getItem("paste-no-emojis") === "yes");

  useEffect(() => {
    api.readClipboard().then((c) => {
      setCopied(c);
      setWay(likelyWay(c));
    }, (e) => setError(String(e)));
  }, []);

  const slice = useMemo(
    () => copied && (copied.text || copied.html) ? prepare(editor, copied, way, noEmojis) : null,
    [copied, editor, way, noEmojis],
  );
  const html = useMemo(() => slice && preview(editor, slice), [editor, slice]);

  // Ctrl+Shift+V and Enter is all it takes, if the first guess is right.
  const go = useRef<HTMLButtonElement>(null);
  const ready = !!copied;
  useEffect(() => {
    if (ready) go.current?.focus();
  }, [ready]);

  function paste() {
    if (!slice) return;
    onClose();
    // The box hands the cursor back to the page when it closes, so paste after that.
    requestAnimationFrame(() => {
      editor.view.focus();
      insert(editor, slice);
    });
  }

  const empty = copied && !slice;
  return (
    <Modal wide onClose={onClose}>
      <form
        className="paste"
        onSubmit={(e) => {
          e.preventDefault();
          paste();
        }}
      >
        <h2>Paste as</h2>
        <fieldset disabled={!copied || !!empty}>
          {WAYS.map(([id, name, about]) => (
            <label key={id}>
              <input
                type="radio"
                name="way"
                value={id}
                checked={way === id}
                // There's nothing to match if it came without any formatting.
                disabled={id === "match" && !copied?.html}
                onChange={() => setWay(id)}
              />
              <strong>{name}</strong>
              <span>{about}</span>
            </label>
          ))}
        </fieldset>
        {error ? (
          <p role="alert">{error}</p>
        ) : empty ? (
          <p>There is no text on the clipboard.</p>
        ) : (
          <div className="old-text page" dangerouslySetInnerHTML={{ __html: html ?? "" }} />
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={noEmojis}
            onChange={(e) => {
              setNoEmojis(e.target.checked);
              localStorage.setItem("paste-no-emojis", e.target.checked ? "yes" : "no");
            }}
          />
          Remove emojis
        </label>
        <div className="row">
          <button className="primary" ref={go} disabled={!slice}>
            Paste
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

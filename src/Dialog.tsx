import { type ReactNode, useEffect, useRef, useState } from "react";

interface Props {
  title: string;
  children: ReactNode;
  /** The safe way out. It has the cursor, and Escape does the same. */
  stay: string;
  go: string;
  /** Offer never to ask this again. */
  hush?: boolean;
  onStay: () => void;
  onGo: (hush: boolean) => void;
}

/** The box itself. It opens as soon as it appears, and Escape closes it. */
export function Modal(props: { wide?: boolean; onClose: () => void; children: ReactNode }) {
  // Afterwards the keyboard goes back to where it was. The browser only does that by
  // itself with Escape. When a button makes the box disappear, nothing has the keyboard.
  const before = useRef(document.activeElement);
  useEffect(
    () => () => {
      const at = before.current;
      if (document.activeElement === document.body && at instanceof HTMLElement) at.focus();
    },
    [],
  );
  return (
    <dialog
      className={props.wide ? "wide" : undefined}
      ref={(d) => {
        if (!d || d.open) return;
        d.showModal();
        // The browser would pick whichever button comes first. We want the safe one.
        d.querySelector<HTMLElement>(".primary")?.focus();
      }}
      onClose={props.onClose}
    >
      {props.children}
    </dialog>
  );
}

export function Dialog({ title, children, stay, go, hush, onStay, onGo }: Props) {
  const [quiet, setQuiet] = useState(false);
  return (
    <Modal onClose={onStay}>
      <h2>{title}</h2>
      {children}
      {hush && (
        <label className="check">
          <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
          Don't show this again
        </label>
      )}
      <div className="row">
        <button className="primary" onClick={onStay}>
          {stay}
        </button>
        <button onClick={() => onGo(quiet)}>{go}</button>
      </div>
    </Modal>
  );
}

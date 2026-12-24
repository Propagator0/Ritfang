import type { ReactNode } from "react";

interface Props {
  title: string;
  children: ReactNode;
  /** The safe way out. It has the cursor, and Escape does the same. */
  stay: string;
  go: string;
  onStay: () => void;
  onGo: () => void;
}

/** The box itself. It opens as soon as it appears, and Escape closes it. */
export function Modal(props: { wide?: boolean; onClose: () => void; children: ReactNode }) {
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

export function Dialog({ title, children, stay, go, onStay, onGo }: Props) {
  return (
    <Modal onClose={onStay}>
      <h2>{title}</h2>
      {children}
      <div className="row">
        <button className="primary" onClick={onStay}>
          {stay}
        </button>
        <button onClick={onGo}>{go}</button>
      </div>
    </Modal>
  );
}

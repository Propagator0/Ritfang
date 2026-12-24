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

export function Dialog({ title, children, stay, go, onStay, onGo }: Props) {
  return (
    <dialog ref={(d) => void (d && !d.open && d.showModal())} onClose={onStay}>
      <h2>{title}</h2>
      {children}
      <div className="row">
        <button className="primary" autoFocus onClick={onStay}>
          {stay}
        </button>
        <button onClick={onGo}>{go}</button>
      </div>
    </dialog>
  );
}

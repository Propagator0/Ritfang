import { useEffect } from "react";

const MIN = 160;
const MAX = 520;

function setWidth(width: number) {
  const safe = Math.round(Math.min(Math.max(width, MIN), MAX));
  document.documentElement.style.setProperty("--binder", `${safe}px`);
  localStorage.setItem("binder-width", String(safe));
}

/** The edge of the binder. Drag it, or double-click for the normal width. */
export function Splitter() {
  useEffect(() => {
    const saved = Number(localStorage.getItem("binder-width"));
    if (saved) setWidth(saved);
  }, []);

  return (
    <div
      className="splitter"
      onDoubleClick={() => setWidth(260)}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(e.clientX);
      }}
    />
  );
}

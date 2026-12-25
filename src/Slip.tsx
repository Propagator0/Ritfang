import { useEffect, useRef } from "react";

/**
 * A slip of paper in the corner, for a thought that has nothing to do with the
 * sentence you're in. Enter keeps it, and you're back at the very same letter.
 */
export function Slip(props: {
  /** What you had begun to write when you last closed it. */
  draft: string;
  onDraft: (text: string) => void;
  onKeep: (text: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current!.focus();
    box.current!.select();
  }, []);
  return (
    <div className="slip" role="dialog" aria-label="A stray thought">
      <label htmlFor="thought">A stray thought</label>
      <textarea
        ref={box}
        id="thought"
        rows={3}
        spellCheck={false}
        defaultValue={props.draft}
        onChange={(e) => props.onDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey) props.onKeep(e.currentTarget.value);
          else if (e.key === "Escape") props.onClose();
          else return;
          e.preventDefault();
        }}
      />
      <footer>
        <button onClick={() => props.onKeep(box.current!.value)}>Enter, into the inbox</button>
        <button onClick={props.onClose}>Esc, not now</button>
      </footer>
    </div>
  );
}

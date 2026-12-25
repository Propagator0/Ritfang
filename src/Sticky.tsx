import { useEffect, useRef, useState } from "react";

/** A yellow note you can write on. It grows with what's on it. */
export function Sticky(props: {
  text: string;
  focus: boolean;
  onChange: (text: string) => void;
  onFocus: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState(props.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (props.focus && document.activeElement !== box.current) box.current?.focus();
  }, [props.focus]);
  // Changed from somewhere else, like when two documents are merged.
  useEffect(() => {
    if (document.activeElement !== box.current) setText(props.text);
  }, [props.text]);
  return (
    // The same words lie invisibly behind the box and make it as tall as they are.
    <div className="sticky" data-text={`${text} `}>
      <textarea
        ref={box}
        rows={1}
        aria-label="Sticky note"
        placeholder="Note"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          props.onChange(e.target.value);
        }}
        onFocus={props.onFocus}
        onBlur={props.onDone}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </div>
  );
}

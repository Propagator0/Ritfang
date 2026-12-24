import type { Editor as TipTap } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { type ReactNode, type RefObject, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { Icon, type IconName } from "./Icon";
import { LookContext } from "./look";
import { center, goToNext, markAll } from "./marks";
import { countWords, extensions, openHtml, toHtml } from "./html";
import { Ruler } from "./Ruler";

interface Props {
  id: string;
  html: string;
  /** "code" gets the letters code is written in. */
  kind: string;
  /** Put the cursor in the text when it opens. */
  focus: boolean;
  /** Search words to light up. */
  query: string;
  /** Open at the first place with these words, and not where you left off. */
  jump: string;
  /** What stands at the two ends of the toolbar. */
  before: ReactNode;
  after: ReactNode;
  title: ReactNode;
  onReady: (editor: TipTap | null) => void;
  onChange: (html: () => string) => void;
  onWords: (count: number) => void;
}

const words = (editor: TipTap) => countWords(editor.getText({ blockSeparator: "\n" }));

/**
 * Where you were in each document, until you close Ritfang. The long page writes
 * here too, so you can go in and out and still be at the same word. It can't say how
 * far down that is on an ordinary page, so then `scroll` is null.
 */
export const whereYouWere = new Map<string, { cursor: number; scroll: number | null }>();

export function Editor(props: Props) {
  const { id, html, focus, query, title, onReady, onChange, onWords } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const editor = useEditor({
    extensions,
    content: openHtml(html),
    editorProps: { attributes: { class: "page", "aria-label": "Text", spellcheck: "false" } },
    onCreate: ({ editor }) => onWords(words(editor)),
    onUpdate: ({ editor }) => {
      // `doc` never changes once made (each edit makes a new one), so it is
      // safe to turn into HTML later, even after this editor is gone.
      const { doc } = editor.state;
      onChange(() => toHtml(doc));
      onWords(words(editor));
    },
  });

  // TipTap has an `autofocus` option, but it takes the cursor a few frames late
  // and can snatch it from someone who has already clicked somewhere else.
  useLayoutEffect(() => {
    onReady(editor);
    const { doc } = editor.state;
    const before = whereYouWere.get(id);
    const cursor = Math.min(before?.cursor ?? doc.content.size, doc.content.size);
    editor.commands.setTextSelection(cursor);
    if (focus) editor.view.focus();
    const page = scroller.current!;
    if (before?.scroll === null) center(editor, cursor);
    else page.scrollTop = before?.scroll ?? page.scrollHeight;
    if (props.jump) goToNext(editor, props.jump, { fromStart: true });
    return () => {
      onReady(null);
      whereYouWere.set(id, { cursor: editor.state.selection.head, scroll: page.scrollTop });
    };
    // Only when the document opens and closes, never while you write.
  }, []);

  useEffect(() => markAll(editor, query), [editor, query]);

  return (
    <Frame editor={editor} scroller={scroller} before={props.before} after={props.after}>
      {title}
      <EditorContent editor={editor} data-kind={props.kind} />
    </Frame>
  );
}

/** The toolbar, the ruler, and below them the part that scrolls. */
export function Frame(props: {
  editor: TipTap;
  scroller: RefObject<HTMLDivElement | null>;
  before: ReactNode;
  after: ReactNode;
  children: ReactNode;
}) {
  const { zoom, ruler } = useContext(LookContext);

  // Zooming keeps what's in the middle in the middle. Everything on the page grows by
  // the same amount, so the place to scroll to can simply be worked out.
  const scrolled = useRef(0);
  const zoomed = useRef(zoom);
  useLayoutEffect(() => {
    const page = props.scroller.current!;
    const remember = () => void (scrolled.current = page.scrollTop);
    page.addEventListener("scroll", remember, { passive: true });
    return () => page.removeEventListener("scroll", remember);
  }, [props.scroller]);
  useLayoutEffect(() => {
    if (zoomed.current === zoom) return;
    const page = props.scroller.current!;
    const middle = page.clientHeight / 2;
    page.scrollTop = ((scrolled.current + middle) * zoom) / zoomed.current - middle;
    zoomed.current = zoom;
  }, [zoom, props.scroller]);

  return (
    <>
      <div className="toolbar">
        {props.before}
        <Tools editor={props.editor} />
        {props.after}
      </div>
      {ruler && <Ruler editor={props.editor} />}
      <div className="scroll" ref={props.scroller}>
        {props.children}
      </div>
    </>
  );
}

type Tool = [icon: IconName, name: string, active: boolean, run: () => void];

function Tools({ editor }: { editor: TipTap }) {
  const is = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      strike: editor.isActive("strike"),
      heading: editor.isActive("heading"),
      blockquote: editor.isActive("blockquote"),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();

  const groups: Tool[][] = [
    [
      ["bold", "Bold (Ctrl+B)", is.bold, () => chain().toggleBold().run()],
      ["italic", "Italic (Ctrl+I)", is.italic, () => chain().toggleItalic().run()],
      ["underline", "Underline (Ctrl+U)", is.underline, () => chain().toggleUnderline().run()],
      ["strike", "Strikethrough", is.strike, () => chain().toggleStrike().run()],
    ],
    [
      ["heading", "Heading", is.heading, () => chain().toggleHeading({ level: 2 }).run()],
      ["quote", "Quote", is.blockquote, () => chain().toggleBlockquote().run()],
      ["bullets", "Bulleted list", is.bulletList, () => chain().toggleBulletList().run()],
      ["numbers", "Numbered list", is.orderedList, () => chain().toggleOrderedList().run()],
      ["rule", "Scene break", false, () => chain().setHorizontalRule().run()],
    ],
  ];

  return (
    <div className="tools" role="toolbar" aria-label="Formatting">
      {groups.map((tools, i) => (
        <div key={i}>
          {tools.map(([icon, name, active, run]) => (
            <button key={icon} className="icon" title={name} aria-pressed={active} onClick={run}>
              <Icon name={icon} />
            </button>
          ))}
        </div>
      ))}
      <div>
        <button
          className="icon"
          title="Undo (Ctrl+Z)"
          disabled={!is.canUndo}
          onClick={() => chain().undo().run()}
        >
          <Icon name="undo" />
        </button>
        <button
          className="icon"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!is.canRedo}
          onClick={() => chain().redo().run()}
        >
          <Icon name="redo" />
        </button>
      </div>
    </div>
  );
}

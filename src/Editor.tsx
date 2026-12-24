import type { Editor as TipTap } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { type ReactNode, useEffect } from "react";
import { Icon, type IconName } from "./Icon";
import { countWords, extensions, parseOptions, toHtml } from "./html";

interface Props {
  html: string;
  autofocus: boolean;
  title: ReactNode;
  onChange: (html: () => string) => void;
  onWords: (count: number) => void;
}

const words = (editor: TipTap) => countWords(editor.getText({ blockSeparator: "\n" }));

export function Editor({ html, autofocus, title, onChange, onWords }: Props) {
  const editor = useEditor({
    extensions,
    content: html,
    parseOptions,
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
  // and can snatch it from someone who has already clicked on the title.
  useEffect(() => {
    if (!autofocus) return;
    editor.chain().setTextSelection(editor.state.doc.content.size).scrollIntoView().run();
    editor.view.focus();
    // Only when the document opens, never again while you write.
  }, []);

  return (
    <>
      <Toolbar editor={editor} />
      <div className="scroll">
        {title}
        <EditorContent editor={editor} />
      </div>
    </>
  );
}

type Tool = [icon: IconName, name: string, active: boolean, run: () => void];

function Toolbar({ editor }: { editor: TipTap }) {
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
    <div className="toolbar" role="toolbar" aria-label="Formatting">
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

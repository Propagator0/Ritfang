import type { Node as Doc } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { type Editor as TipTap, EditorContent, useEditor } from "@tiptap/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Frame, whereYouWere } from "./Editor";
import { countWords } from "./html";
import { center, goToNext, markAll } from "./marks";
import {
  changedScenes,
  flowExtensions,
  joinScenes,
  sceneHere,
  sceneHtml,
  sceneSpots,
  type SceneText,
  type SceneTitle,
  setTitles,
} from "./scenes";

interface Props {
  /** Names this set of scenes, to remember where you were in it. */
  name: string;
  scenes: SceneText[];
  titles: ReadonlyMap<string, SceneTitle>;
  /** Start in this scene. null means where you were the last time. */
  at: string | null;
  /** Put the cursor in the text when it opens. */
  focus: boolean;
  /** Search words to light up. */
  query: string;
  /** Open at the first place with these words. */
  jump: string;
  before: ReactNode;
  after: ReactNode;
  onReady: (editor: TipTap | null) => void;
  onChange: (id: string, html: () => string) => void;
  onWords: (count: number) => void;
  /** The cursor is in this scene now. */
  onHere: (id: string) => void;
  /** You clicked on a scene's title. */
  onOpen: (id: string) => void;
}

/** Where you were on each long page, until you close Ritfang. */
const lastTime = new Map<string, { here: string; scroll: number }>();

// Counting a whole book on every key press would be slow. A scene that hasn't
// changed is still the same object, so its count can be remembered.
const counted = new WeakMap<Doc, number>();
function wordsIn(doc: Doc): number {
  return doc.children.reduce((sum, scene) => {
    let count = counted.get(scene);
    if (count === undefined) {
      count = countWords(scene.textBetween(0, scene.content.size, "\n", "\n"));
      counted.set(scene, count);
    }
    return sum + count;
  }, 0);
}

const ruler = document.createElement("canvas").getContext("2d");

/**
 * Was this click on the words of a scene's title? The title is only painted above
 * the text, so the browser can't say. It just reports the scene itself, also for the
 * empty space around the title, where you probably meant to put the cursor.
 */
function isOnTitle(scene: HTMLElement, { clientX, clientY }: { clientX: number; clientY: number }) {
  if (!scene.matches(".scene") || !ruler) return false;
  const style = getComputedStyle(scene, "::before");
  ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const width = ruler.measureText(scene.dataset.title ?? "").width;
  const box = scene.getBoundingClientRect();
  const text = scene.firstElementChild!.getBoundingClientRect();
  return clientY < text.top && clientY > box.top + 8 && clientX < box.left + width + 4;
}

/** Many documents as one continuous text. See scenes.ts for how that stays safe. */
export function Flow(props: Props) {
  const { name, scenes, titles, query, onReady, onChange, onWords, onHere, onOpen } = props;
  const [content] = useState(() => joinScenes(scenes));
  const scroller = useRef<HTMLDivElement>(null);
  const saved = useRef<Doc | null>(null);

  const editor = useEditor({
    extensions: flowExtensions,
    content,
    editorProps: { attributes: { class: "page flow", "aria-label": "Text", spellcheck: "false" } },
    onUpdate({ editor }) {
      const { doc } = editor.state;
      for (const scene of changedScenes(saved.current!, doc)) {
        onChange(scene.attrs.id, () => sceneHtml(scene));
      }
      saved.current = doc;
      onWords(wordsIn(doc));
    },
    onSelectionUpdate({ editor }) {
      const spot = sceneHere(editor.state);
      if (spot) onHere(spot.id);
    },
  });

  useLayoutEffect(() => {
    const { doc } = editor.state;
    saved.current = doc;
    onReady(editor);
    onWords(wordsIn(doc));
    setTitles(editor, titles);

    const page = scroller.current!;
    const spots = sceneSpots(doc);
    const before = lastTime.get(name);
    const asked = spots.find((s) => s.id === props.at);
    const spot = asked ?? spots.find((s) => s.id === before?.here) ?? spots[0]!;
    const cursor = whereYouWere.get(spot.id)?.cursor;
    // A scene you haven't been in yet: at its end if you asked for it, because that's
    // where writing goes on, and otherwise at the top, because you came to read.
    const selection =
      cursor !== undefined
        ? Selection.near(doc.resolve(Math.min(spot.start + cursor, spot.end)), -1)
        : asked
          ? Selection.near(doc.resolve(spot.end), -1)
          : Selection.near(doc.resolve(spot.start), 1);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    onHere(spot.id);
    if (props.focus) editor.view.focus();
    if (asked) center(editor, selection.head);
    else page.scrollTop = before?.scroll ?? 0;
    if (props.jump) goToNext(editor, props.jump, { fromStart: true, within: spot });

    return () => {
      onReady(null);
      const here = sceneHere(editor.state);
      if (!here) return;
      const { head } = editor.state.selection;
      whereYouWere.set(here.id, { cursor: Math.max(0, head - here.start), scroll: null });
      lastTime.set(name, { here: here.id, scroll: page.scrollTop });
    };
    // Only when the page opens and closes, never while you write.
  }, []);

  useEffect(() => setTitles(editor, titles), [editor, titles]);
  useEffect(() => markAll(editor, query), [editor, query]);

  return (
    <Frame editor={editor} scroller={scroller} before={props.before} after={props.after}>
      <EditorContent
        editor={editor}
        onClick={(e) => {
          if (e.target instanceof HTMLElement && isOnTitle(e.target, e)) {
            onOpen(e.target.dataset.scene!);
          }
        }}
      />
    </Frame>
  );
}

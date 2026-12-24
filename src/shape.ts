// Indents and tab stops: the shape of a paragraph, set with the ruler or with Tab.
//
// They are measured in centimeters, like on paper, and kept in the document itself
// as ordinary CSS. So a document file also looks right in a browser. `--zoom` is how
// large the page is shown right now, and it's 1 wherever nobody says otherwise.

import { type Editor, Extension } from "@tiptap/core";
import type { Node as Doc } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

export interface Shape {
  /** The whole paragraph, from the left. */
  left: number;
  /** Only its first line, counted from `left`. Below zero hangs out to the left. */
  first: number;
  right: number;
  /** Where Tab jumps to, counted from `left` too. */
  tabs: number[];
}

/** How far Tab goes when there are no stops of your own. The same as LibreOffice. */
export const TAB = 1.25;
/** One centimeter in the pixels that CSS counts in. */
export const CM = 96 / 2.54;

const FLAT: Shape = { left: 0, first: 0, right: 0, tabs: [] };
const SHAPED = ["paragraph", "heading"];

export const canShape = (node: Doc) => SHAPED.includes(node.type.name);
export const shapeOf = (node: Doc): Shape => ({ ...FLAT, ...node.attrs.shape });

const round = (cm: number) => Math.round(cm * 100) / 100;

/** Only what isn't zero, or null if that's nothing. So an ordinary paragraph stays an
 * ordinary <p>, and the same shape is always written the same way. */
function pack(shape: Shape): Partial<Shape> | null {
  const [left, first, right] = [shape.left, shape.first, shape.right].map(round);
  const tabs = [...new Set(shape.tabs.map(round))].filter((t) => t > 0).sort((a, b) => a - b);
  const packed = {
    ...(left ? { left } : {}),
    ...(first ? { first } : {}),
    ...(right ? { right } : {}),
    ...(tabs.length ? { tabs } : {}),
  };
  return Object.keys(packed).length ? packed : null;
}

const css = (cm: number) => `calc(${cm}cm * var(--zoom, 1))`;

function toAttributes(shape: Partial<Shape> | null): Record<string, string> {
  if (!shape) return {};
  const style = [
    shape.left && `margin-left: ${css(shape.left)}`,
    shape.first && `text-indent: ${css(shape.first)}`,
    shape.right && `margin-right: ${css(shape.right)}`,
  ].filter(Boolean);
  return {
    ...(style.length ? { style: style.join("; ") } : {}),
    ...(shape.tabs ? { "data-tabs": shape.tabs.join(" ") } : {}),
  };
}

/** Only our own way of writing it counts. Indents that come along when you paste from
 * Word or the web are somebody else's idea of how your page should look. */
function fromElement(element: HTMLElement): Partial<Shape> | null {
  const style = element.getAttribute("style") ?? "";
  const read = (name: string) => {
    const found = style.split(";").find((part) => part.split(":")[0]!.trim() === name);
    return found?.includes("--zoom") ? Number(/(-?[\d.]+)cm/.exec(found)?.[1] ?? 0) : 0;
  };
  const tabs = (element.dataset.tabs ?? "").split(" ").map(Number).filter(Number.isFinite);
  return pack({ left: read("margin-left"), first: read("text-indent"), right: read("margin-right"), tabs });
}

/** Change the shape of every paragraph the selection touches. */
export function reshape(editor: Editor, change: (shape: Shape) => Partial<Shape>) {
  const { state, view } = editor;
  const { tr, doc, selection } = state;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!canShape(node)) return;
    const before = shapeOf(node);
    const after = pack({ ...before, ...change(before) });
    if (JSON.stringify(after) !== JSON.stringify(node.attrs.shape)) {
      tr.setNodeAttribute(pos, "shape", after);
    }
  });
  if (tr.docChanged) view.dispatch(tr);
}

/** Is this more than some letters in one paragraph? */
const spans = ({ selection: { $from, $to } }: EditorState) =>
  !$from.sameParent($to) || !$from.parent.isTextblock;

export const Shapes = Extension.create({
  name: "shapes",
  // After the lists, where Tab means one level deeper.
  priority: 50,
  addGlobalAttributes: () => [
    {
      types: SHAPED,
      attributes: {
        shape: { default: null, parseHTML: fromElement, renderHTML: (a) => toAttributes(a.shape) },
      },
    },
  ],
  addKeyboardShortcuts() {
    const { editor } = this;
    // Every one of these says "done", also when there was nothing to do. Otherwise the
    // browser takes the cursor out of the text and over to the next button.
    return {
      Tab() {
        const { state, view } = editor;
        if (editor.isActive("listItem")) return true;
        if (spans(state)) reshape(editor, (s) => ({ left: s.left + TAB }));
        else view.dispatch(state.tr.insertText("\t").scrollIntoView());
        return true;
      },
      "Shift-Tab"() {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (editor.isActive("listItem")) return true;
        if (empty && $from.nodeBefore?.text?.endsWith("\t")) {
          view.dispatch(state.tr.delete($from.pos - 1, $from.pos));
        } else reshape(editor, (s) => ({ left: Math.max(0, s.left - TAB) }));
        return true;
      },
    };
  },
  addProseMirrorPlugins: () => [tabStops()],
});

// The browser knows one kind of tab stop: evenly spaced ones. But it lets every
// letter have its own spacing. So for paragraphs with stops of their own, we look at
// where each tab begins, find the next stop, and give that one tab exactly this
// spacing. It then ends right there.
//
// Paragraphs with an indented first line get the same care, because there the browser
// counts from where that line begins, and not from the paragraph's own edge.

interface Stop {
  at: number;
  /** The spacing for this one tab, in cm. */
  size: number;
}

const stopsKey = new PluginKey<DecorationSet>("tabStops");
/** A tab is always at least this wide, or it would look as if nothing happened. */
const LEAST = 0.15;

/** The next stop to the right of `x`. After your own stops come the ordinary ones. In a
 * line that hangs out to the left, the first stop is the paragraph's edge. That's how
 * "1.", Tab, and the text make a neat list. */
export function nextStop(tabs: number[], x: number): number {
  if (x < -LEAST) return 0;
  const own = tabs.find((t) => t > x + LEAST);
  return own ?? round((Math.floor((x + LEAST) / TAB) + 1) * TAB);
}

function findStops(view: EditorView): Stop[] {
  const stops: Stop[] = [];
  view.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const { tabs, first } = shapeOf(node);
    if (!(tabs.length || first) || !node.textContent.includes("\t")) return false;
    const element = view.nodeDOM(pos) as HTMLElement;
    const { left } = element.getBoundingClientRect();
    const cm = CM * (Number(getComputedStyle(element).getPropertyValue("--zoom")) || 1);
    const top = view.coordsAtPos(pos + 1).top;
    // When one tab changes its width, the rest of the line moves with it.
    let moved = 0;
    let line = -1;
    node.descendants((text, offset) => {
      for (const { index } of (text.text ?? "").matchAll(/\t/g)) {
        const at = pos + 1 + offset + index;
        const begin = view.coordsAtPos(at, 1);
        const end = view.coordsAtPos(at + 1, -1);
        if (Math.abs(begin.top - line) > 3) [moved, line] = [0, begin.top];
        const x = (begin.left - left) / cm + moved;
        const stop = nextStop(tabs, x);
        moved += stop - x - (end.left - begin.left) / cm;
        stops.push({ at, size: round(Math.abs(begin.top - top) > 3 ? stop : stop - first) });
      }
    });
    return false;
  });
  return stops;
}

class TabStops {
  private frame = 0;
  private resized: ResizeObserver | null = null;

  constructor(private view: EditorView) {
    // The tests run without a screen, and then there's nothing to measure.
    if (!("ResizeObserver" in window)) return;
    this.resized = new ResizeObserver(() => this.soon());
    this.resized.observe(view.dom);
    this.soon();
  }
  update(view: EditorView, before: EditorState) {
    if (view.state.doc !== before.doc) this.soon();
  }
  destroy() {
    cancelAnimationFrame(this.frame);
    this.resized?.disconnect();
  }
  /** Just before the next picture is drawn, so you never see it jump. */
  private soon(tries = 6) {
    if (!this.resized) return;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.look(tries));
  }
  private look(tries: number) {
    const { view } = this;
    // Halfway through a letter like á, the page must be left alone.
    if (view.isDestroyed || view.composing) return;
    const { state } = view;
    const wanted = findStops(view);
    const now = stopsKey.getState(state)!.find().map((d): Stop => ({ at: d.from, size: d.spec.size }));
    if (JSON.stringify(now) === JSON.stringify(wanted)) return;
    const painted = wanted.map(({ at, size }) =>
      Decoration.inline(at, at + 1, { style: `tab-size: ${css(size)}` }, { size }),
    );
    const set = DecorationSet.create(state.doc, painted);
    view.dispatch(state.tr.setMeta(stopsKey, set).setMeta("addToHistory", false));
    // A wider tab can push words to the next line, so look once more.
    if (tries > 0) this.soon(tries - 1);
  }
}

const tabStops = () =>
  new Plugin({
    key: stopsKey,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, set: DecorationSet): DecorationSet =>
        tr.getMeta(stopsKey) ?? set.map(tr.mapping, tr.doc),
    },
    props: { decorations: (state) => stopsKey.getState(state) },
    view: (view) => new TabStops(view),
  });

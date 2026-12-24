// Taking emojis out of a text so that nothing shows where they were.

import { Fragment, type Node as Doc, type Schema, Slice } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";

// What shows up as a little picture. Signs that belong in a text stay: ©, ™, ★, ❦ and
// plain arrows only count when they are followed by the invisible "make this a
// picture" sign. One "emoji" can be many signs glued together, like a family.
const GLUE = "[\\u200D\\uFE0F\\u20E3\\p{Emoji_Modifier}]";
const ONE = `(?:\\p{RGI_Emoji}|\\p{Emoji_Presentation}|\\p{Regional_Indicator}|\\p{Emoji}\\uFE0F)${GLUE}*`;
const SPACE = "[ \\u00A0]";
const emojis = new RegExp(`(?:${ONE})(?:${SPACE}*(?:${ONE}))*`, "gv");
const space = new RegExp(SPACE, "v");
/** Signs that never have a space in front of them. */
const CLOSING = /[,.;:!?)\]}…]/;

/** The parts to cut out of a line, each with the space that would be left over. */
export function emojiParts(line: string): [from: number, to: number][] {
  const parts: [number, number][] = [];
  for (const found of line.matchAll(emojis)) {
    let from = found.index;
    let to = from + found[0].length;
    const isSpace = (i: number) => space.test(line[i] ?? "");
    const starts = from === 0 || line[from - 1] === "\n";
    const ends = to === line.length || line[to] === "\n" || CLOSING.test(line[to]!);
    // "Hello 😀 world" keeps one space. "😀 Hello", "Hello 😀" and "Hello 😀!" keep none.
    if (starts || isSpace(from - 1)) while (isSpace(to)) to++;
    if (ends || to === line.length || line[to] === "\n") while (isSpace(from - 1)) from--;
    parts.push([from, to]);
  }
  return parts;
}

/**
 * Remove the emojis between two places in a text, and any paragraph that was nothing
 * but emojis. Returns how many places there were.
 */
export function removeEmojis(tr: Transform, from = 0, to = tr.doc.content.size): number {
  const blocks: { node: Doc; pos: number }[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) blocks.push({ node, pos });
    return !node.isTextblock;
  });
  let count = 0;
  // From the end to the beginning, so what's still to do stays where it is.
  for (const { node, pos } of blocks.reverse()) {
    const line = node.textBetween(0, node.content.size, undefined, (leaf) =>
      leaf.type.name === "hardBreak" ? "\n" : "\uFFFC",
    );
    const parts = emojiParts(line).filter(([a, b]) => pos + 1 + b > from && pos + 1 + a < to);
    count += parts.length;
    for (const [a, b] of parts.reverse()) tr.delete(pos + 1 + a, pos + 1 + b);
    if (!parts.length || tr.doc.nodeAt(pos)!.content.size) continue;

    // Nothing left in it. Take away what only existed to hold it, like a list item,
    // but never the last thing on a page or in a scene.
    const $pos = tr.doc.resolve(pos);
    let depth = $pos.depth;
    while (depth > 0 && $pos.node(depth).childCount === 1 && !$pos.node(depth).type.spec.isolating) depth--;
    if ($pos.node(depth).childCount < 2) continue;
    const start = depth === $pos.depth ? pos : $pos.before(depth + 1);
    tr.delete(start, start + tr.doc.nodeAt(start)!.nodeSize);
  }
  return count;
}

/** The same for something that is about to be pasted. */
export function withoutEmojis(slice: Slice, schema: Schema): Slice {
  const loose = slice.content.firstChild?.isInline;
  const paragraph = schema.nodes.paragraph!;
  const content = loose ? Fragment.from(paragraph.create(null, slice.content)) : slice.content;
  // A page of its own to work on. In the long page that's a scene.
  const page = (schema.nodes.scene ?? schema.topNodeType).create(null, content);
  const tr = new Transform(page);
  if (!removeEmojis(tr)) return slice;
  if (loose) return new Slice(tr.doc.firstChild!.content, 0, 0);
  const all = Slice.maxOpen(tr.doc.content);
  return new Slice(
    tr.doc.content,
    Math.min(slice.openStart, all.openStart),
    Math.min(slice.openEnd, all.openEnd),
  );
}

import type { Extensions } from "@tiptap/core";
import { getHTMLFromFragment, getSchema } from "@tiptap/core";
import { DOMParser as Parser, type Node as Doc } from "@tiptap/pm/model";
import StarterKit, { type StarterKitOptions } from "@tiptap/starter-kit";
import { Focus } from "./focus";
import { SearchMarks } from "./marks";
import { Shapes } from "./shape";
import { SteadyEnter, SteadyUndo } from "./steady";
import { TidyPaste } from "./tidy";

/** Shared by the ordinary page and the long one, so a text means the same in both. */
export const starterOptions: Partial<StarterKitOptions> = {
  heading: { levels: [1, 2, 3] },
  // No automatic links: a forgotten space, as in "búið.is", is a typo and not a website.
  link: { openOnClick: false, autolink: false },
};

export const sharedExtensions: Extensions = [
  SearchMarks,
  Focus,
  Shapes,
  TidyPaste,
  SteadyUndo,
  SteadyEnter,
];

export const extensions: Extensions = [StarterKit.configure(starterOptions), ...sharedExtensions];

/** Without this, two spaces in a row would quietly become one on reopening. */
export const parseOptions = { preserveWhitespace: true } as const;

/** Read HTML into an empty page or scene. TipTap can do this too, but throws away a
 * line that has nothing in it, even in a block of code. */
export function readInto(topNode: Doc, html: string) {
  const { body } = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  return Parser.fromSchema(topNode.type.schema).parse(body, { ...parseOptions, topNode }).toJSON();
}

const schema = getSchema(extensions);

/** What an editor needs to open a document file. */
export const openHtml = (html: string) => readInto(schema.topNodeType.create(), html);

/** The HTML for a document file: one paragraph per line, so it reads well in Kate. */
export function toHtml(doc: Doc): string {
  return (
    getHTMLFromFragment(doc.content, doc.type.schema)
      // A code block turned back into ordinary text still has its plain line ends in
      // it. HTML would read those as spaces, so say what they are.
      .replace(/<pre>[^]*?<\/pre>|\n/g, (found) => (found === "\n" ? "<br>" : found))
      .replace(/<\/(?:p|h[1-6]|ul|ol|li|blockquote|pre)>|<hr>/g, "$&\n")
  );
}

/** Only the words, one paragraph per line. For comparing two versions. */
export function htmlToText(html: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const br of page.querySelectorAll("br")) br.replaceWith("\n");
  return page.body.textContent.replace(/\n+/g, "\n").trim();
}

export function countWords(text: string): number {
  // A lone dash or ellipsis is not a word; "don't" and "ég-ið" are one each.
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

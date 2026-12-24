import type { Extensions } from "@tiptap/core";
import { getHTMLFromFragment } from "@tiptap/core";
import type { Node as Doc } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { SearchMarks } from "./marks";

export const extensions: Extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false } }),
  SearchMarks,
];

/** Without this, two spaces in a row would quietly become one on reopening. */
export const parseOptions = { preserveWhitespace: true } as const;

/** The HTML for a document file: one paragraph per line, so it reads well in Kate. */
export function toHtml(doc: Doc): string {
  return getHTMLFromFragment(doc.content, doc.type.schema).replace(
    /<\/(?:p|h[1-6]|ul|ol|li|blockquote|pre)>|<hr>/g,
    "$&\n",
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

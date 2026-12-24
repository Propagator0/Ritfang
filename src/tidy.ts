// What other programs put on the clipboard is full of things you never see: empty
// paragraphs, hard spaces, Word's private notes to itself. The editor already leaves
// out fonts, sizes and colors, because it has no place to put them. This takes care
// of what's left, for every paste.

import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

const BLOCKS = "p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, table, section, article";
const isBlock = (e: Element | null) => !!e?.matches(BLOCKS);

export function tidyHtml(html: string): string {
  // Copied in an editor like this one, so it's clean, and every space is meant.
  if (html.includes("data-pm-slice")) return html;
  const page = new DOMParser().parseFromString(html, "text/html");

  wordLists(page);
  // Google Docs wraps everything in one big bold that isn't bold.
  for (const b of page.querySelectorAll("b[id^='docs-internal-guid']")) b.replaceWith(...b.childNodes);

  const walker = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (!text.parentElement?.closest("pre")) text.data = text.data.replaceAll("\u00A0", " ");
  }
  // Blank lines made of empty paragraphs. Here, paragraphs have their own space.
  for (const p of page.querySelectorAll("p, h1, h2, h3, h4, h5, h6")) {
    if (!p.textContent.trim() && !p.querySelector("img, hr")) p.remove();
  }
  for (const br of page.querySelectorAll("br")) {
    if (isBlock(br.previousElementSibling) && isBlock(br.nextElementSibling)) br.remove();
  }
  return page.body.innerHTML;
}

/**
 * Word has no lists on the clipboard, only paragraphs with a painted bullet in front
 * and a note that says how deep they are. Make real lists of them.
 */
function wordLists(page: Document) {
  const level = (e: Element | null) =>
    Number(/mso-list:[^;]*\blevel(\d+)/.exec(e?.getAttribute("style") ?? "")?.[1] ?? 0);
  for (const first of page.querySelectorAll("p[style*='mso-list']")) {
    if (!first.isConnected || !level(first)) continue;
    // From here on, until something that isn't in a list.
    const run: Element[] = [];
    for (let e: Element | null = first; level(e); e = e!.nextElementSibling) run.push(e!);

    const top = page.createElement("div");
    const lists: Element[] = [];
    for (const p of run) {
      const bullet = p.querySelector("[style*='mso-list:Ignore' i]");
      const kind = /^\s*[\p{L}\p{N}]+[.)]/u.test(bullet?.textContent ?? "") ? "ol" : "ul";
      bullet?.remove();
      const depth = Math.min(level(p), lists.length + 1);
      lists.length = Math.min(lists.length, depth);
      if (lists.length < depth) {
        const inside = lists.at(-1)?.lastElementChild ?? top;
        lists.push(inside.appendChild(page.createElement(kind)));
      }
      const item = lists.at(-1)!.appendChild(page.createElement("li"));
      const text = item.appendChild(page.createElement("p"));
      text.append(...p.childNodes);
    }
    first.before(...top.childNodes);
    for (const p of run) p.remove();
  }
}

export const TidyPaste = Extension.create({
  name: "tidyPaste",
  addProseMirrorPlugins: () => [new Plugin({ props: { transformPastedHTML: tidyHtml } })],
});

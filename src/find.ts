// Finding a document or a command by a few letters of its name.

/** Small letters without accents, so "atridi" finds "Atriði". The text search is strict
 * about those, because there they make different words. Here you only want to get there. */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ð/g, "d")
    .replace(/þ/g, "th")
    .replace(/æ/g, "ae");

/** How well does it match? 0 is not at all. Every word you typed must be in there. */
export function match(query: string, text: string): number {
  const name = plain(text);
  const whole = plain(query).trim();
  if (!whole) return 1;
  if (name === whole) return 100;
  if (name.startsWith(whole)) return 80;
  let score = 0;
  for (const word of whole.split(/\s+/)) {
    const at = name.indexOf(word);
    if (at < 0) return 0;
    const begins = at === 0 || name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(word));
    score += begins ? 10 : 3;
  }
  return score / whole.split(/\s+/).length;
}

/** The best ones first. What's equally good stays in the order it came. */
export function best<T>(query: string, all: T[], name: (item: T) => string, most: number): T[] {
  return all
    .map((item) => ({ item, score: match(query, name(item)) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map((m) => m.item);
}

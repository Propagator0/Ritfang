// The words you write, day by day.

/** A day lasts until four in the morning. Whoever writes at half past one is still
 * having the same evening. */
const NIGHT = 4;

/** "2026-12-25", in your own time zone. */
export function writersDay(now: Date): string {
  const day = new Date(now);
  day.setHours(day.getHours() - NIGHT);
  return toText(day);
}

function toText(day: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

/** This day and the ones before it, oldest first. */
export function daysUpTo(day: string, count: number): string[] {
  const [y, m, d] = day.split("-").map(Number);
  // Noon, so a clock that jumps an hour in spring can't skip a day.
  return Array.from({ length: count }, (_, i) =>
    toText(new Date(y!, m! - 1, d! - (count - 1 - i), 12)),
  );
}

/** Words a day over the last week, with the empty days counted too. But not the days
 * before you started, and at least nothing. */
export function pace(days: Readonly<Record<string, number>>, today: string): number {
  const first = Object.keys(days).sort()[0];
  if (!first) return 0;
  const week = daysUpTo(today, 7).filter((d) => d >= first);
  const sum = week.reduce((all, d) => all + (days[d] ?? 0), 0);
  return Math.max(0, sum / Math.max(1, week.length));
}

/** When you'd be finished at that pace. Null if never, or not in the next ten years. */
export function finishDay(left: number, perDay: number, today: string): Date | null {
  if (left <= 0 || perDay < 1) return null;
  const needed = Math.ceil(left / perDay);
  if (needed > 3650) return null;
  const [y, m, d] = today.split("-").map(Number);
  return new Date(y!, m! - 1, d! + needed, 12);
}

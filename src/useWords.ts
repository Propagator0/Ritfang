import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import { writersDay } from "./day";
import { idsIn, trashedNodes } from "./tree";
import { inTheBook, weighAll } from "./weigh";

/**
 * How many words everything has, and how many you've written today.
 *
 * The files are counted when you open a project and whenever documents come or go. In
 * between, the page says how many it has after every key, so the numbers follow along
 * while you write.
 */
export function useWords(props: {
  manifest: api.Manifest;
  /** Goes up when a text was changed from outside the page. */
  again: number;
  /** Put what you typed on the disk, where it's counted. */
  flush: () => Promise<unknown>;
  saveDay: (day: string, words: number) => void;
  onError: (error: unknown) => void;
}) {
  const { manifest, again, flush, saveDay, onError } = props;
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const [touched, setTouched] = useState<ReadonlyMap<string, string>>(new Map());
  const newest = useRef(counts);
  // Typed in since the last count began. For those, the page knows better.
  const typed = useRef(new Set<string>());

  const everything = [...manifest.binder, ...trashedNodes(manifest)].flatMap(idsIn).sort().join();
  useEffect(() => {
    let old = false;
    typed.current.clear();
    flush()
      .then(api.measure)
      .then((all) => {
        if (old) return;
        const next = new Map(all.map((m) => [m.id, m.words]));
        for (const id of typed.current) next.set(id, newest.current.get(id) ?? 0);
        newest.current = next;
        setCounts(next);
        setTouched(new Map(all.flatMap((m) => (m.touched ? [[m.id, m.touched] as const] : []))));
      }, onError);
    return () => void (old = true);
  }, [everything, again, flush, onError]);

  const [days, setDays] = useState<Record<string, number>>({});
  const diary = useRef<Record<string, number> | null>(null);
  // Written before the diary was read. That's only a moment, but it counts.
  const early = useRef(0);

  const addToday = useCallback(
    (words: number) => {
      if (!words) return;
      if (!diary.current) return void (early.current += words);
      const day = writersDay(new Date());
      const sum = (diary.current[day] ?? 0) + words;
      diary.current = { ...diary.current, [day]: sum };
      setDays(diary.current);
      saveDay(day, sum);
    },
    [saveDay],
  );
  useEffect(() => {
    let old = false;
    const start = (read: Record<string, number>) => {
      if (old || diary.current) return;
      diary.current = read;
      setDays(read);
      addToday(early.current);
      early.current = 0;
    };
    // If it can't be read, start with a clean page. Core sets a damaged one aside.
    api.readDays().then(start, () => start({}));
    return () => void (old = true);
  }, [addToday]);

  // Only the book counts for the day. Otherwise an article pasted into a research note
  // would fill the triangle.
  const book = useRef(new Set<string>());
  book.current = useMemo(() => inTheBook(manifest), [manifest]);

  /** The page has this many words in this document now. */
  const onCount = useCallback(
    (id: string, words: number, isTyped: boolean) => {
      const before = newest.current.get(id);
      if (isTyped) {
        typed.current.add(id);
        if (book.current.has(id)) addToday(words - (before ?? words));
        const now = new Date().toISOString();
        setTouched((all) => new Map(all).set(id, now));
      }
      if (before === words) return;
      newest.current = new Map(newest.current).set(id, words);
      setCounts(newest.current);
    },
    [addToday],
  );

  const weights = useMemo(() => weighAll(manifest, counts), [manifest, counts]);
  return { counts, touched, weights, days, onCount };
}

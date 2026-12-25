// How the page is shown: its zoom and the width of the text. Both belong to a
// project, but they are only a view, so they're kept in this computer's memory and
// not in the project itself.

import { createContext, useCallback, useState } from "react";

export const ZOOM = { least: 50, most: 200, pins: [75, 100] };
/** In centimeters, like the ruler. */
export const WIDTH = { least: 6, most: 26, normal: 12.5 };

export interface Look {
  /** In percent. */
  zoom: number;
  width: number;
  ruler: boolean;
  /** Only the words. */
  focus: boolean;
  setZoom: (zoom: number) => void;
  setWidth: (width: number) => void;
}

export const LookContext = createContext<Look>({
  zoom: 100,
  width: WIDTH.normal,
  ruler: false,
  focus: false,
  setZoom: () => {},
  setWidth: () => {},
});

const between = (n: unknown, { least, most }: { least: number; most: number }, normal: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(Math.max(n, least), most) : normal;

function load(name: string) {
  let saved: { zoom?: unknown; width?: unknown } = {};
  try {
    saved = JSON.parse(localStorage.getItem(name) ?? "{}") ?? {};
  } catch {
    // Not worth more than starting over.
  }
  return {
    zoom: Math.round(between(saved.zoom, ZOOM, 100)),
    width: between(saved.width, WIDTH, WIDTH.normal),
  };
}

export function useLook(projectId: string) {
  const name = `look:${projectId}`;
  const [look, setLook] = useState(() => load(name));
  const change = useCallback(
    (part: { zoom?: number; width?: number }) =>
      setLook((now) => {
        const next = { ...now, ...part };
        next.zoom = Math.round(between(next.zoom, ZOOM, 100));
        next.width = between(next.width, WIDTH, WIDTH.normal);
        localStorage.setItem(name, JSON.stringify(next));
        return next;
      }),
    [name],
  );
  const setZoom = useCallback((zoom: number) => change({ zoom }), [change]);
  const setWidth = useCallback((width: number) => change({ width }), [change]);
  /** One notch in or out. The two pins are always stops on the way. */
  const zoomBy = useCallback((step: 1 | -1) => {
    setLook((now) => {
      const next = Math.round((now.zoom + step * 10) / 10) * 10;
      const pin = ZOOM.pins.find((p) => (p - now.zoom) * step > 0 && (next - p) * step > 0);
      const zoom = between(pin ?? next, ZOOM, 100);
      localStorage.setItem(name, JSON.stringify({ ...now, zoom }));
      return { ...now, zoom };
    });
  }, [name]);
  return { ...look, setZoom, setWidth, zoomBy };
}

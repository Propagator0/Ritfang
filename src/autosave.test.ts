import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Autosaver, type SaveState } from "./autosave";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(write: (id: string, html: string) => Promise<void>) {
  const states: SaveState[] = [];
  const spy = vi.fn(write);
  return { saver: new Autosaver(spy, (s) => states.push(s)), spy, states };
}

test("saves while you keep typing without a pause", async () => {
  const { saver, spy } = setup(async () => {});
  for (let i = 0; i < 50; i++) {
    saver.changed("a", () => `v${i}`);
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(spy.mock.calls.length).toBeGreaterThanOrEqual(4);
  await saver.flush();
  expect(spy).toHaveBeenLastCalledWith("a", "v49");
});

test("flush also saves text typed during a save", async () => {
  let finish = () => {};
  const { saver, spy, states } = setup(() => new Promise((r) => (finish = r)));
  saver.changed("a", () => "one");
  const flushed = saver.flush();
  saver.changed("a", () => "two");
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(spy).toHaveBeenLastCalledWith("a", "two");
  finish();
  expect(await flushed).toBe(true);
  expect(states.at(-1)).toBe("saved");
});

test("a failed save keeps the text, says so, and tries again", async () => {
  let broken = true;
  const { saver, spy, states } = setup(async () => {
    if (broken) throw "The disk is full.";
  });
  saver.changed("a", () => "precious");
  expect(await saver.flush()).toBe(false);
  expect(states.at(-1)).toEqual({ error: "The disk is full." });
  broken = false;
  await vi.advanceTimersByTimeAsync(3000);
  expect(spy).toHaveBeenLastCalledWith("a", "precious");
  expect(states.at(-1)).toBe("saved");
});

test("two flushes at once never write at the same time", async () => {
  let writing = 0;
  const { saver } = setup(async () => {
    expect(++writing).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    writing--;
  });
  saver.changed("a", () => "one");
  const first = saver.flush();
  saver.changed("a", () => "two");
  const all = Promise.all([first, saver.flush(), saver.flush()]);
  await vi.advanceTimersByTimeAsync(500);
  expect(await all).toEqual([true, true, true]);
});

test("one edit in many scenes saves every one of them", async () => {
  const disk = new Map<string, string>();
  const { saver, states } = setup(async (id, html) => {
    if (id === "b" && !disk.has("fixed")) throw "b is stuck";
    disk.set(id, html);
  });
  for (const id of ["a", "b", "c"]) saver.changed(id, () => `${id}1`);
  saver.changed("a", () => "a2");
  expect(await saver.flush()).toBe(false);
  // One stuck file doesn't hold up the others, and nothing is forgotten.
  expect([disk.get("a"), disk.get("b"), disk.get("c")]).toEqual(["a2", undefined, "c1"]);
  expect(states.at(-1)).toEqual({ error: "b is stuck" });
  expect([saver.busy, saver.pending("b"), saver.pending("a")]).toEqual([true, "b1", undefined]);
  disk.set("fixed", "");
  await vi.advanceTimersByTimeAsync(3000);
  expect(disk.get("b")).toBe("b1");
  expect([saver.busy, states.at(-1)]).toEqual([false, "saved"]);
});

test("text on its way to the disk still counts as the newest", async () => {
  let finish = () => {};
  const { saver } = setup(() => new Promise((r) => (finish = r)));
  saver.changed("a", () => "one");
  const flushed = saver.flush();
  expect([saver.busy, saver.pending("a")]).toEqual([true, "one"]);
  finish();
  await flushed;
  expect([saver.busy, saver.pending("a")]).toEqual([false, undefined]);
});

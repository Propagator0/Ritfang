export type SaveState = "saved" | "unsaved" | "saving" | { error: string };

/** For each document that needs saving, how to get its text. */
type Jobs = Map<string, () => string>;

/**
 * Saves about a second after you start typing, and keeps saving every second
 * while you go on. It does not wait for a pause: someone in full flow might
 * not pause for ten minutes.
 *
 * Several documents can be waiting at once, because one edit on the long page
 * can touch many scenes.
 */
export class Autosaver {
  private waiting: Jobs = new Map();
  private writing: Jobs = new Map();
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private write: (id: string, html: string) => Promise<void>,
    private onState: (state: SaveState) => void,
    private delay = 1000,
    private retryDelay = 3000,
  ) {}

  /** The text changed. `html` is only worked out when it is time to save. */
  changed(id: string, html: () => string) {
    this.waiting.set(id, html);
    if (!this.running) this.onState("unsaved");
    this.schedule(this.delay);
  }

  /** Is there anything that isn't safely on the disk yet? */
  get busy(): boolean {
    return this.running !== null || this.waiting.size > 0;
  }

  /** The newest text of a document, if the disk doesn't have it yet. */
  pending(id: string): string | undefined {
    return (this.waiting.get(id) ?? this.writing.get(id))?.();
  }

  /** This document is gone for good, so stop trying to save it. */
  forget(id: string) {
    this.waiting.delete(id);
  }

  /** Save now. Resolves to false if something could not be saved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.running) await this.running;
    if (!this.waiting.size) return true;

    this.writing = this.waiting;
    this.waiting = new Map();
    this.onState("saving");
    this.running = this.writeAll(this.writing);
    const ok = await this.running;
    this.running = null;
    this.writing = new Map();
    // Text typed while we were saving has its own timer; don't leave without it.
    return ok && this.waiting.size ? this.flush() : ok;
  }

  private async writeAll(jobs: Jobs): Promise<boolean> {
    let trouble: string | null = null;
    for (const [id, html] of jobs) {
      try {
        await this.write(id, html());
      } catch (error) {
        trouble = String(error);
        // Keep the text and try again, unless newer text is already waiting.
        if (!this.waiting.has(id)) this.waiting.set(id, html);
      }
    }
    if (trouble !== null) {
      this.onState({ error: trouble });
      this.schedule(this.retryDelay);
      return false;
    }
    this.onState(this.waiting.size ? "unsaved" : "saved");
    return true;
  }

  private schedule(ms: number) {
    this.timer ??= setTimeout(() => void this.flush(), ms);
  }
}

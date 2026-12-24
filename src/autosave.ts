export type SaveState = "saved" | "unsaved" | "saving" | { error: string };

interface Job {
  id: string;
  html: () => string;
}

/**
 * Saves about a second after you start typing, and keeps saving every second
 * while you go on. It does not wait for a pause: someone in full flow might
 * not pause for ten minutes.
 */
export class Autosaver {
  private waiting: Job | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private write: (id: string, html: string) => Promise<void>,
    private onState: (state: SaveState) => void,
    private delay = 1000,
    private retryDelay = 3000,
  ) {}

  /** The text changed. `html` is only worked out when it is time to save. */
  changed(id: string, html: () => string) {
    this.waiting = { id, html };
    if (!this.running) this.onState("unsaved");
    this.schedule(this.delay);
  }

  /** Save now. Resolves to false if the text could not be saved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.running) await this.running;

    const job = this.waiting;
    if (!job) return true;
    this.waiting = null;
    this.onState("saving");

    let ok = true;
    this.running = this.write(job.id, job.html()).then(
      () => this.onState(this.waiting ? "unsaved" : "saved"),
      (error) => {
        ok = false;
        // Keep the text and try again, unless newer text is already waiting.
        this.waiting ??= job;
        this.onState({ error: String(error) });
        this.schedule(this.retryDelay);
      },
    );
    await this.running;
    this.running = null;
    // Text typed while we were saving has its own timer; don't leave without it.
    return ok && this.waiting ? this.flush() : ok;
  }

  private schedule(ms: number) {
    this.timer ??= setTimeout(() => void this.flush(), ms);
  }
}

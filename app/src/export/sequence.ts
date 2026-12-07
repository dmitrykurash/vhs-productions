import { ExportError } from "./errors";
import { EPS, SHOT_TOLERANCE } from "./plan";

/**
 * Reading a video's frames in order and telling, for each frame of the file, which one a player
 * shows. Nothing of the browser here: the frames are whatever the decoder hands out (VideoSamples in
 * the page, stand-ins in app/tools/export-check.mjs), known only by their start time.
 */

export type Timed = { readonly timestamp: number };

/**
 * Walks a video's decoded frames in presentation order (an iterator that starts with the frame
 * shown at the first time asked for, or the one before it) and answers, for times that never go
 * back, the frame a player shows then (the last one that starts at or before it) and the frame
 * before that one. Frames that start before `lo` (less a tolerance) are not the footage's: they are
 * let go as they come and never shown or given as `before`. Before the footage's first frame, the
 * first frame is shown; after its last, the last. Holds three frames at most (before, shown, next);
 * each frame it lets go of is released exactly once.
 */
export class Sequencer<F extends Timed> {
  private prev: F | null = null;
  private cur: F | null = null;
  private next: F | null = null;
  private started = false;
  private closed = false;
  private last = -Infinity;

  constructor(
    private readonly source: AsyncIterator<F>,
    private readonly lo: number,
    private readonly release: (f: F) => void,
  ) {}

  private async pull(): Promise<F | null> {
    for (;;) {
      const r = await this.source.next();
      if (r.done) return null;
      const f = r.value;
      if (this.closed) {
        this.release(f);
        return null;
      }
      if (f.timestamp < this.lo - SHOT_TOLERANCE) {
        this.release(f);
        continue;
      }
      return f;
    }
  }

  /** The frame shown at `t` seconds of the video's own clock, and the frame before it (null if none). */
  async at(t: number): Promise<{ shown: F; before: F | null }> {
    if (this.closed) throw new Error("Sequencer: used after close.");
    if (t < this.last - EPS) throw new Error(`Sequencer: time went back (${t} after ${this.last}).`);
    this.last = t;
    if (!this.started) {
      this.started = true;
      this.cur = await this.pull();
      if (!this.cur) throw new ExportError("The footage has no picture to show at the start of the stretch.");
      this.next = await this.pull();
    }
    while (this.next && this.next.timestamp <= t + EPS) {
      if (this.prev) this.release(this.prev);
      this.prev = this.cur;
      this.cur = this.next;
      this.next = null;
      this.next = await this.pull();
    }
    return { shown: this.cur!, before: this.prev };
  }

  /** Let go of everything held and stop the iterator (which closes its decoder). */
  async close() {
    if (this.closed) return;
    this.closed = true;
    for (const f of [this.prev, this.cur, this.next]) if (f) this.release(f);
    this.prev = this.cur = this.next = null;
    await this.source.return?.();
  }
}

/**
 * Two stills kept by key (a frame's time or number): the picture of a file frame and the one before
 * it are mostly the two of the frame before, so most frames cost one drawing, not two. `fill` gets the
 * still it may reuse (a canvas to draw over) or must let go of (a bitmap to close), even if it fails.
 */
export class Pair<S> {
  private keys: (number | null)[] = [null, null];
  private stills: (S | null)[] = [null, null];

  constructor(private readonly drop: (s: S) => void) {}

  /** The still for `key`, made with `fill` if it is not held; the one held for `keep` is not touched. */
  async get(key: number, keep: number | null, fill: (old: S | null) => Promise<S>): Promise<S> {
    const at = this.keys.indexOf(key);
    if (at >= 0) return this.stills[at]!;
    const j = keep !== null && this.keys[0] === keep ? 1 : 0;
    const old = this.stills[j];
    this.keys[j] = null;
    this.stills[j] = null;
    const s = await fill(old);
    this.keys[j] = key;
    this.stills[j] = s;
    return s;
  }

  close() {
    for (const s of this.stills) if (s) this.drop(s);
    this.keys = [null, null];
    this.stills = [null, null];
  }
}

/** Runs calls one after another (a side may ask for footageAt again before the last has come). */
export const queue = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(f: () => Promise<T>): Promise<T> => {
    const run = tail.then(f, f);
    tail = run.catch(() => undefined);
    return run;
  };
};

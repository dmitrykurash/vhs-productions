import { FPS_OUT } from "../types";
import type { ExportJob, ExportProgress, ExportResult, FootageDef, Layer, Offline, OfflineArgs, Side, Still } from "../types";
import { abortError, ExportError, isAbortError, withDetail } from "./errors";
import { fileName, planJob } from "./plan";
import type { Plan } from "./plan";
import { queue } from "./sequence";

/**
 * The export itself: frame after frame, the footage's frame through the engine side, then the reel
 * side, then the encoder. It knows the browser only through the three small interfaces below, which
 * `exportVideo` gets from the real implementation (./media.ts) and app/tools/export-check.mjs
 * replaces with stand-ins to count calls, frames and closings in node.
 */

export type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** The footage, frame by frame. Every Still it gives is its own: good until the next call, closed by it. */
export interface FootageReader {
  /** The footage for file frame i (called for i = 0, 1, 2 ... in order), and the frame before it if asked. */
  frame(i: number, wantBefore: boolean): Promise<{ picture: Still; before: Still | null }>;
  /** Any moment of the footage, seconds from its start (footageAt of the sides). */
  at(seconds: number): Promise<Still>;
  /** Let go of everything: decoders, frames, bitmaps, the file. */
  close(): Promise<void>;
}

/** The file being written. */
export interface FileWriter {
  readonly mime: string;
  /** The file name's ending, without the dot. */
  readonly ext: string;
  readonly sound: boolean;
  /** What the visitor should know about the file (another codec, the sound). */
  readonly note?: string;
  /** Encode the canvas as frame i (0, 1, 2 ... in order). Resolves when the next frame may be given. */
  add(canvas: Canvas, i: number): Promise<void>;
  /** Close the file and give it. */
  finish(): Promise<Blob>;
  /** Stop: encoders closed, nothing more written. */
  cancel(): Promise<void>;
}

/** A canvas of the file's size of the module's own, and the way to draw a Still over all of it (cover). */
export interface Board {
  readonly canvas: Canvas;
  cover(still: Still): void;
}

export interface ExportIO<A = unknown> {
  /** Open the footage. `audio`: its sound, if it has any (only an upload can). */
  openFootage(footage: FootageDef, plan: Plan, signal: AbortSignal): Promise<{ reader: FootageReader; audio: A | null }>;
  /** Ask the browser what it can encode, then start the file (and write its sound, if given). */
  openWriter(plan: Plan, audio: A | null, signal: AbortSignal): Promise<FileWriter>;
  board(width: number, height: number): Board;
}

type SideName = "engine" | "reel";

/** How long the clearing up after a failure or an abort may wait for the browser before it lets go. */
const CLEANUP_WAIT_MS = 4000;
const within = (p: Promise<unknown>, ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    p.then(
      () => (clearTimeout(t), resolve()),
      (e) => (clearTimeout(t), console.error(e), resolve()),
    );
  });

const STAGES: ExportProgress["stage"][] = ["preparing", "rendering", "finishing"];

/** Progress that never goes back: a later stage, or the same stage at the same frame or further. */
const progressOf = (on: (p: ExportProgress) => void, frames: number) => {
  let stage = -1;
  let frame = -1;
  return (s: ExportProgress["stage"], f: number) => {
    const k = STAGES.indexOf(s);
    if (k < stage || (k === stage && f < frame) || f < frame) return;
    stage = k;
    frame = f;
    try {
      on({ stage: s, frame: f, frames });
    } catch (e) {
      console.error(e);
    }
  };
};

const sizeOk = (c: unknown, width: number, height: number): c is Canvas =>
  typeof c === "object" && c !== null && (c as Canvas).width === width && (c as Canvas).height === height;
const isPicture = (c: unknown) => typeof c === "object" && c !== null && typeof (c as Canvas).width === "number" && typeof (c as Canvas).height === "number";

export const runExport = async <A>(job: ExportJob, sides: Record<SideName, Side>, io: ExportIO<A>): Promise<ExportResult> => {
  const { signal } = job;
  if (signal.aborted) throw abortError(signal);
  const plan = planJob(job);
  const { width, height, frames } = plan;
  const hasEngine = job.engine.length > 0;
  const hasReel = job.reel.length > 0;
  for (const [name, has] of [["engine", hasEngine], ["reel", hasReel]] as const) {
    if (has && typeof sides[name]?.offline !== "function") {
      throw new ExportError("Some filters of this stack cannot be rendered to a file in this version of the page. Reload the page and try again.");
    }
  }
  const progress = progressOf(job.onProgress, frames);
  progress("preparing", 0);

  // An abort ends every wait at once; what was waited for is left to finish on its own.
  let unhook = () => {};
  const stopped = new Promise<never>((_, reject) => {
    const on = () => reject(abortError(signal));
    signal.addEventListener("abort", on, { once: true });
    unhook = () => signal.removeEventListener("abort", on);
  });
  stopped.catch(() => undefined);
  const until = <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => undefined);
    return Promise.race([p, stopped]);
  };

  // A side's rejection goes to the visitor as the side wrote it.
  const fromSide = new WeakSet<object>();
  const side = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (e) {
      const err = e instanceof Error ? e : new Error(typeof e === "string" ? e : String(e));
      fromSide.add(err);
      throw err;
    }
  };

  let opened: { reader: FootageReader; audio: A | null } | null = null;
  let writer: FileWriter | null = null;
  let engine: Offline | null = null;
  let reel: Offline | null = null;
  let finished = false;
  // what was still being opened when an abort ended the wait: let go of when (if) it comes
  let opening: Promise<{ reader: FootageReader; audio: A | null }> | null = null;
  let starting: Promise<FileWriter> | null = null;
  const making: Promise<Offline>[] = [];
  try {
    opening = io.openFootage(job.footage, plan, signal);
    opened = await until(opening);
    const { reader } = opened;
    starting = io.openWriter(plan, job.sound ? opened.audio : null, signal);
    writer = await until(starting);

    const one = queue();
    const footageAt = (seconds: number) => one(() => reader.at(seconds));
    const args = (layers: Layer[], under: boolean): OfflineArgs => ({ layers, footage: job.footage, width, height, frames, from: plan.from, under, footageAt });
    if (hasEngine) {
      const p = side(() => sides.engine.offline!(args(job.engine, false)));
      making.push(p);
      engine = await until(p);
    }
    if (hasReel) {
      const p = side(() => sides.reel.offline!(args(job.reel, hasEngine)));
      making.push(p);
      reel = await until(p);
    }

    const board = hasEngine || hasReel ? null : io.board(width, height);
    let fitted: Board | null = null;
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw abortError(signal);
      const { picture, before } = await until(reader.frame(i, hasEngine));
      let canvas: Canvas;
      if (board) {
        board.cover(picture);
        canvas = board.canvas;
      } else {
        let made: Canvas | null = null;
        if (engine) {
          const e = engine;
          made = await until(side(() => e.frame(i, picture, before)));
        }
        if (reel) {
          const r = reel;
          const under: Still = made ?? picture;
          made = await until(side(() => r.frame(i, under, null)));
        }
        if (!isPicture(made)) throw new ExportError(`A filter gave no picture for frame ${i + 1} of the file, so the file could not be made. Try again.`);
        if (!sizeOk(made, width, height)) {
          if (!fitted) {
            console.warn(`export: a side's picture is ${made!.width} x ${made!.height}, not ${width} x ${height}; it is drawn fitted into the file's size.`);
            fitted = io.board(width, height);
          }
          fitted.cover(made!);
          canvas = fitted.canvas;
        } else canvas = made;
      }
      await until(writer.add(canvas, i));
      progress("rendering", i + 1);
    }
    if (signal.aborted) throw abortError(signal);
    progress("finishing", frames);
    const blob = await until(writer.finish());
    finished = true;
    const notes = [
      writer.note,
      plan.clipped ? `A file holds at most ${Math.round((frames / FPS_OUT) * 10) / 10} seconds: the stretch was cut to that.` : undefined,
      plan.ended ? `The footage ends ${Math.round(plan.to * 100) / 100} s in, so the file stops there.` : undefined,
    ].filter(Boolean);
    return {
      blob,
      name: fileName(job, writer.ext),
      mime: writer.mime,
      width,
      height,
      frames,
      sound: writer.sound,
      ...(notes.length ? { note: notes.join(" ") } : {}),
    };
  } catch (e) {
    if (signal.aborted) throw abortError(signal);
    if (e instanceof ExportError) throw e;
    if (typeof e === "object" && e !== null && fromSide.has(e)) throw e;
    if (isAbortError(e)) throw withDetail("The making of the file was stopped by the browser.", e);
    throw withDetail("Something went wrong while making the file; trying again may work.", e);
  } finally {
    unhook();
    for (const o of [reel, engine]) {
      try {
        o?.dispose();
      } catch (e) {
        console.error(e);
      }
    }
    const waits: Promise<unknown>[] = [];
    if (opened) waits.push(opened.reader.close());
    if (writer && !finished) waits.push(writer.cancel());
    await Promise.all(waits.map((w) => within(w, CLEANUP_WAIT_MS)));
    // late arrivals (an abort stopped the wait for them): given back as soon as they come
    if (!opened && opening) opening.then((o) => o.reader.close()).catch(() => undefined);
    if (!writer && starting) starting.then((w) => w.cancel()).catch(() => undefined);
    for (const p of making) {
      p.then((o) => {
        if (o !== engine && o !== reel) o.dispose();
      }).catch(() => undefined);
    }
  }
};

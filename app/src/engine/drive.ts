import type { PlaceName } from "../../../engine/machina/places";
import type { FootageDef, Layer } from "../types";
import { buildStack, type Built } from "./effects";
import { footageById } from "../footage";
import { planAt, refOf, type Plan } from "./plan";
import { FILM_ASPECT, footageAspect, footageKey, scaleOf } from "./shape";

/**
 * How the live View and a file are driven, frame by frame: the same stack, the same frame numbers,
 * the same numbers at the same size. Nothing here touches the page (the dry run holds the two
 * against each other in node); index.tsx draws what `pagePlan` says, offline.ts what `filePlanner`
 * says.
 */

/** Width over height of the picture the engine draws for these layers on this footage (./shape.ts). */
export const aspectOf = (layers: Layer[], footage: FootageDef): number => {
  if (!layers.length) return footage.kind === "upload" ? footageAspect(footage) : FILM_ASPECT;
  try {
    return buildStack(layers, footage).aspect ?? FILM_ASPECT;
  } catch {
    return footage.kind === "upload" ? footageAspect(footage) : FILM_ASPECT;
  }
};

/** What the page draws on frame `t` (frames since Reset) on a canvas of W x H. */
export const pagePlan = (b: Built, t: number, W: number, H: number): Plan => planAt(b, t, scaleOf(W, H));

/** How many frames of the page a file's stretch starting `from` seconds into a clip runs ahead: round(from x 30). */
export const shiftOf = (footage: FootageDef, from: number) => (footage.kind === "clip" && Number.isFinite(from) && from > 0 ? Math.round(from * 30) : 0);

/**
 * The frames of a file of width x height, planned in order: frame i is what the page draws at t = i
 * at that size. Asking for a frame out of order, or twice, throws (the film's shots keep history
 * from frame to frame: the frame before for its instruments, the tape's).
 *
 * `from`: where the file's stretch starts in the footage (OfflineArgs.from). A video's frames are
 * handed in by the export, already from there. A clip's frames, where the file takes them itself
 * (offline.ts), are the ones the page shows round(from x 30) frames on, by the same rule (a player's,
 * an instrument's own, a transition's shot, the film's frame numbers), while everything else (the
 * instruments' and transitions' timing, the faults, the frame numbers the engine is handed) starts
 * at 0 on frame 0 as on the page. `page` is the stack as the page runs it.
 */
export const filePlanner = (layers: Layer[], footage: FootageDef, width: number, height: number, from = 0) => {
  const shift = shiftOf(footage, from);
  const built = buildStack(layers, footage, shift);
  const page = shift ? buildStack(layers, footage) : built;
  let next = 0;
  return {
    built,
    page,
    shift,
    plan: (i: number): Plan => {
      if (i !== next) throw new Error(`The frames of the file were asked out of order (frame ${i} after frame ${next - 1}).`);
      next++;
      return pagePlan(built, i, width, height);
    },
  };
};

/**
 * Where a reel shot shown as a second picture (a transition's other footage) stands on frame `t`
 * of a file, in seconds of its clip: the page plays it from `t0 + 0.05` to `t1 - 0.1` round and
 * round (sources.ts ReelSource); the file starts it at its start with the clock, and takes the
 * middle of the clip's frame there, so that a seek lands on that frame.
 */
export const partnerTime = (f: FootageDef, t: number): number => {
  const start = (f.t0 ?? 0) + 0.05, end = (f.t1 ?? 1) - 0.1;
  const len = Math.max(1 / 30, end - start);
  const at = start + ((t / 30) % len);
  const fps = f.fps || 24;
  return (Math.floor(at * fps + 1e-6) + 0.5) / fps;
};

/**
 * What the first `frames` frames of a stack show besides the footage handed in: the photographs of
 * places, and the other footage (a transition's), by footage key. Looked at over the stack's loop
 * (or all the frames, if fewer): a place and the other footage are there on every round.
 */
export const needsOf = (b: Built, main: FootageDef, frames: number): { places: PlaceName[]; footage: FootageDef[] } => {
  const places = new Set<PlaceName>();
  const other = new Map<string, FootageDef>();
  const mainKey = footageKey(main);
  for (const u of b.uses) if (footageKey(u) !== mainKey) other.set(footageKey(u), u);
  // (a place is set on every frame or none; the longest loop of a transition is under 1000 frames)
  const n = Math.min(Math.max(1, frames), Math.max(1, b.loop ?? 1), 1000);
  for (let t = 0; t < n; t++) {
    const fr = b.frame(t);
    for (const s of [fr.a, fr.b]) if (s?.look.room) places.add(s.look.room.place);
  }
  return { places: [...places], footage: [...other.values()] };
};

/**
 * Whether a stack shows a vector-film clip as a player would (frame floor(t x fps / 30) of it, round
 * and round) on every frame where it shows it: then a file takes the clip's frames the export hands
 * in, which follow the stretch chosen (ExportJob.from). Otherwise (an instrument on its own clip, the
 * original shot of B12 or B14, a shot run on the film's own frame numbers) the file takes the frames
 * the page shows, by number, from the start of the clip whatever the stretch, as the page does.
 * Looked at over the first `frames` frames, or the stack's loop if shorter (at most 4000).
 */
export const followsPlayer = (b: Built, main: FootageDef, frames: number): boolean => {
  if (main.kind !== "clip") return true;
  const key = footageKey(main);
  const count = main.count ?? 97;
  const n = Math.min(Math.max(1, frames), Math.max(1, b.loop ?? frames), 4000);
  const lookup = (id: string) => b.uses.find((u) => u.id === id) ?? footageById(id);
  for (let t = 0; t < n; t++) {
    const fr = b.frame(t);
    // (as plan.ts planAt: a clip played whole through a film's shot shows its frame for t)
    const at = b.footageAt ? b.footageAt(t) : null;
    for (const spec of [fr.a, fr.b]) {
      const ref = spec ? refOf(spec, lookup) : null;
      if (!ref || footageKey(ref.footage) !== key) continue;
      const index = at !== null && spec!.footage ? at : ref.index;
      if (index !== Math.floor((t * main.fps) / 30) % count) return false;
    }
  }
  return true;
};

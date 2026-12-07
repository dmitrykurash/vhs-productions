import { LENS, type Lens, type Signal } from "../crt/gl/look";
import type { Ctx } from "../crt/draw";
import { kick } from "../crt/presets";
import { hash } from "../lib/rand";
import { BAR, BEAT } from "./config";
import type { Look, Ring, Warp } from "./gl/look";

/** What a scene is told when it draws: how many canvas pixels there are to one of its units. */
export type Env = { res: number };

/** One frame of one shot: what is drawn on the tube, what footage lies under it, how it is filmed. */
export type Spec = {
  look: Look;
  draw: (c: Ctx, env: Env) => void;
  /** A frame of footage: the name of a run of frames and the number of the frame in it. */
  plate?: { name: string; index: number } | null;
  /** A frame of this film's own footage: the name of a clip in clips.json and the number of the frame in it. The look's `video` says what is made of it. */
  footage?: { clip: string; index: number } | null;
  /** A ring of bent light running out from a point of the frame. */
  ring?: Ring | null;
  /** Set by `frameAt`: the shot this frame belongs to, and how long its phosphor glows on. */
  shot?: number;
  trail?: number;
};

/**
 * How a shot is arrived at, when it is not by a cut: `pre` frames before its first frame the
 * shot before it begins to go, and `post` frames after it the new one has settled.
 *
 *   through   the camera is pulled through the picture at `at` and the new shot opens there
 *   whip      the new shot pushes the old one off, toward `dir`
 *   drag      a line crosses the frame toward `dir`, dragging the new shot over the old
 *   glitch    the frame comes apart into blocks, and each goes over to the new shot when it likes
 *   roll      the vertical hold lets go: the old shot slips off toward `dir` (down or up) and the new one follows it in
 *   scan      the new shot is written over the old one line by line from the top, as a terminal redraws its screen
 *   power     the old shot is switched off, squeezed into a line at the height `at[1]`, and the new one opens out of
 *             that line (`amount` 0: the old shot is a line already and is left as it is)
 *   static    the channel is changed: the old shot is lost to noise, and what comes out of the noise is the new one
 *   tape      an edit on a worn tape: the heads lose the track of the old shot (a band of torn lines, the picture
 *             smeared and its colours late), and find the new one, overbright, its top lines still leaning
 *
 * From `glitch` on they do not move the camera: they were made for the choir cut, where nothing is pulled through
 * anything. The choir cut uses `glitch`, `power`, `static` and `tape`. The last three, and most of the first, are
 * not things done to two pictures: they are a hard cut, and what a tube and a tape do round one. Nothing of the
 * new shot is uncovered bit by bit; it is there from one frame to the next, inside the damage (`during`).
 *
 * `quiet`: the transition has no sound of its own (for a film's sound cues).
 * `peek`: before its cut the new shot is seen as it will be this many frames in, not on its first frame (for the
 * frame of the new shot a `glitch` shows ahead of its cut, when that shot begins with nothing on the tube).
 */
export type Enter = { kind: "through" | "whip" | "drag" | "glitch" | "roll" | "scan" | "power" | "static" | "tape"; pre: number; post: number; at?: [number, number]; dir?: [number, number]; amount?: number; quiet?: boolean; peek?: number };

/** A shot: a stretch of frames with one idea. `make` gets the frame counted from the shot's first, and the frame of the film. */
export type Shot = {
  name: string;
  from: number;
  to: number;
  make: (t: number, f: number) => Spec;
  /** Stop motion: the drawing is held for this many frames. */
  step?: number;
  /** Hard stop motion: the camera is held with the drawing, and never comes back to quite the same place or exposure. */
  hard?: boolean;
  /** How hard the lens is knocked by the cut into this shot (default 0). */
  kick?: number;
  /**
   * How rough the cut into this shot is, as an edit made on a worn tape deck (see the CRT film):
   * 0 a clean cut, 1 the roughest. Default 0.8, and 0 for a shot with a transition of its own.
   */
  cut?: number;
  /**
   * Faults that strike in the middle of the shot: frames, counted from its first, on which the
   * picture breaks up for two frames (with a strength, default 1). Which fault it is (sliding
   * slices, a torn band of tape, a jump of the vertical hold, a lean, a burst of snow) is the
   * film's choice, and no two neighbours are alike.
   */
  hits?: (number | [number, number])[];
  /**
   * How much of the faults on the line reaches this shot's picture, 0..1 (default 1): the tape's
   * look, its torn band, the tear, the snow and the static of the cut or transition into the shot,
   * of the faults struck inside it, and of the cut or transition out of it. What else a fault does
   * (the picture rolling or leaning, the lens knocked) is left whole, and the flash has a share of
   * its own. For a shot filmed by a camera exposed many times over: there the line's noise, as
   * strong as the film makes it elsewhere, is a pale veil over the whole frame.
   */
  lineFaults?: number;
  /**
   * How much of a fault's flash reaches this shot, 0..1 (default 1): the jump of the exposure and
   * the glow round a transition's cut (the new recording found overbright, the deck's gain run up
   * in the noise). Under a camera exposed many times over it too lifts the whole frame.
   */
  faultFlash?: number;
  /** Afterglow on the tube, 0..1 (see the CRT film). */
  trail?: number;
  /** false: the picture does not answer the beat in this shot. */
  pulse?: boolean;
  enter?: Enter;
};

/** A shot before it is given its place: `len` frames long. */
export type Take = Omit<Shot, "from" | "to"> & { len: number };

/** Lay takes end to end from frame `from`. */
export const sequence = (from: number, takes: Take[]): Shot[] => {
  let at = from;
  return takes.map(({ len, ...take }) => {
    const shot = { ...take, from: at, to: at + len };
    at += len;
    return shot;
  });
};

/** What goes wrong for a frame. `flash` multiplies the exposure and `glow` is added to the bloom, whatever the shot has set them to. */
type Fault = { signal?: Partial<Signal>; lens?: Partial<Lens>; flash?: number; glow?: number };

/** The cut on the tube, as a tape edit: for three frames after it the deck has not locked. No two fail the same way. */
const tapeIn = (t: number, k: number, seed: number, brief: boolean): Fault | null => {
  if (t > (brief ? 1 : 2) || k <= 0) return null;
  const a = (brief ? [0.85, 0.3] : [1, 0.5, 0.2])[t] * k;
  const kind = Math.floor(hash(seed, 17) * 4);
  const side = hash(seed, 23) < 0.5 ? -1 : 1;
  const base = { tape: 1, tapeStep: 1, snow: 0.03 + 0.2 * a, jitter: 0.4 + 5 * a };
  const lens = { ca: 0.014 + 0.06 * a };
  if (kind === 0) return { signal: { ...base, roll: side * 0.3 * a * a, track: 0.8 * a }, lens };
  if (kind === 1) return { signal: { ...base, track: a, tear: 0.8 * a }, lens };
  if (kind === 2) return { signal: { ...base, glitch: a, glitchStep: 1, track: 0.3 * a }, lens };
  return { signal: { ...base, slip: side * 0.22 * a * a, tear: 0.5 * a, track: 0.5 * a }, lens };
};
/** And the frame before it: the picture already letting go. */
const tapeOut = (left: number, k: number, seed: number): Fault | null => {
  if (left > 0 || k <= 0) return null;
  return hash(seed, 31) < 0.5 ? { signal: { tape: 1, tapeStep: 1, track: 0.7 * k, tear: 0.6 * k, snow: 0.03 + 0.1 * k } } : { signal: { glitch: 0.6 * k, glitchStep: 1, snow: 0.03 + 0.08 * k } };
};
/** How hard a fault in the middle of a shot strikes on a frame: two frames, the second half as bad as the first (0: not on this frame). */
const strikeOf = (since: number, k: number) => (since < 0 || since > 1 || k <= 0 ? 0 : (since === 0 ? 1 : 0.5) * k);
/** A fault in the middle of a shot. */
const strike = (since: number, k: number, seed: number): Fault | null => {
  const a = strikeOf(since, k);
  if (a <= 0) return null;
  const kind = Math.floor(hash(seed, 53) * 5);
  const side = hash(seed, 59) < 0.5 ? -1 : 1;
  const lens = { ca: 0.014 + 0.07 * a };
  if (kind === 0) return { signal: { glitch: 0.9 * a, glitchStep: 1, snow: 0.03 + 0.1 * a }, lens };
  if (kind === 1) return { signal: { tape: 1, tapeStep: 1, track: a, tear: 0.7 * a, jitter: 0.4 + 5 * a, snow: 0.03 + 0.15 * a }, lens };
  if (kind === 2) return { signal: { roll: side * 0.14 * a, roll2: side * 0.2 * a, hook: 0.03 * a, jitter: 0.4 + 3 * a }, lens };
  if (kind === 3) return { signal: { slip: side * 0.1 * a, tear: 0.5 * a, glitch: 0.4 * a, glitchStep: 1 }, lens };
  return { signal: { static: 0.55 * a, snow: 0.03 + 0.3 * a, jitter: 0.4 + 4 * a }, lens };
};

/**
 * A shot on a scan processor whose frame comes off a tape at the source: a scan display is driven
 * X, Y and Z, with no video line between the processor and its tube, so a fault struck in the middle
 * of the shot is not the signal's (which would tear the picture into blocks and part its colours)
 * but the tape's: the frame is played with the tape's faults raised as hard as the strike (the look's
 * `dub.strike`), and nothing of the strike is drawn by the film's signal or lens. The cuts into the
 * shot and out of it (tapeIn, tapeOut) and the transitions are left as they are: a picture that
 * rolls at a tape edit is right.
 */
const onTape = (spec: Spec) => spec.look.video?.kind === "scan" && spec.look.dub?.at === "source" && spec.look.dub.gens > 0;
const struck = (spec: Spec, a: number): Spec => (a > 0 ? { ...spec, look: { ...spec.look, dub: { ...spec.look.dub!, struck: Math.max(spec.look.dub!.struck ?? 0, a) } } } : spec);

/**
 * A fault as a shot takes it: what it puts on the line (the tape's look, its tracking, the tear,
 * the snow, the static) at the shot's `lineFaults` of its strength, its flash (the exposure's jump
 * and the glow) at its `faultFlash`. A shot that sets neither takes the fault as it is.
 */
const LINE_NOISE = ["tape", "track", "tear", "snow", "static"] as const;
const takenBy = (shot: Shot, f: Fault | null): Fault | null => {
  const k = shot.lineFaults ?? 1, kf = shot.faultFlash ?? 1;
  if (!f || (k === 1 && kf === 1)) return f;
  const signal = f.signal && { ...f.signal };
  if (signal) for (const key of LINE_NOISE) if (signal[key] !== undefined) signal[key] = signal[key]! * k;
  return { ...f, signal, flash: f.flash === undefined ? undefined : 1 + (f.flash - 1) * kf, glow: f.glow === undefined ? undefined : f.glow * kf };
};

const fault = (spec: Spec, f: Fault | null): Spec => {
  if (!f) return spec;
  const lens = { ...spec.look.lens, ...f.lens };
  if (f.flash !== undefined) lens.exposure = (lens.exposure ?? LENS.exposure) * f.flash;
  if (f.glow !== undefined) lens.bloom = (lens.bloom ?? LENS.bloom) + f.glow;
  return { ...spec, look: { ...spec.look, signal: { ...spec.look.signal, ...f.signal }, lens } };
};

const cutOf = (shot: Shot) => shot.cut ?? (shot.enter ? 0 : 0.8);

/** Shot `i` at a frame of the film (held on its first or last frame outside its own stretch). */
const single = (shots: Shot[], i: number, frame: number): Spec => {
  const shot = shots[i];
  const f = Math.min(shot.to - 1, Math.max(shot.from, frame));
  const t = f - shot.from;
  let spec = shot.make(t, f);
  if (shot.step && shot.step > 1) {
    const n = Math.floor(t / shot.step);
    const th = n * shot.step;
    const then = shot.make(th, shot.from + th);
    if (shot.hard) {
      const j = (k: number) => hash(shot.from, n, k) - 0.5;
      const cam = then.look.cam, room = then.look.room;
      spec = {
        ...then,
        look: {
          ...then.look,
          cam: { ...cam, at: [cam.at[0] + j(1) * 0.012 * cam.span, cam.at[1] + j(2) * 0.012 * cam.span], roll: (cam.roll ?? 0) + j(3) * 1.1 },
          // in a place it is the camera over the photograph that is never put back quite where it was
          room: room ? { ...room, at: [room.at[0] + j(1) * 0.008 * room.span, room.at[1] + j(2) * 0.012 * room.span], roll: (room.roll ?? 0) + j(3) * 0.9 } : room,
          lens: { ...then.look.lens, exposure: (then.look.lens?.exposure ?? LENS.exposure) * (1 + j(4) * 0.16) },
        },
      };
    } else spec = { ...spec, draw: then.draw, plate: then.plate };
  }
  // the picture answers the music: a little more light on every beat, a little more again on the first of a bar
  const beat = f % BEAT;
  const lift = shot.pulse === false ? 0 : 0.04 * Math.exp(-beat / 3) * (f % BAR < BEAT ? 1.5 : 1);
  const exposure = (spec.look.lens?.exposure ?? LENS.exposure) * (1 + lift);
  spec = { ...spec, look: { ...spec.look, lens: { ...spec.look.lens, exposure } } };
  // the cut, and the faults that strike in the middle of the shot
  spec = fault(spec, takenBy(shot, tapeIn(t, i === 0 ? 0 : cutOf(shot), shot.from, shot.to - shot.from <= 12)));
  const next = shots[i + 1];
  if (next && !next.enter) spec = fault(spec, takenBy(shot, tapeOut(shot.to - 1 - f, cutOf(next), next.from)));
  for (const h of shot.hits ?? []) {
    const at = typeof h === "number" ? h : h[0], k = typeof h === "number" ? 1 : h[1];
    spec = onTape(spec) ? struck(spec, strikeOf(t - at, k)) : fault(spec, takenBy(shot, strike(t - at, k, shot.from + at)));
  }
  const kk = shot.kick ?? 0;
  if (kk > 0 && t < 5) spec = { ...spec, look: { ...spec.look, lens: { ...spec.look.lens, ...kick(t, kk) } } };
  return { ...spec, shot: i, trail: shot.trail ?? 0 };
};

/** What a frame of the film is made of: one shot, or two and what the lens does between them. */
export type Frame = {
  a: Spec;
  /** The shot that is arriving, on the frames where a transition shows it. */
  b: Spec | null;
  warp: Warp | null;
  /** 0..1 how far the lens and the print have gone over from `a`'s to `b`'s. */
  mix: number;
};

const smooth = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return x * x * (3 - 2 * x);
};

/** The kinds that are a hard cut inside damage: the picture is one shot or the other, never part of each. */
const HARD = new Set<Enter["kind"]>(["static", "tape"]);

const between = (e: Enter, k: number): Warp & { mix: number } => {
  const n = e.pre + e.post;
  const p = (k + 1) / (n + 1);
  const cut = (e.pre + 0.5) / (n + 1);
  const after = Math.max(0, (p - cut) / (1 - cut));
  // one exposure of a film camera is half a frame; these smears are drawn longer than that, as a title designer draws them
  const shutter = (e.kind === "through" ? 1.5 : 1.3) / (n + 1);
  const base = { kind: e.kind, p, cut, at: e.at ?? [0.5, 0.5] as [number, number], dir: e.dir ?? [1, 0] as [number, number], amount: e.amount ?? 1, shutter };
  if (e.kind === "glitch" && e.pre >= 3 && e.post >= 3) {
    // a digital fault does not go from one picture to the other once: two frames before the cut the next shot is
    // there for a frame, and the frame after the cut the last one is back. `flip` is where the frame's blocks stand
    // between the two pictures (0 all the old, 1 all the new); the lens goes with what is seen
    const flip = k === e.pre - 2 ? 0.9 : k === e.pre + 1 ? 0.12 : k < e.pre ? 0.36 * (k + 1) / e.pre : 1 - 0.36 * (n - k) / (e.post + 1);
    return { ...base, flip, mix: flip > 0.5 ? 1 : 0 };
  }
  if (HARD.has(e.kind)) return { ...base, flip: p > cut ? 1 : 0, mix: p > cut ? 1 : 0 };
  // the lens and the print go over with the picture: evenly under a drag, round the cut in everything else
  const mix = e.kind === "through" ? smooth(after * 1.6) : e.kind === "drag" ? smooth(p) : smooth((p - cut) * 6 + 0.5);
  return { ...base, mix };
};

/**
 * What a transition of the choir cut does to its two shots while it lasts, on top of what the
 * lens does. It is where most of such a transition is: the shot that is leaving breaks up, late
 * and fast; on the cut both are at their worst; the one arriving is hit hardest on its first frame
 * and clears over the rest. `k` is that damage, 0..1.
 *
 *   glitch   slices slide, blocks jump, colours part, on every frame differently; the exposure
 *            jumps about; the lens's colours are furthest apart on the cut
 *   static   the picture is lost to the noise of an empty channel and comes back out of it
 *   tape     the heads lose the track: the band of torn lines grows to a seventh of the picture,
 *            bands of lines are pulled sideways, the line smears and its colours land late, snow.
 *            The new recording is found overbright (the deck's gain has run up in the noise) with
 *            its top lines leaning, and a breath of snow on its first frames
 *   roll     the standard cut's kinds are not touched here; `roll` is the choir cut's first, no longer used
 */
const during = (e: Enter, p: number, cut: number, leaving: boolean, seed: number): Fault | null => {
  if (e.kind !== "glitch" && e.kind !== "roll" && e.kind !== "static" && e.kind !== "tape") return null;
  const k = leaving ? Math.min(1, p / Math.max(cut, 0.001)) : Math.min(1, Math.max(0, 1 - (p - cut) / Math.max(1 - cut, 0.001)));
  if (k <= 0) return null;
  const a = e.amount ?? 1;
  // the frame of the film, so that no two frames of a fault are lit alike
  const fr = Math.round(p * 1000);
  if (e.kind === "glitch") {
    const hit = leaving ? k * k : Math.pow(k, 1.4);
    return {
      signal: { glitch: Math.min(1, 0.95 * hit * a + 0.1 * k), glitchStep: 1, snow: 0.03 + 0.12 * hit, jitter: 0.4 + 3 * hit, chroma: 0.9 + 9 * hit },
      lens: { ca: 0.014 + 0.085 * hit * a },
      flash: 1 + (0.55 * hit * (hash(seed, fr, 83) - 0.35) + (leaving ? 0 : 0.5 * Math.pow(k, 4))) * a,
      glow: 0.3 * hit,
    };
  }
  if (e.kind === "static") {
    return {
      signal: { static: Math.pow(k, 1.6), snow: 0.03 + 0.2 * k, jitter: 0.4 + 3 * k },
      lens: { ca: 0.014 + 0.04 * k },
      flash: 1 + (leaving ? 0.15 * k : 0.45 * Math.pow(k, 3)) * a,
      glow: leaving ? 0.1 * k : 0.25 * k * k,
    };
  }
  if (e.kind === "tape") {
    const side = hash(seed, 71) < 0.5 ? -1 : 1;
    if (leaving) {
      const hit = k * k;
      return {
        signal: { tape: Math.min(1, 2.4 * k), tapeStep: 1, track: Math.min(1, 0.2 + 0.9 * hit), tear: 0.85 * hit * a, jitter: 0.4 + 7 * hit, snow: 0.03 + 0.26 * hit, soft: 1.1 + 2.6 * hit, chroma: 0.9 + 11 * hit, static: 0.3 * Math.pow(k, 6) },
        lens: { ca: 0.014 + 0.05 * hit },
        flash: 1 - 0.22 * hit * hash(seed, fr, 89),
      };
    }
    const hit = Math.pow(k, 1.5);
    return {
      signal: { tape: Math.min(1, 2.4 * k), tapeStep: 1, track: Math.min(1, 1.1 * hit), tear: 0.7 * k * hit * a, hook: 0.1 * side * hit, jitter: 0.4 + 6 * hit, snow: 0.03 + 0.22 * hit, soft: 1.1 + 3 * hit * k, chroma: 0.9 + 12 * hit, static: 0.4 * Math.pow(k, 5) },
      lens: { ca: 0.014 + 0.07 * hit },
      flash: 1 + 0.6 * Math.pow(k, 3) * a,
      glow: 0.3 * k * k,
    };
  }
  return { signal: { jitter: 0.4 + 4 * k, hook: 0.05 * k * (hash(seed, 71) < 0.5 ? -1 : 1), snow: 0.03 + 0.06 * k } };
};

export const frameAt = (shots: Shot[], frame: number): Frame => {
  let i = shots.findIndex((s) => frame >= s.from && frame < s.to);
  if (i < 0) i = shots.length - 1;
  const shot = shots[i];
  const next = shots[i + 1];
  // arriving: the shot before is held on its last frame while this one takes over
  if (shot.enter && i > 0 && frame < shot.from + shot.enter.post) {
    const { mix, ...warp } = between(shot.enter, frame - (shot.from - shot.enter.pre));
    return { a: fault(single(shots, i - 1, shots[i - 1].to - 1), takenBy(shots[i - 1], during(shot.enter, warp.p, warp.cut, true, shot.from))), b: fault(single(shots, i, frame), takenBy(shot, during(shot.enter, warp.p, warp.cut, false, shot.from))), warp, mix };
  }
  // leaving: the next shot waits on its first frame; through the picture it cannot be seen yet
  if (next?.enter && frame >= next.from - next.enter.pre) {
    const { mix, ...warp } = between(next.enter, frame - (next.from - next.enter.pre));
    return { a: fault(single(shots, i, frame), takenBy(shot, during(next.enter, warp.p, warp.cut, true, next.from))), b: next.enter.kind === "through" ? null : fault(single(shots, i + 1, next.from + Math.min(next.enter.peek ?? 0, next.to - next.from - 1)), takenBy(next, during(next.enter, warp.p, warp.cut, false, next.from))), warp, mix };
  }
  const a = single(shots, i, frame);
  return { a, b: null, warp: a.ring ? { kind: "none", p: 0, cut: 0.5, at: [0.5, 0.5], dir: [1, 0], amount: 0, shutter: 0, ring: a.ring } : null, mix: 0 };
};

/** The single shot a frame belongs to, for the views that show the vector layer alone. */
export const specAt = (shots: Shot[], frame: number): Spec => {
  const f = frameAt(shots, frame);
  return f.b && f.mix >= 0.5 ? f.b : f.a;
};

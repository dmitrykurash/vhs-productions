import { E, prog, tween, type Ease } from "../lib/ease";
import { hash } from "../lib/rand";
import { SH, SW } from "./config";
import type { Cam, FrameLook, Lens, Plate, Signal, Tube } from "./gl/look";
import { AMBER, GREEN, TUBE } from "./gl/look";
import { toPicture, type Fit } from "./draw";

export { E, prog, tween, hash };
export type { Ease };

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A build replayed at another speed. Every mark has a clock of its own on which its growth is
 * written; a scene gives pairs of [frame of the film, time on that clock] and the clock is read
 * off the line through them.
 */
export const remap = (keys: [number, number][]) => (f: number) => {
  if (f <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (f <= keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], (f - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
  return keys[keys.length - 1][1];
};

/** A point of a sheet as a point of the picture, for aiming the camera. */
export const aim = (fit: Fit, x: number, y: number): [number, number] => toPicture(fit, x, y, SW, SH);

/** Width in signal px of something that takes `part` of the frame's width when the frame shows `span` picture widths. */
export const sized = (part: number, span: number) => part * span * SW;

/** Blend two camera positions. */
export const camMix = (a: Cam, b: Cam, t: number): Cam => ({
  at: [lerp(a.at[0], b.at[0], t), lerp(a.at[1], b.at[1], t)],
  span: Math.exp(lerp(Math.log(a.span), Math.log(b.span), t)),
  yaw: lerp(a.yaw ?? 0, b.yaw ?? 0, t),
  pitch: lerp(a.pitch ?? 0, b.pitch ?? 0, t),
  roll: lerp(a.roll ?? 0, b.roll ?? 0, t),
  fov: lerp(a.fov ?? 16, b.fov ?? 16, t),
  aperture: lerp(a.aperture ?? 0, b.aperture ?? 0, t),
  defocus: lerp(a.defocus ?? 0, b.defocus ?? 0, t),
  focus: a.focus || b.focus ? [lerp((a.focus ?? a.at)[0], (b.focus ?? b.at)[0], t), lerp((a.focus ?? a.at)[1], (b.focus ?? b.at)[1], t)] : undefined,
});

/** A camera on a slider: one even move from the first frame of a shot to its last, never a stop. */
export const slide = (a: Cam, b: Cam, t: number, frames: number): Cam => camMix(a, b, clamp01(t / Math.max(1, frames - 1)));

/** A camera on a tripod still lives a little: a slow drift far below what a hand does. */
export const breathe = (cam: Cam, f: number, amount = 1): Cam => ({
  ...cam,
  at: [cam.at[0] + Math.sin(f * 0.05) * 0.0006 * cam.span * amount, cam.at[1] + Math.cos(f * 0.037) * 0.0005 * cam.span * amount],
  roll: (cam.roll ?? 0) + Math.sin(f * 0.031) * 0.06 * amount,
});

/** A one-phosphor monitor: no mask, the trace a little soft. */
export const MONO: Partial<Tube> = { mask: "mono", phosphor: GREEN, lines: 400, scan: 0.75, beam: [0.26, 0.42], halo: 0.09, glare: 0.4 };

/** The same monitor with an amber tube. */
export const AMBERTUBE: Partial<Tube> = { ...MONO, phosphor: AMBER };

/**
 * The tube as a short exposure sees it. A picture tube never shows a whole picture: a beam writes
 * it line by line and each line has all but died before the next field. A camera with a fast
 * shutter catches that: a band of light where the beam has just been, the rest afterglow. The
 * band comes down the glass `speed` pictures a frame, starting `from` of the way down; `fall` is
 * how fast the lines die (a one-phosphor monitor holds its light longer: give it less).
 */
export const SHUTTER = (t: number, from = 0.2, speed = 0.11, fall = 8, amount = 1): Partial<Tube> => {
  const at = from + t * speed;
  return { shutter: amount, shutterAt: at - Math.floor(at), shutterFall: fall };
};

/** The lens of a wide shot: it bends the picture and parts its colours toward the corners, and darkens them. */
export const WIDE_LENS: Partial<Lens> = { bloom: 0.58, distort: 0.14, ca: 0.019, vignette: 1.1 };

/** Pulling focus: the sharp point goes from `a` to `b` between frames `t0` and `t1` of a shot, eased at both ends. */
export const rack = (a: [number, number], b: [number, number], t: number, t0: number, t1: number): [number, number] => {
  const k = E.inOutCubic(clamp01((t - t0) / (t1 - t0)));
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
};

// ---- treatments of the line for the quick cuts
/** A worn tape, and a tape that has all but lost its track. */
export const TAPE: Partial<Signal> = { tape: 0.9, track: 0.35, tapeStep: 2 };
export const BAD_TAPE: Partial<Signal> = { tape: 1, track: 0.85, tapeStep: 1 };
/** The picture cut to two levels a colour and a pattern of dots. */
export const DITHER: Partial<Signal> = { dither: 5, ditherLevels: 2 };
/** The picture as one colour and dots. */
export const ONEBIT = (tint: [number, number, number] = [1, 1, 1], size = 5): Partial<Signal> => ({ dither: size, ditherLevels: 2, ditherTint: tint });
/** A digital fault, redrawn every other frame. */
export const GLITCH = (k = 0.5): Partial<Signal> => ({ glitch: k, glitchStep: 2 });
export const ORANGE: [number, number, number] = [1, 0.42, 0.16];
/** A cool white for footage shown plain on the tube: a little blue, as a monitor's white is. */
export const COOL: [number, number, number] = [0.78, 0.84, 1];

/**
 * A coarse picture on the same tube: half as many scan lines, cut deep, so the picture is made
 * of horizontal lines from afar and the cells are gathered into bands from close by.
 */
export const LINES: Partial<Tube> = { lines: 220, scan: 1, scanNear: 0.85, beam: [0.2, 0.29] };

/**
 * The tube when the whole set is in the frame. From across a room a fine tube would show no
 * structure at all and the picture would look pasted on the glass, so here it is a coarser one:
 * scan lines three or four pixels apart, a faintly lit raster with the bar of the camera's
 * shutter rolling through it, and more light scattered in the glass.
 */
export const ONSET: Partial<Tube> = { set: 1, lines: 170, triads: 260, scan: 1, beam: [0.24, 0.36], black: [0.009, 0.011, 0.021], hum: 0.32, halo: 0.09 };
/** And the line feeding it: colour that lands late, lines that do not sit still. */
export const ONSET_LINE: Partial<Signal> = { chroma: 2.4, jitter: 1.5, wobble: 1.3, snow: 0.05, soft: 1.6 };

/** How many pixels of a 1920 frame one triad takes at the point the camera looks at. */
export const cellPx = (cam: Cam, tube: Partial<Tube>) => 1920 / cam.span / (tube.triads ?? TUBE.triads);

/** Bloom sized to the cells in view: from close by a tight glow round each one, from far a soft veil. */
export const glowFor = (cam: Cam, tube: Partial<Tube>, amount = 0.5): Partial<Lens> => {
  const px = cellPx(cam, tube);
  const close = clamp01((px - 5) / 5);
  return { bloom: amount, bloomRadius: Math.max(7, Math.min(30, px * 0.3 + 6)), bloomSpread: lerp(1.5, 1.15, close), ca: lerp(0.016, 0.004, close) };
};

/**
 * The same white is a sheet of light from far away and a field of separate lamps from close by,
 * and a lamp is several times brighter than the sheet it averages to. A camera that goes close
 * is stopped down for the lamps, so that they stay red, green and blue instead of burning white.
 */
const cellGain = (cam: Cam, tube: Partial<Tube>) => {
  if (tube.mask === "mono") return 1;
  const k = clamp01((cellPx(cam, tube) - 8.5) / 7);
  return 1 - 0.8 * k * k * (3 - 2 * k);
};

/** Faults and lens settings that a transition adds to a frame. */
export type Fx = { signal?: Partial<Signal>; lens?: Partial<Lens>; cam?: Partial<Cam>; tube?: Partial<Tube> };
type Extra = { signal?: Partial<Signal>; plate?: Plate; lens?: Partial<Lens> };

/** A frame's look: the camera, the tube, and whatever the scene and its transitions add. */
export const look = (cam: Cam, tube: Partial<Tube>, extra: Extra = {}, ...fx: Fx[]): FrameLook => {
  let c = cam, tb = tube, signal = extra.signal ?? {}, lens = extra.lens ?? {};
  for (const x of fx) {
    if (x.cam) c = { ...c, ...x.cam };
    if (x.tube) tb = { ...tb, ...x.tube };
    if (x.signal) signal = { ...signal, ...x.signal };
    if (x.lens) lens = { ...lens, ...x.lens };
  }
  return { cam: c, tube: { ...tb, gain: (tb.gain ?? 1) * cellGain(c, tb) }, signal, plate: extra.plate, lens: { ...glowFor(c, tb), ...lens } };
};

/** Stop motion: hold a number for `step` frames. */
export const held = (t: number, step = 2) => Math.floor(t / step) * step;

// --------------------------------------------------------------------------------- transitions
// Each comes in two halves: the last frames of one shot and the first frames of the next.
// `left` counts down to the cut (0 = the last frame before it), `t` counts up from it.

const part = (v: number, n: number) => clamp01(1 - v / n);

/** A plain cut on a line that has not settled: a few torn, snowy frames. */
export const cutIn = (t: number, strength = 1): Fx => {
  const k = t < 3 ? [1, 0.55, 0.2][Math.max(0, Math.floor(t))] * strength : 0;
  return k > 0 ? { signal: { tear: 0.5 * k, jitter: 0.4 + 6 * k, snow: 0.03 + 0.12 * k } } : {};
};
export const cutOut = (left: number, strength = 1): Fx => {
  const k = left <= 2 ? [0.9, 0.5, 0.2][Math.max(0, Math.floor(left))] * strength : 0;
  return k > 0 ? { signal: { tear: 0.7 * k, jitter: 0.4 + 8 * k, snow: 0.03 + 0.15 * k } } : {};
};

/** The lens after a knock: for a few frames its colours have not come together. */
export const kick = (t: number, strength = 1): Partial<Lens> => {
  const k = t < 5 ? [1, 0.6, 0.35, 0.18, 0.08][Math.max(0, Math.floor(t))] * strength : 0;
  return k > 0 ? { ca: 0.014 + 0.08 * k, distort: 0.05 + 0.08 * k } : {};
};

/** Channel change: vertical hold lets go, the picture runs up and off; the next one runs in from below and catches. */
export const rollOut = (left: number, n = 7): Fx => {
  const k = part(left + 1, n + 1);
  return k > 0 ? { signal: { roll: 0.5 * k * k, jitter: 0.4 + 4 * k, snow: 0.03 + 0.3 * k * k } } : {};
};
export const rollIn = (t: number, n = 10): Fx => {
  const k = part(t, n);
  return k > 0 ? { signal: { roll: -0.5 * k * k * k, jitter: 0.4 + 5 * k * k, snow: 0.03 + 0.3 * k * k * k }, lens: { ca: 0.014 + 0.05 * k * k } } : {};
};

/** A new picture arrives with a thump of the coil: it swims, its colours are wrong, and it settles. */
export const thump = (t: number, n = 12): Fx => {
  const k = part(t, n);
  return k > 0 ? { signal: { degauss: 0.45 * k * k, jitter: 0.4 + 2 * k * k, snow: 0.03 + 0.1 * k * k }, lens: { ca: 0.014 + 0.05 * k * k } } : {};
};

/** The camera goes into the glass until a handful of cells fill the frame, and comes out of other cells. */
export const plungeOut = (cam: Cam, to: [number, number], left: number, n = 9): Cam => {
  const k = E.inExpo(part(left + 1, n + 1));
  return k > 0 ? { ...camMix(cam, { ...cam, at: to, span: 0.028, yaw: 0, pitch: 0, aperture: 0 }, k) } : cam;
};
export const plungeIn = (cam: Cam, from: [number, number], t: number, n = 12): Cam => {
  const k = 1 - E.outExpo(clamp01(t / n));
  return k > 0.0005 ? { ...camMix(cam, { ...cam, at: from, span: 0.028, yaw: 0, pitch: 0, aperture: 0 }, k) } : cam;
};

/** Horizontal hold lets go on a tape that has lost its track: the picture leans over and wraps. */
export const slipOut = (left: number, n = 8): Fx => {
  const k = part(left + 1, n + 1);
  return k > 0 ? { signal: { slip: 0.55 * k * k, tear: 0.35 * k, jitter: 0.4 + 5 * k, snow: 0.03 + 0.1 * k, tape: 1, track: 0.9 * k }, lens: { ca: 0.014 + 0.04 * k } } : {};
};
export const slipIn = (t: number, n = 9): Fx => {
  const k = part(t, n);
  return k > 0 ? { signal: { slip: -0.45 * k * k * k, tear: 0.3 * k * k, jitter: 0.4 + 5 * k * k, snow: 0.03 + 0.12 * k * k }, lens: { ca: 0.014 + 0.05 * k * k } } : {};
};

/**
 * Switch-on, as a set does it, and nothing shakes: for a moment the tube is dark, then a spot runs
 * out into a line across the glass, the line opens into the raster a little too far and comes
 * back, and the bare grey raster stutters down to black.
 */
export const powerOn = (t: number): Fx => {
  if (t >= 24) return {};
  // not on yet: not even the faint light of a raster
  if (t < 1) return { signal: { open: [0.0015, 0.0015], raster: 0, snow: 0 }, tube: { black: [0, 0, 0], gain: 0, hum: 0 } };
  const across = lerp(0.015, 1, prog(t, 1, 4, E.outExpo));
  const down = t < 4 ? 0.0035 : lerp(0.0035, 1, prog(t, 4, 12, E.outBackSoft));
  const flare = 1 - prog(t, 3, 10, E.outQuart);
  const stutter = t < 9 ? 1 : [1, 0.5, 0.85, 0.35, 0.7, 0.25, 0.45, 0.14, 0.25, 0.08, 0.14, 0.04, 0.06, 0.02, 0][Math.min(14, Math.floor(t - 9))];
  return {
    signal: { open: [across, down], raster: lerp(0.95, 0.27, prog(t, 4, 9, E.linear)) * stutter, snow: 0.03 + 0.14 * (1 - prog(t, 8, 24, E.linear)) },
    tube: { gain: 1 + 1.8 * flare },
    lens: { bloom: 0.55 + 0.45 * flare },
  };
};

/**
 * A lamp coming on: 0 before frame `t0`, then a stutter of dark and dim frames that is lit more
 * often and more brightly as it goes, then 1. Each `seed` stutters in its own way.
 */
export const flicker = (f: number, t0: number, seed = 1, len = 11) => {
  const t = Math.floor(f - t0);
  if (t < 0) return 0;
  if (t >= len) return 1;
  if (t === 0) return 0.85;
  const p = t / len;
  if (hash(seed, t, 3) > 0.3 + 0.75 * p) return 0;
  return Math.min(1, 0.3 + 0.75 * Math.max(p, hash(seed, t, 9)));
};

/** A lamp that is on and falters once: 1, except for a few frames from `at`. */
export const falter = (f: number, at: number) => {
  const t = Math.floor(f - at);
  return t < 0 || t > 4 ? 1 : [0.25, 0.9, 0, 0.55, 1][t];
};

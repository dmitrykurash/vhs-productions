import { inFit, type Ctx, type Fit } from "../crt/draw";
import { AMBERTUBE, LINES, MONO, look, type Fx } from "../crt/presets";
import { H, MX, MY, SH, SW, W } from "./config";
import type { Env } from "./film";
import type { Cam, Foil, Lens, Look, Part, Plate, Room, Signal, Tube } from "./gl/look";
import { PLACES, boundsOf, screenOf, type PlaceName } from "./places";

export { E, prog, tween } from "../lib/ease";
export { hash } from "../lib/rand";
export { BAD_TAPE, DITHER, GLITCH, ONEBIT, ORANGE, SHUTTER, TAPE, WIDE_LENS, aim, breathe, camMix, clamp01, flicker, held, lerp, rack, remap, slide } from "../crt/presets";

export type Draw = (c: Ctx, env: Env) => void;

// ---------------------------------------------------------------------------------- the tubes
// Every shot of the film is on a picture tube, and the film has seven kinds of them. A tube is
// either filmed itself, from as near as the camera likes, or it is one of the screens of a place.

export const KIND = {
  /** The CRT film's tube: a fine slot mask, every cell a lamp from close by. */
  cells: {} as Partial<Tube>,
  /** An aperture grille: unbroken stripes of red, green and blue from top to bottom. */
  grille: { mask: "grille", triads: 430, lines: 440, scan: 0.9 } as Partial<Tube>,
  /** A small portable set: few, fat cells and few lines, so the picture is coarse from across the room. */
  coarse: { triads: 230, lines: 250, scan: 1, beam: [0.24, 0.36] } as Partial<Tube>,
  /** The fine tube showing a coarse picture: half as many scan lines, cut deep. */
  lines: LINES,
  /** One-phosphor monitors: green, amber, and the blue-white of a terminal. */
  green: { ...MONO, lines: 340 } as Partial<Tube>,
  amber: { ...AMBERTUBE, lines: 340 } as Partial<Tube>,
  white: { ...MONO, phosphor: [0.78, 0.9, 1.0], lines: 360 } as Partial<Tube>,
};
export type Kind = keyof typeof KIND;
const ONE = new Set<Kind>(["green", "amber", "white"]);

type More = { tube?: Partial<Tube>; signal?: Partial<Signal>; plate?: Plate; lens?: Partial<Lens>; foil?: Partial<Foil> | null; tile?: [number, number] };

/** A frame's look on one of the tubes. */
export const crt = (kind: Kind, cam: Cam, more: More = {}, ...fx: Fx[]): Look => {
  const one = ONE.has(kind);
  const signal = { ...(one ? { soft: 0.85 } : {}), ...more.signal };
  const lens = { ...(one ? { bloom: 0.75, bloomRadius: 16 } : { bloom: 0.6 }), ...more.lens };
  // foil is a bright thing: the tube is driven harder under it than under a picture that is mostly dark
  return { ...look(cam, { ...KIND[kind], ...(more.foil ? { gain: 1.4 } : {}), ...more.tube }, { signal, plate: more.plate, lens }, ...fx), foil: more.foil, tile: more.tile };
};

// ---------------------------------------------------------------------------------- the places
// A place is a photograph of something with screens in it (places.ts); the tube is shown in its
// screens. The camera of such a shot moves over the photograph.

/** The camera over a place: the point of the photograph it looks at, how much of its width it takes in, its roll in degrees. */
export type View = { at: [number, number]; span: number; roll?: number };
/** What the screens of a place do in a frame: what part of the picture each shows, how brightly each is lit. */
export type Screens = Pick<Room, "parts" | "lit" | "gain" | "glass" | "spill">;

/**
 * A frame's look in a place: the tube of `kind` in the screens of `place`, seen by `view`. A
 * place is darker than a tube filling the frame, and its screens are small lamps in it: the lens
 * spreads their light further. The tubes of the places have few lines, so that a screen which is
 * a third of the frame is still visibly made of them.
 */
export const inPlace = (kind: Kind, place: PlaceName, view: View, screens: Screens = {}, more: More & { defocus?: number } = {}, ...fx: Fx[]): Look => {
  const base = crt(kind, { at: [0.5, 0.5], span: 1, defocus: more.defocus }, { ...more, tube: { lines: 320, ...more.tube }, lens: { bloom: 0.9, bloomRadius: 22, distort: 0.07, ca: 0.016, vignette: 1.15, grain: 0.06, ...more.lens } }, ...fx);
  return { ...base, room: { place, ...view, ...screens } };
};
/** A view of one screen of a place: the screen takes `share` of the frame's width. */
export const onScreen = (place: PlaceName, i = 0, share = 0.6, roll = 0, shift: [number, number] = [0, 0]): View => {
  const s = screenOf(place, i);
  return { at: [s[0] + shift[0], s[1] + shift[1]], span: (2 * s[2]) / share, roll };
};
/** A view of all the screens of a place: together they take `share` of the frame's width (or as much of its height, if that is less). */
export const onScreens = (place: PlaceName, share = 0.8, roll = 0): View => {
  const b = boundsOf(place), p = PLACES[place];
  const wide = (2 * b[2]) / share, high = (2 * b[3] * (p.h / p.w)) / (share * (H / W));
  return { at: [b[0], b[1]], span: Math.max(wide, high), roll };
};
/** The widest view a place allows with the camera looking at `at`: the frame stays inside the photograph. */
export const widest = (place: PlaceName, at: [number, number] = [0.5, 0.5], roll = 0): View => {
  const p = PLACES[place];
  const k = (H / W) / (p.h / p.w);
  return { at, span: 0.985 * Math.min(2 * Math.min(at[0], 1 - at[0]), (2 * Math.min(at[1], 1 - at[1])) / k) - Math.abs(roll) * 0.02, roll };
};
/** Go from one view to another over `len` frames (t may be eased by the caller). */
export const glide = (a: View, b: View, t: number, len: number): View => {
  const k = Math.min(1, Math.max(0, t / Math.max(1, len - 1)));
  // the span is gone through evenly in its ratio, so that a push-in does not slow as it nears
  return { at: [a.at[0] + (b.at[0] - a.at[0]) * k, a.at[1] + (b.at[1] - a.at[1]) * k], span: a.span * Math.pow(b.span / a.span, k), roll: (a.roll ?? 0) + ((b.roll ?? 0) - (a.roll ?? 0)) * k };
};
/** The picture cut into `cols` by `rows` parts, one for each screen of a wall, row by row. */
export const partsOf = (cols: number, rows: number): Part[] => Array.from({ length: cols * rows }, (_, i) => [(i % cols) / cols, Math.floor(i / cols) / rows, 1 / cols, 1 / rows] as Part);
/** The middle of part `i` of such a cut, in picture units, and the size of a part. */
export const cellOf = (cols: number, rows: number, i: number) => ({ x: ((i % cols) + 0.5) * (SW / cols), y: (Math.floor(i / cols) + 0.5) * (SH / rows), w: SW / cols, h: SH / rows });

/** A camera square on to the glass. */
export const flat = (span: number, at: [number, number] = [0.5, 0.5], roll = 0): Cam => ({ at, span, roll });
/** A camera to one side of it, close, with little in focus. */
export const side = (span: number, yaw: number, at: [number, number] = [0.5, 0.5], aperture = 120, pitch = -yaw / 5): Cam => ({ at, span, yaw, pitch, aperture });

// ------------------------------------------------------------------------- how a picture arrives
// Besides the tape edit every cut has (see film.ts), a shot can arrive in one of these ways.

/** A channel being found: one frame of nothing but noise, then the picture washed out and rolling into place. */
export const tuneIn = (t: number): Fx => {
  if (t === 0) return { signal: { static: 1, snow: 0.3 }, lens: { ca: 0.04 } };
  if (t > 4) return {};
  const k = 1 - t / 5;
  return { signal: { roll: -0.3 * k * k, roll2: -0.4 * k * k, hook: 0.06 * k, snow: 0.03 + 0.12 * k, jitter: 0.4 + 4 * k }, tube: { gain: 1 + 0.5 * k }, lens: { ca: 0.014 + 0.04 * k } };
};
/** A digital fault clearing: the picture arrives in sliding slices and jumping blocks and comes together. */
export const glitchIn = (t: number, n = 5): Fx => (t < n ? { signal: { glitch: 1 - t / n, glitchStep: 1, snow: 0.03 + 0.08 * (1 - t / n) }, lens: { ca: 0.014 + 0.05 * (1 - t / n) } } : {});
/** A tape finding its track: the torn band climbs out of the picture and the colour settles. */
export const trackIn = (t: number, n = 8): Fx => (t < n ? { signal: { tape: 1, tapeStep: 1, track: 1 - t / n, tear: 0.5 * (1 - t / n), snow: 0.03 + 0.1 * (1 - t / n) } } : {});
/** A worn tape, steady: the look of a lockup that has been copied a few times. */
export const VHS: Partial<Signal> = { tape: 0.85, track: 0.28, tapeStep: 2 };

// ------------------------------------------------------------------------------------ placing
/** Put a mark whose own middle is `at` (units of its sheet) at (cx, cy) of the picture, `s` picture px to a unit. */
export const place = (at: { x: number; y: number }, s: number, cx = MX, cy = MY): Fit => ({ s, x: cx - at.x * s, y: cy - at.y * s });
/** What a mark is told when it is drawn. */
export type Told = { f: number; s: number; res: number; px: number };
/** Draw in the units of a mark's own sheet. */
export const put = (fit: Fit, f: number, fn: (c: Ctx, o: Told) => void): Draw => (c, env) => inFit(c, fit, () => fn(c, { f, s: fit.s, res: env.res, px: 1 / fit.s }));
export const both = (...draws: Draw[]): Draw => (c, env) => draws.forEach((d) => d(c, env));
/** Fill the whole tube with a colour: a field for dark marks to stand on. */
export const flood = (color: string): Draw => (c) => {
  c.fillStyle = color;
  c.fillRect(-400, -400, 2400, 2000);
};
/** The black a shape is cut out of. */
export const BLACK = "#050507";
/**
 * The picture black, with holes where `shape` draws. With the flowing foil under the vectors
 * (`foil` on the look) the shape is then made of the foil itself, flowing: not a photograph of
 * foil laid into an outline, but a window on to the liquid.
 */
export const cutOut = (shape: Draw, ground = BLACK): Draw => (c, env) => {
  flood(ground)(c, env);
  // The shape is put together on a sheet of its own, in the picture's units, and the whole sheet
  // is then taken out of the black in one go, laid corner on corner. (Taking pieces out of the
  // black one by one, each at its own place, is the same thing on paper; a 2D canvas outside a
  // browser was found to lose three quarters of a piece laid down that way.)
  window ??= document.createElement("canvas");
  if (window.width !== c.canvas.width || window.height !== c.canvas.height) {
    window.width = c.canvas.width;
    window.height = c.canvas.height;
  }
  const l = window.getContext("2d")!;
  l.setTransform(1, 0, 0, 1, 0, 0);
  l.globalCompositeOperation = "source-over";
  l.globalAlpha = 1;
  l.clearRect(0, 0, window.width, window.height);
  l.setTransform(c.getTransform());
  shape(l as Ctx, env);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = "destination-out";
  c.drawImage(window, 0, 0);
  c.restore();
};
let window: HTMLCanvasElement | null = null;
/** The white of a lit tube, a little under full: a field that does not burn out. */
export const WHITE = "#dcdcd4";
/** The lens over a lit field: less of its light spreads, or every dark mark on it would be grey. */
export const LIT: Partial<Lens> = { bloom: 0.26, exposure: 0.92 };

/** The camera of a row of type standing in the middle of a dark tube: square on, through a wide lens. */
export const typeCam = (f: number, span = 0.8): Cam => ({ at: [0.5 + Math.sin(f * 0.05) * 0.0005, 0.5], span, roll: Math.sin(f * 0.031) * 0.06 });
/** And its look. */
export const typeLook = (kind: Kind, f: number, span = 0.8, more: More = {}): Look => crt(kind, typeCam(f, span), { ...more, tube: { lines: 480, ...more.tube }, lens: { bloom: 0.62, distort: 0.14, ca: 0.019, vignette: 1.1, ...more.lens } });

export { AMBERTUBE, LINES, MONO };

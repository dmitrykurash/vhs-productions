import type { FootageDef } from "../types";

/**
 * The shape of the engine's picture, and where footage lies on the tube for it. Nothing here
 * touches the page (the dry run runs it in node).
 *
 * The tube is the films' 4:3 tube whatever the picture: its signal, its mask, its lines and the
 * instruments' own pictures are 4:3 (engine/machina: hard 4:3 there). What takes the shape of the
 * picture is the camera's frame, a window onto the tube, as the films' 16:9 frame is a window onto
 * it. The films lay the reel's 16:9 footage on the tube to fill that window with a margin (1.14
 * picture widths for a window of 0.92), or over the whole picture where faults move it about
 * (`cover`). A visitor's video is laid on it the same way for a window of its own shape:
 *
 *   - every camera's span is narrowed by `spanFactor(a)` (1 for 16:9 and 4:3: the films' cameras;
 *     0.75 for a square, 0.42 for 9:16), so that no window shows more of the tube's height than a
 *     4:3 frame at that span would;
 *   - the footage is `fitWidth` picture widths wide, centred: the window with the films' margin
 *     (`clean`), that and the tube's whole height (`cover`), or the tube's whole height (`tube`: a
 *     place, where the tube is seen whole in the screens of a photograph).
 *
 * The samples (the reel's shots, the vector film's clips) are drawn in the films' 16:9 frame, as
 * before; a visitor's video in a frame of its own shape, except under a place (E07), whose
 * photographs are landscape: then the films' 16:9 frame.
 */

/** The films' frame, width over height. Compared exactly: a stack in it is made as before, number for number. */
export const FILM_ASPECT = 16 / 9;

/** The shapes a picture can have: anything between 1:4 and 4:1 (a stranger file is shown at the nearest of these). */
export const clampAspect = (a: number) => (Number.isFinite(a) && a > 0 ? Math.min(4, Math.max(0.25, a)) : FILM_ASPECT);

/** Width over height of a piece of footage: an upload's as measured (after any rotation it asks for), else its own. */
export const footageAspect = (f: FootageDef): number => {
  const u = f.upload;
  if (u && u.width > 0 && u.height > 0) return clampAspect(u.width / u.height);
  return clampAspect(f.aspect);
};

/** What a camera's span is multiplied by in a frame of this shape (see the head of this file). */
export const spanFactor = (a: number) => Math.min(1, 0.75 * a);

/** The clean picture's camera takes in this share of the tube's width (effects.ts SPAN), and the reel's footage is laid 1.14 wide under it. */
const SPAN = 0.92;
const MARGIN = 1.14 / SPAN;
/** The widest camera of the effects: the whole tube square on (effects.ts WHOLE), in a 16:9 frame. */
export const WHOLE_SPAN = 1.42;
/** What the whole-tube camera's breath (and a fault's sway) may add to what it sees, as a share. */
const SWAY = 1.04;

/**
 * How wide footage of shape `af` is laid on the tube, in picture widths, centred, for a frame of
 * shape `a`. For the films' 16:9 frame and 16:9 footage this is the reel's own 1.14 (clean) and
 * 4/3 (cover, tube).
 *   clean  the clean window with the films' margin, both ways
 *   cover  that, the tube's whole height, and as much of its width as the whole-tube camera sees
 *          in this frame (and its sway): no edge of the footage is seen in the frame, wherever the
 *          camera looks (for 16:9 footage the tube's whole height, the films' 4/3)
 *   tube   the tube's whole height (a place, where the tube is seen whole and square on)
 */
export const fitWidth = (af: number, a: number, how: "clean" | "cover" | "tube"): number => {
  // the tube's whole height: 0.75 picture widths
  const tall = 0.75 * af;
  if (how === "tube") return tall;
  const ww = SPAN * spanFactor(a), wh = ww / a;
  const clean = MARGIN * Math.max(ww, wh * af);
  return how === "cover" ? Math.max(clean, tall, Math.min(1, WHOLE_SPAN * spanFactor(a) * SWAY)) : clean;
};

/** Two numbers rounded to even, at least 2. */
const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);

/**
 * The size of a picture of this shape whose long side is `long` px (the Quality's: 640, 960, 1280,
 * 1920): both even. For the films' 16:9 the page's size as before (`long` x 9/16 of it).
 */
export const sizeFor = (aspect: number, long: number): [number, number] => {
  const L = even(long);
  if (aspect === FILM_ASPECT) return [L, even((L * 9) / 16)];
  const a = clampAspect(aspect);
  return a >= 1 ? [L, even(L / a)] : [even(L * a), L];
};

/** Lengths in px (bloom, blur discs, the tube's fine detail) are the films' at 1920: a picture's scale is its long side against that. */
export const scaleOf = (w: number, h: number) => Math.max(w, h) / 1920;

/**
 * What tells two pieces of footage apart: the id, and for an upload its object URL as well (every
 * upload has the id "upload"; a new file is a new URL).
 */
export const footageKey = (f: FootageDef) => (f.kind === "upload" ? `upload:${f.upload?.url ?? ""}` : f.id);

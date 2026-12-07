/**
 * The reel's config (./config.ts) for the editor: at a smaller drawing scale, and in a
 * frame of any shape.
 *
 * The reel is laid out in a 1920x1080 design space and drawn at K times that. The film uses K = 2
 * (3840x2160), far too large for its SVG filters to run live, so here K defaults to 0.5
 * (960x540). `?k=1` in the page URL draws at 1920x1080 on a faster machine (0.25 to 2 accepted).
 * The shell changes `k` without a reload (Quality): it is read whenever the View draws (pageK).
 *
 * The frame takes the shape of the picture it is drawn for (a visitor's video may be vertical,
 * square, 4:3): its long side is always 1920 design px and its short side follows (1920 x 1080 for
 * 16:9, as the film, 1080 x 1920 for 9:16, 1920 x 1920 square), so everything measured in design
 * px keeps its size against the long side, as the engine side's lengths do. The bleed is 2.5% of
 * each side (48 and 27 at 16:9, as the film). `setFrame` sets the shape and the scale; the names
 * below are live bindings (ES module `let` exports), so every module reads the current frame when
 * it draws. Nothing may keep a copy of them from module load.
 *
 * app/src/reel/esbuild-plugin.mjs points every import of ./config.ts at this file, so
 * the reel's own components get this frame. Everything else is the film's config, unchanged.
 */
import { K as FILM_SCALE, RH as FILM_RH, RW as FILM_RW } from "./config";

export * from "./config";

/** The film's own K (2). */
export const FILM_K = FILM_SCALE;

/** The page's drawing scale (Quality's `k` in the address, as it is now): 0.5 unless the page asks for another. */
export const pageK = (): number => {
  if (typeof window === "undefined") return 0.5;
  const raw = new URLSearchParams(window.location.search).get("k");
  const v = raw === null ? NaN : Number(raw);
  return Number.isFinite(v) && v >= 0.25 && v <= 2 ? v : 0.5;
};

/** Long side of the frame, design px: the film's width. */
export const LONG = FILM_RW;
/** The film's frame, width over height. */
export const FILM_ASPECT = FILM_RW / FILM_RH;

/** Bleed of a side of this length, design px: the film's 48 of 1920 (and 27 of 1080), 2.5%. */
const bleedOf = (side: number) => (side * 48) / 1920;

/** Width and height of the frame in design px, for a picture of this width over height. */
export const designOf = (aspect: number) => {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : FILM_ASPECT;
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return a >= 1 ? { w: LONG, h: r(LONG / a) } : { w: r(LONG * a), h: LONG };
};

/** The frame in design px. */
export let RW = FILM_RW;
export let RH = FILM_RH;
/** The bleed round the frame, design px, and the plate (frame and bleed). */
export let BLEED = bleedOf(FILM_RW);
export let BLEED_Y = bleedOf(FILM_RH);
export let PLATE_W = RW + BLEED * 2;
export let PLATE_H = RH + BLEED_Y * 2;
/** Drawing scale (drawing px per design px), and the frame in drawing px. */
export let K = pageK();
export let OUT_W = Math.round(RW * K);
export let OUT_H = Math.round(RH * K);

/**
 * The frame for a picture of width over height `aspect`, drawn at scale `k`. Returns whether
 * anything changed. Called by the View before it draws and by the export before its frames.
 */
export const setFrame = (aspect: number, k: number = pageK()): boolean => {
  const { w, h } = designOf(aspect);
  if (w === RW && h === RH && k === K) return false;
  RW = w;
  RH = h;
  BLEED = bleedOf(w);
  BLEED_Y = bleedOf(h);
  PLATE_W = w + BLEED * 2;
  PLATE_H = h + BLEED_Y * 2;
  K = k;
  OUT_W = Math.round(w * k);
  OUT_H = Math.round(h * k);
  return true;
};

/** The current frame as a key: it changes whenever anything drawn would. */
export const frameKey = () => `${RW.toFixed(2)}x${RH.toFixed(2)}@${K}`;

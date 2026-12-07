/**
 * The frame the browser filters were written for (the reel, a short film). Everything is laid out
 * in a 1920x1080 design space and drawn at K times that size (the film: twice, 3840x2160), so
 * numbers in the components read like full-HD pixels. The editor draws through ./config-shim.ts,
 * which gives the same names a smaller K and a frame of any shape.
 */
export const RW = 1920;
export const RH = 1080;
export const OUT_W = 3840;
export const OUT_H = 2160;
export const K = OUT_W / RW;
export const FPS = 30;

/** The film's music was 150 BPM: 12 frames a beat. The filters that step in time step on it. */
export const BEAT = 12;

/**
 * The picture is drawn a little larger than the frame on every side. The lens pass bends colours
 * outward toward the edges; with this margin it always has real picture to pull in from outside
 * the frame, as a lens does, instead of an empty border.
 */
export const BLEED = 48;
export const BLEED_Y = (BLEED * RH) / RW;
export const PLATE_W = RW + BLEED * 2;
export const PLATE_H = RH + BLEED_Y * 2;

export const INK = "#050505";

/** The colours of the fields some filters draw their own subject on. */
export const C = {
  ink: "#050505",
  yellow: "#E2FF23",
  blue: "#256EFF",
} as const;

/** Stop motion: the picture is drawn on twos. */
export const held = (frame: number, step = 2) => Math.floor(frame / step) * step;

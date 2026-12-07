/**
 * The frame and the clock the engine's shots were written for: 16:9, in units of 1920 x 1080, on
 * a 90 BPM grid at 30 frames a second (a beat is 20 frames, a bar 80). The exposure lifts a little
 * on each beat (film.ts frameAt; a shot turns that off with `pulse: false`).
 */
export const W = 1920;
export const H = 1080;
export const BEAT = 20;
export const BAR = 80;

/**
 * The picture: what a tube is fed. A 4:3 area drawn in these units, (0,0) its top left corner; the
 * tube face is 2 x 1.5 in the camera's world. A frame that shows the whole width of it (span 1)
 * shows the middle 900 of its 1200 units of height.
 */
export const SW = 1600;
export const SH = 1200;
export const HALF: [number, number] = [1, 0.75];
/** The middle of the picture. */
export const MX = SW / 2;
export const MY = SH / 2;

/** A colour as the three numbers a shader takes. */
export type RGB = [number, number, number];

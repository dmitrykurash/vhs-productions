/**
 * The picture a tube is fed can carry drawings of your own besides footage: every frame of a shot
 * has a `draw` (see ../machina/film.ts, Spec) that is handed a 2D canvas the size of the signal
 * (SW x SH of ./config.ts) and may put anything on it: type, shapes, a logo. The tube then shows
 * that canvas like any other picture: through its mask, its scan lines, its faults and its lens.
 */
export type Ctx = CanvasRenderingContext2D;

/** Where a drawing sits in the picture: signal px = origin + scale * its own units. */
export type Fit = { x: number; y: number; s: number };

/** A point of such a drawing in the picture, 0..1 across and down: what the camera is aimed with. */
export const toPicture = (fit: Fit, x: number, y: number, SW: number, SH: number): [number, number] => [(fit.x + x * fit.s) / SW, (fit.y + y * fit.s) / SH];

/** Draw in a drawing's own units. */
export const inFit = (c: Ctx, fit: Fit, fn: () => void) => {
  c.save();
  c.translate(fit.x, fit.y);
  c.scale(fit.s, fit.s);
  fn();
  c.restore();
};

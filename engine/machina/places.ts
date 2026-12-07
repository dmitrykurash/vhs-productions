/**
 * Places: photographs of things with picture tubes in them (AI-generated: Krea, Nano Banana Pro,
 * one image each; public/machina/places/). Each was asked for square on, with its screens
 * switched off, so that the film's own tube can be shown in them. (A sixth, an empty hall with
 * one great screen, was taken out again: its screen is far wider than a tube's picture.) `screens` are the glass of each
 * screen as measured in the photograph, [left, top, right, bottom] on a copy 1100 px wide;
 * `corner` is how round its corners are, as a share of half its height; `glass` how much of the
 * look the glass has in the photograph stays under a lit picture (all of it would be true to a
 * tube in a lit room; where the glass is pale a little less is kept, so that the picture has a
 * black); `swell` how much the glass swells toward its middle.
 */
export type Place = { file: string; w: number; h: number; corner: number; glass: number; swell: number; screens: [number, number, number, number][] };

const M = 1100;
const cut = (r: [number, number, number, number], by = 3): [number, number, number, number] => [r[0] + by, r[1] + by, r[2] - by, r[3] - by];

export const PLACES = {
  /** A laboratory oscilloscope on a bench: one large screen. */
  scope: { file: "machina/places/scope.jpg", w: 2752, h: 1536, corner: 0.3, glass: 0.8, swell: 0.07, screens: [cut([165, 120, 625, 498], 8)] },
  /** A wall of sixteen security monitors, four by four. */
  wall: {
    file: "machina/places/wall.jpg",
    w: 2752,
    h: 1536,
    corner: 0.28,
    glass: 0.85,
    swell: 0.08,
    screens: [82, 205, 330, 455].flatMap((top, r) => ([[207, 333], [392, 522], [580, 710], [768, 898]] as [number, number][]).map(([l, rt]) => cut([l, top, rt, top + [96, 98, 100, 103][r]], 4))),
  },
  /** The window of a closed shop: nine television sets on shelves. */
  shop: {
    file: "machina/places/shop.jpg",
    w: 2752,
    h: 1536,
    corner: 0.3,
    glass: 0.6,
    swell: 0.08,
    screens: ([[258, 95, 360, 172], [498, 95, 600, 172], [738, 92, 840, 170], [255, 236, 357, 316], [498, 236, 600, 316], [738, 230, 848, 312], [232, 380, 368, 485], [470, 378, 612, 485], [720, 378, 858, 485]] as [number, number, number, number][]).map((r) => cut(r)),
  },
  /** The dashboard of a car at night, in the rain: one display. */
  dash: { file: "machina/places/dash.jpg", w: 2752, h: 1536, corner: 0.14, glass: 1, swell: 0.05, screens: [cut([385, 178, 716, 420], 4)] },
  /**
   * An arcade cabinet in a dark hall. The generator put other cabinets behind it, with painted
   * sides of its own invention: the photograph is cut down to the one cabinet (the middle 1568 px
   * of its 2752), so that nothing that could pass for somebody's game is ever in the frame.
   */
  arcade: { file: "machina/places/arcade.jpg", w: 1568, h: 1536, corner: 0.16, glass: 1, swell: 0.06, screens: [cut([378, 407, 725.5, 667], 7)] },
} satisfies Record<string, Place>;
export type PlaceName = keyof typeof PLACES;

/** A screen of a place in the photograph's own terms: its middle and half its size, 0..1 across and down. */
export const screenOf = (name: PlaceName, i: number): [number, number, number, number] => {
  const p: Place = PLACES[name];
  const r = p.screens[i];
  const hgt = (M * p.h) / p.w;
  return [(r[0] + r[2]) / 2 / M, (r[1] + r[3]) / 2 / hgt, (r[2] - r[0]) / 2 / M, (r[3] - r[1]) / 2 / hgt];
};
/** The box round all the screens of a place, the same way. */
export const boundsOf = (name: PlaceName): [number, number, number, number] => {
  const p: Place = PLACES[name];
  const hgt = (M * p.h) / p.w;
  const l = Math.min(...p.screens.map((r) => r[0])), t = Math.min(...p.screens.map((r) => r[1])), rt = Math.max(...p.screens.map((r) => r[2])), b = Math.max(...p.screens.map((r) => r[3]));
  return [(l + rt) / 2 / M, (t + b) / 2 / hgt, (rt - l) / 2 / M, (b - t) / 2 / hgt];
};

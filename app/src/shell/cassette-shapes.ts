/**
 * The cassette's drawings as plain shapes, in millimetres: the one source of the mark that turns in
 * the top bar (cassette.tsx draws each face of the box as an SVG of these) and of the site's icon
 * (app/icons.mjs crops the front to a square and draws it as favicon.svg and the PNGs).
 *
 * A classic VHS tape, 187 x 103 x 25 mm, dark. The front (the broad face with the windows): two windows
 * with a rounded outer end and a straight inner edge, a pale hub in each and the tape wound round the
 * left one, the centre panel between them a tone off the shell with its one hole, and a lighter line
 * along the door's edge (the bottom). The back: plain, the two holes the machine's spindles go into with
 * a hub in each, and five screws. The top edge, the spine: a cream label nearly its full length, with
 * three dark marks at one end standing for the print (no letters, no name). The bottom edge, the door's:
 * a seam. The two ends: plain.
 *
 * Shown 24 px tall (style.css, .cassette --cass-h), 0.233 px a millimetre: 1 px is 4.29 mm, and no
 * shape here is smaller than that in the way it shows (a rect's narrower side, a disc's width, a ring's
 * band and its hole): the floor, which the page test checks here and app/icons.mjs at each size it draws.
 * The windows' and the panel's corners, and the shell's, are radii, not shapes.
 */

/**
 * The fills, darkest to lightest. The shell is dark; the edges and bevels a step lighter, the faces
 * that turn away (the ends, the door's edge) a step darker; one flat change of tone on the front, the
 * centre panel; no texture. The windows and holes are the page's own ground. The label is a custom
 * property (style.css :root, --cass-label) so that it can be made the interface's light grey in one line.
 */
export const TONES = {
  window: "#0a0a0a", //  the windows and the holes: the page's ground (--ground)
  tape: "#1e1e1e", //    the tape wound on the left reel, seen through the dark window
  away: "#262626", //    the ends and the door's edge, turned from the light: a step darker than the shell
  shell: "#2e2e2e", //   the body
  print: "#2e2e2e", //   the marks standing for the label's print: the shell's dark
  panel: "#383838", //   the centre panel between the windows: the front's one change of tone
  spine: "#3a3a3a", //   the top edge, turned to the light: a step lighter
  edge: "#444444", //    the line along the door's edge, the screws: a bevel's light
  hub: "#b7b7b7", //     the reels' hubs: the interface's light grey (--light-press)
  label: "var(--cass-label)", // the spine's cream label (style.css :root)
} as const;

export type Tone = keyof typeof TONES;

/** A rect's corner radii: one for all four, or top left, top right, bottom right, bottom left. */
export type Radii = number | readonly [number, number, number, number];

/**
 * One shape: a rect (corners rounded or not, turned by `turn` degrees about `about` if given), a disc,
 * or a ring (a disc with a round hole in its middle, through which what is under it shows). `role`
 * says what it is (the page test finds them by it); `tone` is its fill.
 */
export type Shape =
  | { kind: "rect"; role: string; tone: Tone; x: number; y: number; w: number; h: number; r?: Radii; turn?: number; about?: readonly [number, number] }
  | { kind: "circle"; role: string; tone: Tone; cx: number; cy: number; r: number }
  | { kind: "ring"; role: string; tone: Tone; cx: number; cy: number; r: number; hole: number };

/** A face of the box: its size in millimetres and its shapes, the first underneath. */
export type Face = { readonly w: number; readonly h: number; readonly shapes: readonly Shape[] };

/** How small a shape shows, in millimetres: what the floor is measured on. */
export const smallest = (s: Shape): number =>
  s.kind === "rect" ? Math.min(s.w, s.h) : s.kind === "circle" ? 2 * s.r : Math.min(s.r - s.hole, 2 * s.hole);

/** The reels' middles on the front, 119 mm apart; the back's spindle holes are behind them. */
export const REELS = [
  [34, 52],
  [153, 52],
] as const;

/** A reel's hub through the window: a pale ring, its hole, and three teeth reaching into the hole. */
const hub = ([cx, cy]: readonly [number, number]): Shape[] => [
  { kind: "ring", role: "hub", tone: "hub", cx, cy, r: 13.5, hole: 7.5 },
  ...[0, 120, 240].map((turn): Shape => ({ kind: "rect", role: "tooth", tone: "hub", x: cx - 2.25, y: cy - 7.5, w: 4.5, h: 4.5, turn, about: [cx, cy] })),
];

/**
 * The front, 187 x 103: the spine is above it in the box, the door's edge below. The windows stand
 * 8 mm in from the ends, 60 mm tall about the reels' line; the bridge of shell between them (drawn after
 * the left reel's tape so that the tape stops at the window's straight edge) carries the centre panel.
 */
export const FRONT: Face = {
  w: 187,
  h: 103,
  shapes: [
    { kind: "rect", role: "shell", tone: "shell", x: 0, y: 0, w: 187, h: 103, r: 3 },
    { kind: "rect", role: "door-line", tone: "edge", x: 0, y: 98.7, w: 187, h: 4.3, r: [0, 0, 3, 3] },
    { kind: "rect", role: "window", tone: "window", x: 8, y: 22, w: 44, h: 60, r: [16, 0, 0, 16] },
    { kind: "rect", role: "window", tone: "window", x: 135, y: 22, w: 44, h: 60, r: [0, 16, 16, 0] },
    { kind: "ring", role: "tape", tone: "tape", cx: REELS[0][0], cy: REELS[0][1], r: 21.5, hole: 13.5 },
    ...hub(REELS[0]),
    ...hub(REELS[1]),
    { kind: "rect", role: "bridge", tone: "shell", x: 52, y: 22, w: 83, h: 60 },
    { kind: "rect", role: "panel", tone: "panel", x: 56.5, y: 22, w: 74, h: 60 },
    { kind: "circle", role: "panel-hole", tone: "window", cx: 101, cy: 34, r: 2.6 },
  ],
};

/** The back, 187 x 103, seen from behind: the spindle holes (behind the reels: the pair is symmetric, so they line up), a hub in each, five screws. */
export const BACK: Face = {
  w: 187,
  h: 103,
  shapes: [
    { kind: "rect", role: "shell", tone: "shell", x: 0, y: 0, w: 187, h: 103, r: 3 },
    ...REELS.flatMap(([cx, cy]): Shape[] => [
      { kind: "ring", role: "spindle-hole", tone: "window", cx, cy, r: 10, hole: 5.5 },
      { kind: "circle", role: "spindle-hub", tone: "hub", cx, cy, r: 5.5 },
    ]),
    ...[
      [9, 9],
      [178, 9],
      [9, 94],
      [178, 94],
      [93.5, 30],
    ].map(([cx, cy]): Shape => ({ kind: "circle", role: "screw", tone: "edge", cx, cy, r: 3 })),
  ],
};

/** The cream label of the spine, 175 x 19 mm (a real spine label's three quarters of an inch), 3 mm in from either edge. */
export const LABEL: Shape = { kind: "rect", role: "label", tone: "label", x: 6, y: 3, w: 175, h: 19 };

/**
 * The top edge, the spine, 187 x 25 (its top the back's edge, its bottom the front's): the label, and
 * at its right end three marks for the print.
 */
export const TOP: Face = {
  w: 187,
  h: 25,
  shapes: [
    { kind: "rect", role: "spine", tone: "spine", x: 0, y: 0, w: 187, h: 25 },
    LABEL,
    { kind: "rect", role: "print", tone: "print", x: 146, y: 10.25, w: 9, h: 4.5 },
    { kind: "rect", role: "print", tone: "print", x: 159.5, y: 10.25, w: 5.5, h: 4.5 },
    { kind: "rect", role: "print", tone: "print", x: 169.5, y: 10.25, w: 6.5, h: 4.5 },
  ],
};

/** The bottom edge, 187 x 25: the door's, with the seam along it. */
export const BOTTOM: Face = {
  w: 187,
  h: 25,
  shapes: [
    { kind: "rect", role: "door", tone: "away", x: 0, y: 0, w: 187, h: 25 },
    { kind: "rect", role: "seam", tone: "window", x: 0, y: 10.25, w: 187, h: 4.5 },
  ],
};

/** An end, 25 x 103: plain. */
export const END: Face = { w: 25, h: 103, shapes: [{ kind: "rect", role: "end", tone: "away", x: 0, y: 0, w: 25, h: 103 }] };

/** Every face, by its name in the box (the class cassette-<name>). */
export const FACES = { front: FRONT, back: BACK, left: END, right: END, top: TOP, bottom: BOTTOM } as const;

const n = (v: number) => Math.round(v * 1000) / 1000;
const arcs = (cx: number, cy: number, r: number, sweep: 0 | 1) =>
  `M${n(cx - r)},${n(cy)}A${r},${r} 0 1 ${sweep} ${n(cx + r)},${n(cy)}A${r},${r} 0 1 ${sweep} ${n(cx - r)},${n(cy)}Z`;

/**
 * A shape as one SVG element, its fill left out: the tag and the attributes (names that are the same
 * in SVG and in React). A rect with rounded corners is a path, one radius a corner; a ring is a path of
 * two circles drawn in opposite directions, so that the hole stays open without a fill rule.
 */
export const svgOf = (s: Shape): { tag: "rect" | "circle" | "path"; attrs: Record<string, string | number> } => {
  if (s.kind === "circle") return { tag: "circle", attrs: { cx: s.cx, cy: s.cy, r: s.r } };
  if (s.kind === "ring") return { tag: "path", attrs: { d: arcs(s.cx, s.cy, s.r, 1) + arcs(s.cx, s.cy, s.hole, 0) } };
  const turn: Record<string, string> = s.turn ? { transform: `rotate(${s.turn} ${s.about ? s.about.join(" ") : `${n(s.x + s.w / 2)} ${n(s.y + s.h / 2)}`})` } : {};
  if (!s.r) return { tag: "rect", attrs: { x: s.x, y: s.y, width: s.w, height: s.h, ...turn } };
  const [a, b, c, d] = typeof s.r === "number" ? [s.r, s.r, s.r, s.r] : s.r;
  const { x, y, w, h } = s;
  const corner = (r: number, tx: number, ty: number) => (r ? `A${r},${r} 0 0 1 ${n(tx)},${n(ty)}` : "");
  const path =
    `M${n(x + a)},${n(y)}H${n(x + w - b)}${corner(b, x + w, y + b)}V${n(y + h - c)}${corner(c, x + w - c, y + h)}` +
    `H${n(x + d)}${corner(d, x, y + h - d)}V${n(y + a)}${corner(a, x + a, y)}Z`;
  return { tag: "path", attrs: { d: path, ...turn } };
};

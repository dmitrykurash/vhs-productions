import { REF } from "./scan";
import type { Video } from "./treat";

/**
 * The film's footage shots: which clip, which of its frames on frame t of the shot, and what the
 * instrument is set to on that frame. `gain` and `bloom` were only for a CPU emulation of the
 * instruments (not in this repository): the shots set their own tube and lens.
 */
export type FootageLook = { clip: string; frame: (t: number) => number; video: (t: number) => Video; gain?: number; bloom?: number };

const smooth = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * The scan processor as its study set it against the reference (round 3 of its prototype and its
 * follow-up: hand_r3b and face_r3b; what they leave out is the prototype's own default, which is
 * ./scan.ts's): a dense raster crawling across, the gun under its cut-off in black so that only the
 * marked lines (every other one) are seen there, the cathode flickering and the Z amplifier's noise
 * beading the lines near cut-off, the processor's oscillator and a switch in its video. The
 * deflection has its two paths: a stored, band-limited copy of the frame through a compressive curve
 * displaces the lines in the dark round the subject, so they crowd and do not cross; the live
 * video, AC-coupled and saturating, adds the tape's noise and the skin's texture. The frame comes off
 * a tape at the source (the shots' `dub`, ../chant/reel.ts). The film's own camera films the display,
 * so the rescan camera does not bloom and the glass's wide halation is off: the haze is the phosphor's
 * spot, the glass's scatter and the film lens's.
 */
const SCAN: Video = {
  kind: "scan",
  osc: 0.02,
  zMark: 0.46,
  zNoise: 0.3,
  zAmp: 0.07,
  zSlow: 0.05,
  zLine: 0.05,
  jitter: 0.3,
  grows: 0.4,
  expo: 36,
  bloom: 0,
  haze: 0,
  tint: [0.17, 0.5, 1],
  gammaD: 0.35,
  dFine: 0.5,
};
const SPOT = 0.75 / REF;
/**
 * The figure's camera tube: 110 lines (its shot's tube has as many), the wall over white and half
 * as bright again as the tube can take, so the wall's charge spreads round her edges; a third of
 * the last picture kept.
 */
export const FIGURE_CAMERA: Video = { kind: "pickup", raster: 110, black: 0.1, white: 0.68, gain: 1.5, spread: 0.8, reach: 5, lag: 0.35 };
/**
 * The carrier of the figure's deck at the limiter's threshold as it recovers, in the dark and lit
 * states: down to 0.3 of itself, coming and going over about 12 samples, so a comet comes as a
 * dotted run and out of focus each dot is a disc.
 */
const HOVER: [number, number] = [0.3, 12];
/**
 * The processor, the tape deck and the colouriser of the figure, in the states they are switched
 * between (the deck's numbers that are not the design's, DECK in ../video/treat.ts). The camera sees a dark figure on a
 * light wall; turned over, she is the light. In the blue, dim, dark and rows states the picture
 * sits well under the key, and what goes over it (the outline, clipped at 1.25; a comet's head)
 * takes the matte, the key's border filling the flanks of a thin pulse: the outline is red to its
 * edges, however thin the deck leaves it.
 *
 * The colouriser's levels are set for the camera that films the tube (the figure shot in
 * ../chant/reel.ts), which is overexposed: what it is given at full is far over its knee, so its
 * guns run well under full here. Four states light the ground: three with the colouriser's ground
 * term (the blue gun lights what is dark in the picture), and blueneg with the polarity turned
 * over onto a dim blue.
 */
export const FIGURE_STATES = {
  // the figure lit, in red, about twenty times over the camera's knee on its red: her centre cream
  // (its green and blue near full, never at it), a long red glow; in the sharp band cream rows over
  // pink gaps. The blue gun lights the ground very faintly, the other way round: navy
  pink: { invert: true, main: [0.5, 0, 0], ground: [0, 0, 0.002], deck: { susceptibility: 0.05 } },
  // the figure lit in red at a third of that, over a ground lit blue: at this level the rows in the
  // sharp band are cream dashes over red gaps; comets over the ground
  pinklit: { invert: true, main: [0.28, 0, 0], ground: [0, 0, 0.065], deck: { susceptibility: 0.3, deviation: 0.25, marginSpan: 1.2, dropouts: 0.05, hover: HOVER } },
  // the figure lit in pale blue (the colouriser's blue with a little red and green in it); an
  // outline from the earlier tap, above the key, in the red matte
  blue: { invert: true, level: 0.6, key: [0.76, 0.82], border: 4, main: [0.21, 0.16, 0.42], slice: [0.21, 0, 0], outline: 2.5, edge: 0.006, deck: { susceptibility: 0.05 } },
  // polarity left as the camera gives it: the figure dark (navy), the ground lit (the full pink field)
  pinkneg: { invert: false, main: [0.6, 0, 0], ground: [0, 0, 0.008], deck: { susceptibility: 0.3, deviation: 0.25, marginSpan: 1.2 } },
  // polarity left as it is, onto a dim blue: the ground lit blue in rows and comets, the figure dark;
  // the key raised over the outline (clipped at 1.25), so her edge is lit pale blue and only the
  // highest comet heads turn red
  blueneg: { invert: false, level: 0.6, key: [1.28, 1.32], border: 4, main: [0, 0, 0.15], slice: [0.21, 0, 0], outline: 2.5, edge: 0.006, advance: 0.03, deck: { susceptibility: 0.3, dropouts: 0.05, hover: HOVER } },
  // the picture recorded far down, a glimmer: its outline red, in beads with gaps (the outline's
  // coring raised, so weak edges give nothing), the tape's comets, dotted
  dim: { invert: true, level: 0.05, key: [0.95, 1.0], border: 3, main: [0, 0, 0.3], slice: [0.21, 0, 0], outline: 2.5, edge: 0.006, coring: 0.1, deck: { susceptibility: 0.12, dropouts: 0.09, hover: HOVER } },
  // dim with the ground lit blue
  dimlit: { invert: true, level: 0.05, key: [0.95, 1.0], border: 3, main: [0, 0, 0.3], slice: [0.21, 0, 0], ground: [0, 0, 0.065], outline: 2.5, edge: 0.006, coring: 0.1, deck: { susceptibility: 0.12, dropouts: 0.09, hover: HOVER } },
  // the picture recorded high (its silhouette's falls lose the carrier on many lines), the
  // colouriser's range set just under it: the figure a glimmer of sparse points (the tape's noise
  // peaks), the comets bright, blue headed, the brightest heads red; the range's top at the key, so
  // a comet's light follows its level: a bright head, a tail fading as it recovers; the slow
  // recovery longer, so tails outlast the range
  dark: { invert: true, level: 0.75, range: [0.745, 1.3], key: [1.28, 1.32], border: 2, main: [0, 0, 0.3], slice: [0.21, 0, 0], deck: { susceptibility: 0.6, deviation: 0.1, marginSpan: 0.9, dropouts: 0.06, comet: [0.02, 0.18, 0.9], hover: HOVER } },
  // dark with the ground lit blue under the comets
  darklit: { invert: true, level: 0.75, range: [0.745, 1.3], key: [1.28, 1.32], border: 2, main: [0, 0, 0.3], slice: [0.21, 0, 0], ground: [0, 0, 0.06], deck: { susceptibility: 0.6, deviation: 0.1, marginSpan: 0.9, dropouts: 0.06, comet: [0.02, 0.18, 0.9], hover: HOVER } },
  // as dark with the range lower: the figure drawn in dotted blue rows, a few comets
  rows: { invert: true, level: 0.75, range: [0.68, 1], key: [1.28, 1.32], border: 2, main: [0, 0, 0.3], slice: [0.21, 0, 0], deck: { susceptibility: 0.35, deviation: 0.15, marginSpan: 1.0, dropouts: 0.04, hover: HOVER } },
} satisfies Record<string, Partial<Video>>;
export type FigureState = keyof typeof FIGURE_STATES;
/**
 * Which state the figure is in on frame t of her shot: the frame each state begins on. The hits are
 * on frames 12 and 27. Twelve changes, none shorter than two frames; the full bright field (either
 * colour) in three runs of two or three frames, two of them on the hits; a lit ground on fourteen
 * frames, about a third; the rest dark or dim and crowded (comets, dotted runs, the outline in
 * beads). It ends dark, as the next shot cuts in on a tape. Between the changes the camera, the
 * tube and the focus do not move, only the switches of the processor and the colouriser, as a
 * person at the desk would move them.
 */
const FIGURE_SCHEDULE: [number, FigureState][] = [
  [0, "dark"], // opens on the glimmer: comets, their heads, dotted runs
  [3, "dimlit"], // the ground comes up blue, the figure dark against it, her outline in beads
  [6, "blue"], // a first flash of the figure, in blue
  [8, "dim"], // down: the outline alone, comets
  [12, "pink"], // the first hit: the figure lit in red, overexposed to cream
  [15, "blueneg"], // polarity over onto a dim blue: the ground lit, the figure dark, red at her edge
  [19, "rows"], // a breath: the figure in dotted rows
  [22, "pinklit"], // the figure in red rows over a blue ground
  [25, "dark"], // the glimmer again
  [27, "pinkneg"], // the second hit: polarity over, the whole ground in red light
  [29, "darklit"], // the ground lit blue under the comets
  [33, "dim"], // the outline alone
  [36, "dark"], // out dark, on the comets
];
export const figureState = (t: number): FigureState => {
  let state = FIGURE_SCHEDULE[0][1];
  for (const [from, s] of FIGURE_SCHEDULE) if (t >= from) state = s;
  return state;
};

export const LOOKS: Record<string, FootageLook> = {
  // a hand rises and opens, on a scan processor. At first its tube is far out of focus, the picture
  // hardly moves its lines and none is marked: a hand of light. Then the focus is found, the
  // deflection and the marks turned up, and the hand is the raster itself, pushed out of place. The
  // raster is level: the fingers lie across its lines, and each becomes a ribbed bundle of them.
  // The hand is smaller than the picture, a little to one side
  hand: {
    clip: "hand",
    frame: (t) => 26 + t * 0.8,
    video: (t) => {
      const k = smooth(t / 15), spot = mix(9, SPOT, k);
      return { ...SCAN, upright: false, lines: 156, w: 0.7, x: 778 / 1600, y: 725 / 1200, mark: [8, [0, 2, 4]], amp: (50 / 1200) * k, zMark: 0.46 * k, focus: Math.sqrt(Math.max(0, spot * spot - SPOT * SPOT)), soft: 4, black: 0.03, white: 0.8, gamma: 1, z1: 2, zOff: 0, dBlur: [24, 16], switchAt: [610, 770] };
    },
  },
  // a head turns from its profile to us and opens its eyes, on the same tube. The face lies mostly in
  // shadow and only its rims are bright, so white is low. The head is framed so that the crown sits
  // under the frame's top and the chin above its foot, with lines in black either side
  profile: {
    clip: "profile",
    frame: (t) => 34 + t * 0.9,
    video: () => ({ ...SCAN, upright: true, lines: 180, w: 0.85, x: 860 / 1600, y: 800 / 1200, mark: [6, [0, 2, 4]], amp: 64 / 1600, soft: 3, black: 0.09, white: 0.4, gamma: 0.8, z1: 3.5, zOff: 0.08, grows: 0.2, osc: 0.025, dBlur: [32, 16], switchAt: [440, 580] }),
  },
  // an eye, open, looking about, in the colours of a wheel that turns; for three frames the tape loses its colour lock
  eye: {
    clip: "eye",
    frame: (t) => 26 + t * 1.4,
    video: (t) => ({ kind: "synth", wheel: 0, turns: 0.85, phase: 0.55 + t * 0.035, emboss: 1.1, keep: 0.8, ripple: 0.3, black: 0.02, white: 0.9, gamma: 1.15, bands: t >= 11 && t < 14 ? 0.7 : 0 }),
    gain: 1.25,
    bloom: 0.35,
  },
  // a woman, a dark shape against a white wall, filmed by a camera whose tube is given more light than
  // it can take, through a processor and a colouriser that are switched from state to state
  figure: {
    clip: "figure",
    frame: (t) => 16 + t * 1.1,
    video: (t) => ({ ...FIGURE_CAMERA, ...FIGURE_STATES[figureState(t)] }),
  },
  // two hands reach for each other, in grains of blue; as the fingers near each other the grains go over to magenta. They touch on frame 40
  hands: {
    clip: "hands",
    frame: (t) => Math.min(96, 96 - (40 - t) * 1.25),   // the fingertips meet on the clip's last frame
    video: (t) => {
      const k = smooth((t - 24) / 12);
      return { kind: "stipple", grain: 5, density: 1.3 + 0.6 * smooth((t - 36) / 4), every: 2, tint: [mix(0.3, 1, k), mix(0.5, 0.2, k), mix(1, 0.9, k)], black: 0.05, white: 0.6 };
    },
  },
  // a face to the camera, through a colourizer and a mixer: seven comparators, their thresholds chattering, the colour smeared along the line;
  // the picture stands in three parts, each from a little to one side and a step further round the wheel, shuffled every six frames
  face: {
    clip: "face",
    frame: (t) => 40 + t * 0.8,
    video: (t) => ({ kind: "synth", w: 1.5, y: 0.54, wheel: 1, turns: 1.05, phase: 0.18 + Math.floor(t / 6) * 0.31, emboss: 0.5, keep: 0.75, levels: 7, chatter: 0.07, smear: 12, gate: 0.14, split: 3, black: 0.03, white: 0.5, band: [0.27, 0.73] }),
    gain: 1.3,
    bloom: 0.4,
  },
};

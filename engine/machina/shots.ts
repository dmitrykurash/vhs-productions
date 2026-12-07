import type { Signal, Tube } from "../crt/gl/look";
import type { Enter, Shot, Take } from "./film";
import type { Dub } from "./gl/dub-deck";
import { seenAs, type Cam, type Lens } from "./gl/look";
import { breathe, crt, flat, side, slide, type Draw, type Kind } from "./presets";
import { LOOKS } from "./video/looks";
import type { Video } from "./video/treat";

/**
 * Three whole shots: footage played through an instrument (`./video`), on a tube, filmed by a
 * camera. They are kept exactly as the short film they were made for shows them, with that film's
 * own frame numbers (`from`, `to`), because the engine seeds its noise, its tape and its faults
 * with the frame it is handed: run on these numbers the shots come out frame for frame as they
 * were approved. The scan processor (B12) and the overdriven studio chain (B14) of the editor are
 * these shots (app/src/engine/effects.ts, `fromFilm`).
 *
 * They are also the fullest examples in this repository of how a shot is put together: a look of
 * `./video/looks.ts`, a tube, a signal, a lens, a camera and, for the scan processor, a tape at the
 * source.
 */

const nothing: Draw = () => undefined;

type Shoot = Partial<Omit<Take, "make" | "len" | "name">> & {
  kind?: Kind;
  cam?: (t: number, f: number) => Cam;
  tube?: Partial<Tube>;
  signal?: (t: number) => Partial<Signal>;
  lens?: Partial<Lens>;
  /** Drawings over the footage. */
  draw?: (t: number, f: number) => Draw;
  /** A tape in the shot's chain (see ./gl/dub-deck.ts): at the source, the instrument reads the frame played off it. */
  dub?: Dub;
  /** The instrument's settings changed for this shot. */
  video?: (t: number, was: Video) => Video;
  /** The shot begins this many frames into its look. */
  skip?: number;
};
/** A shot of footage: the clip and the instrument of a look in `./video/looks`, on a tube that fills the frame. */
export const footage = (name: string, look: keyof typeof LOOKS, len: number, o: Shoot = {}): Take => {
  const L = LOOKS[look];
  const { kind = "cells", cam, tube, signal, lens, draw, video, dub, skip = 0, ...take } = o;
  return {
    name,
    len,
    ...take,
    make: (t, f) => ({
      draw: draw ? draw(t, f) : nothing,
      footage: { clip: L.clip, index: L.frame(t + skip) },
      look: { ...crt(kind, cam ? cam(t, f) : breathe(flat(0.9), f), { tube: { lines: 420, ...tube }, signal: signal?.(t), lens: { bloom: 0.8, distort: 0.12, ca: 0.018, vignette: 1.1, ...lens } }), video: video ? video(t, L.video(t + skip)) : L.video(t + skip), ...(dub ? { dub } : {}) },
    }),
  };
};
/**
 * The scan processor's own display, filmed. A scan display is driven X, Y and Z: there is no video
 * line between the processor and its tube, so the shot's tube is that display: an even sheet of
 * phosphor (no mask, no lines of its own), its signal with none of a video line's faults (no colour
 * split, no jitter or wobble, no ghost, snow or tape), the glare and the room's light low. The
 * frame of footage comes off a tape at the source: three generations, played into the processor,
 * nothing of the tape after it; a fault struck in the middle of the shot is played on that tape
 * (film.ts), its line jitter, dropouts, FM clicks and wear raised as hard as the strike. The
 * lens's lateral colour is a real lens's, its veiling glare low (the haze is the phosphor's spot,
 * the glass's scatter and this bloom). It is filmed a little from one side, with not much in focus,
 * by a camera whose sensor resolves a band round the plane of focus and whose bokeh has no coloured
 * rims.
 */
const SCOPE: Shoot = {
  kind: "cells",
  tube: { mask: "slot", maskAmount: 0, scan: 0, scanNear: 0, lines: 480, halo: 0, gain: 2, glare: 0.06, room: 0.001 },
  lens: { bloom: 0.08, bloomRadius: 30, distort: 0.12, ca: 0.0015, vignette: 1.15 },
  signal: () => ({ soft: 0.35, chroma: 0, jitter: 0, wobble: 0, ghost: 0, snow: 0, tape: 0, track: 0 }),
  dub: { at: "source", gens: 3, strike: { jitter: 35, drops: 150, clicks: 5, wear: 1.5 } },
};
/** The camera filming the display: no coloured rims on its bokeh, and the disc its sensor does not resolve (1.5 px at 1920) taken off. */
const scopeCam = (c: Cam): Cam => ({ ...c, fringe: 0, resolve: 1.5 });
/** A hand rises and opens, on a scan processor: a hand of light while the tube is out of focus, then the raster itself, pushed out of place. */
export const hand = (len: number, over: Shoot = {}): Take =>
  footage("footage: a hand, on a scan processor", "hand", len, { ...SCOPE, cam: (t, f) => scopeCam(breathe(slide(side(0.88, 7, [0.5, 0.5], 70, -2), side(0.92, 4, [0.5, 0.5], 70, -1), t, len), f)), ...over });
/** A head turns from its profile to us, on the same tube. */
export const profile = (len: number, over: Shoot = {}): Take =>
  footage("footage: a face turns, on a scan processor", "profile", len, { ...SCOPE, lens: { ...SCOPE.lens, bloom: 0.05 }, cam: (t, f) => scopeCam(breathe(slide(side(0.9, -6, [0.5, 0.5], 70, 2), side(0.86, -3, [0.5, 0.5], 70, 1), t, len), f)), hits: [[19, 0.4]], ...over });
/**
 * A woman, through the instrument `pickup` (an overdriven camera tube, a processor, a colouriser),
 * shown on a coarse tube: as many lines as the camera reads, 110, and an aperture grille of three
 * triads to a line, its beam thin where the picture is dim and wider as its current grows. That
 * tube is filmed again by a video camera, and most of the look is that camera's. It stands below
 * the middle of the tube, looking up at it, still, with its lens wide open, so the plane of focus
 * crosses the picture in a nearly level band across its lower third: there it is sharp (the sensor
 * does not resolve a disc under 2 px, and the lens never gives one under 0.7), and above it, where
 * the figure's arms and head make the most edges, a bright point is a flat disc of 25 to 40 px.
 *
 * It is overexposed 24 times, and the colouriser's levels are set well under full for it
 * (./video/looks.ts). Each of its channels rolls off on its own over the knee, but a tenth of
 * each stays tied to the brightest; and its green and blue see a tenth of the red phosphor. So a
 * red many times too bright is cream, its green and blue near full and never at it: pure white
 * would need all three lit at once, which nothing in this shot does. Its blue sees the blue
 * phosphor with a tenth as much green and next to no red, so a lit ground is blue, not violet. Its
 * glow is short. Its black is clipped under the tube's, and the room's light on the glass is low,
 * as it must be at this exposure. No tape and no snow on the line: what a tape does belongs to the
 * instrument. The faults of the cuts and the hits still reach the line, the monitor's input, but at
 * 0.15 of their usual strength, and the tape edit's flash at half: as strong as elsewhere, this
 * camera would see them as a pale veil over the whole frame. The hits are carried by the states
 * that change on them.
 */
export const FIGURE_CAM: Cam = { ...side(0.9, 3, [0.5, 0.5], 495, -16), focus: [0.58, 0.58], resolve: 2, residue: 0.7, bokeh: 0.15, fringe: 0 };
export const figure = (len: number, over: Shoot = {}): Take =>
  footage("footage: a figure, on an overdriven camera", "figure", len, {
    kind: "grille",
    cam: () => FIGURE_CAM,
    // the beam's spot at full current 0.17 of a line pitch, so a lit row's gaps fall to a few per cent of its peak
    tube: { lines: 110, mask: "grille", triads: 440, beam: [0.07, 0.17], scan: 1, gain: 2, halo: 0.04, black: [0.00001, 0.00001, 0.00002], glare: 0.006, room: 0.0001 },
    lens: { exposure: 24, knee: 0.9, matrix: seenAs([1, 0.1, 0.1], [0.02, 0.1, 1]), bloom: 0.5, bloomRadius: 11, bloomSpread: 0.45, ca: 0.006, lift: [-0.025, -0.025, -0.018], grain: 0.025 },
    signal: () => ({ tape: 0, snow: 0, static: 0 }),
    hits: [[12, 0.6], [27, 0.6]],
    lineFaults: 0.15,
    faultFlash: 0.5,
    ...over,
  });

/** How the film came into two of them: out of a breakup into blocks, and on a tape edit. */
const GLITCH: Enter = { kind: "glitch", pre: 4, post: 6, peek: 12 };
const TAPE: Enter = { kind: "tape", pre: 5, post: 7 };
/** A take given its place: the frame of the film it begins on. */
const placed = ({ len, ...take }: Take, from: number): Shot => ({ ...take, from, to: from + len });

/** The three shots at their own frame numbers: 40 frames each, from frames 40, 1000 and 560. */
export const FILM_SHOTS: Record<"hand" | "profile" | "figure", Shot> = {
  hand: placed(hand(40, { enter: GLITCH }), 40),
  profile: placed(profile(40), 1000),
  figure: placed(figure(40, { enter: TAPE }), 560),
};

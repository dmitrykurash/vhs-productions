import { LENS, TUBE, type Cam, type Lens, type Plate, type Signal, type Tube } from "../../../engine/crt/gl/look";
import { COOL, ORANGE, SHUTTER, powerOn, thump, type Fx } from "../../../engine/crt/presets";
import { E } from "../../../engine/lib/ease";
import { frameAt, sequence, type Enter, type Frame, type Shot, type Spec, type Take } from "../../../engine/machina/film";
import type { Ring } from "../../../engine/machina/gl/look";
import type { PlaceName } from "../../../engine/machina/places";
import { FILM_SHOTS } from "../../../engine/machina/shots";
import { KIND, breathe, crt, flat, inPlace, onScreen, onScreens, partsOf, side, type Kind, type Screens, type View } from "../../../engine/machina/presets";
import { FIGURE_STATES, LOOKS, figureState, type FigureState } from "../../../engine/machina/video/looks";
import { DECK, type Video } from "../../../engine/machina/video/treat";
import { FOOTAGE, footageById } from "../footage";
import { GROUPS, type EffectMeta, type FootageDef, type Layer, type ParamDef, type Params } from "../types";
import { FILM_ASPECT, WHOLE_SPAN, fitWidth, footageAspect, spanFactor } from "./shape";

/**
 * The effects of the WebGL engine (engine/machina/gl/engine.ts: the CRT film's picture tube with the
 * vector film's additions), each as its entry in the list and what it does to the picture (see
 * STACKS below), which `stackOf` turns into the shots of `engine/machina/film.ts`. Every shot is made
 * with the films' own helpers and presets (`crt`, `inPlace`, `powerOn`, `thump`, `SHUTTER`, the
 * looks of the video instruments, `Enter` and `frameAt`); the numbers chosen here are the films'
 * wherever they have one.
 *
 * The baseline every entry is shown over is the films' clean picture: the default tube, signal
 * and lens, square on, the tube filling the frame (`crt("cells", flat(0.92))`).
 *
 * STACKS. Several entries can be applied to one picture (app/src/types.ts, Layer). The engine is
 * one machine, so an entry is not a picture but what it SETS on that machine for a frame: its
 * `recipe` (the tube's kind, the camera, the signal, the tube, the lens, the treatment of the
 * footage, an instrument, a place, a ring), or, for a transition, how one shot gives way to the
 * next. The recipes of a stack are laid over each other in stack order (`merge`), and one function
 * (`specOf`) makes the frame from the result with the films' own helpers (`crt`, `inPlace`), so
 * what those helpers work out from several settings together (the gain of the cells and the bloom
 * for the camera and the tube there are) is worked out for what is really there. Where two
 * entries set the same thing the later one wins; what counts as one thing:
 *
 *   kind     the tube's kind is all of the settings a kind is made of (KIND_KEYS): a later kind
 *            replaces whatever earlier layers set of them, a later setting of one of them (a tube's
 *            lines) replaces that one; a tube filter's Scale and Depth (`tubeScale`, `tubeDepth`,
 *            shapeTube below) go with its kind: a later kind, or an instrument's own tube, drops them
 *   cam      the camera is one setting: a later camera replaces the whole of it
 *   plate    the treatment of the footage (B07 to B11) is one setting; `cover` (the footage over
 *            the whole picture) is another; where the picture comes from (the footage as it is,
 *            none: `noPlate`, or an instrument) another
 *   signal, tube, lens   one setting a key (a smear, a tear, the lines, the bloom ...)
 *   tile, ring, place, instrument   one setting each
 *
 * The clean picture's own camera is not a setting: a View at "Fills the frame" and a tube's
 * "Closer" at 0 set no camera, so the tube or the fault is seen by the camera of the rest of the
 * stack; "Whole tube" and "Closer" above 0 are cameras like any other.
 *
 * An instrument (B12 to B16) is a look of the vector film: the footage through a video
 * instrument, filmed on a tube of its own with a lens and a camera of its own; it replaces the
 * tube, the lens and the camera set before it (`reset`), and the next instrument replaces it.
 * The last transition of a stack gives the shots, the loop and the other footage, and the rest of
 * the stack is laid over both of its shots.
 *
 * The scan processor and the figure's chain (B12, B14) are not made here: they are the film's own
 * shots, run as the film runs them (`fromFilm`, its frame numbers, its tape, its faults), playing
 * either the clip whole through the shot's machine (their default) or the shot as it was cut
 * (FilmTake). They are instruments too, and in a stack the last instrument gives the instrument;
 * when the last is one of them, it gives the shots as well (round and round), and the rest of the
 * stack can change only what the film's machine leaves open (`overFilm`): the signal (the faults),
 * the tube's own settings and the lens set after it, the picture wall, the ring. Its camera, its
 * tube's kind, its framing of the footage and its machine stay the film's; a later camera, tube
 * kind, place or treatment of the footage has nothing to act on there, and a transition does not
 * combine with it (whichever of the two is later gives the shots, the other does nothing).
 *
 * A stack of one entry is exactly that entry as it was made before stacks (checked by
 * app/tools/dry-run.mjs against ./legacy.ts).
 */

export type Ctx = { p: Params; f: FootageDef };
export type Built = {
  shots: Shot[];
  /** Frames after which the shots repeat, and the frame of the shots the first frame shows (default 0). */
  loop?: number;
  start?: number;
  /** The footage the shots show (videos to keep playing). */
  uses: FootageDef[];
  /**
   * Frame `t` of the page (counted from when the stack's effects or footage last changed). Use this,
   * not frameAt(shots, ...): under a transition the rest of the stack runs on the page's frame, and
   * `shots` holds it at frame 0.
   */
  frame: (t: number) => Frame;
  /**
   * The engine is handed the frame of the shots as the frame (its noise, the tape's, an instrument's
   * own frame count), as the film hands it its own frame: for a shot taken from the film whole. Else
   * the frame of the page (plan.ts planAt).
   */
  filmFrame?: boolean;
  /** The frame of the footage on frame `t` of the page, in place of the one the shots ask for: a clip that is not the shot's own plays whole, at its own speed. */
  footageAt?: (t: number) => number;
  /** The instrument draws into float buffers (WebGL 2's EXT_color_buffer_float), and makes a wrong picture without them. */
  float?: boolean;
  /**
   * The shape of the picture, width over height (./shape.ts): the films' 16:9 (FILM_ASPECT, where
   * it is not said) for the samples and under a place; a visitor's video's own shape otherwise.
   */
  aspect?: number;
};

/** What an entry sets on the machine for one frame. Everything is optional: what is not given is left as it is. */
export type Recipe = {
  kind?: Kind;
  cam?: Cam;
  cover?: boolean;
  noPlate?: boolean;
  plate?: Plate;
  signal?: Partial<Signal>;
  tube?: Partial<Tube>;
  lens?: Partial<Lens>;
  tile?: [number, number];
  /** The films' events (thump, powerOn): laid in where the entry stands, like the rest. */
  fx?: Fx[];
  ring?: Ring | null;
  /** The footage through an instrument: what it makes of it, and the frame of the footage it is given. */
  instrument?: { video: Video; index: number };
  place?: { name: PlaceName; view: View; screens: Screens };
  /** An instrument's own filming: forget the tube, the lens and the camera set before. */
  reset?: boolean;
  /**
   * A tube filter's Scale and Depth (E01 to E05; 1 where not given): the tube's own structure made
   * this many times coarser, and cut this much harder into the picture (shapeTube). They go with
   * the kind the filter sets.
   */
  tubeScale?: number;
  tubeDepth?: number;
};
export type EngineEffect = EffectMeta & {
  /**
   * What it sets on frame `t` of the page, on footage `g` (the stack's, or a transition's other
   * one), in a picture of shape `aspect` (width over height; the films' 16:9 where not given).
   * `shift`: how many frames of the page the footage's own clock runs ahead (a file's stretch that
   * starts later in a clip, drive.ts filePlanner; 0 on the page), for a frame of footage the entry
   * picks itself (an instrument's): only that frame moves, never the entry's own timing.
   */
  recipe?: (p: Params, g: FootageDef, t: number, aspect?: number, shift?: number) => Recipe;
  /** A transition: how the next shot comes in, and whether its shots lie over the whole picture. */
  transition?: { enter: (p: Params) => Enter; cover: boolean };
  /**
   * A shot of the film taken whole (B12, B14): the film's shot for footage `g`, what the controls
   * change in each of its frames (nothing, at their defaults), and how it is played (FilmTake).
   */
  whole?: (p: Params, g: FootageDef) => FilmTake;
  /** This entry alone: the same as a stack of one. */
  build: (c: Ctx) => Built;
};
/**
 * A shot of the film as an entry plays it. Without `clip`, the shot itself, round and round: its
 * frames, its opening and its events, with the film's frame numbers. With `clip`, the footage whole
 * at its own speed, round and round, through the shot's machine as it stands on the shot's frame
 * `local(t)` (t: the frame of the page, wrapped at the round below): nothing of the shot's length is
 * played, neither a move across it nor an event at one of its frames, except the shot's struck faults
 * every `every` frames (with the states they strike on, which `local` brings round at that pace).
 */
export type FilmTake = { shot: Shot; tweak: (s: Spec) => Spec; clip?: { local: (t: number) => number; every?: number } };
/** The frame of the shots that frame `t` of the page shows (`t` counts from when the effect was selected). */
export const shotFrame = (b: Pick<Built, "loop" | "start">, t: number) => (b.loop ? (b.start ?? 0) + (t % b.loop) : t);

// ---------------------------------------------------------------------------------- parameters
const range = (key: string, label: string, min: number, max: number, value: number, step?: number, hint?: string): ParamDef => ({ key, label, type: "range", min, max, value, step, hint });
const choice = (key: string, label: string, options: [string, string][], value: string, hint?: string): ParamDef => ({ key, label, type: "select", options: options.map(([v, l]) => ({ value: v, label: l })), value, hint });
const toggle = (key: string, label: string, value: boolean, hint?: string): ParamDef => ({ key, label, type: "toggle", value, hint });
const num = (p: Params, k: string, fallback = 0) => {
  const v = Number(p[k]);
  return Number.isFinite(v) ? v : fallback;
};
const str = (p: Params, k: string) => String(p[k] ?? "");
const yes = (p: Params, k: string) => p[k] === true || p[k] === "true" || p[k] === 1 || p[k] === "1";

// ---------------------------------------------------------------------------- the clean picture
/** How much of the picture's width the clean picture shows: the tube fills the frame. */
const SPAN = 0.92;
/**
 * The reel's footage as the CRT film shows it: black and white in its cool grey, a little more
 * contrast, 1.14 picture widths wide (s5-nihilo.ts). The CRT film gives it a gain of 0.62 under a
 * tape, which lifts its blacks; shown clean it is given a little more (the grid loop's 0.55 is dark
 * on purpose, under its marks, and is multiplied by its DIM as well). A camera that takes in 0.92
 * of the picture's width sees 0.03 to 0.97 of it across and 0.15 to 0.85 down (lens included);
 * the footage reaches 0.07 beyond that on every side, room for the faults that pull lines sideways.
 */
const REEL: Plate = { x: 0.5, y: 0.5, w: 1.14, fx: "plain", tint: COOL, gamma: 1.15, gain: 0.7 };
/**
 * The vector film's clips (752 x 560, nearly 4:3) are in colour: shown in their own colours over
 * the whole picture, with the CRT film's numbers for footage in colour (its archive opening: gain
 * 0.62, gamma 1.25), a little brighter because most of the clips stand on a black ground.
 */
const CLIP: Plate = { x: 0.5, y: 0.5, w: 1.01, fx: "colour", sat: 1, gamma: 1.2, gain: 0.75 };
/** A visitor's video: in its own colours, with the numbers of the clips (the films' numbers for footage in colour on this tube). */
const UPLOAD: Plate = { ...CLIP };

/**
 * Where a piece of footage lies in the picture. `cover`: over the whole 4:3 picture, for a camera
 * that sees more than the middle of it, and for the faults that bring the top and bottom of the
 * picture into the frame (a roll) or throw parts of it far (blocks, torn bands): then no edge of
 * the footage is ever seen, at the cost of its sides.
 *
 * A visitor's video, and any footage in a frame that is not the films' 16:9, lies where ./shape.ts
 * says for the frame (`aspect`): the window with the films' margin, or with `cover` the tube's
 * whole height as well, or in a place (`room`) the tube's whole height; centred, in its own shape.
 */
const plateOf = (f: FootageDef, cover = false, aspect = FILM_ASPECT, room = false): Plate => {
  if (f.kind !== "upload" && aspect === FILM_ASPECT) return f.kind === "reel" ? { ...REEL, aspect: f.aspect, w: cover ? 4 / 3 : REEL.w } : { ...CLIP, aspect: f.aspect };
  const af = footageAspect(f);
  return { ...(f.kind === "reel" ? REEL : f.kind === "clip" ? CLIP : UPLOAD), aspect: af, w: fitWidth(af, aspect, room ? "tube" : cover ? "cover" : "clean") };
};
/** Whether footage is laid as ./shape.ts says rather than as the films lay it: a visitor's video, or any footage in a frame not the films'. */
const reshaped = (f: FootageDef, aspect: number) => f.kind === "upload" || aspect !== FILM_ASPECT;
/**
 * An instrument's fit of such footage in its own 4:3 picture: centred, over the window and the
 * tube's height (as the films lay the reel's footage over an instrument's whole picture), or in a
 * place the tube's height.
 */
const fitVideo = (v: Video, f: FootageDef, aspect: number, room = false): Video => ({ ...v, w: fitWidth(footageAspect(f), aspect, room ? "tube" : "cover"), x: 0.5, y: 0.5 });

/** The frame of footage for frame t of a shot: a reel shot plays live (its number is not used), a clip at its own 24 fps, round and round. */
const frameOf = (f: FootageDef, t: number) => (f.kind === "clip" ? Math.floor((t * f.fps) / 30) % (f.count ?? 97) : 0);

/**
 * The whole tube, square on: a 16:9 frame that takes in 1.42 picture widths shows the whole 4:3
 * picture and a little round it (to 0.03 of the picture's height above and below it, lens and glass
 * included; more at the sides): the edge of the glass and the lip of the set, which the engine
 * draws itself (the tube pass's housing; the machina engine never sits the tube in the CRT film's
 * photographed set). For the faults that live at the edges of the picture.
 */
const WHOLE = WHOLE_SPAN;
type ViewName = "whole" | "fill";
const viewParam = (value: ViewName) =>
  choice("view", "View", [["whole", "whole tube"], ["fill", "full frame"]], value, "Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it.");
const viewOf = (p: Params): ViewName => (str(p, "view") === "fill" ? "fill" : "whole");
/** The camera of a view at frame t. */
const camOf = (v: ViewName, t: number) => breathe(flat(v === "whole" ? WHOLE : SPAN), t);

const nothing = () => undefined;

/** The settings a kind of tube is made of: a layer that picks a kind sets all of them. */
const KIND_KEYS = [...new Set(Object.values(KIND).flatMap((k) => Object.keys(k)))] as (keyof Tube)[];
const without = <T extends object>(o: T | undefined, keys: readonly string[]): T => {
  const out = { ...o } as Record<string, unknown>;
  for (const k of keys) delete out[k];
  return out as T;
};

/** The recipes of a stack laid over each other in order (see the head of this file). */
export const merge = (list: Recipe[]): Recipe => {
  const R: Recipe = {};
  for (const r of list) {
    if (r.reset) {
      delete R.tube;
      delete R.lens;
      delete R.cam;
      delete R.tubeScale;
      delete R.tubeDepth;
    }
    // crt() lays the kind's own settings under R.tube: here only what earlier layers set of them goes
    if (r.kind !== undefined) {
      R.kind = r.kind;
      R.tube = without(R.tube, KIND_KEYS);
      delete R.tubeScale;
      delete R.tubeDepth;
    }
    if (r.tubeScale !== undefined) R.tubeScale = r.tubeScale;
    if (r.tubeDepth !== undefined) R.tubeDepth = r.tubeDepth;
    if (r.cam) R.cam = r.cam;
    if (r.cover !== undefined) R.cover = r.cover;
    // where the picture comes from is one thing: the footage switched off after an instrument
    // takes its picture away too, an instrument after it brings the footage back through it
    if (r.noPlate !== undefined) R.noPlate = r.noPlate;
    if (r.noPlate) delete R.instrument;
    if (r.plate) R.plate = r.plate;
    if (r.signal) R.signal = { ...R.signal, ...r.signal };
    if (r.tube) R.tube = { ...R.tube, ...r.tube };
    if (r.lens) R.lens = { ...R.lens, ...r.lens };
    if (r.tile) R.tile = r.tile;
    // an event's settings are laid in where its entry stands, as look() lays them over the shot's
    for (const x of r.fx ?? []) {
      if (x.cam && R.cam) R.cam = { ...R.cam, ...x.cam };
      if (x.tube) R.tube = { ...R.tube, ...x.tube };
      if (x.signal) R.signal = { ...R.signal, ...x.signal };
      if (x.lens) R.lens = { ...R.lens, ...x.lens };
    }
    if ("ring" in r) R.ring = r.ring;
    if (r.instrument) {
      R.instrument = r.instrument;
      delete R.noPlate;
    }
    if (r.place) R.place = r.place;
  }
  return R;
};

/**
 * The light a tube gives off for an even picture, against that picture (the tube shader's own
 * averages, engine/crt/gl/shaders.ts: the glow each cell throws into the black round it, as the
 * shader averages it from afar, `(1 + 0.45 skirt / avg)` where the mask is in, and the light
 * scattered in the glass, `halo`). The scan lines and the cells themselves are normalised there:
 * how they are cut does not change the average.
 */
const lightOf = (t: Tube): number => {
  if (t.mask === "mono") return 1 + t.halo;
  const avg = (t.fill[0] * (t.mask === "grille" ? 1 : t.fill[1]) * (1 - 0.14 * t.core)) / 3;
  return 1 + (t.maskAmount * 0.45 * t.skirt[0]) / avg + t.halo;
};
/**
 * A tube filter's Scale and Depth laid on the tube of the frame (the kind's settings, and what the
 * stack set of them). Both 1: the tube as it is, the very same settings.
 *
 * Scale s: a coarser tube showing the same picture. Its triads and scan lines are s times fewer
 * across the same glass (a one-phosphor tube has no triads: its lines alone). Everything else of
 * the tube is measured in its own pitch (the beam's spot in lines, a cell's size, its glow's reach
 * and its rows in triads, the slot's stagger in cells), so it scales with it; the cells and the
 * lines are normalised, so the picture's brightness stays; the glow and the stop-down close up
 * (engine/crt/presets.ts glowFor, cellGain) follow the cells there are, as they do now.
 *
 * Depth d: how hard the structure is cut into the picture, from the tube's own quantities.
 *   below 1  the mask and the lines fade toward an even sheet of light: the mask's amount, the
 *            lines' depth (far and near) times d; at 0 the picture has no structure
 *   above 1  the lines cut toward their full depth (1 - (1 - depth) / d), the beam's spot
 *            narrower (/ sqrt d), the phosphor of each cell smaller (fill / d^0.35), its glow into
 *            the black round it and the glass's scatter weaker (/ d): darker gaps, tighter lamps
 *   the gain is turned up or down by what the cells' glow and the glass's scatter took away or
 *   gave (lightOf), as a set's brightness control would be, so the picture's average stays level;
 *   the lit parts are then brighter than before, and the brightest of them burn out sooner.
 */
const shapeTube = (kind: Kind, R: Recipe): Partial<Tube> | undefined => {
  const s = R.tubeScale ?? 1, d = R.tubeDepth ?? 1;
  if (s === 1 && d === 1) return R.tube;
  const t: Tube = { ...TUBE, ...KIND[kind], ...R.tube };
  const out: Partial<Tube> = { ...R.tube };
  if (s !== 1) {
    out.lines = t.lines / s;
    if (t.mask !== "mono") out.triads = t.triads / s;
  }
  if (d !== 1) {
    if (d < 1) {
      out.maskAmount = t.maskAmount * d;
      out.scan = t.scan * d;
      out.scanNear = t.scanNear * d;
    } else {
      out.scan = 1 - (1 - t.scan) / d;
      if (t.scanNear > 0) out.scanNear = 1 - (1 - t.scanNear) / d;
      const spot = 1 / Math.sqrt(d), cell = Math.pow(d, -0.35);
      out.beam = [t.beam[0] * spot, t.beam[1] * spot];
      out.fill = [t.fill[0] * cell, t.fill[1] * cell];
      out.skirt = [t.skirt[0] / d, t.skirt[1]];
      out.halo = t.halo / d;
    }
    out.gain = (t.gain * lightOf(t)) / lightOf({ ...t, ...out } as Tube);
  }
  return out;
};
/**
 * Frame t of footage g with a recipe: the clean picture (`crt("cells", flat(0.92))`) with what it
 * sets (the stack's base recipe gives the clean camera, so `R.cam` is there unless an instrument
 * has just been told to forget it and given its own).
 */
export const specOf = (g: FootageDef, t: number, R: Recipe, aspect = FILM_ASPECT, shift = 0): Spec => {
  const cam = R.cam ?? breathe(flat(SPAN), t);
  const kind = R.kind ?? "cells";
  const more = { signal: R.signal, tube: shapeTube(kind, R), lens: R.lens, tile: R.tile };
  if (R.instrument) {
    // the instrument makes a picture the size of the tube in its own colours; a treatment set
    // with it is laid on that picture, the footage's own place in the picture is not used
    const base = R.place ? inPlace(kind, R.place.name, R.place.view, R.place.screens, { ...more, plate: R.plate }) : crt(kind, cam, { ...more, plate: R.plate });
    const video = reshaped(g, aspect) ? fitVideo(R.instrument.video, g, aspect, Boolean(R.place)) : R.instrument.video;
    const spec: Spec = { draw: nothing, footage: { clip: g.id, index: R.instrument.index }, look: { ...base, video } };
    if ("ring" in R) spec.ring = R.ring;
    return spec;
  }
  const plate = R.noPlate ? undefined : { ...plateOf(g, R.cover, aspect, Boolean(R.place)), ...R.plate };
  const look = R.place ? inPlace(kind, R.place.name, R.place.view, R.place.screens, { ...more, plate }) : crt(kind, cam, { ...more, plate });
  const spec: Spec = { draw: nothing, plate: R.noPlate ? null : { name: g.id, index: frameOf(g, t + shift) }, look };
  if ("ring" in R) spec.ring = R.ring;
  return spec;
};

/** A single shot that lasts as long as the page is open: no cut into it, no beat. */
const held = (make: (t: number) => Spec): Shot[] => [{ name: "the effect", from: 0, to: 1e9, cut: 0, pulse: false, make: (t) => make(t) }];

/** Whether a frame made with this recipe shows footage at all. */
const showsFootage = (R: Recipe) => Boolean(R.instrument) || !R.noPlate;

/** An entry's parameters with its defaults under them (a layer may come with some missing). */
export const paramsOf = (e: EffectMeta, p: Params | undefined): Params => ({ ...Object.fromEntries(e.params.map((d) => [d.key, d.value])), ...p });

/** The other footage of a transition: a reel shot unlike the first, never the same one. */
const PARTNERS = ["burst", "face", "headon", "chase"];
export const partnerOf = (f: FootageDef): FootageDef => footageById(PARTNERS.find((id) => id !== f.id && footageById(id)?.clip !== f.clip) ?? PARTNERS.find((id) => id !== f.id))!;
/** How long each footage holds between two transitions, frames. */
const HOLD = 36;

/**
 * A stack of the engine's entries on footage f, in the order they are applied. With no transition
 * in it, one held shot of f. With one or more, the last of them gives the shots: two shots of
 * different footage, A (the one chosen) and B: A holds, the transition, B holds, the transition
 * back, round and round. The shots are A B A B A laid end to end; the loop is two shots long and
 * starts where the transition into the third (A again) has settled: it opens on A, alone, and its
 * last frame is the one before its first. `frameAt` does the rest. The other entries are laid over
 * both shots on every frame, at the frame of the page: a roll keeps rolling through the cut, and
 * footage seen through an instrument plays on through it (footage seen as it is starts again with
 * each shot, as before).
 */
export const stackOf = (layers: { e: EngineEffect; p: Params }[], f: FootageDef, shift = 0): Built => {
  const ls = layers.map(({ e, p }) => ({ e, p: paramsOf(e, p) }));
  // a file's stretch that starts later in the footage (drive.ts filePlanner): its frames are the
  // ones `shift` frames of the page on, everything else as on the page (0: the page itself)
  const ahead = (g: FootageDef) => (g === f ? shift : 0);
  const filmAt = filmOf(ls, f);
  // the picture's shape: the films' for the samples and under a place (its photograph is
  // landscape), a visitor's video's own otherwise (./shape.ts)
  const recipesIn = (a: number) => (g: FootageDef, t: number) => ls.flatMap(({ e, p }) => (e.recipe ? [e.recipe(p, g, t, a, ahead(g))] : []));
  const aspect = f.kind !== "upload" || (filmAt < 0 && merge(recipesIn(FILM_ASPECT)(f, 0)).place) ? FILM_ASPECT : footageAspect(f);
  const recipesAt = recipesIn(aspect);
  const shaped = (b: Built): Built => (aspect === FILM_ASPECT ? b : { ...b, aspect });
  if (filmAt >= 0) return shaped(fromFilm(ls, filmAt, f, aspect, shift));
  const last = [...ls].reverse().find(({ e }) => e.transition);
  if (!last) {
    const shots = held((t) => specOf(f, t, merge([{ cam: breathe(flat(SPAN), t) }, ...recipesAt(f, t)]), aspect, shift));
    return shaped({ shots, uses: showsFootage(merge(recipesAt(f, 0))) ? [f] : [], frame: (t) => frameAt(shots, t) });
  }
  const other = partnerOf(f);
  const { enter, cover } = last.e.transition!;
  const e0 = enter(last.p);
  const slow = num(last.p, "slow", 1);
  const e: Enter = { ...e0, pre: Math.max(1, Math.round(e0.pre * slow)), post: Math.max(1, Math.round(e0.post * slow)) };
  const len = e.pre + e.post + HOLD;
  const shotsAt = (now: number) => {
    const take = (g: FootageDef, enters: boolean): Take => ({
      name: g.id,
      len,
      cut: 0,
      pulse: false,
      enter: enters ? e : undefined,
      make: (t, fr) => specOf(g, t, merge([{ cam: breathe(flat(SPAN), fr), cover }, ...recipesAt(g, now)]), aspect, ahead(g)),
    });
    return sequence(0, [take(f, false), take(other, true), take(f, true), take(other, true), take(f, true)]);
  };
  const timing = { loop: 2 * len, start: 2 * len + e.post };
  return shaped({ shots: shotsAt(0), ...timing, uses: showsFootage(merge(recipesAt(f, 0))) ? [f, other] : [], frame: (t) => frameAt(shotsAt(t), shotFrame(timing, t)) });
};

// ------------------------------------------------------------------ shots taken whole from the film
type Laid = { e: EngineEffect; p: Params };
/** Whether a layer takes the picture's source away from what is before it: an instrument, or the footage switched off. */
const takesSource = ({ e, p }: Laid, f: FootageDef) => {
  if (e.whole) return true;
  const r = e.recipe?.(p, f, 0);
  return Boolean(r?.instrument || r?.noPlate);
};
/**
 * The layer that is a shot of the film and gives the stack its shots, or -1: the last such layer,
 * if nothing after it takes the picture's source away (an instrument, the footage switched off)
 * and no transition comes after it.
 */
const filmOf = (ls: Laid[], f: FootageDef) => {
  for (let i = ls.length - 1; i >= 0; i--) {
    if (ls[i].e.transition) return -1;
    if (ls[i].e.whole) return i;
    if (takesSource(ls[i], f)) return -1;
  }
  return -1;
};
/**
 * What the rest of a stack changes in a frame of the film's shot: the signal (the layers before it,
 * then the film's own, then the layers after it, key by key), the tube's settings and the lens set
 * after it (it is an instrument: it has its own tube and lens, and forgets those set before it), the
 * picture wall and the ring. The film's camera, its tube's kind and its framing are left as they are.
 */
const overFilm = (s: Spec, before: Recipe, after: Recipe, all: Recipe): Spec => {
  const look = { ...s.look, signal: { ...before.signal, ...s.look.signal, ...after.signal }, tube: { ...s.look.tube, ...after.tube }, lens: { ...s.look.lens, ...after.lens } };
  if (all.tile) look.tile = all.tile;
  const out: Spec = { ...s, look };
  if ("ring" in all) out.ring = all.ring;
  return out;
};
/**
 * How long a clip played whole through a shot of the film goes on before everything comes round:
 * a whole number of the clip's own exact period (its frames at its speed against the page's thirty:
 * 97 frames at 24 come back to frame 0 on the same page frame every 485 frames) and of `every`,
 * the first such at or over two minutes (3880 frames for the film's clips, whose period is 485, and
 * the figure's states, 40). The frame numbers handed to the engine (its noise, the tape's timing,
 * an instrument's own count) run on over it, one a frame, and go back to the first only where the
 * clip goes back to its first frame.
 */
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const roundOf = (f: FootageDef, every = 1) => {
  // a video (a visitor's) is not played by its frame numbers but as a player plays it, round and
  // round at its own length: the frame numbers run on for two minutes (whole rounds of `every`)
  if (f.kind !== "clip") return every * Math.max(1, Math.ceil(3600 / every));
  const count = f.count ?? 97, fps = f.fps || 30;
  const period = (30 * count) / gcd(30 * count, fps);
  const both = (period * every) / gcd(period, every);
  return both * Math.max(1, Math.ceil(3600 / both));
};
/**
 * A stack whose shots are a shot of the film (layer `at`), played as its entry says (FilmTake).
 * The shot itself: round and round, with the film's frame numbers (engine/machina/shots.ts keeps
 * the shot as the film had it); the cut into the shot and the transitions are the edit's,
 * and are left out; on a clip that is not the shot's own, that clip plays whole at its own speed
 * through the same machine. The clip whole: on every clip, the shot's own included, the clip at its
 * own speed through the machine as it stands on the frame `local` gives, the camera breathing on
 * the frame numbers that run on, no lift of the exposure on the music's beat (that is the film's
 * timeline), and only the struck faults the take brings round with `every`. The rest of the stack
 * is laid on each frame at the frame of the page, before frameAt adds the faults.
 */
const fromFilm = (ls: Laid[], at: number, f: FootageDef, aspect = FILM_ASPECT, shift = 0): Built => {
  const { e, p } = ls[at];
  const { shot, tweak, clip } = e.whole!(p, f);
  const own = !clip && f.kind === "clip" && f.clip === shot.make(0, shot.from).footage?.clip;
  const played: Shot = clip ? playedWhole(shot, clip, f) : shot;
  const rest = ls.length > 1;
  const recipes = (list: Laid[], t: number) => list.flatMap(({ e: x, p: q }) => (x.recipe ? [x.recipe(q, f, t, aspect, shift)] : []));
  // a visitor's video: the scan processor is handed it laid in a 4:3 picture of its own (plan.ts
  // `fit`, frame.ts), which fills the processor's picture; the figure's chain fits it itself
  const fitted = (v: Video): Video => (v.kind === "scan" ? { ...v, w: 1, x: 0.5, y: 0.5 } : fitVideo(v, f, aspect));
  const shotsAt = (now: number): Shot[] => {
    const over = rest ? ((s: Spec) => overFilm(s, merge(recipes(ls.slice(0, at), now)), merge(recipes(ls.slice(at + 1), now)), merge(recipes(ls, now)))) : (s: Spec) => s;
    return [
      {
        ...played,
        make: (t, fr) => {
          const s = over(tweak(played.make(t, fr)));
          const out: Spec = { ...s, footage: { clip: f.id, index: s.footage?.index ?? 0 } };
          if (reshaped(f, aspect) && s.look.video) out.look = { ...s.look, video: fitted(s.look.video) };
          return out;
        },
      },
    ];
  };
  const timing = { loop: played.to - played.from, start: played.from };
  return {
    shots: shotsAt(0),
    ...timing,
    filmFrame: true,
    footageAt: own ? undefined : (t) => frameOf(f, t + shift),
    float: true,
    uses: [f],
    frame: (t) => {
      const fr = frameAt(shotsAt(t), shotFrame(timing, t));
      if (!own || !shift) return fr;
      // the shot's own clip: the frame of it the page shows `shift` frames on, the rest as now
      const later = frameAt(shotsAt(t + shift), shotFrame(timing, t + shift)).a.footage?.index ?? 0;
      const moved = (s: Spec): Spec => (s.footage?.clip === f.id ? { ...s, footage: { ...s.footage, index: later } } : s);
      return { ...fr, a: moved(fr.a), b: fr.b ? moved(fr.b) : null };
    },
  };
};
/**
 * A shot of the film made into one that plays a clip whole (FilmTake `clip`): from the shot's first
 * frame number for a round of the clip (roundOf), each frame the shot's frame `local(t)` with the
 * frame number running on; the shot's struck faults every `every` frames, at their frames of the
 * shot, each a fault of its own (the film picks one by the frame it strikes on); no beat, no knock
 * of the lens, no cut.
 */
const playedWhole = (shot: Shot, clip: NonNullable<FilmTake["clip"]>, f: FootageDef): Shot => {
  const round = roundOf(f, clip.every);
  const hits = clip.every ? Array.from({ length: Math.floor(round / clip.every) }, (_, k) => (shot.hits ?? []).map((h): [number, number] => (typeof h === "number" ? [h + k * clip.every!, 1] : [h[0] + k * clip.every!, h[1]]))).flat() : [];
  return {
    name: `${shot.name} (the clip whole)`,
    from: shot.from,
    to: shot.from + round,
    make: (t, fr) => shot.make(clip.local(t), fr),
    hits,
    pulse: false,
    lineFaults: shot.lineFaults,
    faultFlash: shot.faultFlash,
    trail: shot.trail,
  };
};

/** A stack of the shell's layers (all of them engine entries) on footage f. */
export const buildStack = (layers: Layer[], f: FootageDef, shift = 0): Built =>
  stackOf(
    layers.map((l) => {
      const e = BY_ID.get(l.effect.id);
      if (!e) throw new Error(`The engine has no effect ${l.effect.id}.`);
      return { e, p: l.params };
    }),
    f,
    shift,
  );

// ------------------------------------------------------------------------------------- entries
const GROUP = Object.fromEntries(GROUPS) as Record<string, string>;
type Meta = Omit<EffectMeta, "group" | "renderer" | "footageKinds"> & { footageKinds?: EffectMeta["footageKinds"] };
const define = (m: Meta, more: Pick<EngineEffect, "recipe" | "transition" | "whole">): EngineEffect => {
  const e: EngineEffect = { ...m, group: GROUP[m.id[0]], renderer: "engine", footageKinds: m.footageKinds ?? ["reel", "clip"], ...more, build: ({ p, f }) => stackOf([{ e, p }], f) };
  return e;
};
/** An entry of one held shot: what it sets on each frame. */
const entry = (m: Meta, recipe: (p: Params, g: FootageDef, t: number, aspect?: number, shift?: number) => Recipe) => define(m, { recipe });

const CRT_SIG = "engine/crt/gl/shaders.ts (SIGNAL)";
/** One fault of the line, held, over the clean picture (or as `o` says, which may depend on the parameters). */
type How = Pick<Recipe, "cam" | "cover">;
const fault = (m: Meta, sig: (p: Params, t: number, aspect: number) => Partial<Signal>, o: How | ((p: Params, t: number) => How) = {}) =>
  entry(m, (p, _g, t, aspect = FILM_ASPECT) => ({ ...(typeof o === "function" ? o(p, t) : o), signal: sig(p, t, aspect) }));
/**
 * A fault with a View: the whole tube is a camera of its own, with the footage over the whole
 * picture; filling the frame is the clean picture's camera, so in a stack it leaves the camera to
 * the others (`cover` says whether the footage covers the picture then too).
 */
const viewed = (cover: boolean) => (p: Params, t: number): How => (viewOf(p) === "whole" ? { cam: camOf("whole", t), cover: true } : cover ? { cover: true } : {});

// ============================================================== A. Signal and tape faults
const A: EngineEffect[] = [
  fault(
    {
      id: "A01",
      name: "Bandwidth smear",
      about: "Every edge is smeared sideways along the scan line, as when a signal has too little bandwidth to go from dark to light at once.",
      source: `${CRT_SIG}: uSoft; engine/crt/gl/look.ts Signal.soft`,
      film: "CRT film, vector film, grid loop",
      params: [range("soft", "Smear (px)", 0.35, 10, 4, 0.05, "Length of the smear, in pixels of the 1600-wide picture fed to the tube. A clean signal has about 1, and 4 looks like a tape losing its grip.")],
      footage: "chain",
    },
    (p) => ({ soft: num(p, "soft") }),
  ),
  fault(
    {
      id: "A02",
      name: "Colour lag",
      about: "Colour travels on less bandwidth than brightness and falls out of step with it, so red and blue part either side of every edge, as on a weak analogue signal. On black-and-white footage it shows as red and blue fringes.",
      source: `${CRT_SIG}: uChroma; engine/crt/gl/look.ts Signal.chroma`,
      film: "CRT film (2.2 to 2.4 on the set and the archive), vector film (up to 13 in a tape cut)",
      params: [range("chroma", "Lag (px)", 0, 16, 6, 0.1, "How far red and blue are shifted, each to its own side, in pixels of the 1600-wide picture fed to the tube. On a clean signal the shift stops growing at about 3 px: raise Bandwidth smear, A01, to take it further.")],
      footage: "throttle",
    },
    (p) => ({ chroma: num(p, "chroma") }),
  ),
  fault(
    {
      id: "A03",
      name: "Line jitter",
      about: "Every scan line starts a little early or late, by a new amount on every line and every frame, so upright edges fray, as when the sync is unsteady.",
      source: `${CRT_SIG}: uJit; engine/crt/gl/look.ts Signal.jitter`,
      film: "CRT film, vector film (0.4 clean, up to 7 in faults and cuts)",
      params: [range("jitter", "Jitter (px)", 0, 14, 4, 0.1, "Spread of the line starts, in pixels of the 1600-wide picture fed to the tube. A clean signal has 0.4.")],
      footage: "engine",
    },
    (p) => ({ jitter: num(p, "jitter") }),
  ),
  fault(
    {
      id: "A04",
      name: "Tear",
      about: "Bands of lines let go and are pulled sideways, full of noise, in new places on every frame, as when a picture is switched before the sync has settled.",
      source: `${CRT_SIG}: uTear; engine/crt/presets.ts cutIn/cutOut`,
      film: "CRT film (cuts), vector film (tape edits and faults), grid loop",
      params: [range("tear", "Amount", 0, 1, 0.6, 0.01, "How far the bands are pulled and how much noise fills them.")],
      footage: "chase",
    },
    (p) => ({ tear: num(p, "tear") }),
  ),
  fault(
    {
      id: "A05",
      name: "Vertical-hold roll",
      about: "The vertical hold has let go and the picture rolls, the black bar between one picture and the next crossing the glass. Alternate lines can trail half a frame apart, as the two fields of a real frame do.",
      source: `${CRT_SIG}: uRoll, uRoll2; engine/crt/presets.ts rollOut/rollIn`,
      film: "CRT film (channel changes), vector film (faults)",
      params: [
        range("speed", "Speed (rolls/s)", -3, 3, 0.6, 0.05, "Whole pictures that pass in a second. Below zero the picture rolls down."),
        toggle("fields", "Split fields", true, "On: every other line is half a frame further on, like the two fields of a rolling interlaced picture. Off: all the lines move together."),
        viewParam("fill"),
      ],
      footage: "front",
    },
    (p, t) => {
      const v = num(p, "speed") / 30;
      const r = (((t * v) % 1) + 1) % 1;
      return { roll: r, roll2: yes(p, "fields") ? r + v / 2 : null };
    },
    viewed(true),
  ),
  fault(
    {
      id: "A06",
      name: "Hook",
      about: "The top lines of the picture are pulled sideways and straighten within a few dozen lines, as when the line oscillator is still catching up after the blanking bar between pictures.",
      source: `${CRT_SIG}: uHook; engine/machina/presets.ts tuneIn`,
      film: "vector film (tuneIn, faults, tape cuts), CRT film",
      note: "The picture is held part-way through a roll, so that its top edge, the black bar above it and the bend can be seen. Top edge at sets where they stand.",
      params: [
        range("hook", "Bend (widths)", -0.3, 0.3, 0.08, 0.005, "How far the top line is pulled, as a share of the picture's width. Below zero it bends the other way."),
        range("at", "Top edge at", 0, 0.9, 0.3, 0.01, "Where the top of the picture stands: a share of the frame's height in the full frame view, of the picture's on the whole tube, where 0 is a steady picture."),
        viewParam("fill"),
      ],
      footage: "front",
    },
    (p, _t, aspect) => {
      // a 16:9 frame that takes in SPAN of the picture's width takes in SPAN * 0.75 of its height (0.155 to 0.845 of it);
      // a frame of another shape what its window takes in (./shape.ts); the top of the picture stands where y + roll wraps round
      const at = num(p, "at");
      const tall = aspect === FILM_ASPECT ? SPAN * 0.75 : (SPAN * spanFactor(aspect)) / aspect / 0.75;
      const y = viewOf(p) === "fill" ? (aspect === FILM_ASPECT ? 0.5 - SPAN * 0.375 + at * SPAN * 0.75 : 0.5 - tall / 2 + at * tall) : at;
      return { hook: num(p, "hook"), roll: (((1 - y) % 1) + 1) % 1 };
    },
    viewed(true),
  ),
  fault(
    {
      id: "A07",
      name: "Empty-channel static",
      about: "The noise of a receiver tuned to no station, its gain right up, in place of the picture: short dashes rather than dots, now and then a spark, and a level that drifts unevenly down the glass.",
      source: `${CRT_SIG}: uStatic; engine/machina/film.ts during() (static)`,
      film: "vector film (channel-change cuts), CRT film (the tuner), grid loop",
      params: [range("static", "Amount", 0, 1, 0.6, 0.01, "How much of the picture is lost to the noise. At 1 none of it is left.")],
      footage: "burst",
    },
    (p) => ({ static: num(p, "static") }),
  ),
  fault(
    {
      id: "A08",
      name: "Snow",
      about: "Fine noise over the picture, a new grain on every frame, as from a weak or distant signal.",
      source: `${CRT_SIG}: uSnow`,
      film: "CRT film, vector film",
      params: [range("snow", "Amount", 0, 1, 0.3, 0.01, "A clean signal has a trace of it, 0.03.")],
      footage: "wait",
    },
    (p) => ({ snow: num(p, "snow") }),
  ),
  fault(
    {
      id: "A09",
      name: "Ghost",
      about: "A faint second picture a little to the right, as when the signal also arrives a moment late, by a reflection off a building or a hill.",
      source: `${CRT_SIG}: uGhost`,
      film: "CRT film (the archive opening), vector film",
      params: [range("ghost", "Amount", 0, 1, 0.3, 0.01, "Strength of the second picture. A clean signal has 0.03, and around 0.12 reads as poor reception.")],
      footage: "lamp",
    },
    (p) => ({ ghost: num(p, "ghost") }),
  ),
  fault(
    {
      id: "A10",
      name: "Sway",
      about: "The picture sways from side to side in a slow wave that runs down the glass, as on a weak or badly held signal.",
      source: `${CRT_SIG}: uWob; engine/crt/presets.ts ONSET_LINE`,
      film: "CRT film (0.5 clean, 0.9 to 1.3 on the set and the archive)",
      params: [range("wobble", "Sway (px)", 0, 40, 10, 0.5, "How far the lines swing, in pixels of the 1600-wide picture fed to the tube. A clean signal has 0.5.")],
      footage: "engine",
    },
    (p) => ({ wobble: num(p, "wobble") }),
  ),
  fault(
    {
      id: "A11",
      name: "Horizontal-hold slip",
      about: "The horizontal hold has lost its place: each line starts later than the one above, so the picture leans over and wraps round, with the black of the blanking between.",
      source: `${CRT_SIG}: uSlip; engine/crt/presets.ts slipOut/slipIn`,
      film: "CRT film (up to 0.55 in a cut), vector film (faults)",
      params: [range("slip", "Slip (widths)", -0.6, 0.6, 0.18, 0.005, "How far the lines are pushed, as a share of the picture's width. Below zero the picture leans the other way."), viewParam("fill")],
      footage: "above",
    },
    (p) => ({ slip: num(p, "slip") }),
    viewed(true),
  ),
  entry(
    {
      id: "A12",
      name: "Degauss",
      about: "The degaussing coil thumps: the picture swims, the beams land on the wrong phosphors so patches of false colour drift over it, and it settles. It thumps again about every two seconds.",
      source: `${CRT_SIG}: uDegauss; engine/crt/presets.ts thump()`,
      film: "CRT film",
      params: [
        range("coil", "Coil strength", 0, 1, 0.45, 0.01, "How far the picture swims and how strong the false colour is. The jitter of each thump stays even at 0."),
        range("len", "Settle (frames)", 4, 60, 12, 1, "Frames the picture takes to settle after each thump."),
      ],
      footage: "face",
    },
    (p, _g, t) => {
      const len = Math.round(num(p, "len", 12));
      const period = Math.max(60, len + 30);
      const th = thump(t % period, len);
      const fx: Fx = { ...th, signal: th.signal ? { ...th.signal, degauss: ((th.signal.degauss ?? 0) * num(p, "coil")) / 0.45 } : undefined };
      return { fx: [fx] };
    },
  ),
  fault(
    {
      id: "A13",
      name: "VHS tape",
      about: "The picture played off a worn VHS tape: no upright is straight, the top lines lean like a flag, the bottom lines shear where the heads switch, colour is coarse and late, the blacks are cold, and a band of torn, snowy lines climbs the picture where the heads lose the track.",
      source: `${CRT_SIG}: uTape, uTrack, uTapeSeed; engine/crt/presets.ts TAPE, BAD_TAPE`,
      film: "CRT film, vector film, grid loop",
      note: "The leaning top and the sheared bottom are at the edges of the picture, which the full frame view crops off. Set View to whole tube to see them.",
      params: [
        range("tape", "Wear", 0, 1, 0.9, 0.01, "How much of the tape's look is laid over the picture."),
        range("track", "Tracking error", 0, 1, 0.35, 0.01, "How badly the heads track. About 0.35 is a worn tape, 0.85 one that has nearly lost its track."),
        range("step", "Hold (frames)", 1, 6, 2, 1, "Frames each pattern of faults is held before a new one. 2 or 3 gives a stepped, less busy look."),
        viewParam("fill"),
      ],
      footage: "chase",
    },
    (p) => ({ tape: num(p, "tape"), track: num(p, "track"), tapeStep: Math.round(num(p, "step", 2)) }),
    viewed(false),
  ),
  entry(
    {
      id: "A14",
      name: "Switch-on",
      about: "A set switched on: on the dark tube a spot runs out into a line, the line opens into the picture a little too far and comes back, and the bare grey raster flickers away to black. It repeats, with a dark second before each switch-on.",
      source: `${CRT_SIG}: uOpen, uRaster; engine/crt/presets.ts powerOn()`,
      film: "CRT film (its start), vector film",
      params: [
        range("slow", "Slower", 1, 8, 1, 0.25, "How many times longer the switch-on takes. At 1 it lasts 24 frames, under a second."),
        range("raster", "Raster glow", 0, 2, 1, 0.05, "Brightness of the grey raster as the picture opens, as a multiple of the usual."),
        viewParam("fill"),
      ],
      footage: "look",
    },
    (p, _g, t) => {
      const slow = num(p, "slow", 1);
      const on = Math.ceil(24 * slow);
      const period = 30 + on + 45;
      const k = t % period;
      const fx = powerOn(k < 30 ? 0 : (k - 30) / slow);
      if (fx.signal?.raster !== undefined) fx.signal = { ...fx.signal, raster: fx.signal.raster * num(p, "raster", 1) };
      // the raster opens over the whole picture, footage and all: it covers the picture in both views
      return { ...viewed(true)(p, t), fx: [fx] };
    },
  ),
  fault(
    {
      id: "A15",
      name: "Ordered dither",
      about: "The picture as an early home computer would hold it: a few levels per colour, with a 4 x 4 Bayer pattern of dots standing in for the shades between. In full colour or in one tint.",
      source: `${CRT_SIG}: uDither, uDitherLevels, uDitherMono, uDitherTint; engine/crt/presets.ts DITHER, ONEBIT`,
      film: "CRT film, vector film (choir cut), grid loop",
      params: [
        range("size", "Dot size (px)", 0, 20, 5, 0.5, "Size of one dot, in pixels of the 1600-wide picture fed to the tube. 0 turns the dither off. At 5 or 6 it reads clearly as dots."),
        range("levels", "Levels", 2, 8, 2, 1, "Shades each colour is cut to before the dots make up the rest. At 2 each colour is on or off."),
        choice("tint", "Colour", [["colour", "full colour"], ["white", "white"], ["ice", "ice blue"], ["orange", "orange"]], "colour", "Full colour, or the picture's brightness alone in one tint."),
      ],
      footage: "throttle",
    },
    (p) => {
      const tint = { colour: null, white: [1, 1, 1], ice: [0.85, 0.9, 1], orange: ORANGE }[str(p, "tint")] as Signal["ditherTint"] | undefined;
      return { dither: num(p, "size"), ditherLevels: Math.round(num(p, "levels", 2)), ditherTint: tint ?? null };
    },
  ),
  fault(
    {
      id: "A16",
      name: "Digital glitch",
      about: "A digital fault: slices of the picture slide sideways, some smear out from a single column, blocks jump out of place, and some slices part their colours, lose every other pair of lines or carry only noise.",
      source: `${CRT_SIG}: uGlitch, uGlitchSeed; engine/crt/presets.ts GLITCH()`,
      film: "CRT film, vector film (choir cut)",
      params: [
        range("glitch", "Amount", 0, 1, 0.5, 0.01, "How many slices and blocks break, and how far they move."),
        range("step", "Hold (frames)", 1, 8, 2, 1, "Frames each pattern of the fault is held before a new one."),
      ],
      footage: "visor",
    },
    (p) => ({ glitch: num(p, "glitch"), glitchStep: Math.round(num(p, "step", 2)) }),
    { cover: true },
  ),
  entry(
    {
      id: "A17",
      name: "Bare raster",
      about: "The tube's raster lit with no signal on it, a grey field of scan lines, as a set shows for a moment after switch-on. Over the picture it lifts the blacks into lit lines.",
      source: `${CRT_SIG}: uRaster; engine/crt/presets.ts powerOn()`,
      film: "CRT film, vector film",
      params: [range("raster", "Brightness", 0, 1, 0.3, 0.01, "Brightness of the grey field."), toggle("picture", "Show picture", true, "Off: the raster alone, without the video.")],
      footage: "wait",
    },
    (p) => ({ noPlate: !yes(p, "picture"), signal: { raster: num(p, "raster") } }),
  ),
  entry(
    {
      id: "A18",
      name: "Picture wall",
      about: "The picture repeated across and down the tube, as an old video mixer could multiply a picture into a wall of itself. Signal faults in the stack fall across the wall as a whole.",
      source: "engine/machina/gl/shaders.ts (SIGNAL): uTile; engine/machina/gl/look.ts Look.tile",
      film: "vector film (third cut: 2 x 2 to 4 x 4)",
      params: [range("across", "Across", 1, 8, 3, 1), range("down", "Down", 1, 8, 3, 1)],
      footage: "chain",
    },
    (p) => ({ cover: true, tile: [Math.round(num(p, "across", 1)), Math.round(num(p, "down", 1))] }),
  ),
];

// =============================================================== B. Footage treatments
const PLATE_FX = "engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate";
const treated = (m: Meta, plate: (p: Params) => Plate) => entry(m, (p) => ({ plate: plate(p) }));

/**
 * The vector film's footage shots, as `footage()` of engine/machina/shots.ts makes them: the clip of a look
 * of engine/machina/video/looks.ts played through its instrument, on a tube that fills the frame.
 * The tape and the faults struck in the middle of those shots are left out: here the instrument is
 * the effect. A clip that is not the look's own plays at its own 24 fps; a reel shot plays live and
 * is laid over the whole picture.
 */
type Shoot = { kind?: Kind; cam?: (t: number) => Cam; tube?: Partial<Tube>; lens?: Partial<Lens>; skip?: number };
const LOOP = 40;
const instrument = (look: keyof typeof LOOKS, o: Shoot, video: (v: Video, t: number, p: Params, own: boolean) => Video) =>
  (p: Params, g: FootageDef, t: number, _aspect?: number, shift = 0): Recipe => {
    const L = LOOKS[look];
    const own = g.kind === "clip" && g.clip === L.clip;
    const skip = o.skip ?? 0;
    // no loop of the whole: the look's own timing (its instrument, its camera, its own clip's
    // frames) goes round every LOOP frames, while other footage plays on, the whole clip
    const lt = t % LOOP;
    let v = L.video(lt + skip);
    if (g.kind === "reel") v = { ...v, w: Math.max(v.w ?? 1, 4 / 3) };
    return {
      reset: true,
      kind: o.kind ?? "cells",
      cam: o.cam ? o.cam(lt) : breathe(flat(0.9), lt),
      tube: { lines: 420, ...o.tube },
      lens: { bloom: 0.8, distort: 0.12, ca: 0.018, vignette: 1.1, ...o.lens },
      // (the frame of footage `shift` frames on, in a file's stretch: the instrument's timing as on the page)
      instrument: { video: video(v, lt, p, own), index: own ? L.frame(((t + shift) % LOOP) + skip) : frameOf(g, t + shift) },
    };
  };
const EYE: Shoot = { tube: { lines: 320, gain: 1.15 }, lens: { bloom: 0.5 } };
const VIDEO = "engine/machina/video/treat.ts, engine/machina/video/looks.ts, engine/machina/gl/shaders.ts (VIDEO)";

/**
 * A footage shot of the vector film, the film's own: the shot itself, kept whole in
 * engine/machina/shots.ts (FILM_SHOTS). Its frames are the film's frames, round and
 * round, and the engine is handed the film's frame numbers: its look, its camera, its tube and lens,
 * the tape at its source, the faults struck inside it and its share of them, the music's lift of
 * the exposure (film.ts frameAt does all of that here as it does for the film). The cut into the
 * shot and out of it and the transitions are the edit's, and are left out (the shot is the first
 * and only one). `tweak` changes a frame as the controls say, before frameAt adds the faults; at
 * the controls' defaults it changes nothing. On a clip that is not the shot's own, that clip plays
 * whole at its own speed through the same machine. That is the original shot (`plays=shot`). By
 * default (`plays=clip`) the entry plays the clip whole on every clip, the shot's own included,
 * through the machine as the shot leaves it set up (FilmTake, playedWhole). `fromFilm` (with the
 * stacks, above) runs both.
 */
type FilmLook = "hand" | "profile" | "figure";
const filmShot = (look: FilmLook): Shot => FILM_SHOTS[look];
/** The first frame of a film shot, as the film makes it: where the controls' defaults are read from. */
const filmFirst = (look: FilmLook) => {
  const s = filmShot(look);
  return s.make(0, s.from);
};
/**
 * How a shot of the film is played (FilmTake): `clip`, the default, the footage whole at its own
 * speed through the shot's machine; `shot`, the shot as it was cut, frame for frame, round and round.
 */
const playsParam = (shot: string) =>
  choice("plays", "Loop", [["clip", "off"], ["shot", shot]], "clip", "Off: the whole video plays through the machine as it is set up. 40 frames: the machine replays its own 40 frames again and again, the same each time, while the video plays on. On the matching sample clip, the clip's 40 frames repeat with it.");
const playsShot = (p: Params) => str(p, "plays") === "shot";
const FLOAT_NOTE = "It needs a browser that can draw into float buffers, a part of WebGL 2. Where there are none, the picture stays empty and the page says so.";

// ---- the scan processor: the hand and the face
const HAND = filmFirst("hand");
const COPIES = HAND.look.dub?.gens ?? 0;
const scanTweak = (p: Params) => {
  const copies = Math.round(num(p, "copies", COPIES)), density = num(p, "density", 1), push = num(p, "push", 1);
  const haze = num(p, "haze", 0), focus = num(p, "focus", 0);
  return (s: Spec): Spec => {
    const v = s.look.video!;
    const video: Video = { ...v, lines: Math.max(2, Math.round((v.lines ?? 240) * density)), amp: (v.amp ?? 0) * push, haze: (v.haze ?? 1) + haze, ...(focus > 0 ? { focus: Math.hypot(v.focus ?? 0, focus) } : {}) };
    return { ...s, look: { ...s.look, video, dub: s.look.dub ? { ...s.look.dub, gens: copies } : s.look.dub } };
  };
};

// ---- the figure's chain
const FIGURE = filmFirst("figure");
const FIGURE_VIDEO = FIGURE.look.video!;
const FIGURE_COPIES = { ...DECK, ...FIGURE_VIDEO.deck }.gens;
/** The states of the figure's processor and colouriser, as engine/machina/video/looks.ts describes them. */
const STATE_NAMES: Record<FigureState, string> = {
  pink: "red subject, cream highlights",
  pinklit: "red subject on a blue ground",
  blue: "pale blue subject, red outline",
  pinkneg: "dark subject on a pink ground",
  blueneg: "dark subject on blue, pale edge",
  dim: "red beaded outline, comets",
  dimlit: "red beaded outline on blue",
  dark: "faint dots, bright comets",
  darklit: "bright comets on a blue ground",
  rows: "subject in dotted blue rows",
};
const STATES = Object.keys(FIGURE_STATES) as FigureState[];
/** The first frame of the figure's shot that is in a state: the film's numbers for it are that frame's. */
const stateFrame = (state: FigureState) => {
  const len = filmShot("figure").to - filmShot("figure").from;
  for (let t = 0; t < len; t++) if (figureState(t) === state) return t;
  return -1;
};
const figureTweak = (p: Params) => {
  const state = str(p, "state");
  const at = (STATES as string[]).includes(state) ? stateFrame(state as FigureState) : -1;
  const held = at >= 0 ? LOOKS.figure.video(at) : null;
  const exposure = num(p, "exposure", FIGURE.look.lens?.exposure ?? 1), aperture = num(p, "aperture", FIGURE.look.cam.aperture ?? 0);
  const copies = Math.round(num(p, "copies", FIGURE_COPIES)), gain = num(p, "gain", FIGURE_VIDEO.gain ?? 1);
  return (s: Spec): Spec => {
    const v = held ?? s.look.video!;
    const video: Video = { ...v, gain, deck: { ...v.deck, gens: copies } };
    return { ...s, look: { ...s.look, cam: { ...s.look.cam, aperture }, lens: { ...s.look.lens, exposure }, video } };
  };
};


const B: EngineEffect[] = [
  treated(
    {
      id: "B07",
      name: "Tube halftone",
      about: "A halftone screen on the tube: one round dot in every cell of a square grid, sized by the brightness under it, in a cool blue-white.",
      source: `${PLATE_FX} "dots", uPlateCell`,
      film: "CRT film (cell 13), grid loop (cells 14 to 22)",
      params: [
        range("cell", "Pitch (px)", 4, 48, 13, 1, "Distance between dots, in pixels of the 1600-wide picture fed to the tube."),
        range("gain", "Brightness", 0.1, 1.5, 0.6, 0.01),
      ],
      footage: "socket",
    },
    (p) => ({ fx: "dots", cell: num(p, "cell"), gain: num(p, "gain"), gamma: 1, tint: [0.72, 0.8, 1] }),
  ),
  treated(
    {
      id: "B08",
      name: "Mosaic",
      about: "The picture as tall tiles in a few steps of grey, with a dark seam between the columns. Now and then a tile flips to the next step as the noise under it changes.",
      source: `${PLATE_FX} "mosaic", uPlateCell`,
      film: "CRT film engine (not used in a cut)",
      params: [
        range("cell", "Tile width (px)", 4, 80, 16, 1, "In pixels of the 1600-wide picture fed to the tube. Tiles are half as tall again as they are wide."),
        range("gain", "Brightness", 0.1, 1.5, 0.9, 0.01),
      ],
      footage: "look",
    },
    (p) => ({ fx: "mosaic", cell: num(p, "cell"), gain: num(p, "gain") }),
  ),
  treated(
    {
      id: "B09",
      name: "Thermal camera",
      about: "The picture as a thermal camera's read-out: brightness cut into fifteen steps and coloured on a scale from black through blue, cyan and white to yellow, orange and red.",
      source: `${PLATE_FX} "heat" (heat())`,
      film: "CRT film (gain 0.42 to 0.5), grid loop (0.5)",
      params: [range("gain", "Heat", 0.1, 2, 0.5, 0.01, "Moves the picture along the scale: higher reads hotter."), toggle("negative", "Negative", false, "Dark areas read hot.")],
      footage: "face",
    },
    (p) => ({ fx: "heat", gain: num(p, "gain"), gamma: 1.1, negative: yes(p, "negative") }),
  ),
  treated(
    {
      id: "B10",
      name: "Hard threshold",
      about: "Pure black and white: brightness cut at one level, with only a narrow step between, in a cool blue-white.",
      source: `${PLATE_FX} "hard"`,
      film: "CRT film",
      params: [range("gain", "Brightness", 0.05, 1.5, 0.6, 0.01, "Brightness of the whites. The cut stays where it is."), toggle("negative", "Negative", false, "Swaps black and white.")],
      footage: "throttle",
    },
    (p) => ({ fx: "hard", gain: num(p, "gain"), tint: [0.7, 0.8, 1], negative: yes(p, "negative") }),
  ),
  treated(
    {
      id: "B11",
      name: "Saturation",
      about: "The picture in its own colours on the tube, with a control over how much colour is kept: 1 unchanged, 0 grey, above 1 pushed. On black-and-white footage only the brightness changes.",
      source: `${PLATE_FX} "colour", uPlateSat`,
      film: "CRT film (the archive opening: sat 1.2, gain 0.62, gamma 1.25)",
      params: [range("sat", "Saturation", 0, 3, 1.2, 0.01), range("gain", "Brightness", 0.1, 1.5, 0.75, 0.01)],
      footage: "m-figure",
    },
    (p) => ({ fx: "colour", sat: num(p, "sat"), gain: num(p, "gain"), gamma: 1.25, tint: [1, 1, 1] }),
  ),
  define(
    {
      id: "B12",
      name: "Scan processor",
      about: "An analogue scan processor: the video does not light the screen, it bends a raster of lines, each pushed out of place by the brightness under it, so the subject becomes a relief drawn in light. The picture comes off a copied tape, and a camera watches the display from a little to one side.",
      source: "engine/machina/video/scan.ts (the machine and its numbers), engine/machina/gl/scan.ts and scan-shaders.ts (its passes), engine/machina/video/looks.ts (LOOKS.hand, LOOKS.profile), engine/machina/gl/dub-deck.ts and dub-stage.ts (the tape at its source); engine/machina/shots.ts hand(), profile()",
      film: "vector film, choir cut (the hand, the face)",
      note: `It is heavy, about 51 passes a frame: on a slow computer it plays slower, never skipping a frame. ${FLOAT_NOTE}`,
      footageKinds: ["clip"],
      params: [
        playsParam("40 frames, focus pull"),
        range("copies", "Tape copies", 0, 8, COPIES, 1, "How many times the video is copied from deck to deck before the processor reads it. 0: no tape, the processor reads the video itself."),
        range("density", "Lines", 0.5, 2.5, 1, 0.05, `Number of raster lines, as a multiple of the processor's own: 1 is ${LOOKS.hand.video(0).lines} lines, or ${LOOKS.profile.video(0).lines} on the sample of a head turning.`),
        range("push", "Deflection", 0, 3, 1, 0.05, "How far full brightness pushes a line out of place, as a multiple of the processor's own."),
        range("haze", "Glass haze", 0, 2, 0, 0.05, "A wide haze of light scattered in the display's glass, on top of the lens's own glow. 0: none."),
        range("focus", "Defocus (px)", 0, 9, 0, 0.1, "Blur of the display, in pixels of the 1600-wide picture, added to its sharp focus. 9 is far out of focus."),
      ],
      footage: "m-hand",
    },
    {
      // the clip whole: the machine as it stands on the shot's last frame, its focus found (the hand's from frame 15 on), the camera at the end of its slide
      whole: (p, g) => {
        const shot = filmShot(g.clip === LOOKS.profile.clip ? "profile" : "hand");
        const settled = shot.to - shot.from - 1;
        return { shot, tweak: scanTweak(p), ...(playsShot(p) ? {} : { clip: { local: () => settled } }) };
      },
    },
  ),
  entry(
    {
      id: "B13",
      name: "Colourizer",
      about: "A video colourizer: brightness is looked up in a wheel of colours that keeps turning, edges are raised and feedback draws rings of interference. With steps set, the colours fall into bands whose thresholds chatter.",
      source: `${VIDEO}: kind "synth" (LOOKS.eye)`,
      film: "vector film, choir cut (the eye, the faces); grid loop",
      note: "Its colours turn in a loop that starts again every 40 frames. It brings its own tube, lens and camera: tube and lens filters change it only when they come after it.",
      params: [
        choice("wheel", "Wheel", [["0", "Spectrum"], ["1", "Ultraviolet"], ["2", "Ember"], ["3", "Magenta and cyan"]], "0", "The colours the wheel goes through."),
        range("turns", "Turns", 0.1, 4, 0.85, 0.01, "How many times the wheel goes round from black to white: more turns, more bands of colour."),
        range("levels", "Steps", 0, 16, 0, 1, "Cuts the colours into this many steps, with chattering thresholds. 0 is smooth, and around 7 gives bold bands."),
      ],
      footage: "m-eye",
    },
    instrument("eye", EYE, (v, _t, p) => ({ ...v, bands: 0, wheel: num(p, "wheel"), turns: num(p, "turns"), levels: Math.round(num(p, "levels")), chatter: num(p, "levels") > 0 ? 0.07 : 0 })),
  ),
  define(
    {
      id: "B14",
      name: "Overdriven studio chain",
      about: "A picture through a studio chain pushed too far: an overloaded camera tube, a processor and a colourizer switched between ten states, and a VHS deck that drops out in white comets, shown on a coarse 110-line monitor and recorded by an overexposed camera with its lens wide open, so only a band is sharp.",
      source: "engine/machina/video/treat.ts (Video, kind pickup; Deck), engine/machina/gl/pickup.ts and pickup-engine.ts (its passes), engine/machina/video/looks.ts (FIGURE_CAMERA, FIGURE_STATES, the schedule); engine/machina/shots.ts figure(), FIGURE_CAM; engine/machina/gl/look.ts (Lens.knee, matrix)",
      film: "vector film, choir cut (the figure)",
      note: `Its states switch on a 40-frame schedule, and each round the tape is struck twice, with a different fault each time. Hold one state to stop the switching and, with Loop off, the faults. It is set for a dark subject against a light wall. It is heavy, about 66 passes a frame: on a slow computer it plays slower, never skipping a state. ${FLOAT_NOTE}`,
      footageKinds: ["clip"],
      params: [
        playsParam("40 frames, same faults"),
        choice("state", "State", [["film", "switching on a schedule"], ...STATES.map((k): [string, string] => [k, STATE_NAMES[k]])], "film", "The processor's and the colourizer's switches. Hold one state to look at it."),
        range("exposure", "Camera exposure", 1, 48, FIGURE.look.lens?.exposure ?? 1, 0.5, "How far the camera watching the monitor is overexposed, as a multiple of a normal exposure."),
        range("copies", "Tape copies", 0, 8, FIGURE_COPIES, 1, "How many times the picture is copied through the VHS deck, between the processor and the colourizer. 0: no tape, and so no comets."),
        range("gain", "Overload", 0.5, 8, FIGURE_VIDEO.gain ?? 1, 0.05, "Light on the first camera tube, as a multiple of what it can take. Above 1 the light wall's charge spreads round the subject's edges."),
        range("aperture", "Aperture (px)", 0, 800, FIGURE.look.cam.aperture ?? 0, 5, "Size of the blur disc away from the sharp band, in pixels of a 1920-wide frame. 0: everything sharp."),
      ],
      footage: "m-figure",
    },
    {
      // the clip whole: the states on their schedule, every 40 frames, and the shot's two struck faults with them; a state held, no faults
      whole: (p) => {
        const shot = filmShot("figure");
        const len = shot.to - shot.from;
        const held = (STATES as string[]).includes(str(p, "state"));
        return { shot, tweak: figureTweak(p), ...(playsShot(p) ? {} : { clip: { local: (t: number) => t % len, every: held ? undefined : len } }) };
      },
    },
  ),
  entry(
    {
      id: "B15",
      name: "Stipple",
      about: "The picture as grain: a dot wherever a throw of dice falls under the brightness, thrown again every few frames, over a faint haze. The grains start blue and turn magenta and denser in a cycle that begins again every 40 frames.",
      source: `${VIDEO}: kind "stipple" (LOOKS.hands)`,
      film: "vector film, choir cut (the two hands)",
      note: "It brings its own tube, lens and camera: tube and lens filters change it only when they come after it.",
      params: [
        range("grain", "Grain size (px)", 1, 20, 5, 0.5),
        range("density", "Density", 0.1, 3, 1.3, 0.05, "How many dots are thrown: more fills the bright parts."),
        range("every", "Redraw (frames)", 1, 10, 2, 1, "Frames each throw of dots is held before the next."),
      ],
      footage: "m-hands",
    },
    instrument("hands", { tube: { gain: 1.45 }, lens: { bloom: 0.9, bloomRadius: 30 }, skip: 6 }, (v, _t, p) => ({ ...v, grain: num(p, "grain"), density: ((v.density ?? 1.3) * num(p, "density")) / 1.3, every: Math.round(num(p, "every", 2)) })),
  ),
  entry(
    {
      id: "B16",
      name: "Colour-lock bands",
      about: "A tape that has lost its colour lock: bands of the picture in one colour only, red, green, blue or magenta, with a few lines of pure colour, drawn again every two frames.",
      source: `${VIDEO}: uBands (Video.bands); LOOKS.eye`,
      film: "vector film, choir cut (the eye)",
      note: "It is shown over the look of Colourizer, B13, at its default settings, with that filter's own tube, lens and camera. With both in a stack, the later one replaces the other.",
      params: [range("bands", "Amount", 0, 1, 0.7, 0.01, "How much of the picture breaks into bands of one colour.")],
      footage: "m-eye",
    },
    instrument("eye", EYE, (v, _t, p) => ({ ...v, bands: num(p, "bands") })),
  ),
];

// =========================================================== C. Lens, camera and print
const C: EngineEffect[] = [
  entry(
    {
      id: "C03",
      name: "Lens finish",
      about: "What the camera's lens and the print add last: barrel distortion, colour fringes toward the corners, a darkening vignette and grain. The defaults are those of a wide lens.",
      source: "engine/crt/gl/shaders.ts (final): uK, uCA, uVig, uGrain; engine/crt/gl/look.ts LENS, engine/crt/presets.ts WIDE_LENS",
      film: "CRT film, vector film, grid loop",
      params: [
        range("distort", "Distortion", 0, 0.5, 0.14, 0.005, `How much the picture bows outward. A plain lens has ${LENS.distort}, a wide one about 0.14.`),
        range("ca", "Colour fringes", 0, 0.12, 0.019, 0.001, `How far colours part toward the corners. A plain lens has ${LENS.ca}, a wide one about 0.019.`),
        range("vignette", "Vignette", 0, 3, 1.1, 0.05),
        range("grain", "Grain", 0, 0.4, 0.06, 0.005, `A plain finish has ${LENS.grain}.`),
      ],
      footage: "far",
    },
    (p) => ({ lens: { distort: num(p, "distort"), ca: num(p, "ca"), vignette: num(p, "vignette"), grain: num(p, "grain") } }),
  ),
  entry(
    {
      id: "C04",
      name: "Depth of field with bokeh",
      about: "The camera swung to one side of the glass with its lens wide open, so one side of the picture is nearer than the other and only a band is sharp. Out of focus every point becomes a disc with a bright rim, green behind the focus and magenta in front of it.",
      source: "engine/crt/gl/shaders.ts (focus): uAperture, uFocus, uBokeh, uFringe; engine/crt/gl/look.ts Cam.yaw/aperture/focus; engine/machina/presets.ts side()",
      film: "CRT film (yaw 24 to 40, aperture 110 to 210), vector film",
      params: [
        range("yaw", "Angle (degrees)", -45, 45, 30, 1, "How far the camera is swung to one side. Below zero it swings to the other side."),
        range("aperture", "Blur (px)", 0, 300, 150, 1, "Size of the blur disc where the glass is twice or half as far as the focus, in pixels of a 1920-wide frame. 0: all sharp."),
        range("focus", "Focus point", 0, 1, 0.5, 0.01, "Where across the picture it is sharp: 0 the left edge, 1 the right."),
      ],
      footage: "engine",
    },
    (p, _g, t) => {
      const cam: Cam = { ...side(0.6, num(p, "yaw"), [0.5, 0.5], num(p, "aperture")), focus: [num(p, "focus"), 0.5] };
      return { cam: breathe(cam, t), cover: true };
    },
  ),
  entry(
    {
      id: "C05",
      name: "Bloom",
      about: "Light spreading in the lens: blurred copies of the picture at growing sizes are added back. The tube works in linear light, where a lit cell can be many times brighter than white, so highlights glow.",
      source: "engine/crt/gl/shaders.ts (down, up, final): uBloom; engine/crt/gl/look.ts Lens.bloom, bloomRadius",
      film: "CRT film, vector film, grid loop",
      params: [
        range("bloom", "Bloom", 0, 3, 1.1, 0.01, "Strength of the glow. Around 0.6 is a clean lens, 1.1 a strong glow."),
        range("radius", "Radius (px)", 2, 120, 34, 1, `How far the glow reaches. A plain lens has ${LENS.bloomRadius}.`),
      ],
      footage: "headon",
    },
    (p) => ({ lens: { bloom: num(p, "bloom"), bloomRadius: num(p, "radius") } }),
  ),
  entry(
    {
      id: "C11",
      name: "Lens chromatic aberration",
      about: "The camera's lens fails to bring every colour to one size: red and blue land apart, not at all in the middle of the frame and most in its corners, so bright edges get a red fringe on one side and a blue one on the other. It acts on the light before exposure and grain.",
      source: "engine/crt/gl/shaders.ts (final): uCA; engine/crt/gl/look.ts Lens.ca",
      film: "CRT film, vector film, grid loop (0.016 on the clean picture, less as the camera nears the cells; 0.014 to 0.02 in most shots, 0.035 to 0.05 in a few held ones, about 0.1 on the worst frame of a cut)",
      params: [range("ca", "Aberration", 0, 0.2, 0.05, 0.001, "Without this filter the lens has 0.016, red and blue about 12 px apart in the corners of a 1280-wide frame, and less when the camera is close to the tube. 0.05 is strong, about 36 px, and 0.1 is extreme.")],
      footage: "far",
    },
    (p) => ({ lens: { ca: num(p, "ca") } }),
  ),
];

// ======================================================================= D. Transitions
const WARP = "engine/machina/gl/shaders.ts (warp)";
const DIRS: [string, string][] = [["right", "right"], ["left", "left"], ["down", "down"], ["up", "up"]];
const dirOf = (s: string): [number, number] => ({ right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] })[s] as [number, number] ?? [1, 0];
const SLOW = range("slow", "Slower", 1, 10, 1, 0.5, "Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long.");

/** A transition between the footage chosen and another (stackOf makes the shots); `cover`: both lie over the whole picture. */
const transition = (m: Meta, enter: (p: Params) => Enter, cover = false) => define(m, { transition: { enter, cover } });

const D: EngineEffect[] = [
  transition(
    {
      id: "D01",
      name: "Pull through",
      about: "The camera is pulled through the picture: the outgoing picture rushes at the lens, smearing and splitting into its colours, and on the cut the next one opens small and far in the middle and comes up to meet it. A rim of bent glass marks where the two meet.",
      source: `${WARP}: through; engine/machina/film.ts Enter "through"`,
      film: "vector film, standard cut (pre 6, post 9)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, range("amount", "Amount", 0.3, 2, 1, 0.05, "How hard the picture rushes at the lens.")],
      footage: "chase",
    },
    (p) => ({ kind: "through", pre: 6, post: 9, at: [0.5, 0.5], amount: num(p, "amount", 1) }),
  ),
  transition(
    {
      id: "D02",
      name: "Whip",
      about: "The two pictures are one strip pulled through the frame: slowly, very fast across the cut, slowly again. While it moves, its middle runs ahead of its edges and smears, the colours trailing one behind another.",
      source: `${WARP}: whip; engine/machina/film.ts Enter "whip"`,
      film: "vector film, standard cut (pre 5, post 6)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, choice("dir", "Direction", DIRS, "right")],
      footage: "chase",
    },
    (p) => ({ kind: "whip", pre: 5, post: 6, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D03",
      name: "Paint drag",
      about: "A line crosses the frame with the next picture behind it, and that picture's last column is dragged out ahead of the line like wet paint under a blade, ragged at its end, each colour pulled a different length.",
      source: `${WARP}: drag; engine/machina/film.ts Enter "drag"`,
      film: "vector film, standard cut (pre 4, post 6)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, choice("dir", "Direction", DIRS, "down")],
      footage: "chase",
    },
    (p) => ({ kind: "drag", pre: 4, post: 6, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D04",
      name: "Glitch",
      about: "The frame comes apart into blocks that go over to the next picture: bands thrown sideways, blocks pushed out of place with their colours apart. Two frames before the cut the next picture flashes in, and just after it the old one flashes back.",
      source: `${WARP}: glitch; engine/machina/film.ts Enter "glitch", during()`,
      film: "vector film, choir cut (pre 4, post 6)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, range("amount", "Amount", 0, 1.5, 1, 0.05, "How badly the blocks and the signal break up.")],
      footage: "chase",
    },
    (p) => ({ kind: "glitch", pre: 4, post: 6, peek: 12, amount: num(p, "amount", 1) }),
    true,
  ),
  transition(
    {
      id: "D05",
      name: "Roll",
      about: "The vertical hold lets go: the picture slips off the glass, slowly then fast, and the next one follows it in with the black bar between them, runs a little too far and is caught. The lines beside the bar lean.",
      source: `${WARP}: roll; engine/machina/film.ts Enter "roll"`,
      film: "vector film, choir cut (its first version: pre 5, post 7)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, choice("dir", "Direction", [["down", "down"], ["up", "up"]], "down")],
      footage: "chase",
    },
    (p) => ({ kind: "roll", pre: 5, post: 7, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D06",
      name: "Scan",
      about: "The next picture is written over the last one line by line from the top, as a slow terminal redraws its screen: a bright line travels down the glass, the new picture above it still shaking into place, the old one below it going dim.",
      source: `${WARP}: scan; engine/machina/film.ts Enter "scan"`,
      film: "vector film, choir cut (its first version: pre 2, post 6)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW],
      footage: "chase",
    },
    () => ({ kind: "scan", pre: 2, post: 6 }),
  ),
  transition(
    {
      id: "D07",
      name: "Power",
      about: "One picture is switched off and the next switched on, as a tube does it: the outgoing picture is squeezed into a bright line across the glass, and on the cut the next one opens out of that line.",
      source: `${WARP}: power; engine/machina/film.ts Enter "power"`,
      film: "vector film, choir cut (pre 5, post 7)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, range("at", "Line position", 0.1, 0.9, 0.5, 0.01, "Where the line forms, as a share of the picture's height from the top. 0.5 is the middle.")],
      footage: "chase",
    },
    (p) => ({ kind: "power", pre: 5, post: 7, amount: 1, at: [0.5, num(p, "at", 0.5)] }),
  ),
  entry(
    {
      id: "D08",
      name: "Ring of bent light",
      about: "A ring of glass runs out from the middle of the frame and bends what lies under it toward the centre, each colour a little more than the last. A new ring starts about once a second, less often when it runs out slowly.",
      source: `${WARP}: ring (uRing, uRingAt); engine/machina/film.ts Spec.ring`,
      film: "vector film (strength 0.02 to 0.03, ten frames)",
      params: [
        range("strength", "Strength", 0, 0.12, 0.03, 0.001, "How far the ring bends the picture under it."),
        range("len", "Duration (frames)", 4, 60, 10, 1, "Frames the ring takes to run out and fade."),
        range("width", "Width", 0.01, 0.2, 0.05, 0.005, "Width of the ring, as a share of the frame's width."),
      ],
      footage: "above",
    },
    (p, _g, t) => {
      const len = Math.round(num(p, "len", 10));
      const every = Math.max(30, len + 14);
      const age = t % every;
      const ring: Ring | null = age < len ? { at: [0.5, 0.5], radius: 0.04 + 0.6 * E.outQuart(age / len), width: num(p, "width", 0.05), strength: num(p, "strength") * (1 - age / len) } : null;
      return { ring };
    },
  ),
  transition(
    {
      id: "D09",
      name: "Static cut",
      about: "A change of channel: a hard cut in which the old picture is lost to the noise of an empty channel and the new one comes out of it, overbright for a moment.",
      source: `engine/machina/film.ts Enter "static", during(); ${CRT_SIG} uStatic`,
      film: "vector film, choir cut (pre 4, post 6), grid loop (pre 2, post 3)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, range("amount", "Flash", 0, 1.5, 1, 0.05, "How much the picture brightens round the change. The noise itself stays the same.")],
      footage: "chase",
    },
    (p) => ({ kind: "static", pre: 4, post: 6, amount: num(p, "amount", 1) }),
  ),
  transition(
    {
      id: "D10",
      name: "Tape cut",
      about: "An edit on a worn tape: a hard cut where the heads lose the track of the old picture, which tears, smears and fills with snow, and find the new one overbright, its top lines still leaning.",
      source: `engine/machina/film.ts Enter "tape", during(); ${CRT_SIG} uTape, uTrack`,
      film: "vector film, choir cut (pre 5, post 7)",
      note: "It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.",
      params: [SLOW, range("amount", "Amount", 0, 1.5, 1, 0.05, "How hard the lines tear and how bright the new picture lands.")],
      footage: "chase",
    },
    (p) => ({ kind: "tape", pre: 5, post: 7, amount: num(p, "amount", 1) }),
    true,
  ),
];

// ===================================================================== E. Tube and screens
/** The closest the films go: a handful of cells across the frame (plungeOut). */
const NEAREST = 0.028;
const TUBE_SRC = "engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()";
const CLOSER = range("closer", "Closer", 0, 1, 0.6, 0.01, "Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale.");
/** Scale: the tube's own cells and lines made coarser (shapeTube), up to `max` times. */
const SCALE = (max: number, hint: string) => range("scale", "Scale", 1, max, 1, 0.1, hint);
const SCALE_CELLS = "Makes the tube's own cells and scan lines larger, so fewer of them cross the same picture, without moving the camera or the picture. 1 is the tube as it is. With Closer at 0, around 3 the cells show plainly; at Fast quality it takes about 5.";
const SCALE_LINES = "Makes the scan lines thicker and fewer, and the cells along them larger, without moving the camera or the picture. 1 is the tube as it is. Around 2.5 the lines stand out from across the room.";
const SCALE_MONO = "Makes the scan lines thicker and fewer without moving the camera or the picture. 1 is the monitor as it is. Around 3 the lines show plainly at every quality.";
/** Depth: how hard the structure is cut into the picture (shapeTube). */
const DEPTH = (hint: string) => range("depth", "Depth", 0, 3, 1, 0.05, hint);
const DEPTH_CELLS = "How hard the cells and scan lines are cut into the picture: darker gaps and tighter, brighter cells above 1, an even picture at 0. 1 is the tube as it is; 2 makes the structure hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner.";
const DEPTH_MONO = "How hard the scan lines are cut into the picture: darker gaps and a tighter, brighter trace above 1, an even sheet of light at 0. 1 is the monitor as it is; 2 makes the lines hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner.";
const CLOSE_NOTE =
  "Closer takes the camera in to a handful of cells. They are lamps: the glow follows the cells in view, and close up the camera stops down so they stay red, green and blue.";
const MONO_CLOSE = "Closer takes the camera in until a few scan lines fill the frame. There are no cells, however close it goes, and the glow follows what is in view.";
/**
 * One kind of tube, with the camera as close as `closer` says, its structure `scale` times coarser
 * and cut `depth` hard (shapeTube; at 1 and 1 nothing is set: the tube as it was).
 */
const tube = (m: Omit<Meta, "source" | "params" | "footage">, kind: (p: Params) => Kind, params: ParamDef[], scale: ParamDef, depth: ParamDef) =>
  entry({ ...m, source: TUBE_SRC, params: [...params, CLOSER, scale, depth], footage: "lamp" }, (p, _g, t) => {
    const k = kind(p);
    const closer = num(p, "closer");
    // the page keeps both inside their sliders; a value from elsewhere below them is read as their low end
    const s = Math.max(1, num(p, "scale", 1)), d = Math.max(0, num(p, "depth", 1));
    const shaped: Recipe = { ...(s !== 1 ? { tubeScale: s } : {}), ...(d !== 1 ? { tubeDepth: d } : {}) };
    // at 0 the camera is the clean picture's: in a stack the tube is seen by the others' camera
    if (!(closer > 0)) return { kind: k in KIND ? k : "cells", ...shaped };
    return { kind: k in KIND ? k : "cells", cam: breathe(flat(SPAN * Math.pow(NEAREST / SPAN, closer)), t), ...shaped };
  });
const PHOSPHORS: [Kind, string][] = [
  ["green", "green"],
  ["amber", "amber"],
  ["white", "blue-white"],
];

type PlaceSet = { kind: Kind; view: View; screens: Parameters<typeof inPlace>[3]; more: { tube?: Partial<Tube>; lens?: Partial<Lens> }; grid: [number, number] };
/** Each place as the vector film shows it. */
const PLACE_SETS: Record<PlaceName, PlaceSet> = {
  wall: { kind: "cells", view: onScreens("wall", 0.97), screens: {}, more: {}, grid: [4, 4] },
  shop: { kind: "cells", view: onScreens("shop", 0.86, 0.6), screens: { spill: 0.6 }, more: {}, grid: [3, 3] },
  scope: { kind: "green", view: onScreen("scope", 0, 0.62, 0.5), screens: { gain: 0.72 }, more: { tube: { gain: 1.25 }, lens: { bloom: 1.0, bloomRadius: 20 } }, grid: [1, 1] },
  dash: { kind: "amber", view: onScreen("dash", 0, 0.5, 0, [0, -0.01]), screens: { gain: 0.8 }, more: { tube: { gain: 1.3 } }, grid: [1, 1] },
  arcade: { kind: "cells", view: onScreen("arcade", 0, 0.56, 0.5, [0, 0.01]), screens: { spill: 0.6 }, more: {}, grid: [1, 1] },
};

const E_: EngineEffect[] = [
  tube(
    {
      id: "E01",
      name: "Slot mask",
      about: "A fine colour tube: behind its slot mask every cell is a red, green or blue lamp, in rows staggered like bricks, under 480 scan lines. It is the tube the other filters are shown on, unless another tube is in the stack.",
      film: "CRT film (every shot on the set's own tube), vector film (most of both cuts)",
      note: CLOSE_NOTE,
    },
    () => "cells",
    [],
    SCALE(8, SCALE_CELLS),
    DEPTH(DEPTH_CELLS),
  ),
  tube(
    {
      id: "E02",
      name: "Aperture grille",
      about: "A colour tube with an aperture grille: unbroken stripes of red, green and blue phosphor run from top to bottom behind fine wires, so close up the stripes pass straight through the scan lines instead of breaking into cells.",
      film: "vector film (the opening chapter, the third, the choir cut and its screens)",
      note: CLOSE_NOTE,
    },
    () => "grille",
    [],
    SCALE(8, SCALE_CELLS),
    DEPTH(DEPTH_CELLS),
  ),
  tube(
    {
      id: "E03",
      name: "Portable set",
      about: "A small portable set: few, fat cells and few scan lines, cut deep, so the picture looks coarse even from across the room and its cells show from a little way off.",
      film: "vector film engine (KIND.coarse; not used in a cut)",
      note: CLOSE_NOTE,
    },
    () => "coarse",
    [],
    SCALE(4, SCALE_CELLS),
    DEPTH(DEPTH_CELLS),
  ),
  tube(
    {
      id: "E04",
      name: "Deep scan lines",
      about: "The fine slot mask fed a coarse picture: fewer than half the scan lines, cut deep, so from afar the picture is made of horizontal lines with black between them, and close up the cells gather into bands along the lines.",
      film: "CRT film (LINES: its fourth chapter), vector film (its second and fourth chapters, the choir cut's screens)",
      note: CLOSE_NOTE,
    },
    () => "lines",
    [],
    SCALE(6, SCALE_LINES),
    DEPTH(DEPTH_CELLS),
  ),
  tube(
    {
      id: "E05",
      name: "Monochrome monitor",
      about: "A monochrome monitor: one phosphor and no mask, so the picture is in one colour on an even sheet of light, with only its scan lines, a slightly soft trace and more light scattered in the glass.",
      film: "CRT film (green and amber), vector film, both cuts (all three; blue-white under the scan processor)",
      note: MONO_CLOSE,
    },
    (p) => (PHOSPHORS.some(([k]) => k === str(p, "colour")) ? (str(p, "colour") as Kind) : "green"),
    [choice("colour", "Phosphor", PHOSPHORS, "green")],
    SCALE(6, SCALE_MONO),
    DEPTH(DEPTH_MONO),
  ),
  entry(
    {
      id: "E06",
      name: "Beam shutter",
      about: "The tube as a fast shutter sees it: the beam writes the picture line by line and each line fades almost at once, so the camera catches a bright band where the beam has just been, with afterglow above it. Shown on a tube with deep scan lines, seen from one side.",
      source: "engine/crt/gl/shaders.ts (tube): uShutter, uShutterAt, uShutterFall; engine/crt/presets.ts SHUTTER()",
      film: "CRT film (speed 0.042 to 0.2 a frame, fall 4.5 to 7)",
      params: [
        range("speed", "Beam speed", 0, 0.5, 0.2, 0.002, "Share of the picture's height the beam travels each frame. 0 holds the band still."),
        range("fall", "Fade speed", 1, 20, 7, 0.1, "How fast the lines above the beam die away. Lower values leave a longer afterglow, like a slower phosphor."),
        range("amount", "Strength", 0, 1, 1, 0.01, "0: an ordinary exposure, the whole picture lit. 1: only the band and its afterglow."),
      ],
      footage: "wait",
    },
    (p, _g, t) => ({
      kind: "lines",
      cam: { at: [0.5, 0.5], span: 0.5, yaw: -24, pitch: 6, roll: 3, aperture: 110 },
      cover: true,
      tube: SHUTTER(t, 0.34, num(p, "speed"), num(p, "fall"), num(p, "amount")),
      lens: { bloom: 0.7 },
    }),
  ),
  entry(
    {
      id: "E07",
      name: "Wall of screens",
      about: "The picture on the screens of a photographed place: a wall of security monitors, a shop window of sets, an oscilloscope, a car's dashboard or an arcade cabinet. Each screen keeps a little of its glass, swells toward its middle, dims toward its rim and throws its light round it.",
      source: "engine/machina/gl/shaders.ts (room); engine/machina/gl/look.ts Room, roomUniforms; engine/machina/presets.ts inPlace, onScreens, partsOf; engine/machina/places.ts",
      film: "vector film (both cuts)",
      note: "The frame is 16:9 here, whatever the shape of your video. Span all screens changes only the places with more than one screen.",
      params: [
        choice("place", "Place", [["wall", "16 security monitors"], ["shop", "9 sets in a shop window"], ["scope", "oscilloscope"], ["dash", "car dashboard"], ["arcade", "arcade cabinet"]], "wall"),
        toggle("across", "Span all screens", false, "One picture cut across all the screens, instead of the whole picture in each."),
      ],
      footage: "look",
    },
    (p) => {
      const name = (str(p, "place") in PLACE_SETS ? str(p, "place") : "wall") as PlaceName;
      const s = PLACE_SETS[name];
      const parts = yes(p, "across") && s.grid[0] * s.grid[1] > 1 ? partsOf(s.grid[0], s.grid[1]) : undefined;
      return { kind: s.kind, tube: s.more.tube, lens: s.more.lens, cover: true, place: { name, view: s.view, screens: { ...s.screens, parts } } };
    },
  ),
];

export const ENGINE_EFFECTS: EngineEffect[] = [...A, ...B, ...C, ...D, ...E_];
const BY_ID = new Map<string, EngineEffect>(ENGINE_EFFECTS.map((e) => [e.id, e]));
export const engineEffect = (id: string) => BY_ID.get(id);

/** Whether an effect can be shown on a piece of footage: one of the kinds it names, or a visitor's video if it takes footage at all. */
export const takes = (e: EffectMeta, f: FootageDef) => (f.kind === "upload" ? e.footageKinds.length > 0 : e.footageKinds.includes(f.kind));
/** The footage an effect is shown on: the one asked for if the effect can show it, else its own. */
export const footageFor = (e: EffectMeta, f: FootageDef | undefined): FootageDef => (f && takes(e, f) ? f : (footageById(e.footage) ?? FOOTAGE[0]));

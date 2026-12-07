/**
 * FROZEN: app/src/engine/effects.ts as it was before filters could be stacked (each filter a page
 * of its own, with the scan processor and the figure's chain taken whole from the film). Kept only
 * so that app/tools/dry-run.mjs can check that a stack of one filter makes exactly what that filter
 * made alone. The page does not import it, and nothing new belongs in it.
 */
import { LENS, type Cam, type Plate, type Signal } from "../../../engine/crt/gl/look";
import { COOL, ORANGE, SHUTTER, powerOn, thump, type Fx } from "../../../engine/crt/presets";
import { E } from "../../../engine/lib/ease";
import { sequence, type Enter, type Shot, type Spec, type Take } from "../../../engine/machina/film";
import type { Ring } from "../../../engine/machina/gl/look";
import type { PlaceName } from "../../../engine/machina/places";
import { FILM_SHOTS } from "../../../engine/machina/shots";
import { KIND, breathe, crt, flat, inPlace, onScreen, onScreens, partsOf, side, type Kind, type View } from "../../../engine/machina/presets";
import { FIGURE_STATES, LOOKS, figureState, type FigureState } from "../../../engine/machina/video/looks";
import { DECK, type Video } from "../../../engine/machina/video/treat";
import { FOOTAGE, footageById } from "../footage";
import { GROUPS, type EffectMeta, type FootageDef, type ParamDef, type Params } from "../types";

/**
 * The effects of the WebGL engine (engine/machina/gl/engine.ts: the CRT film's picture tube with the
 * vector film's additions), each as its entry in the list and a function from its parameters and
 * its footage to the shots of `engine/machina/film.ts`. Every shot is made with the films' own
 * helpers and presets (`crt`, `inPlace`, `powerOn`, `thump`, `SHUTTER`, the looks of the video
 * instruments, `Enter` and `frameAt`); the numbers chosen here are the films' wherever they have one.
 *
 * The baseline every entry is shown over is the films' clean picture: the default tube, signal
 * and lens, square on, the tube filling the frame (`crt("cells", flat(0.92))`). An entry adds one
 * effect to it, unless it is about the tube or the camera itself.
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
   * The engine is handed the frame of the shots as the frame (its noise, the tape's, an instrument's
   * own frame count), as the film hands it its own frame: for a shot taken from the film whole. Else
   * the frame of the page (plan.ts planAt).
   */
  filmFrame?: boolean;
  /** The frame of the footage on frame `t` of the page, in place of the one the shots ask for: a clip that is not the shot's own plays whole, at its own speed. */
  footageAt?: (t: number) => number;
  /** The instrument draws into float buffers (WebGL 2's EXT_color_buffer_float), and makes a wrong picture without them. */
  float?: boolean;
};
export type EngineEffect = EffectMeta & { build: (c: Ctx) => Built };
/** The frame of the shots that frame `t` of the page shows (`t` counts from when the effect was selected). */
export const shotFrame = (b: Built, t: number) => (b.loop ? (b.start ?? 0) + (t % b.loop) : t);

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

/**
 * Where a piece of footage lies in the picture. `cover`: over the whole 4:3 picture, for a camera
 * that sees more than the middle of it, and for the faults that bring the top and bottom of the
 * picture into the frame (a roll) or throw parts of it far (blocks, torn bands): then no edge of
 * the footage is ever seen, at the cost of its sides.
 */
const plateOf = (f: FootageDef, cover = false): Plate => (f.kind === "reel" ? { ...REEL, aspect: f.aspect, w: cover ? 4 / 3 : REEL.w } : { ...CLIP, aspect: f.aspect });

/** The frame of footage for frame t of a shot: a reel shot plays live (its number is not used), a clip at its own 24 fps, round and round. */
const frameOf = (f: FootageDef, t: number) => (f.kind === "clip" ? Math.floor((t * f.fps) / 30) % (f.count ?? 97) : 0);

/**
 * The whole tube, square on: a 16:9 frame that takes in 1.42 picture widths shows the whole 4:3
 * picture and a little round it (to 0.03 of the picture's height above and below it, lens and glass
 * included; more at the sides): the edge of the glass and the lip of the set, which the engine
 * draws itself (the tube pass's housing; the machina engine never sits the tube in the CRT film's
 * photographed set). For the faults that live at the edges of the picture.
 */
const WHOLE = 1.42;
type ViewName = "whole" | "fill";
const viewParam = (value: ViewName) =>
  choice("view", "View", [["whole", "Whole tube"], ["fill", "Fills the frame"]], value, "Whole tube: square on, the whole picture and the set round it. Fills the frame: the films' clean picture, 0.92 of the picture's width.");
const viewOf = (p: Params): ViewName => (str(p, "view") === "fill" ? "fill" : "whole");
/** The camera of a view at frame t. */
const camOf = (v: ViewName, t: number) => breathe(flat(v === "whole" ? WHOLE : SPAN), t);

const nothing = () => undefined;
type More = NonNullable<Parameters<typeof crt>[2]>;
type Shown = { kind?: Kind; cam?: Cam; more?: More; plate?: Plate; cover?: boolean; noPlate?: boolean; fx?: Fx[] };

/** Frame t of the footage on the films' clean picture, with what an effect adds to it. */
const shown = (f: FootageDef, t: number, o: Shown = {}): Spec => ({
  draw: nothing,
  plate: o.noPlate ? null : { name: f.id, index: frameOf(f, t) },
  look: crt(o.kind ?? "cells", o.cam ?? breathe(flat(SPAN), t), { ...o.more, plate: o.noPlate ? undefined : { ...plateOf(f, o.cover), ...o.plate } }, ...(o.fx ?? [])),
});

/** A single shot that lasts as long as the page is open: no cut into it, no beat. */
const held = (make: (t: number) => Spec): Shot[] => [{ name: "the effect", from: 0, to: 1e9, cut: 0, pulse: false, make: (t) => make(t) }];

// ------------------------------------------------------------------------------------- entries
const GROUP = Object.fromEntries(GROUPS) as Record<string, string>;
type Meta = Omit<EffectMeta, "group" | "renderer" | "footageKinds"> & { footageKinds?: EffectMeta["footageKinds"] };
const entry = (m: Meta, build: (c: Ctx) => Omit<Built, "uses"> & { uses?: FootageDef[] }): EngineEffect => ({
  ...m,
  group: GROUP[m.id[0]],
  renderer: "engine",
  footageKinds: m.footageKinds ?? ["reel", "clip"],
  build: (c) => {
    const b = build(c);
    return { ...b, uses: b.uses ?? [c.f] };
  },
});

const CRT_SIG = "engine/crt/gl/shaders.ts (SIGNAL)";
/** One fault of the line, held, over the clean picture (or as `o` says, which may depend on the parameters). */
type How = Omit<Shown, "more">;
const fault = (m: Meta, sig: (p: Params, t: number) => Partial<Signal>, o: How | ((p: Params, t: number) => How) = {}) =>
  entry(m, ({ p, f }) => ({ shots: held((t) => shown(f, t, { ...(typeof o === "function" ? o(p, t) : o), more: { signal: sig(p, t) } })) }));
/** A fault with a View: the whole tube always has the footage over the whole picture; `cover` says whether filling the frame does too. */
const viewed = (cover: boolean) => (p: Params, t: number): How => {
  const v = viewOf(p);
  return { cam: camOf(v, t), cover: v === "whole" || cover };
};

// ============================================================== A. Signal and tape faults
const A: EngineEffect[] = [
  fault(
    {
      id: "A01",
      name: "Bandwidth smear",
      about: "The line cannot change faster than its bandwidth allows, so every edge is smeared along the scan line. Seven taps across `soft` signal pixels; the films keep it at 1.1 and let it run up to about 4 while a tape loses its track.",
      source: `${CRT_SIG}: uSoft; engine/crt/gl/look.ts Signal.soft`,
      film: "CRT film, vector film, grid loop",
      params: [range("soft", "Smear (signal px)", 0.35, 10, 4, 0.05, "0.35 is the least the shader takes; the films' clean picture is 1.1")],
      footage: "chain",
    },
    (p) => ({ soft: num(p, "soft") }),
  ),
  fault(
    {
      id: "A02",
      name: "Colour lag",
      about: "Colour travels at a fraction of the bandwidth of brightness and lands late: red early, blue late, by `chroma` signal pixels. On the reel's black-and-white footage it shows as red and blue fringes either side of an edge.",
      source: `${CRT_SIG}: uChroma; engine/crt/gl/look.ts Signal.chroma`,
      film: "CRT film (2.2 to 2.4 on the set and the archive), vector film (up to 13 in a tape cut)",
      params: [range("chroma", "Lag (signal px)", 0, 16, 6, 0.1, "the clean picture has 0.9")],
      footage: "throttle",
    },
    (p) => ({ chroma: num(p, "chroma") }),
  ),
  fault(
    {
      id: "A03",
      name: "Line jitter",
      about: "Every scan line starts a little early or late, a different amount on every line and every frame, so verticals fray. `jitter` is the spread in signal pixels.",
      source: `${CRT_SIG}: uJit; engine/crt/gl/look.ts Signal.jitter`,
      film: "CRT film, vector film (0.4 clean, up to 7 in faults and cuts)",
      params: [range("jitter", "Jitter (signal px)", 0, 14, 4, 0.1, "the clean picture has 0.4")],
      footage: "engine",
    },
    (p) => ({ jitter: num(p, "jitter") }),
  ),
  fault(
    {
      id: "A04",
      name: "Tear",
      about: "Bands of lines let go and are pulled sideways, with noise in them; the bands are drawn again on every frame. It is what a cut on a line that has not settled looks like.",
      source: `${CRT_SIG}: uTear; engine/crt/presets.ts cutIn/cutOut`,
      film: "CRT film (cuts), vector film (tape edits and faults), grid loop",
      params: [range("tear", "Tear", 0, 1, 0.6, 0.01)],
      footage: "chase",
    },
    (p) => ({ tear: num(p, "tear") }),
  ),
  fault(
    {
      id: "A05",
      name: "Vertical-hold roll",
      about: "The vertical hold has let go and the picture rolls, with the black bar between two pictures crossing the glass. A frame is two fields a sixtieth of a second apart, so the second field (`roll2`) is half a frame further on than the first and alternate lines disagree. The footage covers the whole picture here, so the only black that crosses is the bar itself.",
      source: `${CRT_SIG}: uRoll, uRoll2; engine/crt/presets.ts rollOut/rollIn`,
      film: "CRT film (channel changes), vector film (faults)",
      params: [
        range("speed", "Speed (pictures a second)", -3, 3, 0.6, 0.05, "minus: it rolls down"),
        toggle("fields", "Second field half a frame on", true, "off: both fields in one place (roll2 = roll)"),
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
      about: "The top lines of the picture are pulled sideways and straighten within a few dozen lines: the line oscillator catching up after the bar between two pictures. `hook` is in picture widths.",
      source: `${CRT_SIG}: uHook; engine/machina/presets.ts tuneIn`,
      film: "vector film (tuneIn, faults, tape cuts), CRT film",
      note: "The hook bends the top of the picture, which a picture filling the frame keeps out of it. The vertical hold is set off here so that the top of the picture, and the bar above it, stand where \"Top of picture at\" says: a share of the frame when the picture fills it; of the picture on the whole tube, where 0 is a steady picture.",
      params: [
        range("hook", "Hook (picture widths)", -0.3, 0.3, 0.08, 0.005),
        range("at", "Top of picture at", 0, 0.9, 0.3, 0.01, "a share of the frame (Fills the frame) or of the picture (Whole tube)"),
        viewParam("fill"),
      ],
      footage: "front",
    },
    (p) => {
      // a 16:9 frame that takes in SPAN of the picture's width takes in SPAN * 0.75 of its height (0.155 to 0.845 of it);
      // the top of the picture stands where y + roll wraps round
      const at = num(p, "at");
      const y = viewOf(p) === "fill" ? 0.5 - SPAN * 0.375 + at * SPAN * 0.75 : at;
      return { hook: num(p, "hook"), roll: (((1 - y) % 1) + 1) % 1 };
    },
    viewed(true),
  ),
  fault(
    {
      id: "A07",
      name: "Empty-channel static",
      about: "The noise of a receiver with no station and its gain right up, in place of the picture: every line its own, short dashes rather than dots (the noise can change no faster than the line can), now and then a spark, the level uneven down the glass and drifting.",
      source: `${CRT_SIG}: uStatic; engine/machina/film.ts during() (static)`,
      film: "vector film (channel-change cuts), CRT film (the tuner), grid loop",
      params: [range("static", "Static", 0, 1, 0.6, 0.01, "1: no picture left")],
      footage: "burst",
    },
    (p) => ({ static: num(p, "static") }),
  ),
  fault(
    {
      id: "A08",
      name: "Snow",
      about: "Fine noise over the picture, a new grain on every frame. The clean picture always has a little (0.03); faults and cuts raise it.",
      source: `${CRT_SIG}: uSnow`,
      film: "CRT film, vector film",
      params: [range("snow", "Snow", 0, 1, 0.3, 0.01, "the clean picture has 0.03")],
      footage: "wait",
    },
    (p) => ({ snow: num(p, "snow") }),
  ),
  fault(
    {
      id: "A09",
      name: "Ghost",
      about: "A faint second picture a little to the right: the signal arriving twice, once by a reflection. The clean picture has 0.03; the CRT film's archive channels up to 0.12.",
      source: `${CRT_SIG}: uGhost`,
      film: "CRT film (the archive opening), vector film",
      params: [range("ghost", "Ghost", 0, 1, 0.3, 0.01, "the clean picture has 0.03")],
      footage: "lamp",
    },
    (p) => ({ ghost: num(p, "ghost") }),
  ),
  fault(
    {
      id: "A10",
      name: "Sway",
      about: "The picture sways from side to side in a slow wave down the glass, as a weak line does. `wobble` is in signal pixels.",
      source: `${CRT_SIG}: uWob; engine/crt/presets.ts ONSET_LINE`,
      film: "CRT film (0.5 clean, 0.9 to 1.3 on the set and the archive)",
      params: [range("wobble", "Sway (signal px)", 0, 40, 10, 0.5, "the clean picture has 0.5")],
      footage: "engine",
    },
    (p) => ({ wobble: num(p, "wobble") }),
  ),
  fault(
    {
      id: "A11",
      name: "Horizontal-hold slip",
      about: "The horizontal hold has lost its place: each line starts later than the one above, so the picture leans over and wraps round, with the black of the blanking between. `slip` is in picture widths.",
      source: `${CRT_SIG}: uSlip; engine/crt/presets.ts slipOut/slipIn`,
      film: "CRT film (up to 0.55 in a cut), vector film (faults)",
      params: [range("slip", "Slip (picture widths)", -0.6, 0.6, 0.18, 0.005), viewParam("whole")],
      footage: "above",
    },
    (p) => ({ slip: num(p, "slip") }),
    viewed(true),
  ),
  entry(
    {
      id: "A12",
      name: "Degauss",
      about: "A new picture arrives with a thump of the degaussing coil: it swims, the beams land on the wrong phosphors so patches of false colour drift over it, and it settles. The CRT film's `thump()`, played again every couple of seconds.",
      source: `${CRT_SIG}: uDegauss; engine/crt/presets.ts thump()`,
      film: "CRT film",
      params: [range("coil", "Coil (degauss at the thump)", 0, 1, 0.45, 0.01, "thump() gives 0.45"), range("len", "Settles over (frames)", 4, 60, 12, 1, "thump() takes 12")],
      footage: "face",
    },
    ({ p, f }) => {
      const len = Math.round(num(p, "len", 12));
      const period = Math.max(60, len + 30);
      return {
        shots: held((t) => {
          const th = thump(t % period, len);
          const fx: Fx = { ...th, signal: th.signal ? { ...th.signal, degauss: ((th.signal.degauss ?? 0) * num(p, "coil")) / 0.45 } : undefined };
          return shown(f, t, { fx: [fx] });
        }),
      };
    },
  ),
  fault(
    {
      id: "A13",
      name: "VHS tape",
      about: "The picture played off a worn video tape: no vertical is straight, the top lines lean like a flag, the bottom lines are sheared where the heads change over, colour is recorded coarsely and lands late, the blacks are cold, and where the heads lose the track a band of torn, snowy lines climbs the picture. The faults are drawn on twos (`tapeStep`). The flagging top and the sheared bottom are at the edges of the picture: the whole tube shows them, a picture filling the frame does not.",
      source: `${CRT_SIG}: uTape, uTrack, uTapeSeed; engine/crt/presets.ts TAPE, BAD_TAPE`,
      film: "CRT film, vector film, grid loop",
      params: [
        range("tape", "Tape", 0, 1, 0.9, 0.01),
        range("track", "Tracking error", 0, 1, 0.35, 0.01, "TAPE is 0.35, BAD_TAPE 0.85"),
        range("step", "Drawn on (frames)", 1, 6, 2, 1),
        viewParam("whole"),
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
      about: "Switch-on as a set does it: the tube is dark, a spot runs out into a line across the glass, the line opens into the raster a little too far and comes back, and the bare grey raster stutters down to black. The CRT film's `powerOn()`, with a dark second before each.",
      source: `${CRT_SIG}: uOpen, uRaster; engine/crt/presets.ts powerOn()`,
      film: "CRT film (its start), vector film",
      params: [range("slow", "Slower", 1, 8, 1, 0.25, "1: as the film plays it (24 frames)"), range("raster", "Raster brightness", 0, 2, 1, 0.05, "times powerOn()'s own"), viewParam("whole")],
      footage: "look",
    },
    ({ p, f }) => {
      const slow = num(p, "slow", 1);
      const on = Math.ceil(24 * slow);
      const period = 30 + on + 45;
      return {
        shots: held((t) => {
          const k = t % period;
          const fx = powerOn(k < 30 ? 0 : (k - 30) / slow);
          if (fx.signal?.raster !== undefined) fx.signal = { ...fx.signal, raster: fx.signal.raster * num(p, "raster", 1) };
          // the raster opens over the whole picture, footage and all: it covers the picture in both views
          return shown(f, t, { ...viewed(true)(p, t), fx: [fx] });
        }),
      };
    },
  ),
  fault(
    {
      id: "A15",
      name: "Ordered dither",
      about: "The picture as a computer of the time would hold it: few levels a colour, and a 4 x 4 Bayer pattern of dots for the rest. In colour, or as one tint (`ONEBIT`).",
      source: `${CRT_SIG}: uDither, uDitherLevels, uDitherMono, uDitherTint; engine/crt/presets.ts DITHER, ONEBIT`,
      film: "CRT film, vector film (choir cut), grid loop",
      params: [
        range("size", "Dot (signal px)", 0, 20, 5, 0.5, "0: none; the films use 5 and 6"),
        range("levels", "Levels a colour", 2, 8, 2, 1),
        choice("tint", "Colour", [["colour", "In colour"], ["white", "One tint: white"], ["ice", "One tint: ice"], ["orange", "One tint: orange"]], "colour"),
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
      about: "A digital fault: slices of the picture slide sideways, some are smeared from one column, blocks jump to another place, and in some slices the colours part or turn over. It is drawn again every `glitchStep` frames.",
      source: `${CRT_SIG}: uGlitch, uGlitchSeed; engine/crt/presets.ts GLITCH()`,
      film: "CRT film, vector film (choir cut)",
      params: [range("glitch", "Glitch", 0, 1, 0.5, 0.01, "GLITCH() is 0.5"), range("step", "Drawn on (frames)", 1, 8, 2, 1)],
      footage: "visor",
    },
    (p) => ({ glitch: num(p, "glitch"), glitchStep: Math.round(num(p, "step", 2)) }),
    { cover: true },
  ),
  entry(
    {
      id: "A17",
      name: "Bare raster",
      about: "The raster lit with no picture on it: a grey field with its scan lines, as a tube that has just come on shows (powerOn() ends on it, stuttering down to black). Added to the picture it lifts the blacks into lit lines.",
      source: `${CRT_SIG}: uRaster; engine/crt/presets.ts powerOn()`,
      film: "CRT film, vector film",
      params: [range("raster", "Raster", 0, 1, 0.3, 0.01, "powerOn() goes from 0.95 to 0.27"), toggle("picture", "Picture on it", true)],
      footage: "wait",
    },
    ({ p, f }) => ({ shots: held((t) => shown(f, t, { noPlate: !yes(p, "picture"), more: { signal: { raster: num(p, "raster") } } })), uses: yes(p, "picture") ? [f] : [] }),
  ),
  entry(
    {
      id: "A18",
      name: "Picture wall",
      about: "The picture repeated across and down the tube, as a video mixer of the time multiplied a picture into a wall of itself. Everything else the line does happens to the wall as a whole.",
      source: "engine/machina/gl/shaders.ts (SIGNAL): uTile; engine/machina/gl/look.ts Look.tile",
      film: "vector film (third cut: 2 x 2 to 4 x 4)",
      params: [range("across", "Across", 1, 8, 3, 1), range("down", "Down", 1, 8, 3, 1)],
      footage: "chain",
    },
    ({ p, f }) => ({ shots: held((t) => shown(f, t, { cover: true, more: { tile: [Math.round(num(p, "across", 1)), Math.round(num(p, "down", 1))] } })) }),
  ),
];

// =============================================================== B. Footage treatments
const PLATE_FX = "engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate";
const treated = (m: Meta, plate: (p: Params) => Plate) => entry(m, ({ p, f }) => ({ shots: held((t) => shown(f, t, { plate: plate(p) })) }));

/**
 * The vector film's footage shots through the colourizer and the stipple (B13, B15, B16), as
 * `footage()` of engine/machina/shots.ts makes them: the clip of
 * a look of engine/machina/video/looks.ts played through its instrument, on a tube that fills the
 * frame. The tape and the faults struck in the middle of those shots are left out: here the
 * instrument is the effect. A clip that is not the look's own plays at its own 24 fps; a reel shot
 * plays live and is laid over the whole picture. The scan processor and the figure's chain (B12,
 * B14) are not copied: they are the film's own shots (`fromFilm`, below).
 */
type Shoot = { kind?: Kind; cam?: (t: number) => Cam; tube?: More["tube"]; lens?: More["lens"]; skip?: number };
const LOOP = 40;
const instrument = (look: keyof typeof LOOKS, o: Shoot, video: (v: Video, t: number, p: Params, own: boolean) => Video) =>
  ({ p, f }: Ctx): Omit<Built, "uses"> => {
    const L = LOOKS[look];
    const own = f.kind === "clip" && f.clip === L.clip;
    const skip = o.skip ?? 0;
    return {
      // no loop of the whole: the look's own timing (its instrument, its camera, its own clip's
      // frames) goes round every LOOP frames, while other footage plays on, the whole clip
      shots: held((t) => {
        const lt = t % LOOP;
        let v = L.video(lt + skip);
        if (f.kind === "reel") v = { ...v, w: Math.max(v.w ?? 1, 4 / 3) };
        return {
          draw: nothing,
          footage: { clip: f.id, index: own ? L.frame(lt + skip) : frameOf(f, t) },
          look: { ...crt(o.kind ?? "cells", o.cam ? o.cam(lt) : breathe(flat(0.9), lt), { tube: { lines: 420, ...o.tube }, lens: { bloom: 0.8, distort: 0.12, ca: 0.018, vignette: 1.1, ...o.lens } }), video: video(v, lt, p, own) },
        };
      }),
    };
  };
const EYE: Shoot = { tube: { lines: 320, gain: 1.15 }, lens: { bloom: 0.5 } };
const VIDEO = "engine/machina/video/treat.ts, engine/machina/video/looks.ts, engine/machina/gl/shaders.ts (VIDEO)";

/**
 * A footage shot of the choir cut, the film's own: the shot itself, found in the cut
 * (engine/machina/shots.ts, FILM_SHOTS). Its frames are the film's frames, round and
 * round, and the engine is handed the film's frame numbers: its look, its camera, its tube and lens,
 * the tape at its source, the faults struck inside it and its share of them, the music's lift of
 * the exposure (film.ts frameAt does all of that here as it does for the film). The cut into the
 * shot and out of it and the transitions are the edit's, and are left out (the shot is the first
 * and only one). `tweak` changes a frame as the controls say, before frameAt adds the faults; at
 * the controls' defaults it changes nothing. On a clip that is not the shot's own, that clip plays
 * whole at its own speed through the same machine.
 */
type FilmLook = "hand" | "profile" | "figure";
const filmShot = (look: FilmLook): Shot => FILM_SHOTS[look];
/** The first frame of a film shot, as the film makes it: where the controls' defaults are read from. */
const filmFirst = (look: FilmLook) => {
  const s = filmShot(look);
  return s.make(0, s.from);
};
const fromFilm = (shot: Shot, f: FootageDef, tweak: (s: Spec) => Spec): Omit<Built, "uses"> => {
  const own = f.kind === "clip" && f.clip === shot.make(0, shot.from).footage?.clip;
  return {
    shots: [
      {
        ...shot,
        make: (t, fr) => {
          const s = tweak(shot.make(t, fr));
          return { ...s, footage: { clip: f.id, index: s.footage?.index ?? 0 } };
        },
      },
    ],
    loop: shot.to - shot.from,
    start: shot.from,
    filmFrame: true,
    footageAt: own ? undefined : (t) => frameOf(f, t),
    float: true,
  };
};
const FLOAT_NOTE = "It needs a browser that can draw into float buffers (WebGL 2's EXT_color_buffer_float), as the film is drawn; where there are none the page says so and shows nothing.";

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
  pink: "pink: her figure lit red, overexposed to cream",
  pinklit: "pinklit: red rows over a ground lit blue",
  blue: "blue: her figure pale blue, a red outline",
  pinkneg: "pinkneg: turned over, the ground lit red, her figure dark",
  blueneg: "blueneg: turned over onto blue, red at her edge",
  dim: "dim: her outline in red beads, comets",
  dimlit: "dimlit: dim, the ground lit blue",
  dark: "dark: a glimmer, comets and their heads",
  darklit: "darklit: dark, the ground lit blue under the comets",
  rows: "rows: her figure in dotted blue rows",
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
      name: "Dots",
      about: "The brand's dot screen: one round dot per cell of a grid, its size from the brightness under it, in a cool tint. `cell` is the dot pitch in signal pixels.",
      source: `${PLATE_FX} "dots", uPlateCell`,
      film: "CRT film (cell 13), grid loop (cells 14 to 22)",
      params: [range("cell", "Dot pitch (signal px)", 4, 48, 13, 1), range("gain", "Gain", 0.1, 1.5, 0.6, 0.01, "the CRT film uses 0.34 under a wide lens; the grid loop 0.36 to 0.5")],
      footage: "socket",
    },
    (p) => ({ fx: "dots", cell: num(p, "cell"), gain: num(p, "gain"), gamma: 1, tint: [0.72, 0.8, 1] }),
  ),
  treated(
    {
      id: "B08",
      name: "Mosaic",
      about: "Tall tiles in a few steps of grey with a dark line between the columns; the steps flicker a little as the noise under them changes. The shader has it; the films never used it.",
      source: `${PLATE_FX} "mosaic", uPlateCell`,
      film: "CRT film engine (not used in a cut)",
      params: [range("cell", "Tile width (signal px)", 4, 80, 16, 1), range("gain", "Gain", 0.1, 1.5, 0.9, 0.01)],
      footage: "look",
    },
    (p) => ({ fx: "mosaic", cell: num(p, "cell"), gain: num(p, "gain") }),
  ),
  treated(
    {
      id: "B09",
      name: "Thermal",
      about: "The footage as a thermal read-out: brightness cut to fifteen steps and looked up in a scale from black through blue, cyan, white and yellow to red. `gain` moves the footage along the scale.",
      source: `${PLATE_FX} "heat" (heat())`,
      film: "CRT film (gain 0.42 to 0.5), grid loop (0.5)",
      params: [range("gain", "Gain (along the scale)", 0.1, 2, 0.5, 0.01), toggle("negative", "Negative", false)],
      footage: "face",
    },
    (p) => ({ fx: "heat", gain: num(p, "gain"), gamma: 1.1, negative: yes(p, "negative") }),
  ),
  treated(
    {
      id: "B10",
      name: "Hard",
      about: "Pure black and white: brightness cut at one level (a narrow step between 0.42 and 0.5), nothing in between, in a cool tint.",
      source: `${PLATE_FX} "hard"`,
      film: "CRT film",
      params: [range("gain", "Gain", 0.05, 1.5, 0.6, 0.01, "the CRT film uses 0.2 under a bad tape and a glitch"), toggle("negative", "Negative", false)],
      footage: "throttle",
    },
    (p) => ({ fx: "hard", gain: num(p, "gain"), tint: [0.7, 0.8, 1], negative: yes(p, "negative") }),
  ),
  treated(
    {
      id: "B11",
      name: "Colour",
      about: "The footage in its own colours, with how much of the colour is kept (1 as filmed, 0 grey, above 1 pushed). The reel's footage is black and white; the vector film's clips have colour.",
      source: `${PLATE_FX} "colour", uPlateSat`,
      film: "CRT film (the archive opening: sat 1.2, gain 0.62, gamma 1.25)",
      params: [range("sat", "Saturation", 0, 3, 1.2, 0.01), range("gain", "Gain", 0.1, 1.5, 0.75, 0.01, "the CRT film's archive is 0.62")],
      footage: "m-figure",
    },
    (p) => ({ fx: "colour", sat: num(p, "sat"), gain: num(p, "gain"), gamma: 1.25, tint: [1, 1, 1] }),
  ),
  entry(
    {
      id: "B12",
      name: "Scan processor",
      about: `A scan processor, modelled as the machine from the camera that filmed the subject to the camera that films the processor's display. The picture is not shown: it is added to the deflection of a raster, so every line is pushed out of its place by the brightness under it, and the same brightness drives the beam. The frame comes off a tape copied ${COPIES} times, and the processor reads the tape's brightness as it plays back. A stored, blurred copy of the frame does the large pushing, in the dark round the subject, so the lines crowd there and do not cross; the live video adds the tape's noise and the skin's texture. The amplifiers are filters in time along each line, so a line only ever lags what moves it and bends without corners. The beam is one spot swept at one speed, faint and thin where it is pushed fast, bright where it turns, on a phosphor where light adds; the display has no mask and no lines of its own, and is filmed a little from one side, not much in focus.`,
      source: "engine/machina/video/scan.ts (the machine and its numbers), engine/machina/gl/scan.ts and scan-shaders.ts (its passes), engine/machina/video/looks.ts (LOOKS.hand, LOOKS.profile), engine/machina/gl/dub-deck.ts and dub-stage.ts (the tape at its source); engine/machina/shots.ts hand(), profile()",
      film: "vector film, choir cut (the hand, the face)",
      note: `The film's own shot, frame for frame, round and round: the hand's on the hand's clip (it opens out of focus and finds it), the face's on the profile's, each with its own lines, marks, framing and display. On another clip the hand's machine plays that clip whole. The cut into the shot and the transitions are the edit's, and are left out. A frame is heavy (about 51 draws, six of them 2400 x 1800): on a slow machine it plays slower, never skipping a frame. ${FLOAT_NOTE}`,
      footageKinds: ["clip"],
      params: [
        range("copies", "Tape copies before it", 0, 8, COPIES, 1, `the film: ${COPIES}, each copy played into the next deck; 0: the camera's frame goes straight in`),
        range("density", "Lines (times the shot's)", 0.5, 2.5, 1, 0.05, `the hand has ${LOOKS.hand.video(0).lines} lines, the face ${LOOKS.profile.video(0).lines}`),
        range("push", "Deflection (times the shot's)", 0, 3, 1, 0.05, "how far full brightness pushes a line"),
        range("haze", "Halation of the display's glass", 0, 2, 0, 0.05, "the glass's wide haze: the film has none (its own lens makes the haze); 1 is the study's machine"),
        range("focus", "Display out of focus (picture px)", 0, 9, 0, 0.1, "added to the shot's own: the hand opens far out of focus (9) and finds it in half a second; the face is in focus"),
      ],
      footage: "m-hand",
    },
    ({ p, f }) => fromFilm(filmShot(f.clip === LOOKS.profile.clip ? "profile" : "hand"), f, scanTweak(p)),
  ),
  entry(
    {
      id: "B13",
      name: "Colourizer",
      about: "A colourizer: brightness looked up in a wheel of colours that turns, edges raised, rings of interference as feedback draws them. With comparators the wheel is gone round in steps whose thresholds chatter. The eye look of the choir cut.",
      source: `${VIDEO}: kind "synth" (LOOKS.eye)`,
      film: "vector film, choir cut (the eye, the faces); grid loop",
      params: [
        choice("wheel", "Wheel", [["0", "Spectrum"], ["1", "Ultraviolet"], ["2", "Ember"], ["3", "Magenta and cyan"]], "0"),
        range("turns", "Turns from black to white", 0.1, 4, 0.85, 0.01),
        range("levels", "Comparators (0: smooth)", 0, 16, 0, 1, "the faces use 7"),
      ],
      footage: "m-eye",
    },
    instrument("eye", EYE, (v, _t, p) => ({ ...v, bands: 0, wheel: num(p, "wheel"), turns: num(p, "turns"), levels: Math.round(num(p, "levels")), chatter: num(p, "levels") > 0 ? 0.07 : 0 })),
  ),
  entry(
    {
      id: "B14",
      name: "Overdriven studio chain",
      about: `The chain a picture went through in a studio of the time, as the film's figure goes through it. A camera tube given more light than it can take: a knee, the white wall's charge spreading round her edges, the last picture not let go of at once. A processor: polarity, level, an outline from an earlier tap of its delay line. Her own VHS deck, the picture copied ${FIGURE_COPIES} times: lines late or early, a white comet where an edge loses the carrier, dropouts. A colouriser keyed on level. That picture is shown on a coarse tube of 110 lines, and filmed again by a video camera overexposed ${FIGURE.look.lens?.exposure} times, each of its channels saturating on its own, so the brightest is cream, not white; it stands below the tube looking up with its lens wide open, so only a band across the lower third is sharp. The processor and the colouriser are switched between ten states.`,
      source: "engine/machina/video/treat.ts (Video, kind pickup; Deck), engine/machina/gl/pickup.ts and pickup-engine.ts (its passes), engine/machina/video/looks.ts (FIGURE_CAMERA, FIGURE_STATES, the schedule); engine/machina/shots.ts figure(), FIGURE_CAM; engine/machina/gl/look.ts (Lens.knee, matrix)",
      film: "vector film, choir cut (the figure)",
      note: `The film's own shot, frame for frame, round and round, with its ten states on the film's schedule (twelve changes in 40 frames, some two frames long), or one of them held; the faults of the two hits reach it at the film's share. On another clip the same machine plays that clip whole; its states are set for her, a dark figure on a white wall. The cut into the shot is the edit's, and is left out. A frame is heavy (about 66 draws): on a slow machine it plays slower, never skipping a state. ${FLOAT_NOTE}`,
      footageKinds: ["clip"],
      params: [
        choice("state", "State", [["film", "the film's schedule"], ...STATES.map((k): [string, string] => [k, STATE_NAMES[k]])], "film", "the processor's and the colouriser's switches; hold one to look at it"),
        range("exposure", "Exposure of the camera filming the tube", 1, 48, FIGURE.look.lens?.exposure ?? 1, 0.5, `the film: ${FIGURE.look.lens?.exposure} times`),
        range("copies", "Copies through her deck", 0, 8, FIGURE_COPIES, 1, `the film: ${FIGURE_COPIES}`),
        range("gain", "Light on the camera tube (times what it takes)", 0.5, 8, FIGURE_VIDEO.gain ?? 1, 0.05, `the film: ${FIGURE_VIDEO.gain}, the white wall over white`),
        range("aperture", "Lens aperture (blur disc, px at 1920)", 0, 800, FIGURE.look.cam.aperture ?? 0, 5, `the film: ${FIGURE.look.cam.aperture}, wide open; 0: all of it sharp`),
      ],
      footage: "m-figure",
    },
    ({ p, f }) => fromFilm(filmShot("figure"), f, figureTweak(p)),
  ),
  entry(
    {
      id: "B15",
      name: "Stipple",
      about: "The picture as grain: a dot wherever a throw of dice falls under the brightness, thrown again every few frames, over a faint haze. The hands look: blue grains that go over to magenta as the fingers near each other.",
      source: `${VIDEO}: kind "stipple" (LOOKS.hands)`,
      film: "vector film, choir cut (the two hands)",
      params: [range("grain", "Grain (px)", 1, 20, 5, 0.5), range("density", "Density", 0.1, 3, 1.3, 0.05), range("every", "Thrown every (frames)", 1, 10, 2, 1)],
      footage: "m-hands",
    },
    instrument("hands", { tube: { gain: 1.45 }, lens: { bloom: 0.9, bloomRadius: 30 }, skip: 6 }, (v, _t, p) => ({ ...v, grain: num(p, "grain"), density: ((v.density ?? 1.3) * num(p, "density")) / 1.3, every: Math.round(num(p, "every", 2)) })),
  ),
  entry(
    {
      id: "B16",
      name: "Colour-lock bands",
      about: "A tape that has lost its colour lock: bands of the picture in one colour only, red, green, blue or magenta, and a few lines of pure colour, drawn again every two frames. Laid over the eye's colourizer, as in the film, where it lasts three frames.",
      source: `${VIDEO}: uBands (Video.bands); LOOKS.eye`,
      film: "vector film, choir cut (the eye)",
      params: [range("bands", "Bands", 0, 1, 0.7, 0.01, "the eye has 0.7 for three frames")],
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
      about: "What the camera's lens and the print add last: barrel distortion, colour fringes toward the corners, a vignette, and grain. The defaults are the films' wide lens (WIDE_LENS) and the grain of a place.",
      source: "engine/crt/gl/shaders.ts (final): uK, uCA, uVig, uGrain; engine/crt/gl/look.ts LENS, engine/crt/presets.ts WIDE_LENS",
      film: "CRT film, vector film, grid loop",
      params: [
        range("distort", "Distortion", 0, 0.5, 0.14, 0.005, `LENS ${LENS.distort}, WIDE_LENS 0.14`),
        range("ca", "Colour fringes", 0, 0.12, 0.019, 0.001, `LENS ${LENS.ca}, WIDE_LENS 0.019`),
        range("vignette", "Vignette", 0, 3, 1.1, 0.05),
        range("grain", "Grain", 0, 0.4, 0.06, 0.005, `LENS ${LENS.grain}`),
      ],
      footage: "far",
    },
    ({ p, f }) => ({ shots: held((t) => shown(f, t, { more: { lens: { distort: num(p, "distort"), ca: num(p, "ca"), vignette: num(p, "vignette"), grain: num(p, "grain") } } })) }),
  ),
  entry(
    {
      id: "C04",
      name: "Depth of field with bokeh",
      about: "The camera swung to one side of the glass, so one side is nearer than the other, with a lens open wide: away from the plane of focus every point is a disc with a bright rim, green behind the plane and magenta in front of it.",
      source: "engine/crt/gl/shaders.ts (focus): uAperture, uFocus, uBokeh, uFringe; engine/crt/gl/look.ts Cam.yaw/aperture/focus; engine/machina/presets.ts side()",
      film: "CRT film (yaw 24 to 40, aperture 110 to 210), vector film",
      params: [range("yaw", "Camera to one side (degrees)", -45, 45, 30, 1), range("aperture", "Aperture (blur disc, px)", 0, 300, 150, 1), range("focus", "Focus (across the picture)", 0, 1, 0.5, 0.01)],
      footage: "engine",
    },
    ({ p, f }) => ({
      shots: held((t) => {
        const cam: Cam = { ...side(0.6, num(p, "yaw"), [0.5, 0.5], num(p, "aperture")), focus: [num(p, "focus"), 0.5] };
        return shown(f, t, { cam: breathe(cam, t), cover: true });
      }),
    }),
  ),
  entry(
    {
      id: "C05",
      name: "Bloom",
      about: "Light spreading in the lens: a pyramid of blurs added back to the picture, weighted as a bell round the radius asked for. The tube is in linear light and a lit cell can be many times brighter than white, so highlights glow.",
      source: "engine/crt/gl/shaders.ts (down, up, final): uBloom; engine/crt/gl/look.ts Lens.bloom, bloomRadius",
      film: "CRT film, vector film, grid loop",
      params: [range("bloom", "Bloom", 0, 3, 1.1, 0.01, `LENS ${LENS.bloom}; the films go to 1.1`), range("radius", "Radius (px)", 2, 120, 34, 1, `LENS ${LENS.bloomRadius}`)],
      footage: "headon",
    },
    ({ p, f }) => ({ shots: held((t) => shown(f, t, { more: { lens: { bloom: num(p, "bloom"), bloomRadius: num(p, "radius") } } })) }),
  ),
];

// ======================================================================= D. Transitions
/** The other footage of a transition: a reel shot unlike the first, never the same one. */
const PARTNERS = ["burst", "face", "headon", "chase"];
export const partnerOf = (f: FootageDef): FootageDef => footageById(PARTNERS.find((id) => id !== f.id && footageById(id)?.clip !== f.clip) ?? PARTNERS.find((id) => id !== f.id))!;

const WARP = "engine/machina/gl/shaders.ts (warp)";
const DIRS: [string, string][] = [["right", "Right"], ["left", "Left"], ["down", "Down"], ["up", "Up"]];
const dirOf = (s: string): [number, number] => ({ right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] })[s] as [number, number] ?? [1, 0];
const SLOW = range("slow", "Slower", 1, 10, 1, 0.5, "1: the films' own length");
/** How long each footage holds between two transitions, frames. */
const HOLD = 36;

/**
 * Two shots of different footage, A (the one chosen) and B: A holds, the transition, B holds, the
 * transition back, round and round. The shots are A B A B A laid end to end and the loop is the
 * stretch from just after the transition into the second A settles to the same point after the
 * transition into the third: it opens on A, and its last frame is the one before its first.
 * `frameAt` does the rest.
 */
const transition = (m: Meta, enter: (p: Params) => Enter, cover = false) =>
  entry(m, ({ p, f }) => {
    const other = partnerOf(f);
    const e0 = enter(p);
    const slow = num(p, "slow", 1);
    const e: Enter = { ...e0, pre: Math.max(1, Math.round(e0.pre * slow)), post: Math.max(1, Math.round(e0.post * slow)) };
    const len = e.pre + e.post + HOLD;
    const take = (g: FootageDef, enters: boolean): Take => ({ name: g.id, len, cut: 0, pulse: false, enter: enters ? e : undefined, make: (t, fr) => shown(g, t, { cam: breathe(flat(SPAN), fr), cover }) });
    return { shots: sequence(0, [take(f, false), take(other, true), take(f, true), take(other, true), take(f, true)]), loop: 2 * len, start: 2 * len + e.post, uses: [f, other] };
  });

const D: EngineEffect[] = [
  transition(
    {
      id: "D01",
      name: "Through",
      about: "The camera is pulled through the picture: the shot that is leaving rushes at the lens, faster and faster, smeared and coming apart into its colours; on the cut the next shot opens in the middle of it, small and far, and comes up to the lens, slowing. A rim of glass bends both where they meet.",
      source: `${WARP}: through; engine/machina/film.ts Enter "through"`,
      film: "vector film, standard cut (pre 6, post 9)",
      params: [SLOW, range("amount", "Amount", 0.3, 2, 1, 0.05, "the films use 1 and 1.1")],
      footage: "chase",
    },
    (p) => ({ kind: "through", pre: 6, post: 9, at: [0.5, 0.5], amount: num(p, "amount", 1) }),
  ),
  transition(
    {
      id: "D02",
      name: "Whip",
      about: "The two pictures are one strip pulled through the frame: slowly, very fast across the cut, slowly again; while it moves its middle runs ahead of its edges, smeared along its way with the colours trailing one behind the other.",
      source: `${WARP}: whip; engine/machina/film.ts Enter "whip"`,
      film: "vector film, standard cut (pre 5, post 6)",
      params: [SLOW, choice("dir", "Direction", DIRS, "right")],
      footage: "chase",
    },
    (p) => ({ kind: "whip", pre: 5, post: 6, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D03",
      name: "Drag",
      about: "A line crosses the frame; behind it is the next shot, whose last column is dragged out ahead of the line like wet paint under a blade, ragged at its end, each colour pulled a different length.",
      source: `${WARP}: drag; engine/machina/film.ts Enter "drag"`,
      film: "vector film, standard cut (pre 4, post 6)",
      params: [SLOW, choice("dir", "Direction", DIRS, "down")],
      footage: "chase",
    },
    (p) => ({ kind: "drag", pre: 4, post: 6, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D04",
      name: "Glitch",
      about: "A picture sent as blocks, and the blocks going wrong: bands thrown sideways, blocks pushed out of place with their colours apart, or missing. Two frames before the cut the next shot is there for a frame and gone; the frame after it, the last one is back. The line breaks up round it too (during()).",
      source: `${WARP}: glitch; engine/machina/film.ts Enter "glitch", during()`,
      film: "vector film, choir cut (pre 4, post 6)",
      params: [SLOW, range("amount", "Amount", 0, 1.5, 1, 0.05)],
      footage: "chase",
    },
    (p) => ({ kind: "glitch", pre: 4, post: 6, peek: 12, amount: num(p, "amount", 1) }),
    true,
  ),
  transition(
    {
      id: "D05",
      name: "Roll",
      about: "The vertical hold lets go: the picture slips off the glass, slowly and then fast; the next one follows it in with the black bar of the frame's edge between them, runs a little too far and is caught. The lines beside the bar lean.",
      source: `${WARP}: roll; engine/machina/film.ts Enter "roll"`,
      film: "vector film, choir cut (its first version: pre 5, post 7)",
      params: [SLOW, choice("dir", "Direction", [["down", "Down"], ["up", "Up"]], "down")],
      footage: "chase",
    },
    (p) => ({ kind: "roll", pre: 5, post: 7, dir: dirOf(str(p, "dir")) }),
  ),
  transition(
    {
      id: "D06",
      name: "Scan",
      about: "The next picture is written over the last line by line from the top, as a slow terminal redraws its screen: a bright line travels down the glass, the new picture above it with its last lines still shaking into place, the old one below, going dim.",
      source: `${WARP}: scan; engine/machina/film.ts Enter "scan"`,
      film: "vector film, choir cut (its first version: pre 2, post 6)",
      params: [SLOW],
      footage: "chase",
    },
    () => ({ kind: "scan", pre: 2, post: 6 }),
  ),
  transition(
    {
      id: "D07",
      name: "Power",
      about: "One picture is switched off and the next switched on, as a tube does it: the one leaving is squeezed into a bright line across the glass, and on the cut the next opens out of that line.",
      source: `${WARP}: power; engine/machina/film.ts Enter "power"`,
      film: "vector film, choir cut (pre 5, post 7)",
      params: [SLOW, range("at", "Height of the line", 0.1, 0.9, 0.5, 0.01)],
      footage: "chase",
    },
    (p) => ({ kind: "power", pre: 5, post: 7, amount: 1, at: [0.5, num(p, "at", 0.5)] }),
  ),
  entry(
    {
      id: "D08",
      name: "Ring of bent light",
      about: "A ring of glass running out from a point of the frame: what lies under it is pushed toward the centre, each colour a little more than the last. The films send one out of a mark as it lands; here it runs out again and again over one shot.",
      source: `${WARP}: ring (uRing, uRingAt); engine/machina/film.ts Spec.ring`,
      film: "vector film (strength 0.02 to 0.03, ten frames)",
      params: [range("strength", "Strength", 0, 0.12, 0.03, 0.001), range("len", "Runs out over (frames)", 4, 60, 10, 1), range("width", "Width (frame widths)", 0.01, 0.2, 0.05, 0.005)],
      footage: "above",
    },
    ({ p, f }) => {
      const len = Math.round(num(p, "len", 10));
      const every = Math.max(30, len + 14);
      return {
        shots: held((t) => {
          const age = t % every;
          const ring: Ring | null = age < len ? { at: [0.5, 0.5], radius: 0.04 + 0.6 * E.outQuart(age / len), width: num(p, "width", 0.05), strength: num(p, "strength") * (1 - age / len) } : null;
          return { ...shown(f, t), ring };
        }),
      };
    },
  ),
  transition(
    {
      id: "D09",
      name: "Static cut",
      about: "A change of channel. Not a transition between two pictures but a hard cut, dressed in what the tube does round it (during()): the old picture is lost to the noise of an empty channel and the new one comes out of it, overbright for a frame.",
      source: `engine/machina/film.ts Enter "static", during(); ${CRT_SIG} uStatic`,
      film: "vector film, choir cut (pre 4, post 6), grid loop (pre 2, post 3)",
      params: [SLOW, range("amount", "Amount", 0, 1.5, 1, 0.05)],
      footage: "chase",
    },
    (p) => ({ kind: "static", pre: 4, post: 6, amount: num(p, "amount", 1) }),
  ),
  transition(
    {
      id: "D10",
      name: "Tape cut",
      about: "An edit on a worn tape. A hard cut, dressed in signal faults (during()): the heads lose the track of the old shot (the torn band grows, lines are pulled sideways, the line smears and its colours land late, snow) and find the new one overbright, its top lines still leaning.",
      source: `engine/machina/film.ts Enter "tape", during(); ${CRT_SIG} uTape, uTrack`,
      film: "vector film, choir cut (pre 5, post 7)",
      params: [SLOW, range("amount", "Amount", 0, 1.5, 1, 0.05)],
      footage: "chase",
    },
    (p) => ({ kind: "tape", pre: 5, post: 7, amount: num(p, "amount", 1) }),
    true,
  ),
];

// ===================================================================== E. Tube and screens
const KINDS: [Kind, string][] = [
  ["cells", "Slot mask (the CRT film's tube)"],
  ["grille", "Aperture grille"],
  ["coarse", "Coarse slot mask (a portable set)"],
  ["lines", "Fine tube, coarse lines"],
  ["green", "One phosphor: green"],
  ["amber", "One phosphor: amber"],
  ["white", "One phosphor: blue-white"],
];
/** The closest the films go: a handful of cells across the frame (plungeOut). */
const NEAREST = 0.028;

type PlaceSet = { kind: Kind; view: View; screens: Parameters<typeof inPlace>[3]; more: Parameters<typeof inPlace>[4]; grid: [number, number] };
/** Each place as the vector film shows it. */
const PLACE_SETS: Record<PlaceName, PlaceSet> = {
  wall: { kind: "cells", view: onScreens("wall", 0.97), screens: {}, more: {}, grid: [4, 4] },
  shop: { kind: "cells", view: onScreens("shop", 0.86, 0.6), screens: { spill: 0.6 }, more: {}, grid: [3, 3] },
  scope: { kind: "green", view: onScreen("scope", 0, 0.62, 0.5), screens: { gain: 0.72 }, more: { tube: { gain: 1.25 }, lens: { bloom: 1.0, bloomRadius: 20 } }, grid: [1, 1] },
  dash: { kind: "amber", view: onScreen("dash", 0, 0.5, 0, [0, -0.01]), screens: { gain: 0.8 }, more: { tube: { gain: 1.3 } }, grid: [1, 1] },
  arcade: { kind: "cells", view: onScreen("arcade", 0, 0.56, 0.5, [0, 0.01]), screens: { spill: 0.6 }, more: {}, grid: [1, 1] },
};

const E_: EngineEffect[] = [
  entry(
    {
      id: "E01",
      name: "The tube",
      about: "The picture tube itself: its mask (slot mask, aperture grille) or one phosphor with no mask, its scan lines, the glass. \"Closer\" takes the camera from the whole tube down to a handful of phosphor cells, which are lamps: the bloom follows the cells in view, and a camera that goes close is stopped down so they stay red, green and blue.",
      source: "engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()",
      film: "CRT film, vector film",
      params: [choice("kind", "Tube", KINDS, "cells"), range("closer", "Closer", 0, 1, 0.6, 0.01, `0: the clean picture (span ${SPAN}); 1: span ${NEAREST}`)],
      footage: "lamp",
    },
    ({ p, f }) => {
      const kind = (str(p, "kind") in KIND ? str(p, "kind") : "cells") as Kind;
      const span = SPAN * Math.pow(NEAREST / SPAN, num(p, "closer"));
      return { shots: held((t) => shown(f, t, { kind, cam: breathe(flat(span), t) })) };
    },
  ),
  entry(
    {
      id: "E02",
      name: "Beam shutter",
      about: "The tube as a short exposure sees it: a beam writes the picture line by line and each line has all but died before the next field, so a fast shutter catches a band of light where the beam has just been and afterglow above it. On the coarse-line tube, the camera to one side.",
      source: "engine/crt/gl/shaders.ts (tube): uShutter, uShutterAt, uShutterFall; engine/crt/presets.ts SHUTTER()",
      film: "CRT film (speed 0.042 to 0.2 a frame, fall 4.5 to 7)",
      params: [range("speed", "Beam speed (pictures a frame)", 0, 0.5, 0.2, 0.002), range("fall", "Lines die (fall)", 1, 20, 7, 0.1, "less: a phosphor that holds its light longer"), range("amount", "Shutter", 0, 1, 1, 0.01)],
      footage: "wait",
    },
    ({ p, f }) => ({
      shots: held((t) =>
        shown(f, t, {
          kind: "lines",
          cam: { at: [0.5, 0.5], span: 0.5, yaw: -24, pitch: 6, roll: 3, aperture: 110 },
          cover: true,
          more: { tube: SHUTTER(t, 0.34, num(p, "speed"), num(p, "fall"), num(p, "amount")), lens: { bloom: 0.7 } },
        }),
      ),
    }),
  ),
  entry(
    {
      id: "E03",
      name: "Wall of screens",
      about: "The tube shown in the screens of a photographed place: drawn square on into a buffer of its own and laid into every screen, which keeps a little of the look its glass has in the photograph, swells toward its middle, dims toward its rim and throws its light round it. Each screen shows the whole picture, or one picture is cut across all of them.",
      source: "engine/machina/gl/shaders.ts (room); engine/machina/gl/look.ts Room, roomUniforms; engine/machina/presets.ts inPlace, onScreens, partsOf; engine/machina/places.ts",
      film: "vector film (both cuts)",
      note: "The places with one screen (oscilloscope, dashboard, arcade) look the same either way.",
      params: [
        choice("place", "Place", [["wall", "Sixteen security monitors"], ["shop", "Nine sets in a shop window"], ["scope", "An oscilloscope"], ["dash", "A car's dashboard"], ["arcade", "An arcade cabinet"]], "wall"),
        toggle("across", "One picture across all screens", false),
      ],
      footage: "look",
    },
    ({ p, f }) => {
      const name = (str(p, "place") in PLACE_SETS ? str(p, "place") : "wall") as PlaceName;
      const s = PLACE_SETS[name];
      const parts = yes(p, "across") && s.grid[0] * s.grid[1] > 1 ? partsOf(s.grid[0], s.grid[1]) : undefined;
      return {
        shots: held((t) => ({
          draw: nothing,
          plate: { name: f.id, index: frameOf(f, t) },
          look: inPlace(s.kind, name, s.view, { ...s.screens, parts }, { ...s.more, plate: plateOf(f, true) }),
        })),
      };
    },
  ),
];

export const ENGINE_EFFECTS: EngineEffect[] = [...A, ...B, ...C, ...D, ...E_];

/** The footage an effect is shown on: the one asked for if the effect can show it, else its own. */
export const footageFor = (e: EffectMeta, f: FootageDef | undefined): FootageDef => (f && (e.footageKinds as string[]).includes(f.kind) ? f : (footageById(e.footage) ?? FOOTAGE[0]));

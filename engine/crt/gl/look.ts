import { H, HALF, W } from "../config";
import type { FrameInput, Uniforms } from "./engine";

/** Where the camera is. Positions on the glass are in picture units: 0..1 across, 0..1 down. */
export type Cam = {
  /** The point of the picture the camera looks at. */
  at: [number, number];
  /** How much of the picture's width fits across the frame: 1 = the whole tube, 0.2 = a close-up. */
  span: number;
  /** The camera swung round that point, degrees: to the right (+), upward (+). */
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** Angle of view, degrees. Small = a long lens, flat perspective. */
  fov?: number;
  /** The point of the picture that is sharp (default: where the camera looks). */
  focus?: [number, number];
  /** Size of the blur disc, px, where the glass is twice as far or half as far as the focus. 0 = everything sharp. */
  aperture?: number;
  /** A blur disc added over the whole frame, px: the lens racked off the glass altogether. */
  defocus?: number;
};

/** The tube itself. */
export type Tube = {
  /** Scan lines down the picture, and how deeply they are cut (0..1): seen from afar, and across single cells from close by. */
  lines: number;
  scan: number;
  scanNear: number;
  /** Beam width in lines for a dark and a bright line. */
  beam: [number, number];
  /** Phosphor triads across the picture. */
  triads: number;
  /** "slot": capsules in a brick pattern. "grille": unbroken stripes. "mono": one phosphor, no mask. */
  mask: "slot" | "grille" | "mono";
  /** 0..1 how far the mask is from an even sheet of light. */
  maskAmount: number;
  /** Height of a cell in triads; share of a stripe and of a row that glows. */
  row: number;
  fill: [number, number];
  /** 0..1 how much hotter the middle of a cell is than its rim. */
  core: number;
  /** Glow round each cell: strength and reach (triads). */
  skirt: [number, number];
  /** Colour of a one-phosphor tube. */
  phosphor: [number, number, number];
  gain: number;
  /** Light scattered inside the glass. */
  halo: number;
  /** Room light on the glass. */
  glare: number;
  /** How round the glass is (0 flat). */
  bulge: number;
  corner: number;
  /** How softly the picture ends at the edge of the glass. */
  edge: number;
  /** Picture light on the housing; width of the lip between glass and front; room light on the front. */
  spill: number;
  bevel: number;
  room: number;
  /** The soft bar that rolls down a tube filmed by a camera. */
  hum: number;
  cornerDim: number;
  /** 1: the tube sits in the photographed set (housing, desk, room); 0: a plain dark housing. */
  set: number;
  /** Brightness of that photograph, and how much of its reflection in the glass is kept. */
  setGain: number;
  glassTone: number;
  /** The black of a tube that is on (linear light): its raster is faintly lit, lines and all. */
  black: [number, number, number];
  /**
   * 0..1 a short exposure: the camera catches the beam on its way down the glass. `shutterAt` is
   * where the beam is (0..1 down the picture), `shutterFall` how fast the lines above it die.
   */
  shutter: number;
  shutterAt: number;
  shutterFall: number;
};

/**
 * The photographed set of the CRT film (the photograph is not in this repository): where the middle of its glass is, in px of the
 * photograph, and how many of its px make one unit of the tube (half a picture width).
 */
export const SET = { w: 2752, h: 1536, cx: 1384, cy: 709, unit: 470, glass: [484 / 470, 371 / 470] as [number, number], corner: 0.1 };

/** What the line does to the picture before it reaches the tube. */
export type Signal = {
  soft: number;
  chroma: number;
  jitter: number;
  tear: number;
  roll: number;
  /** The same for the second field of the frame (null: where the first is). A picture that is still rolling differs between them. */
  roll2: number | null;
  /** The top lines of the picture pulled sideways (in picture widths): the line oscillator catching up after the bar. */
  hook: number;
  /** 0..1 the noise of an empty channel in place of the picture. */
  static: number;
  snow: number;
  ghost: number;
  wobble: number;
  /** Horizontal hold: the picture leans over and wraps round (in picture widths). */
  slip: number;
  /** 0..1 the degaussing coil at switch-on: the picture swims, its colours go impure. */
  degauss: number;
  /** Switch-on: how far the raster has opened across and down (1, 1 = the whole tube; more = overshoot). */
  open: [number, number];
  /** Brightness of the bare raster, in signal units: a tube that has just come on shows a grey field. */
  raster: number;
  /** Ordered dither: size of one dot in signal px (0 = none), levels per colour, and for a one-colour dither its tint. */
  dither: number;
  ditherLevels: number;
  ditherTint: [number, number, number] | null;
  /** 0..1 a digital fault: slices slide, blocks jump, colours part. It is redrawn every `glitchStep` frames. */
  glitch: number;
  glitchStep: number;
  /** 0..1 the picture is played off a worn video tape; `track` 0..1 is how badly it tracks. */
  tape: number;
  track: number;
  /** A tape is drawn on twos or threes: how many frames one drawing of its faults lasts. */
  tapeStep: number;
  /** Brightness of the vector layer. */
  vec: number;
};

/** Footage under the vectors. */
export type Plate = {
  /** Centre of the footage frame in the picture, and its width in picture widths. */
  x?: number;
  y?: number;
  w?: number;
  /** Width over height of the footage frames (default 16:9; the archive film is 4:3). */
  aspect?: number;
  /** "colour" shows the footage in its own colours; every other treatment takes its brightness only. */
  fx?: "plain" | "dots" | "mosaic" | "heat" | "hard" | "colour";
  /** For "colour": how much of the colour is kept (1 as filmed, 0 grey, more than 1 pushed). */
  sat?: number;
  /** Dot pitch or tile width, signal px. */
  cell?: number;
  tint?: [number, number, number];
  gain?: number;
  gamma?: number;
  blur?: number;
  negative?: boolean;
};

/** The camera's lens and the print. */
export type Lens = {
  distort: number;
  ca: number;
  vignette: number;
  exposure: number;
  /** Bloom: overall amount, radius in px of its middle, and how many octaves it spreads over. */
  bloom: number;
  bloomRadius: number;
  bloomSpread: number;
  grain: number;
  lift: [number, number, number];
  tint: [number, number, number];
  fade: number;
};

/** Every shot's aperture is opened by this much: how strongly the picture falls out of focus away from the plane of focus. */
export const DOF = 1.9;
/**
 * How much a point out of focus is a disc rather than a soft spot (0..1), and how much colour its
 * rim carries (0..1): green behind the plane of focus, magenta in front of it.
 */
export const BOKEH = 0.8;
export const FRINGE = 0.75;

export const GREEN: [number, number, number] = [0.16, 1.0, 0.3];
export const AMBER: [number, number, number] = [1.0, 0.62, 0.12];

/**
 * One tube for the whole film: a fine-pitch colour set. Filmed whole, a triad is under three
 * pixels and the picture is a picture with scan lines in it; from a hand's width the camera
 * resolves every cell.
 */
export const TUBE: Tube = {
  lines: 480,
  scan: 0.8,
  scanNear: 0,
  beam: [0.24, 0.42],
  triads: 560,
  mask: "slot",
  maskAmount: 1,
  row: 1.05,
  fill: [0.7, 0.78],
  core: 0.8,
  skirt: [0.2, 0.13],
  phosphor: GREEN,
  gain: 1,
  halo: 0.05,
  glare: 0.42,
  bulge: 0.16,
  corner: 0.11,
  edge: 0.03,
  spill: 0.6,
  bevel: 0.07,
  room: 0.006,
  hum: 0.1,
  cornerDim: 0.35,
  set: 0,
  setGain: 0.66,
  glassTone: 0.75,
  black: [0.0004, 0.0005, 0.0009],
  shutter: 0,
  shutterAt: 0,
  shutterFall: 8,
};

export const SIGNAL: Signal = { soft: 1.1, chroma: 0.9, jitter: 0.4, tear: 0, roll: 0, roll2: null, hook: 0, static: 0, snow: 0.03, ghost: 0.03, wobble: 0.5, slip: 0, degauss: 0, open: [1, 1], raster: 0, dither: 0, ditherLevels: 2, ditherTint: null, glitch: 0, glitchStep: 2, tape: 0, track: 0, tapeStep: 2, vec: 1 };

export const LENS: Lens = {
  distort: 0.05,
  ca: 0.012,
  vignette: 1,
  exposure: 1,
  bloom: 0.55,
  bloomRadius: 26,
  bloomSpread: 1.6,
  grain: 0.045,
  lift: [0.005, 0.005, 0.01],
  tint: [1, 1, 1],
  fade: 1,
};

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: number[]) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const RAD = Math.PI / 180;

/** A point of the picture as a point on the glass in the camera's world. */
const onGlass = (p: [number, number], bulge: number) => {
  const x = (p[0] - 0.5) * 2 * HALF[0], y = (0.5 - p[1]) * 2 * HALF[1];
  if (bulge <= 0.0001) return [x, y, 0];
  const R = 1 / bulge;
  return [x, y, Math.sqrt(Math.max(0, R * R - x * x - y * y)) - R];
};

export const camera = (cam: Cam, bulge: number) => {
  const fov = cam.fov ?? 16;
  const tan = Math.tan((fov * RAD) / 2);
  const target = onGlass(cam.at, bulge);
  const dist = (cam.span * HALF[0]) / tan;
  const yaw = (cam.yaw ?? 0) * RAD, pitch = (cam.pitch ?? 0) * RAD, roll = (cam.roll ?? 0) * RAD;
  const dir = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const pos = [target[0] + dir[0] * dist, target[1] + dir[1] * dist, target[2] + dir[2] * dist];
  const f = norm(sub(target, pos));
  let r = norm(cross(f, [0, 1, 0]));
  let u = cross(r, f);
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const r2 = [r[0] * c + u[0] * s, r[1] * c + u[1] * s, r[2] * c + u[2] * s];
    u = [u[0] * c - r[0] * s, u[1] * c - r[1] * s, u[2] * c - r[2] * s];
    r = r2;
  }
  const focusAt = onGlass(cam.focus ?? cam.at, bulge);
  const focus = dot(sub(focusAt, pos), f);
  /** screen px per picture unit at the point the camera looks at */
  const pxPerPicture = W / cam.span;
  return { pos, r, u, f, tan, focus, pxPerPicture };
};

/** Weights for the levels of the bloom pyramid: a bell centred on the wanted radius. */
const bloomWeights = (radius: number, spread: number, amount: number) => {
  const centre = Math.log2(Math.max(radius, 1.5) / 1.5);
  const w = Array.from({ length: 7 }, (_, i) => Math.exp(-0.5 * ((i - centre) / spread) ** 2));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => (x / sum) * amount);
};

export type FrameLook = {
  cam: Cam;
  tube?: Partial<Tube>;
  signal?: Partial<Signal>;
  plate?: Plate;
  lens?: Partial<Lens>;
};

/** Turn a shot's settings into the numbers the shaders take. */
/** `scale` is the size of the render relative to 1920 px: lengths given in px (blur disc, bloom) follow it. */
export const uniforms = (look: FrameLook, frame: number, hasPlate: boolean, scale = 1): Omit<FrameInput, "vec" | "plate"> => {
  const t = { ...TUBE, ...look.tube };
  const s = { ...SIGNAL, ...look.signal };
  const l = { ...LENS, ...look.lens };
  const p = look.plate ?? {};
  const cam = camera(look.cam, t.bulge);
  const pw = p.w ?? 1;
  const signal: Uniforms = {
    uTime: frame,
    uLines: t.lines,
    uPlateBox: [p.x ?? 0.5, p.y ?? 0.5, pw, (pw * 4) / 3 / (p.aspect ?? 16 / 9)],
    uPlateFx: hasPlate ? ["plain", "dots", "mosaic", "heat", "hard", "colour"].indexOf(p.fx ?? "plain") : 0,
    uPlateSat: p.sat ?? 1,
    uPlateCell: p.cell ?? 16,
    uPlateTint: p.tint ?? [1, 1, 1],
    uPlateGain: p.gain ?? 1,
    uPlateGamma: p.gamma ?? 1,
    uPlateLod: p.blur ?? 0,
    uPlateNeg: p.negative ? 1 : 0,
    uVecGain: s.vec,
    uSoft: s.soft,
    uChroma: s.chroma,
    uJit: s.jitter,
    uTear: s.tear,
    uRoll: s.roll,
    uRoll2: s.roll2 ?? s.roll,
    uHook: s.hook,
    uStatic: s.static,
    uSnow: s.snow,
    uGhost: s.ghost,
    uWob: s.wobble,
    uSlip: s.slip,
    uDegauss: s.degauss,
    uOpen: s.open,
    uRaster: s.raster,
    uDither: s.dither,
    uDitherLevels: s.ditherLevels,
    uDitherMono: s.ditherTint ? 1 : 0,
    uDitherTint: s.ditherTint ?? [1, 1, 1],
    uGlitch: s.glitch,
    uGlitchSeed: Math.floor(frame / Math.max(1, s.glitchStep)) + 0.5,
    uTape: s.tape,
    uTrack: s.track,
    uTapeSeed: Math.floor(frame / Math.max(1, s.tapeStep)),
  };
  const tube: Uniforms = {
    uCamPos: cam.pos,
    uCamR: cam.r,
    uCamU: cam.u,
    uCamF: cam.f,
    uTan: cam.tan,
    uAspect: H / W,
    uBulge: t.bulge,
    uHalf: HALF,
    uCorner: t.corner,
    uEdge: t.edge,
    uLines: t.lines,
    uScan: t.scan,
    uScanNear: t.scanNear,
    uBeam: t.beam,
    uTriads: t.triads,
    uRow: t.row,
    uFill: t.fill,
    uCore: t.core,
    uSkirt: t.skirt,
    uMask: t.maskAmount,
    uMaskType: t.mask === "grille" ? 2 : 1,
    uMono: t.mask === "mono" ? 1 : 0,
    uPhos: t.phosphor,
    uGain: t.gain,
    uHalo: t.halo,
    uGlare: t.glare,
    uSpill: t.spill,
    uBevel: t.bevel,
    uRoom: t.room,
    uRef: scale,
    uSetOn: t.set,
    uSetMap: [SET.cx / SET.w, SET.cy / SET.h, SET.unit / SET.w, SET.unit / SET.h],
    uGlassHalf: SET.glass,
    uGlassCorner: SET.corner,
    uSetGain: t.setGain,
    uGlassTone: t.glassTone,
    uBlack: t.black,
    uShutter: t.shutter,
    uShutterAt: t.shutterAt,
    uShutterFall: t.shutterFall,
    uHum: t.hum,
    uCornerDim: t.cornerDim,
    uTime: frame,
  };
  const focus: Uniforms = { uFocus: cam.focus, uAperture: (look.cam.aperture ?? 0) * DOF * scale, uDefocus: (look.cam.defocus ?? 0) * scale, uMaxCoc: 150 * scale, uSeed: frame * 1.618, uBokeh: BOKEH, uFringe: FRINGE };
  const final: Uniforms = {
    uK: l.distort,
    uCA: l.ca,
    uVig: l.vignette,
    uExposure: l.exposure,
    uBloomGain: 1,
    uGrain: l.grain,
    uAspect: H / W,
    uLift: l.lift,
    uTint: l.tint,
    uTime: frame,
    uFade: l.fade,
  };
  return { signal, tube, focus, bloom: bloomWeights(l.bloomRadius * scale, l.bloomSpread, l.bloom), final };
};

export { H };

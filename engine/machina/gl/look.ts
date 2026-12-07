import { BOKEH, FRINGE, TUBE, camera, uniforms as tubeUniforms, type Cam as CrtCam, type FrameLook, type Lens as CrtLens } from "../../crt/gl/look";
import { H, HALF, SH, SW, W, type RGB } from "../config";
import { PLACES, screenOf, type Place, type PlaceName } from "../places";
import type { RoomInput, Uniforms } from "./engine";
import { PIC, SCREENS } from "./shaders";

export type { Plate, Signal, Tube } from "../../crt/gl/look";
import type { Video } from "../video/treat";
import { dubInput, type Dub } from "./dub-deck";

/**
 * The camera of the CRT film, and four things more about its lens and its sensor: how much a point
 * out of focus is a disc with a bright rim rather than a flat one (`bokeh`, 0..1), and how much
 * colour that rim carries (`fringe`, 0..1); the disc its sensor does not resolve, taken off every
 * disc so that a band round the plane of focus is sharp (`resolve`, px at 1920), and the least disc
 * of the lens wide open (`residue`, px). Where a shot says nothing they are the CRT film's (BOKEH,
 * FRINGE, and none). (The focus pass runs only for a shot with an aperture or a defocus.)
 */
export type Cam = CrtCam & { bokeh?: number; fringe?: number; resolve?: number; residue?: number };

/**
 * The lens and the print of the CRT film, and the camera's sensor behind them. The CRT film's
 * camera rolls a bright colour off by its brightest channel, so it keeps its hue and only the very
 * brightest goes toward white (a share `knee` of 0.3 of each channel rolls off on its own). A
 * video camera overexposed by a lot does the other thing: each of its channels saturates on its
 * own (`knee` 1), so a red light many times too bright is a red whose green and blue have caught up
 * part of the way, never white. `matrix` is how its three channels see the light of the tube
 * (rows: red, green, blue; see `seenAs`), before the knee. A shot that gives neither is filmed as
 * the CRT film is, by the same arithmetic.
 */
export type Lens = CrtLens & { knee: number; matrix: [RGB, RGB, RGB] };

// The phosphors of the tube and the white they are balanced to, as the tube shader of the CRT
// film has them (PR, PG, PB, WHITE in engine/crt/gl/shaders.ts): the light each gives off, linear.
const PHOSPHOR: RGB[] = [[1.0, 0.13, 0.03], [0.16, 1.0, 0.12], [0.05, 0.08, 1.0]];
const BALANCE: RGB = [0.95, 1.0, 1.12];
const glowOf = (k: number): RGB => [0, 1, 2].map((c) => PHOSPHOR[k][c] * BALANCE[c]) as RGB;
const inverse3 = (m: number[]) => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
};
/**
 * The matrix of a camera that sees the tube's red phosphor as `red` and its blue phosphor as
 * `blue`, each in shares of that phosphor's own brightest channel as the tube gives it off
 * ([1, 0.035, 0.035]: a red whose green and blue are small and equal), and its green phosphor as
 * the tube gives it off.
 */
export const seenAs = (red: RGB, blue: RGB): [RGB, RGB, RGB] => {
  const r = glowOf(0), g = glowOf(1), b = glowOf(2);
  // columns: what each phosphor gives off, and what the camera is to see of it
  const given = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
  const seen = [r[0] * red[0], g[0], b[2] * blue[0], r[0] * red[1], g[1], b[2] * blue[1], r[0] * red[2], g[2], b[2] * blue[2]];
  const inv = inverse3(given);
  const m = [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => seen[row * 3] * inv[col] + seen[row * 3 + 1] * inv[3 + col] + seen[row * 3 + 2] * inv[6 + col]));
  return [m.slice(0, 3) as RGB, m.slice(3, 6) as RGB, m.slice(6, 9) as RGB];
};

/**
 * The numbers of the camera's sensor for the last pass. `uSensor` 0 is the CRT film's camera, by
 * the very instructions it always ran; above 0 the matrix and the knee are used. In a transition
 * the lens of one shot goes over to the other's (Machina.tsx mixes the numbers), and the knee and
 * matrix of the CRT film's camera are 0.3 and none, so the change is a smooth one.
 */
const sensorUniforms = (lens: Partial<Lens> | undefined): Uniforms => {
  const m = lens?.matrix ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return { uSensor: lens?.knee !== undefined || lens?.matrix !== undefined ? 1 : 0, uKnee: lens?.knee ?? 0.3, uSeeR: m[0], uSeeG: m[1], uSeeB: m[2] };
};
/** The bokeh, fringe, resolve and residue of the focus pass: the shot's, or the CRT film's. */
const discUniforms = (cam: Cam, scale: number): Uniforms => ({ uBokeh: cam.bokeh ?? BOKEH, uFringe: cam.fringe ?? FRINGE, uResolve: (cam.resolve ?? 0) * scale, uResidue: (cam.residue ?? 0) * scale });

/** The foil of the artwork as a liquid, shown on the tube in place of footage. */
export type Foil = {
  /** Size of its currents, how far they carry the colours, oil-film bands (0..1), saturation. */
  flow: [number, number, number, number];
  /** How long it has been flowing; null: it runs with the film, `speed` a frame. */
  t: number | null;
  speed: number;
};
export const FOIL: Foil = { flow: [2.2, 0.34, 0.3, 1.5], t: null, speed: 0.012 };

/** A part of the picture: its left and top edge, its width and its height, each 0..1 of the picture. */
export type Part = [number, number, number, number];

/**
 * The tube shown in a place: a photograph of something with screens in it (see places.ts). The
 * tube is not filmed by the camera then: it is drawn square on and laid into every screen of the
 * photograph, and the camera moves over the photograph.
 */
export type Room = {
  place: PlaceName;
  /** The point of the photograph the camera looks at (0..1 across, 0..1 down), and how much of its width fits across the frame. */
  at: [number, number];
  span: number;
  /** The camera rolled, degrees. */
  roll?: number;
  /** What each screen shows: a part of the picture (all of it where nothing is said), in the order the place lists its screens. */
  parts?: (Part | null | undefined)[];
  /** How brightly each screen is lit (1 where nothing is said; 0: off, the photograph as it is). */
  lit?: number[];
  /** Brightness of the photograph. */
  gain?: number;
  /** How much of the look the glass has in the photograph stays under a lit picture. */
  glass?: number;
  /** The screens' light on what is round them. */
  spill?: number;
};

/**
 * A frame's look: everything a shot of the CRT film can ask for, and four things more.
 * `foil` puts the flowing foil under the vectors (the shot's `plate` then says how it is shown:
 * in its own colours unless told otherwise, and over the whole picture). `video` plays the shot's
 * frame of footage (the shot's `footage`) through an instrument, and what the instrument makes
 * lies under the vectors as the foil would. `tile` repeats the picture across and down the tube.
 * `room` shows the tube in the screens of a place; the look's own camera is then not used, and
 * nothing of its depth of field but `defocus`. The camera and the lens can say more than the CRT
 * film's (`Cam`, `Lens` above).
 */
export type Look = FrameLook & { cam: Cam; lens?: Partial<Lens>; foil?: Partial<Foil> | null; video?: Video | null; tile?: [number, number]; room?: Room | null; dub?: Dub | null };

/** The camera that looks at the whole tube square on, for the buffer the screens of a place are filled from. */
const FRONT: Cam = { at: [0.5, 0.5], span: 1 };

/**
 * The part of the picture screen `i` of a place really shows. No glass in a photograph has
 * exactly the proportions of the part it is given, and a picture stretched to fit is the wrong
 * shape: a circle on it is an oval. So the part is trimmed, evenly at both sides or at top and
 * bottom, to the proportions of the glass, and what it shows is the right shape.
 */
export const shownPart = (room: Room, i: number): Part => {
  const place: Place = PLACES[room.place];
  const part = room.parts?.[i] ?? [0, 0, 1, 1];
  const sc = screenOf(room.place, i);
  const glass = (sc[2] * place.w) / (sc[3] * place.h), picture = (part[2] * SW) / (part[3] * SH);
  if (glass > picture) {
    const h = (part[3] * picture) / glass;
    return [part[0], part[1] + (part[3] - h) / 2, part[2], h];
  }
  const w = (part[2] * glass) / picture;
  return [part[0] + (part[2] - w) / 2, part[1], w, part[3]];
};

/** The numbers of the pass that lays the tube into the screens of a place. `scale`: the size of the render relative to 1920 px. */
export const roomUniforms = (room: Room, scale = 1): RoomInput => {
  const place: Place = PLACES[room.place];
  const n = Math.min(SCREENS, place.screens.length);
  const screens: number[] = [], parts: number[] = [], lit: number[] = [];
  for (let i = 0; i < SCREENS; i++) {
    const on = i < n;
    screens.push(...(on ? screenOf(room.place, i) : [0, 0, 0, 0]));
    parts.push(...(on ? shownPart(room, i) : [0, 0, 1, 1]));
    lit.push(on ? (room.lit?.[i] ?? 1) : 0, 0, 0, 0);
  }
  return {
    photo: room.place,
    uniforms: {
      uAt: room.at,
      uSpan: room.span,
      uTurn: ((room.roll ?? 0) * Math.PI) / 180,
      uFrameAspect: H / W,
      uFrameW: W * scale,
      uCount: n,
      uScreen: screens,
      uCrop: parts,
      uLit: lit,
      uRound: place.corner,
      uPhotoGain: room.gain ?? 0.8,
      uGlass: room.glass ?? place.glass,
      uThrow: room.spill ?? 0.5,
      uSwell: place.swell,
      uRim: 0.16,
    },
  };
};

/** Where a point of the photograph of a place (0..1 across and down) lands in the frame (0..1 across and down). */
export const inRoom = (room: Room, p: [number, number]): [number, number] => {
  const place: Place = PLACES[room.place];
  const a = ((room.roll ?? 0) * Math.PI) / 180;
  // the shader goes from the frame to the photograph; this is the same step taken backward
  const dx = ((p[0] - room.at[0]) * 2) / room.span, dy = ((p[1] - room.at[1]) * 2 * (place.h / place.w)) / room.span;
  const x = dx * Math.cos(a) + dy * Math.sin(a), y = -dx * Math.sin(a) + dy * Math.cos(a);
  return [0.5 + x / 2, 0.5 + y / (2 * (H / W))];
};

/** Turn a shot's settings into the numbers the shaders take. `hasPlate`: a frame of footage lies under the vectors. */
export const uniformsFor = (look: Look, frame: number, hasPlate: boolean, scale = 1) => {
  const foil = look.foil ? { ...FOIL, ...look.foil } : null;
  // foil is footage as far as the signal is concerned: a 4:3 picture over the whole tube, in its own colours
  let shown: FrameLook = foil ? { ...look, plate: { x: 0.5, y: 0.5, w: 1, aspect: 4 / 3, fx: "colour", gain: 0.95, sat: 1.1, ...look.plate } } : look;
  // what an instrument makes of footage is a picture the size of the tube too, and its colours are its own
  if (look.video && !foil) shown = { ...look, plate: { x: 0.5, y: 0.5, w: 1, aspect: 4 / 3, fx: "colour", gain: 1, sat: 1, ...look.plate } };
  const fluid: Uniforms | null = foil ? { uFlow: foil.flow, uFlowT: foil.t ?? frame * foil.speed } : null;
  // a tape on the picture: the stage makes what the signal's drawn tape faults stood for, so those are off. A tape at
  // the source (played into the instrument) is not on the picture: the picture the instrument makes keeps whatever
  // drawn tape the shot's signal gives it. A shot with no instrument has only its picture to tape, wherever its look
  // puts the tape (the engine decides the same way: engine/machina/gl/engine.ts)
  const dub = dubInput(look.dub, frame);
  const onPicture = Boolean(dub) && !(dub!.at === "source" && look.video && !foil && hasPlate);
  const dubbed: Uniforms = onPicture ? { uTape: 0, uTrack: 0 } : {};
  if (!look.room) {
    const base = tubeUniforms(shown, frame, hasPlate || Boolean(foil), scale);
    return { ...base, signal: { ...base.signal, uTile: look.tile ?? [1, 1], ...dubbed }, focus: { ...base.focus, ...discUniforms(look.cam, scale) }, final: { ...base.final, ...sensorUniforms(look.lens) }, fluid, room: null as RoomInput | null, dub };
  }
  // In a place the tube is drawn square on, flat and whole, into a 4:3 buffer of its own: the glass,
  // its corners and what the room does to it are the photograph's. Only a blur of the whole frame
  // is left of the camera's focus.
  //
  // That buffer is then shown smaller than it is, and a pattern drawn first and made smaller
  // afterward shimmers where it comes out a pixel or two wide. So the tube is told how large it
  // will be seen: `seen` is frame pixels to one pixel of the buffer on the screen where that is
  // most. The mask is left out unless the buffer is shown nearly as large as it is, and the scan
  // lines are let go as they come down to two pixels each.
  const place: Place = PLACES[look.room.place];
  let seen = 0;
  place.screens.forEach((_, i) => {
    if ((look.room!.lit?.[i] ?? 1) <= 0) return;
    const part = shownPart(look.room!, i);
    seen = Math.max(seen, ((2 * screenOf(look.room!.place, i)[2] * W) / look.room!.span) / (part[2] * SW * PIC));
  });
  const ease = (a: number, b: number, v: number) => {
    const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return x * x * (3 - 2 * x);
  };
  const tb = { ...TUBE, ...look.tube };
  const line = ((SH * PIC) / tb.lines) * seen;
  shown = {
    ...shown,
    cam: { ...FRONT, defocus: look.cam.defocus },
    tube: { ...look.tube, bulge: 0, corner: 0.002, edge: 0.0015, glare: 0, cornerDim: 0.12, set: 0, maskAmount: tb.maskAmount * ease(0.55, 0.95, seen), scan: tb.scan * ease(1.7, 2.6, line) },
  };
  const base = tubeUniforms(shown, frame, hasPlate || Boolean(foil), scale);
  return {
    ...base,
    signal: { ...base.signal, uTile: look.tile ?? [1, 1], ...dubbed },
    tube: { ...base.tube, uAspect: SH / SW, uRef: (scale * SW * PIC) / W },
    focus: { ...base.focus, uAperture: 0, uDefocus: (look.cam.defocus ?? 0) * scale, ...discUniforms(look.cam, scale) },
    final: { ...base.final, ...sensorUniforms(look.lens) },
    fluid,
    room: roomUniforms(look.room, scale),
    dub,
  };
};

/** What the lens does between two shots, or to one. Positions are in the frame: 0..1 across, 0..1 down. */
export type Warp = {
  kind: "none" | "through" | "whip" | "drag" | "glitch" | "roll" | "scan" | "power" | "static" | "tape";
  /** 0..1 through the transition, and the part of it that lies before the cut. */
  p: number;
  cut: number;
  /** through: the point of the frame everything is pulled through. power: the height of the line the picture is squeezed into (its second number). */
  at: [number, number];
  /** whip, drag, roll: which way it travels: [1,0] right, [-1,0] left, [0,1] down, [0,-1] up. */
  dir: [number, number];
  amount: number;
  /** How much of the transition one exposure covers: what moves is smeared over this. */
  shutter: number;
  /** glitch, static, tape: where the frame stands between the two shots, 0 all the old one, 1 all the new (when it is not said, `p`). */
  flip?: number;
  /** A ring of bent light running out from a point of the frame: radius and width in frame widths. */
  ring?: Ring | null;
};
export type Ring = { at: [number, number]; radius: number; width: number; strength: number };

const KINDS = ["none", "through", "whip", "drag", "glitch", "roll", "scan", "power", "static", "tape"];

export const warpUniforms = (w: Warp, frame: number): Uniforms => ({
  uKind: KINDS.indexOf(w.kind),
  uP: w.p,
  uCut: w.cut,
  // the passes count the frame's height upward
  uC: [w.at[0], 1 - w.at[1]],
  uDir: [w.dir[0], -w.dir[1]],
  uAmt: w.amount,
  uShutter: w.shutter,
  uFlip: w.flip ?? w.p,
  uAspect: H / W,
  uSeed: (frame * 0.618) % 97,
  uRingAt: w.ring ? [w.ring.at[0], 1 - w.ring.at[1]] : [0.5, 0.5],
  uRing: w.ring ? [w.ring.radius, w.ring.width, w.ring.strength] : [0, 1, 0],
});

/** Where a point of the picture (0..1 across and down) lands in the frame (0..1 across and down) for a camera. */
export const toFrame = (cam: Cam, p: [number, number], bulge = 0.16): [number, number] => {
  const c = camera(cam, bulge);
  const x = (p[0] - 0.5) * 2 * HALF[0], y = (0.5 - p[1]) * 2 * HALF[1];
  const R = bulge > 0.0001 ? 1 / bulge : 0;
  const z = R ? Math.sqrt(Math.max(0, R * R - x * x - y * y)) - R : 0;
  const v = [x - c.pos[0], y - c.pos[1], z - c.pos[2]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const d = dot(v, c.f);
  return [0.5 + (dot(v, c.r) / d / c.tan) * 0.5, 0.5 - (dot(v, c.u) / d / (c.tan * (H / W))) * 0.5];
};

export { W, H };

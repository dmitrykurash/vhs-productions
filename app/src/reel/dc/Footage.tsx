// The footage treatments of the reel and its director's cut (a short film these filters were made
// for), in one component: Footage. The editor draws every footage treatment with it. It differs
// from the film's own file so that it draws in a frame of any shape and on a visitor's video
// (at 16:9, on the reel's clips, every number is the film's):
//   - the import paths (the config shim and the Lens beside it);
//   - the plate (PW x PH) is read when drawing, not at load, since the frame's shape can change;
//   - `source`: the footage's own width over height (the reel's clips are 16:9), and the shot
//     UPLOAD, the visitor's video: its moments are not kept inside a shot, and its picture is drawn
//     by the editor's OffthreadVideo (../source.tsx) from the marker UPLOAD_SRC;
//   - Crt: a monitor that fills the frame gets a glass map made for the frame's shape (a set with a
//     shape of its own keeps the film's map), and the set is fitted inside the frame both ways;
//   - Rough: the scratch sheet covers a frame of any shape (the same size as before on a landscape one).
import React, { useEffect, useId, useState } from "react";
import { continueRender, delayRender, Freeze, Img, OffthreadVideo, staticFile, useCurrentFrame } from "remotion";
import { hash, shash } from "../../../../engine/lib/rand";
import { BLEED, BLEED_Y, FPS, K, PLATE_H, PLATE_W } from "../config-shim";
import { lensMap } from "../lens";
import { UPLOAD, UPLOAD_SRC } from "../source";

export type ClipName = "look" | "road" | "metal" | "ring" | "skull";

/**
 * Every shot in the five generated clips: [clip, first second, last second]. The clips were made
 * with cuts in them, so one ten-second clip holds four different set-ups.
 * RULE: a shot is used by one scene only, and inside that scene time only runs forward, so nothing
 * the viewer has seen ever comes back.
 */
export const SHOTS = {
  // look.mp4: the rider and the fire
  look: ["look", 0, 4.375], //      he looks back over his shoulder, then turns away      -> Look
  chin: ["look", 4.375, 6.125], //  the skull from under the chin                          -> Flare
  far: ["look", 6.125, 8.875], //   two tiny figures on a line of fire                     -> Back
  boot: ["look", 8.875, 10.04], //  a boot comes down on the peg                           -> Montage
  // road.mp4: the ride
  profile: ["road", 0, 2.208], //   black silhouette tracking past the burning field       -> Road
  front: ["road", 2.208, 4.625], // the front wheel a hand above the road                  -> Road
  chase: ["road", 4.625, 7.167], // from behind, leaning into the bend                     -> Ride
  headon: ["road", 7.167, 10.04], // the headlight comes at the lens and whites it out     -> Flare
  // metal.mp4: the machine, close
  engine: ["metal", 0, 2.708], //   fins and the wrapped header                            -> Metal
  chain: ["metal", 2.708, 5.042], // the chain running at the rear wheel                   -> Metal
  throttle: ["metal", 5.042, 7.042], // a gloved hand on the grip                          -> Montage
  lamp: ["metal", 7.042, 10.04], // the headlight snaps on                                 -> Montage
  // ring.mp4: the ring of fire (its second shot, 2.2-4.96 s, is not used)
  above: ["ring", 0, 2.208], //     straight down on the ring                              -> Above
  dig: ["ring", 4.958, 7.5], //     the rear tyre digs in                                  -> Dig
  burst: ["ring", 7.5, 10.04], //   out through the wall of flame                          -> Burn
  // skull.mp4: the face
  face: ["skull", 0, 2.333], //     the helmet in profile, turning                         -> Body
  socket: ["skull", 2.333, 5.292], // into the eye socket until it is black                -> Above
  visor: ["skull", 5.292, 7.583], // the visor snaps shut                                  -> Montage
  wait: ["skull", 7.583, 10.04], // head bowed over the machine                            -> Live
} as const satisfies Record<string, readonly [ClipName, number, number]>;
export type ShotName = keyof typeof SHOTS;

/** A shot, or the visitor's video (UPLOAD: it has no first or last second, and plays from its start). */
export type FootageShot = ShotName | typeof UPLOAD;

/** Width over height of the reel's clips. */
const AR = 1920 / 1080;

export type Mode = "plain" | "dots" | "hard" | "grit" | "heat" | "vhs" | "crt";

export type Look = {
  /** 1 = the picture just covers the plate. */
  zoom?: number;
  /** The point of the picture (0..1 across, 0..1 down) that sits at the centre of the frame. */
  fx?: number;
  fy?: number;
  /** Turn about the frame centre, degrees. */
  rot?: number;
  /** Blur in design px: a soft or pulled focus. */
  blur?: number;
  bright?: number;
  contrast?: number;
  /** 0..1 how much the picture weaves in the gate from drawing to drawing. */
  weave?: number;
  /** 0..1 how much its exposure wavers. */
  flicker?: number;
  /**
   * plain: the photograph. dots: screened into the brand's dot grid. hard: pure black and white.
   * grit: black and white with the grain eating the edges. heat: the thermal read-out of the posters.
   * vhs: a worn tape copy of the shot. crt: the shot on the tube of an old monitor.
   */
  mode?: Mode;
  /** For mode "crt": how strongly the glass bulges (1 is a small old tube). */
  bulge?: number;
  /** For mode "crt": how the monitor is turned away from the camera, degrees about the horizontal and the vertical axis. */
  tilt?: [number, number];
  /** For mode "crt": 0..1 scan lines and phosphor stripes. 0 leaves only the glass: bulge, tilt, colour fringes, glow. */
  phosphor?: number;
  /** For mode "crt": size of the screen in the frame. 1 fills it; below 1 the edge of the tube shows. */
  screen?: number;
  /** For mode "crt": how far red and blue part at the corners of the glass, design px. */
  fringe?: number;
  /**
   * Show the picture, in whatever mode it has, on the tube of an old television: a worn tape then
   * plays on a real set. The "crt" settings above apply to the set.
   */
  tube?: boolean;
  /** For a tube: frames since the set was switched on. Leave out for a set that is already on. */
  power?: number;
  /** For a tube: width of the screen over its height (4 / 3 for an old set). Leave out to use the shape of the frame. */
  aspect?: number;
  /** For a tube: 0..1 how softly the picture dies away toward the edge of the glass, and how much of its light spills into the dark round it. */
  soft?: number;
  /** For mode "vhs": 0..1 how badly the tape tracks on this drawing. 0 is a steady copy, 1 a torn one. */
  glitch?: number;
  /** For mode "vhs": 0..1 how far the picture has slipped upward out of vertical hold. */
  roll?: number;
  /** 0..1+ coarse grain, scratches and dirt printed into the picture. */
  rough?: number;
  /** Dot pitch in design px, for mode "dots". */
  dot?: number;
  /** Photographic negative. */
  negative?: boolean;
  opacity?: number;
  /**
   * The picture is recorded twice, this many seconds before and after its moment, the earlier
   * record in orange and the later in blue. Whatever holds still stays grey and whatever moves
   * comes apart into the two colours: the aberration of the lens, in time instead of in space.
   */
  split?: number;
  /** How many earlier moments are left burning in the picture, as on a long exposure: sparks become streaks. */
  echo?: number;
  /** Seconds between those moments. */
  echoGap?: number;
};

/**
 * How much larger a picture is drawn `t` frames after a cut: enlarged by `amount` on the first
 * drawing and home within three more, so the cut lands instead of just changing.
 */
export const landing = (t: number, amount = 0.12, over = 8) => 1 + amount * Math.pow(Math.max(0, 1 - Math.max(0, t) / over), 3);

/** The plate in drawing px, as it is now (the frame's shape can change: never kept from load). */
const plate = () => ({ PW: PLATE_W * K, PH: PLATE_H * K });

/** Size and position of a picture of width over height `ar` that covers the plate, zoomed about a focus point and never showing an edge. */
const fit = (zoom: number, fx: number, fy: number, ar = AR) => {
  const { PW, PH } = plate();
  const base = Math.max(PW, PH * ar);
  const w = base * zoom, h = (base / ar) * zoom;
  const left = Math.min(0, Math.max(PW - w, PW / 2 - fx * w));
  const top = Math.min(0, Math.max(PH - h, PH / 2 - fy * h));
  return { w, h, left, top };
};

const toneOf = (look: Look, k: number, seed: number) => {
  const { blur = 0, bright = 1, contrast = 1, flicker = 0.5 } = look;
  const exposure = bright * (1 + shash(k, 11, seed) * 0.05 * flicker - (hash(k, 13, seed) < 0.05 ? 0.1 * flicker : 0));
  return `grayscale(1) brightness(${exposure.toFixed(3)}) contrast(${contrast.toFixed(3)})${blur > 0.1 ? ` blur(${(blur * K).toFixed(2)}px)` : ""}`;
};

/** The picture as dots on the brand's grid: bright areas make large dots, dark areas none. */
const Screened: React.FC<{ cell: number; children: React.ReactNode }> = ({ cell, children }) => {
  const c = cell * K;
  return (
    <div style={{ position: "absolute", inset: 0, filter: "contrast(46)", backgroundColor: "#000", overflow: "hidden" }}>
      {children}
      <div style={{ position: "absolute", inset: 0, opacity: 0.5, backgroundImage: "radial-gradient(circle at 50% 50%, #fff 0%, #9a9a9a 34%, #000 74%)", backgroundSize: `${c}px ${c}px` }} />
    </div>
  );
};

/** Black and white with nothing between, the film grain deciding where the edge falls. */
const Gritty: React.FC<{ k: number; seed: number; children: React.ReactNode }> = ({ k, seed, children }) => (
  <div style={{ position: "absolute", inset: 0, filter: "contrast(26)", backgroundColor: "#000", overflow: "hidden" }}>
    {children}
    <div
      style={{
        position: "absolute",
        inset: 0,
        opacity: 0.85,
        mixBlendMode: "overlay",
        backgroundImage: `url(${staticFile(`reel/tex/grain-${1 + Math.floor(hash(k, seed, 5) * 4)}.png`)})`,
        backgroundSize: `${420 * K}px ${420 * K}px`,
        backgroundPosition: `${Math.floor(hash(k, seed, 7) * 800)}px ${Math.floor(hash(k, seed, 9) * 800)}px`,
      }}
    />
  </div>
);

// The heat palette of the posters, cold to hot.
const HEAT: [number, [number, number, number]][] = [
  [0.0, [5, 5, 5]],
  [0.1, [8, 14, 86]],
  [0.3, [24, 56, 255]],
  [0.48, [34, 198, 242]],
  [0.6, [244, 251, 255]],
  [0.7, [255, 227, 77]],
  [0.84, [255, 138, 26]],
  [1.0, [242, 40, 27]],
];
const HEAT_LEVELS = 14;
const heatTable = (channel: number) =>
  Array.from({ length: HEAT_LEVELS }, (_, i) => {
    const v = i / (HEAT_LEVELS - 1);
    let s = 0;
    while (s < HEAT.length - 2 && v > HEAT[s + 1][0]) s++;
    const [a, ca] = HEAT[s], [b, cb] = HEAT[s + 1];
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return ((ca[channel] + (cb[channel] - ca[channel]) * t) / 255).toFixed(3);
  }).join(" ");
const HEAT_TABLES = [heatTable(0), heatTable(1), heatTable(2)];
const CELL_W = 24, CELL_H = 12;

/**
 * The thermal read-out: the picture is cut into small cells in columns, each cell takes one
 * reading, and the readings are painted in the stepped heat colours of the posters.
 */
const Heated: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const id = `ht${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { PW, PH } = plate();
  const cw = CELL_W * K, ch = CELL_H * K;
  return (
    <div style={{ position: "absolute", inset: 0, backgroundColor: "#050505", overflow: "hidden" }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          <filter id={id} filterUnits="userSpaceOnUse" x="0" y="0" width={PW} height={PH} colorInterpolationFilters="sRGB">
            <feFlood x={cw / 2 - 1} y={ch / 2 - 1} width="2" height="2" floodColor="#000" result="dot" />
            <feComposite in="dot" in2="dot" operator="over" x="0" y="0" width={cw} height={ch} result="cell" />
            <feTile in="cell" result="grid" />
            <feComposite in="SourceGraphic" in2="grid" operator="in" result="samples" />
            <feMorphology in="samples" operator="dilate" radius={`${cw / 2} ${ch / 2}`} result="mosaic" />
            <feComponentTransfer in="mosaic">
              <feFuncR type="discrete" tableValues={HEAT_TABLES[0]} />
              <feFuncG type="discrete" tableValues={HEAT_TABLES[1]} />
              <feFuncB type="discrete" tableValues={HEAT_TABLES[2]} />
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>
      <div style={{ position: "absolute", inset: 0, filter: `url(#${id})` }}>{children}</div>
      {/* the gaps between the columns */}
      <div style={{ position: "absolute", inset: 0, backgroundImage: `linear-gradient(90deg, rgba(5,5,5,0) 0, rgba(5,5,5,0) ${cw - 2 * K}px, #050505 ${cw - 2 * K}px, #050505 ${cw}px)`, backgroundSize: `${cw}px 100%` }} />
    </div>
  );
};


const OPAQUE = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1";
const grey = (v: number) => {
  const c = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${c},${c},${c})`;
};

/**
 * A worn VHS copy of the picture, built from the faults a tape really has.
 * The whole picture, always:
 * - brightness is soft across the lines and rings at hard edges; highlights smear to the right;
 * - colour is far coarser than brightness and lands late, so edges carry a red fringe on one side
 *   and a blue one on the other, and slow blotches of false colour drift over the grey;
 * - no vertical is straight: every scan line sits a little left or right of the one above
 *   (time-base jitter), odd and even lines part like the two fields of a frame, the picture sways
 *   in slow bends, and its top lines lean over like a flag;
 * - the bottom lines, recorded while the heads switch, are sheared and noisy;
 * - snow in the blacks, which are lifted and cold; scan lines; a bounce in the gate; a level that pumps.
 * And where the heads lose the track: a band of lines tears sideways and fills with noise, climbing
 * through the picture from drawing to drawing, with white drop-outs around it.
 * `glitch` sets how bad the tracking is; `roll` slips the picture out of vertical hold.
 */
const Vhs: React.FC<{ k: number; seed: number; glitch: number; roll: number; children: () => React.ReactNode }> = ({ k, seed, glitch, roll, children }) => {
  const id = `vh${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { PW, PH } = plate();
  const g = Math.max(0, Math.min(1, glitch));
  const line = 2 * K;
  // the furthest any line can be pulled, px; everything below is a share of it
  const scale = K * (70 + 120 * g);
  const fine = ((1.3 + 3 * g) * K) / (0.25 * scale);
  const sway = ((6 + 10 * g) * K) / (0.25 * scale);
  const comb = Math.max(1, Math.round((255 * (0.5 + 1.8 * g) * K) / scale));
  const band = g > 0.1;
  const bandH = PH * (0.022 + 0.12 * g);
  const bandY = PH * (((hash(seed, 31) + k * 0.085) % 1.15) - 0.1);
  const creaseY = PH * ((hash(seed, 37) + k * 0.11) % 1);
  const flagH = BLEED_Y * K + PH * 0.085;
  const headH = PH * 0.03, headY = PH - BLEED_Y * K - headH;
  const lean = hash(seed, 43) < 0.5 ? "#ff8080" : "#008080";
  const chroma = K * (4.5 + 4 * g);
  const falseColour = 0.075 + 0.08 * g;
  const pump = 1 + shash(k, seed, 51) * (0.03 + 0.07 * g);
  const seedOf = (salt: number) => 1 + Math.floor(hash(k, seed, salt) * 900);
  const bounce = shash(k, seed, 41) * (0.8 + 2.6 * g) * K;
  const nudge = shash(k, seed, 53) * (0.6 + 5 * g) * K;
  const slip = Math.max(0, Math.min(1, roll));
  const barH = PH * 0.05;
  const grain = (salt: number) => staticFile(`reel/tex/grain-${1 + Math.floor(hash(k, seed, salt) * 4)}.png`);
  return (
    <div style={{ position: "absolute", inset: 0, backgroundColor: "#000", overflow: "hidden" }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          <filter id={id} filterUnits="userSpaceOnUse" x="0" y="0" width={PW} height={PH} colorInterpolationFilters="sRGB">
            {/* brightness: soft across the lines, with the ringing of the sharpness circuit */}
            <feGaussianBlur in="SourceGraphic" stdDeviation={`${2.8 * K} ${0.5 * K}`} result="soft" />
            <feGaussianBlur in="SourceGraphic" stdDeviation={`${9 * K} ${0.8 * K}`} result="wide" />
            <feComposite in="soft" in2="wide" operator="arithmetic" k1="0" k2="1.75" k3="-0.75" k4="0" result="luma" />
            {/* colour: coarse, and late in opposite directions for red and blue */}
            <feOffset in="wide" dx={-chroma} dy="0" result="cr" />
            <feOffset in="wide" dx={chroma} dy={K} result="cb" />
            <feColorMatrix in="luma" type="matrix" values="0.58 0 0 0 0  0 1 0 0 0  0 0 0.58 0 0  0 0 0 1 0" result="l1" />
            <feColorMatrix in="cr" type="matrix" values="0.42 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="c1" />
            <feColorMatrix in="cb" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0.42 0 0  0 0 0 1 0" result="c2" />
            <feComposite in="l1" in2="c1" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="p1" />
            <feComposite in="p1" in2="c2" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="p2" />
            {/* highlights smear to the right */}
            <feColorMatrix in="wide" type="matrix" values="2.4 0 0 0 -1.3  0 2.4 0 0 -1.3  0 0 2.4 0 -1.3  0 0 0 1 0" result="hot" />
            <feGaussianBlur in="hot" stdDeviation={`${20 * K} 0`} result="hot2" />
            <feOffset in="hot2" dx={14 * K} dy="0" result="smear" />
            <feComposite in="p2" in2="smear" operator="arithmetic" k1="0" k2="1" k3="0.26" k4="0" result="p3" />
            {/* false colour: slow blotches, wide along the lines */}
            <feTurbulence type="fractalNoise" baseFrequency={`${(0.0036 / K).toFixed(5)} ${(0.024 / K).toFixed(5)}`} numOctaves="2" seed={seedOf(4)} result="f1" />
            <feColorMatrix in="f1" type="matrix" values={OPAQUE} result="f2" />
            <feColorMatrix in="f2" type="saturate" values="3" result="f3" />
            <feComposite in="p3" in2="f3" operator="arithmetic" k1="0" k2="1" k3={falseColour} k4={-0.5 * falseColour} result="pic" />

            {/* how far each line is pulled sideways. First, one value per scan line */}
            <feTurbulence type="fractalNoise" baseFrequency={`0.00002 ${(0.5 / K).toFixed(4)}`} numOctaves="1" seed={seedOf(1)} result="t1" />
            <feColorMatrix in="t1" type="matrix" values={OPAQUE} result="t1o" />
            {/* where that jitter is strong: faint everywhere, full in the tracking band, on the crease and in the head-switching lines */}
            <feFlood floodColor={grey(fine)} result="m0" />
            <feFlood x="0" y={bandY} width={PW} height={band ? bandH : 0} floodColor="#fff" floodOpacity={band ? 1 : 0} result="m1" />
            <feFlood x="0" y={creaseY} width={PW} height={line * 1.5} floodColor="#fff" floodOpacity={g > 0.05 ? 1 : 0} result="m2" />
            <feFlood x="0" y={headY} width={PW} height={PH - headY} floodColor="#fff" result="m3" />
            <feMerge result="mraw">
              <feMergeNode in="m0" />
              <feMergeNode in="m1" />
              <feMergeNode in="m2" />
              <feMergeNode in="m3" />
            </feMerge>
            <feGaussianBlur in="mraw" stdDeviation={`0 ${1.2 * K}`} result="gain" />
            <feComposite in="t1o" in2="gain" operator="arithmetic" k1="1" k2="0" k3="-0.5" k4="0.5" result="d0" />
            {/* then the slow bends of the whole picture */}
            <feTurbulence type="fractalNoise" baseFrequency={`0.00002 ${(0.011 / K).toFixed(5)}`} numOctaves="2" seed={seedOf(2)} result="t2" />
            <feColorMatrix in="t2" type="matrix" values={OPAQUE} result="t2o" />
            <feComposite in="d0" in2="t2o" operator="arithmetic" k1="0" k2="1" k3={sway} k4={-0.5 * sway} result="d1" />
            {/* the two fields of a frame do not sit on each other: alternate lines part */}
            <feFlood x="0" y="0" width={PW} height={line} floodColor={`rgb(${128 + comb},128,128)`} result="e1" />
            <feFlood x="0" y={line} width={PW} height={line} floodColor={`rgb(${128 - comb},128,128)`} result="e2" />
            <feMerge x="0" y="0" width={PW} height={line * 2} result="pair">
              <feMergeNode in="e1" />
              <feMergeNode in="e2" />
            </feMerge>
            <feTile in="pair" result="fields" />
            <feComposite in="d1" in2="fields" operator="arithmetic" k1="0" k2="1" k3="1" k4={-128 / 255} result="d2" />
            {/* the top lines lean over like a flag, and the lines of the tracking band lean together */}
            <feFlood x="0" y="0" width={PW} height={flagH} floodColor={lean} floodOpacity={0.3 + 0.3 * g} result="s0" />
            <feFlood x="0" y={bandY + bandH * 0.1} width={PW} height={band ? bandH * 0.8 : 0} floodColor="#ff8080" floodOpacity={band ? 0.34 * g : 0} result="s1" />
            <feMerge result="s01">
              <feMergeNode in="s0" />
              <feMergeNode in="s1" />
            </feMerge>
            <feGaussianBlur in="s01" stdDeviation={`0 ${(PH * 0.016).toFixed(1)}`} result="leans" />
            {/* and the bottom lines are sheared hard, with a clean edge */}
            <feFlood x="0" y={headY} width={PW} height={PH - headY} floodColor={lean === "#ff8080" ? "#008080" : "#ff8080"} floodOpacity="0.85" result="s2" />
            <feMerge result="d3">
              <feMergeNode in="d2" />
              <feMergeNode in="leans" />
              <feMergeNode in="s2" />
            </feMerge>
            <feColorMatrix in="d3" type="matrix" values="1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 1" result="disp" />
            <feDisplacementMap in="pic" in2="disp" scale={scale} xChannelSelector="R" yChannelSelector="G" result="torn" />

            {/* drop-outs: short bright streaks, rare in the picture and dense where the track is lost */}
            <feTurbulence type="fractalNoise" baseFrequency={`${(0.009 / K).toFixed(5)} ${(0.6 / K).toFixed(4)}`} numOctaves="2" seed={seedOf(3)} result="u1" />
            <feColorMatrix in="u1" type="saturate" values="0.07" result="u2" />
            <feColorMatrix in="u2" type="matrix" values={OPAQUE} result="snow" />
            <feComposite in="snow" in2="gain" operator="arithmetic" k1="0" k2="1" k3="0.3" k4="0" result="v1" />
            <feComponentTransfer in="v1" result="sparks">
              <feFuncR type="linear" slope="26" intercept={-26 * (0.805 - 0.03 * g)} />
              <feFuncG type="linear" slope="26" intercept={-26 * (0.805 - 0.03 * g)} />
              <feFuncB type="linear" slope="26" intercept={-26 * (0.805 - 0.03 * g)} />
            </feComponentTransfer>
            <feBlend in="sparks" in2="torn" mode="screen" result="tape" />
            {/* the level pumps; the blacks of a tape are never black, and they are cold */}
            <feColorMatrix in="tape" type="matrix" values={`${(0.95 * pump).toFixed(3)} 0 0 0 0.034  0 ${(0.92 * pump).toFixed(3)} 0 0 0.03  0 0 ${(0.9 * pump).toFixed(3)} 0 0.064  0 0 0 1 0`} />
          </filter>
        </defs>
      </svg>
      <div style={{ position: "absolute", inset: 0, backgroundColor: "#000", filter: `url(#${id})` }}>
        {slip > 0.01 ? (
          <>
            {/* out of vertical hold: the picture has slipped up, the next one follows below the black bar between them */}
            <div style={{ position: "absolute", inset: 0, transform: `translate(${nudge.toFixed(1)}px, ${(-slip * PH + bounce).toFixed(1)}px)` }}>{children()}</div>
            <div style={{ position: "absolute", inset: 0, transform: `translate(${nudge.toFixed(1)}px, ${((1 - slip) * PH + bounce).toFixed(1)}px)` }}>{children()}</div>
            <div style={{ position: "absolute", left: 0, right: 0, top: (1 - slip) * PH + bounce - barH / 2, height: barH, backgroundColor: "#000" }} />
          </>
        ) : (
          <div style={{ position: "absolute", inset: 0, transform: `translate(${nudge.toFixed(1)}px, ${bounce.toFixed(1)}px)` }}>{children()}</div>
        )}
      </div>
      {/* tape noise: grain stretched along the lines, in the tones and as snow in the blacks */}
      <div style={{ position: "absolute", inset: 0, opacity: 0.55 + 0.3 * g, mixBlendMode: "overlay", backgroundImage: `url(${grain(45)})`, backgroundSize: `${1500 * K}px ${170 * K}px`, backgroundPosition: `${Math.floor(hash(k, seed, 47) * 1900)}px ${Math.floor(hash(k, seed, 49) * 900)}px` }} />
      <div style={{ position: "absolute", inset: 0, opacity: 0.1 + 0.08 * g, mixBlendMode: "screen", filter: "contrast(2.2) brightness(0.8)", backgroundImage: `url(${grain(55)})`, backgroundSize: `${1100 * K}px ${130 * K}px`, backgroundPosition: `${Math.floor(hash(k, seed, 57) * 1900)}px ${Math.floor(hash(k, seed, 59) * 900)}px` }} />
      {/* scan lines */}
      <div style={{ position: "absolute", inset: 0, backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0.27) 0, rgba(0,0,0,0.27) ${line / 2}px, rgba(0,0,0,0) ${line / 2}px, rgba(0,0,0,0) ${line}px)`, backgroundSize: `100% ${line}px` }} />
    </div>
  );
};

/**
 * The picture on the tube of an old monitor, filmed off the glass.
 * The glass bulges, so the picture is squeezed toward its edges and its border bows; red and blue
 * do not land on each other away from the centre; the phosphor glows. With `phosphor` the screen
 * shows its scan lines and its stripes of red, green and blue, and a dark bar drifts down it, the
 * way a tube looks to a camera. `tilt` turns the monitor away from the lens, and `screen` below 1
 * shows the rounded edge of the tube in the dark. `aspect` gives the set a shape of its own, `soft`
 * lets the picture die away toward the edge of the glass and spill a little light round it, and
 * `power` plays the second after the set is switched on (see WARM_UP).
 */
/**
 * What a tube does in the second after it is switched on, one row per drawing:
 * [width of the picture, its height, brightness, the bare line of the beam].
 * The beam lights before it is deflected: first a spot in the middle of the glass, then the spot
 * drawn out into one white line. Then the vertical deflection comes up and the line opens into a
 * picture, far too bright and a little too large, which overshoots, sinks back and steadies.
 */
const WARM_UP: [number, number, number, number][] = [
  [0.06, 0, 0, 1],
  [1, 0, 0, 1],
  [1.03, 0.045, 3.4, 0.75],
  [1.05, 0.3, 2.7, 0.3],
  [1.04, 0.8, 2, 0],
  [1.025, 1.08, 1.55, 0],
  [1.01, 0.97, 1.25, 0],
  [1, 1.012, 1.1, 0],
  [1, 1, 1.04, 0],
];

/**
 * The face of an old tube: neither a rectangle nor an oval. All four of its edges bow outward and
 * run into each other through round corners (a superellipse). Returned as path data in a box w by h.
 */
const tubeFace = (w: number, h: number, power = 4.4, margin = 0.034) => {
  const a = w / 2 - h * margin, b = h / 2 - h * margin;
  let d = "";
  for (let i = 0; i < 120; i++) {
    const th = (i / 120) * Math.PI * 2;
    const c = Math.cos(th), sn = Math.sin(th);
    d += `${i ? "L" : "M"}${(w / 2 + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / power)).toFixed(1)} ${(h / 2 + b * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / power)).toFixed(1)}`;
  }
  return `${d}Z`;
};

const Crt: React.FC<{ k: number; seed: number; look: Look; children: React.ReactNode }> = ({ k, seed, look, children }) => {
  const id = `ct${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { PW, PH } = plate();
  const { bulge = 1, tilt = [0, 0], phosphor = 1, screen = 1, fringe = 7, aspect, soft = 0, power } = look;
  // the glass: a monitor that fills the frame gets a map made for the frame's shape (the film's for 16:9);
  // a set with a shape of its own keeps the film's map, so it is the same set in any frame
  const glass = aspect ? lensMap("lens") : lensMap("lens", PW, PH);
  // the map of the glass is decoded before the first frame is taken
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender("crt glass"));
  useEffect(() => {
    let live = true;
    const done = () => {
      if (live) setReady(true);
      continueRender(handle);
    };
    const img = new Image();
    img.onload = () => img.decode().then(done, done);
    img.onerror = done;
    img.src = glass;
    return () => {
      live = false;
    };
  }, [handle]);
  // the glass: as large as the plate, or fitted inside it and centred when the set has a shape of its own
  // (narrower than a wide frame, lower than a tall one)
  const SW = aspect ? Math.min(PW, PH * aspect) : PW;
  const SH = aspect ? Math.min(PH, PW / aspect) : PH;
  const offX = (PW - SW) / 2, offY = (PH - SH) / 2;
  const [bw, bh, gain, bar] = (power === undefined ? undefined : WARM_UP[Math.floor(Math.max(0, power) / 2)]) ?? [1, 1, 1, 0];
  const lit = bh > 0 ? Math.min(1.5, gain) * (0.4 + 0.6 * Math.min(1, bh)) : 0.3 * bw;
  // the corners are pulled in by half of this
  const pull = 150 * K * bulge;
  const ca = fringe * K * 2;
  // coarse enough to read as a tube in a shot that lasts under half a second
  const line = 6 * K, stripe = 1.5 * K;
  const dim = Math.round(255 * (1 - 0.5 * phosphor));
  const lift = 1 + 0.42 * phosphor;
  const hum = ((hash(seed, 91) + k * 0.12) % 1.5) - 0.25;
  const flick = 1 + shash(k, seed, 93) * 0.03;
  // a set with a shape of its own is cut to the face of a tube; a monitor that fills the frame keeps its round corners
  const round = aspect ? 0 : screen < 0.999 ? 60 * K : 0;
  const rim = 220 * K;
  const face = aspect ? tubeFace(SW, SH) : "";
  // the picture is masked to the face, and with `soft` the edge of the mask is out of focus: the picture dies away, it does not end on a line
  const faceMask = aspect
    ? `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${SW} ${SH}' preserveAspectRatio='none'><filter id='b' x='-10%' y='-10%' width='120%' height='120%'><feGaussianBlur stdDeviation='${(13 * K * soft).toFixed(1)}'/></filter><path d='${face}' fill='#fff'${soft > 0 ? " filter='url(#b)'" : ""}/></svg>`,
      )}")`
    : undefined;
  const part = (scale: number, values: string, name: string) => (
    <>
      <feDisplacementMap in="SourceGraphic" in2="map" scale={scale.toFixed(2)} xChannelSelector="R" yChannelSelector="G" result={`${name}d`} />
      <feColorMatrix in={`${name}d`} type="matrix" values={values} result={name} />
    </>
  );
  return (
    <div style={{ position: "absolute", inset: 0, backgroundColor: "#000", overflow: "hidden", perspective: `${2300 * K}px` }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          {ready ? (
            <filter id={id} filterUnits="userSpaceOnUse" x="0" y="0" width={SW} height={SH} colorInterpolationFilters="sRGB">
              <feImage href={glass} x="0" y="0" width={SW} height={SH} preserveAspectRatio="none" result="map" />
              {part(pull + ca, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0", "r")}
              {part(pull, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0", "g")}
              {part(pull - ca, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0", "b")}
              <feComposite in="r" in2="g" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rg" />
              <feComposite in="rg" in2="b" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="bent" />
              {/* the phosphor glows past its own edges */}
              <feGaussianBlur in="bent" stdDeviation={10 * K} result="halo" />
              <feColorMatrix in="halo" type="matrix" values="0.5 0 0 0 0  0 0.52 0 0 0  0 0 0.6 0 0  0 0 0 1 0" result="glow" />
              <feBlend in="bent" in2="glow" mode="screen" result="lit" />
              {/* what the stripes and the lines took away is given back, so the brightest phosphor is white again */}
              <feComponentTransfer in="lit">
                <feFuncR type="linear" slope={lift} intercept="0" />
                <feFuncG type="linear" slope={lift} intercept="0" />
                <feFuncB type="linear" slope={lift} intercept="0" />
              </feComponentTransfer>
            </filter>
          ) : null}
        </defs>
      </svg>
      <div style={{ position: "absolute", left: offX, top: offY, width: SW, height: SH, transform: `rotateX(${tilt[0].toFixed(2)}deg) rotateY(${tilt[1].toFixed(2)}deg) scale(${screen})` }}>
        {/* the light of the screen in the dark round the set: the shape of the face, far out of focus, behind it */}
        {soft > 0 && aspect ? (
          <svg viewBox={`${-rim} ${-rim} ${SW + rim * 2} ${SH + rim * 2}`} style={{ position: "absolute", left: -rim, top: -rim, width: SW + rim * 2, height: SH + rim * 2, filter: `blur(${58 * K}px)`, opacity: Math.min(1, 0.3 * soft * lit) }}>
            <path d={face} fill="rgb(150,166,236)" />
          </svg>
        ) : soft > 0 ? (
          <div style={{ position: "absolute", inset: 0, borderRadius: round, boxShadow: `0 0 ${150 * K}px ${14 * K}px rgba(176,192,255,${(0.1 * soft * lit).toFixed(3)}), 0 0 ${40 * K}px ${2 * K}px rgba(200,210,255,${(0.12 * soft * lit).toFixed(3)})` }} />
        ) : null}
        <div style={{ position: "absolute", inset: 0, overflow: "hidden", backgroundColor: "#000", borderRadius: round, maskImage: faceMask, WebkitMaskImage: faceMask, maskSize: "100% 100%", WebkitMaskSize: "100% 100%" }}>
          <div style={{ position: "absolute", inset: 0, backgroundColor: "#000", filter: ready ? `url(#${id})` : undefined }}>
            {/* the beam: a little soft, and bright enough to make up for what the stripes and lines take away.
                While the set warms up the picture is only as tall as the deflection has opened it, and much too bright */}
            {bh > 0 ? (
              <div style={{ position: "absolute", inset: 0, transform: power === undefined ? undefined : `scale(${bw}, ${bh})`, filter: `blur(${((0.4 + Math.max(0, gain - 1) * 2.2) * K).toFixed(1)}px) brightness(${((1 + 0.4 * phosphor) * flick * gain).toFixed(3)}) contrast(1.12)` }}>
                <div style={{ position: "absolute", left: -offX, top: -offY, width: PW, height: PH }}>{children}</div>
              </div>
            ) : null}
            {/* the bare beam, before the picture has any height */}
            {bar > 0 ? (
              <div style={{ position: "absolute", left: `${(50 - 50 * Math.min(1, bw)).toFixed(2)}%`, width: `${(100 * Math.min(1, bw)).toFixed(2)}%`, top: SH / 2 - 2.5 * K, height: 5 * K, borderRadius: 3 * K, backgroundColor: "#fff", opacity: bar, boxShadow: `0 0 ${14 * K}px ${4 * K}px rgba(255,255,255,0.95), 0 0 ${70 * K}px ${16 * K}px rgba(190,205,255,0.55)` }} />
            ) : null}
            {phosphor > 0 ? (
              <>
                {/* stripes of red, green and blue phosphor */}
                <div style={{ position: "absolute", inset: 0, mixBlendMode: "multiply", backgroundImage: `linear-gradient(90deg, rgb(255,${dim},${dim}) 0, rgb(255,${dim},${dim}) ${stripe}px, rgb(${dim},255,${dim}) ${stripe}px, rgb(${dim},255,${dim}) ${stripe * 2}px, rgb(${dim},${dim},255) ${stripe * 2}px, rgb(${dim},${dim},255) ${stripe * 3}px)`, backgroundSize: `${stripe * 3}px 100%` }} />
                {/* scan lines: each line of the picture is brightest along its middle */}
                <div style={{ position: "absolute", inset: 0, opacity: phosphor, backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0.62) 0, rgba(0,0,0,0) 36%, rgba(0,0,0,0) 64%, rgba(0,0,0,0.62) 100%)`, backgroundSize: `100% ${line}px` }} />
              </>
            ) : null}
          </div>
          {/* the dark bar a camera sees drifting down a tube */}
          {phosphor > 0 ? <div style={{ position: "absolute", left: 0, right: 0, top: hum * SH, height: SH * 0.22, background: `linear-gradient(180deg, rgba(0,0,0,0) 0, rgba(0,0,0,${(0.3 * phosphor).toFixed(2)}) 45%, rgba(0,0,0,${(0.3 * phosphor).toFixed(2)}) 55%, rgba(0,0,0,0) 100%)` }} /> : null}
          {/* the picture dies away toward the edge of the glass instead of ending on a line */}
          {soft > 0 && !aspect ? <div style={{ position: "absolute", inset: 0, borderRadius: round, boxShadow: `inset 0 0 ${(64 * K * soft).toFixed(0)}px ${(26 * K * soft).toFixed(0)}px rgba(0,0,0,0.96)` }} /> : null}
          {/* the glass darkens toward its edge and carries a faint reflection */}
          <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse 72% 76% at 50% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.55) 100%)" }} />
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(118deg, rgba(255,255,255,0.07) 0, rgba(255,255,255,0.02) 22%, rgba(255,255,255,0) 40%)" }} />
        </div>
      </div>
    </div>
  );
};

const SCRATCH = staticFile("textures/scratch.jpg");

/**
 * Wear printed into one shot: coarse grain, the scratched sheet lit up over the picture and laid
 * dark into it, and scratches running down the gate. A new piece of the sheet on every drawing.
 */
const Rough: React.FC<{ k: number; seed: number; amount: number }> = ({ k, seed, amount }) => {
  const { PW, PH } = plate();
  // half as wide again as the plate (the film), and at least a tenth taller than it on a tall frame
  const sheetW = Math.max(PW * 1.5, (PH * 1.1 * 4096) / 2731), sheetH = (sheetW * 2731) / 4096;
  const piece = (salt: number, filter: string): React.CSSProperties => ({
    position: "absolute",
    left: -hash(k, seed, salt) * (sheetW - PW),
    top: -hash(k, seed, salt + 1) * (sheetH - PH),
    width: sheetW,
    height: sheetH,
    maxWidth: "none",
    filter,
  });
  const turned = (salt: number): React.CSSProperties => ({ position: "absolute", inset: 0, overflow: "hidden", transform: `rotate(${hash(k, seed, salt) < 0.5 ? 0 : 180}deg) scaleX(${hash(k, seed, salt + 1) < 0.5 ? 1 : -1})` });
  // gate scratches stay in place for a few drawings, then move
  const run = Math.floor(k / 3);
  const lines = Array.from({ length: 4 }, (_, i) => ({
    x: hash(run, seed, i, 61) * PLATE_W + shash(k, i, 63) * 1.5,
    w: 0.5 + hash(run, seed, i, 65) * 1.3,
    o: hash(k, seed, i, 67) < 0.72 ? 0.16 + hash(run, seed, i, 69) * 0.4 : 0,
    dark: hash(run, seed, i, 71) < 0.35,
    y0: hash(k, seed, i, 73) < 0.5 ? 0 : hash(k, seed, i, 75) * PLATE_H * 0.5,
    y1: hash(k, seed, i, 77) < 0.5 ? PLATE_H : PLATE_H * (0.5 + hash(k, seed, i, 79) * 0.5),
  })).filter((l, i) => l.o > 0 && i < 1 + Math.round(amount * 3));
  const tile = 1650 * (K / 2);
  return (
    <>
      <div style={{ ...turned(51), mixBlendMode: "multiply", opacity: Math.min(1, 0.5 * amount) }}>
        <img src={SCRATCH} style={piece(53, "invert(1) contrast(1.9) brightness(1.25)")} />
      </div>
      <div style={{ ...turned(55), mixBlendMode: "screen", opacity: Math.min(1, 0.62 * amount) }}>
        <img src={SCRATCH} style={piece(57, "contrast(1.75) brightness(1.2)")} />
      </div>
      <div
        style={{
          position: "absolute",
          inset: 0,
          mixBlendMode: "overlay",
          opacity: Math.min(1, 0.85 * amount),
          backgroundImage: `url(${staticFile(`reel/tex/grain-${1 + Math.floor(hash(k, seed, 81) * 4)}.png`)})`,
          backgroundSize: `${tile}px ${tile}px`,
          backgroundPosition: `${Math.floor(hash(k, seed, 83) * tile)}px ${Math.floor(hash(k, seed, 85) * tile)}px`,
        }}
      />
      <svg viewBox={`0 0 ${PLATE_W} ${PLATE_H}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
        {lines.map((l, i) => (
          <line key={i} x1={l.x} y1={l.y0} x2={l.x + shash(run, i, 87) * 6} y2={l.y1} stroke={l.dark ? "#000" : "#fff"} strokeWidth={l.w} strokeOpacity={Math.min(1, l.o * (0.6 + amount * 0.6))} />
        ))}
      </svg>
    </>
  );
};

const Treated: React.FC<{ look: Look; tone: string; k: number; seed: number; children: (filter: string) => React.ReactNode }> = ({ look, tone, k, seed, children }) => {
  const { mode = "plain", dot = 13, negative = false, opacity = 1, rough = 0, glitch = 0, roll = 0 } = look;
  const finish = [negative ? "invert(1)" : "", rough > 0 ? `contrast(${(1 + 0.2 * rough).toFixed(3)})` : ""].filter(Boolean).join(" ");
  const wrap: React.CSSProperties = { position: "absolute", inset: 0, overflow: "hidden", opacity, filter: finish || undefined };
  const worn = rough > 0 ? <Rough k={k} seed={seed} amount={rough} /> : null;
  let picture: React.ReactNode;
  if (mode === "dots") picture = <Screened cell={dot}>{children(`${tone} blur(${(dot * 0.28 * K).toFixed(1)}px)`)}</Screened>;
  else if (mode === "grit") picture = <Gritty k={k} seed={seed}>{children(`${tone} blur(${(1.2 * K).toFixed(1)}px)`)}</Gritty>;
  else if (mode === "heat") picture = <Heated>{children(`${tone} contrast(1.25)`)}</Heated>;
  else if (mode === "vhs") picture = <Vhs k={k} seed={seed} glitch={glitch} roll={roll}>{() => children(tone)}</Vhs>;
  else if (mode === "crt") picture = <Crt k={k} seed={seed} look={look}>{children(tone)}</Crt>;
  else picture = children(mode === "hard" ? `${tone} contrast(30)` : tone);
  if (look.tube && mode !== "crt") picture = <Crt k={k} seed={seed} look={look}>{picture}</Crt>;
  return (
    <div style={wrap}>
      {picture}
      {worn}
    </div>
  );
};

type FootageProps = Look & {
  shot: FootageShot;
  /** Width over height of the footage's own picture: the reel's clips are 16:9. */
  source?: number;
  /** Seconds into the shot shown on its first frame here. */
  from?: number;
  /** Frame of the scene on which this shot begins (a scene may hold two shots). */
  start?: number;
  /** Speed: 1 is the speed the shot was made at, 0.5 half of it. */
  rate?: number;
  /** Instead of `from` and `rate`: seconds into the shot for each frame since it began. Lets a shot race and hang. */
  time?: (local: number) => number;
  /** Frames each picture is held: stop motion. */
  step?: number;
  seed?: number;
};

/**
 * The two records of a split picture: the earlier one in the brand's orange, the later one in its
 * blue. The two colours add up to white, so the still parts of the picture stay neutral.
 */
const RECORDS = ["1 0 0 0 0  0 0.42 0 0 0  0 0 0.08 0 0  0 0 0 1 0", "0 0 0 0 0  0 0.58 0 0 0  0 0 0.92 0 0  0 0 0 1 0"];

/**
 * A shot of generated footage, treated so it belongs to this film: black and white, on held
 * frames, weaving and wavering slightly like film in a gate. The picture always covers the plate;
 * zoom and the focus point choose the framing. Time never leaves the shot, so a cut inside the
 * clip can never show.
 */
export const Footage: React.FC<FootageProps> = ({ shot, source = AR, from = 0, start = 0, rate = 0.5, time, step = 2, seed = 1, ...look }) => {
  const frame = useCurrentFrame();
  const id = `fo${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const n = Math.floor(frame / step);
  const local = n * step - start;
  // a shot's moments stay inside it (its clip has cuts); an upload's are its own seconds, as they are
  const [clip, t0, t1] = shot === UPLOAD ? ([UPLOAD, 0, Infinity] as const) : SHOTS[shot];
  const inShot = (seconds: number) => (shot === UPLOAD ? seconds : Math.max(t0 + 0.05, Math.min(t1 - 0.1, t0 + seconds)));
  const src = shot === UPLOAD ? UPLOAD_SRC : staticFile(`reel/clips/${clip}.mp4`);
  const now = time ? time(local) : from + (local / FPS) * rate;
  const { zoom = 1, fx = 0.5, fy = 0.5, rot = 0, weave = 0.5, split = 0, echo = 0, echoGap = 0.07 } = look;
  const f = fit(zoom * (1 + (weave > 0 ? 0.012 : 0)), fx, fy, source);
  const wx = shash(n, 3, seed) * 2.2 * weave * K, wy = shash(n, 7, seed) * 1.6 * weave * K;
  /* The moment is chosen by trimming the clip, with the clock held at zero. Freezing at the
     clip's own frame number instead would ask Remotion for a frame past the end of the film
     in late scenes, and it would quietly show an earlier one. */
  const picture = (seconds: number, filter: string, style: React.CSSProperties = {}, key?: string) => (
    <Freeze key={key} frame={0}>
      <OffthreadVideo src={src} trimBefore={Math.round(inShot(seconds) * FPS)} muted style={{ position: "absolute", left: f.left + wx, top: f.top + wy, width: f.w, height: f.h, maxWidth: "none", objectFit: "cover", filter, ...style }} />
    </Freeze>
  );
  return (
    <Treated look={look} tone={toneOf(look, n, seed)} k={n} seed={seed}>
      {(filter) => (
        <div style={{ position: "absolute", inset: 0, overflow: "hidden", isolation: "isolate", backgroundColor: "#000", transform: rot ? `rotate(${rot.toFixed(3)}deg)` : undefined }}>
          {split > 0 ? (
            <>
              <svg width="0" height="0" style={{ position: "absolute" }}>
                <defs>
                  {RECORDS.map((values, c) => (
                    <filter key={c} id={`${id}${c}`} colorInterpolationFilters="sRGB">
                      <feColorMatrix type="matrix" values={values} />
                    </filter>
                  ))}
                </defs>
              </svg>
              {/* two records of the picture, a moment apart, one orange and one blue; added, they are white wherever nothing moved */}
              {picture(now - split, `${filter} url(#${id}0)`, {}, "past")}
              {picture(now + split, `${filter} url(#${id}1)`, { mixBlendMode: "plus-lighter" }, "next")}
            </>
          ) : (
            picture(now, filter)
          )}
          {/* earlier moments, brightest parts only, each fainter than the one after it */}
          {Array.from({ length: Math.max(0, Math.round(echo)) }, (_, i) => picture(now - (i + 1) * echoGap, filter, { mixBlendMode: "lighten", opacity: 0.92 * Math.pow(1 - (i + 1) / (echo + 1.5), 0.8) }, `e${i}`))}
        </div>
      )}
    </Treated>
  );
};

/** The two objects photographed on their own and cut out: [file, share of the image the object spans]. */
const CUTOUTS = { wheel: ["wheel", 1807 / 2048], sprocket: ["sprocket", 1751 / 2048] } as const;

type CutoutProps = {
  image: keyof typeof CUTOUTS;
  /** Centre, in design px. */
  x: number;
  y: number;
  /** Diameter of the object, in design px. */
  d: number;
  /** Turn about its own centre, degrees. */
  rot?: number;
  bright?: number;
  contrast?: number;
  mode?: "plain" | "dots";
  dot?: number;
  negative?: boolean;
  /**
   * Rolling shutter: degrees the object turns while the frame is read out from its top to its
   * bottom. Each line of the picture then shows it at a slightly later angle, and the spokes of a
   * turning wheel bend like blades.
   */
  shutter?: number;
};

/**
 * An object with a transparent background: the whole thing is in the picture, so it can turn and
 * be enlarged freely without ever showing where a photograph ends.
 */
export const Cutout: React.FC<CutoutProps> = ({ image, x, y, d, rot = 0, bright = 1, contrast = 1.1, mode = "plain", dot = 12, negative = false, shutter = 0 }) => {
  const [file, span] = CUTOUTS[image];
  const size = (d / span) * K;
  const tone = `brightness(${bright.toFixed(3)}) contrast(${contrast.toFixed(3)})`;
  const left = (x + BLEED) * K - size / 2, top = (y + BLEED_Y) * K - size / 2;
  const src = staticFile(`reel/img/${file}.png`);
  const { PW, PH } = plate();
  const pic = (filter: string) => {
    if (Math.abs(shutter) < 0.5) return <Img src={src} style={{ position: "absolute", left, top, width: size, height: size, maxWidth: "none", transform: `rotate(${rot.toFixed(3)}deg)`, filter }} />;
    // read out line by line: the picture is cut into thin bands and each band shows a later angle than the one above it
    const band = 2 * K;
    const y0 = Math.max(0, Math.floor(top / band) * band), y1 = Math.min(PH, top + size);
    const bands: React.ReactNode[] = [];
    for (let by = y0; by < y1; by += band) {
      const turn = rot + shutter * ((by + band / 2 - (top + size / 2)) / size);
      bands.push(
        <div key={by} style={{ position: "absolute", left: 0, width: PW, top: by, height: band + 0.6, overflow: "hidden" }}>
          <Img src={src} style={{ position: "absolute", left, top: top - by, width: size, height: size, maxWidth: "none", transform: `rotate(${turn.toFixed(3)}deg)`, filter }} />
        </div>,
      );
    }
    return <>{bands}</>;
  };
  const wrap: React.CSSProperties = { position: "absolute", inset: 0, overflow: "hidden", filter: negative ? "invert(1)" : undefined };
  if (mode === "dots") {
    return (
      <div style={wrap}>
        <Screened cell={dot}>{pic(`${tone} blur(${(dot * 0.28 * K).toFixed(1)}px)`)}</Screened>
      </div>
    );
  }
  return <div style={wrap}>{pic(tone)}</div>;
};

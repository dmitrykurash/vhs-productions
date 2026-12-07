import type { Uniforms } from "../gl/engine";
import { SCAN_RES, packScan, scanOf } from "./scan";

/**
 * Footage, and what is done to it before the tube gets it.
 *
 * The film's other pictures are drawn. These are filmed (a hand, an eye, a face: see clips.json),
 * and a filmed picture shown as it is would belong to another film. So a frame of footage is never
 * shown: it is played through an instrument of the kind the late seventies and the eighties
 * built, and what the instrument makes of it is what the tube is given, in place of the foil or
 * of a plate. Everything the tube and the tape then do to a picture they do to this too.
 *
 * The instruments were first written as looks: lines drawn over a picture, a shape cut out and
 * lit. Rendered, they looked like what they were. They are now written the way the film's tube
 * is, as the machine and not as its look, and three of them are a model of a physical thing:
 *
 *   scan      a scan processor. The picture is not shown; it is added to the deflection of a
 *             raster, so every line of the raster is pushed out of its place by the brightness on
 *             it. What is modelled is the machine from the camera that filmed the subject to the
 *             camera that filmed the processor's tube (see ./scan.ts): the beam that draws the
 *             lines, its speed, its spot, its noise, a phosphor on which light adds, and three
 *             camera tubes that saturate one after another
 *   pickup    the chain a picture went through in a studio of the time: a camera tube given more
 *             light than it can take (a knee, charge that spreads round a highlight, the last
 *             picture not let go of at once), a video processor (polarity, level, an outline from
 *             an earlier tap of its delay line, above white), a VHS deck the picture is copied
 *             through (its carrier lost on a few lines where an edge asks too much of it: a white
 *             comet), and a colouriser keyed on level. It runs on scan lines, in passes of its own
 *             (gl/pickup.ts); the tube and the camera that films it do the rest
 *   synth     a colourizer: brightness looked up in a wheel of colours, by a row of comparators
 *             whose thresholds chatter, the colour carried at a fraction of the picture's bandwidth
 *   stipple   the picture as grain: a dot where a throw of dice falls under the brightness
 *   plain     the footage in two colours, for the tape to work on
 *
 * `bands` lays a tape's worst fault over any of them but the scan processor: bands of the picture
 * in one colour only.
 *
 * This file is the one place the instruments' numbers are made. `gl/shaders.ts` (VIDEO) is the
 * instruments themselves. The scan processor is drawn by `gl/scan.ts` instead, and `pickup` is in
 * `gl/pickup.ts`.
 */
export type RGB = [number, number, number];

export type Video = {
  kind: "plain" | "scan" | "synth" | "pickup" | "stipple";
  /** Where the footage frame lies: its width in picture widths (1: it fills the tube), its middle, and whether it is mirrored. */
  w?: number;
  x?: number;
  y?: number;
  flip?: boolean;
  /**
   * What counts as black and as white in the footage, and a gamma on what lies between. `invert`: a
   * dark subject on a light ground. (In `pickup` the camera tube sees the footage as it is, and it
   * is the processor after it that turns the picture over; `gamma` it does not use.)
   */
  black?: number;
  white?: number;
  gamma?: number;
  invert?: boolean;
  /** The instrument's colours: of its light, and of its ground or second colour. */
  tint?: RGB;
  tint2?: RGB;

  // ---- scan (see ./scan.ts for the machine; lengths are picture px, which are its units). `black`, `white` and
  // `gamma` are its video channel's clamp, limit and curve, `tint` the colour of its light (blue: the rescan camera's
  // channels saturate one by one), and `band` the rows outside which it is left black
  /** Lines of the raster, and how far full brightness pushes one out of its place (in picture heights; widths if the raster is upright). */
  lines?: number;
  amp?: number;
  /** true (the default): the raster is turned: its lines run down the picture and are pushed sideways. */
  upright?: boolean;
  /** How far the whole raster crawls across every frame, picture px. */
  crawl?: number;
  /** The waveform on the beam's current locked to the line count: every so many lines, these places in the period are marked, and seen in black. */
  mark?: [number, number[]];
  /** Picture px between the beam's samples along a line. */
  step?: number;
  /** The source camera: its lens (sigma, picture px); how much of what is over its knee spreads round it, the knee, and how far (sigma, picture px). */
  soft?: number;
  glow?: number;
  glowKnee?: number;
  glowR?: number;
  /** The source camera's gamma: its noise is added in light, then encoded. */
  srcGamma?: number;
  /** The source camera's noise, in light (RMS, 1 = full white): new on every line, and in streaks along its own scan lines. It shows as a restlessness of the lines just above black. */
  noise?: number;
  streak?: number;
  /** Length of a streak, picture px; how far along a line the video amplifier carries the noise, picture px; shot noise (the noise grows by this times the root of the light). */
  streakLen?: number;
  noiseAlong?: number;
  shot?: number;
  /** The processor's own oscillator, summed into its video: amplitude (video units), period along the line (picture px), how far its phase leans from one line to the next (radians). */
  osc?: number;
  oscPeriod?: number;
  oscSlant?: number;
  /** The oscillator and the switch reach the gun's drive as well as the deflection (they then bead the lines at the oscillator's period). */
  oscInZ?: boolean;
  /** A switch in the processor, on from and to these picture px along the sweep, every line and every frame: a step in the video's level, whose edges ring with this period (picture px). */
  switchAt?: [number, number];
  switchAmp?: number;
  switchPeriod?: number;
  /** Softness of the video channel's black clamp and white limit. */
  knee?: number;
  /**
   * The deflection's two paths (see ../video/scan.ts). The large signal's stored copy: its band
   * (sigma, picture px) along the line and across it (unset: one path); its curve's exponent and the
   * offset that gives the curve a finite slope at black. The small signal, the live video
   * AC-coupled along the line: its gain, the coupling's reach (sigma, picture px), where it saturates.
   */
  dBlur?: [number, number];
  gammaD?: number;
  gammaEps?: number;
  dFine?: number;
  dFineHP?: number;
  dFineL?: number;
  /** The amplifiers' bands along the line (picture px, causal): the deflection's (two poles of this over root 2), and the beam current's (one pole). */
  bw?: number;
  zBw?: number;
  /** How much the deflection overshoots at an edge, and its reach (a pole), picture px. */
  ring?: number;
  ringR?: number;
  /** The deflection amplifier's slew rate: the most a line can move sideways for a picture px along it (0: no limit), and the band (picture px) of the stage after it, which rounds where the slewing starts and stops. */
  slew?: number;
  slewBw?: number;
  /** Its large-signal band: how it widens with the slope and where the trace turns (0: it does not), and its windows (picture px). See Scan in ./scan.ts. */
  slewRound?: number;
  slewMax?: number;
  slewWin?: number;
  slewTurn?: number;
  slewTurn0?: number;
  slewTurnLen?: number;
  slewTurnWin?: number;
  /** The deflection electronics' own noise, picture px RMS; its time constant and its band (sigma) along the line, picture px. */
  jitter?: number;
  jitterTau?: number;
  jitterBw?: number;
  /** The gun: its drive where the picture is black, its cut-off and how soft that is, the drive full video adds and a marked line has. */
  z0?: number;
  cut?: number;
  zKnee?: number;
  z1?: number;
  zMark?: number;
  /** The Z channel's own threshold on the video (normalised video under it moves the line but does not light it). */
  zOff?: number;
  /** The cathode's flicker: a noise on the current in proportion to it (RMS), its time constant and band along the line, picture px. */
  zNoise?: number;
  zNoiseTau?: number;
  zNoiseBw?: number;
  /** The Z amplifier's noise on the drive: fast (RMS, the flicker's band), a slow wander along the line (RMS, its length in picture px), a level of its own on every line (RMS). */
  zAmp?: number;
  zSlow?: number;
  zSlowLen?: number;
  zLine?: number;
  /** How much of the processor's glass's wide halation there is (1; 0 where the film's own lens makes the haze). */
  haze?: number;
  /** The beam's spot (sigma, picture px), how much it grows with the current, and how far the tube is out of focus (picture px; 9 is far). */
  spot?: number;
  grows?: number;
  focus?: number;
  /** Where the phosphor is half-way to saturation (in units of a straight line's peak). */
  sat?: number;
  /** The rescan camera: exposure; its overall gamma (light on the scan tube to light on the screen); its black crush; how much of the charge over its knee spreads, and the knee. */
  expo?: number;
  camGamma?: number;
  toe?: number;
  bloom?: number;
  bloomKnee?: number;
  /** Share of the frame before still glowing on the phosphor. */
  persist?: number;

  // ---- synth
  /** Which wheel of colours: 0 the spectrum, 1 ultraviolet (black, indigo, violet, pink, ice), 2 ember, 3 magenta and cyan. */
  wheel?: number;
  /** How many times the wheel goes round between black and white, and how far it has turned (1 = once round). */
  turns?: number;
  phase?: number;
  /** How strongly edges are raised, and how much of the footage's own brightness stays in the colour. */
  emboss?: number;
  keep?: number;
  /** Rings of interference running out from the middle, as feedback draws them. */
  ripple?: number;
  /** The picture in vertical parts, each a step further round the wheel and from a little to one side (a mixer's wipe). */
  split?: number;
  /** How many comparators the colourizer has (0: the wheel is gone round smoothly), and how much their thresholds chatter. */
  levels?: number;
  chatter?: number;
  /** How far colour is smeared along the line and how late it lands, picture px (0: colour is as sharp as the picture). */
  smear?: number;
  /** The brightness below which the colourizer is keyed off, so that black stays black (0: black takes the colour the wheel has at black). */
  gate?: number;

  // ---- pickup
  /** Scan lines the camera tube reads (give the shot's tube as many). Each is 1024 samples long. */
  raster?: number;
  /** How many times more light the camera tube is given than it can take. */
  gain?: number;
  /** How much of the charge over the tube's knee spreads round a highlight, and how far: samples along the line (as far down the picture). */
  spread?: number;
  reach?: number;
  /** How much of the frame before is still in the tube, 0..1. */
  lag?: number;
  /** The processor: its level (1: the picture up to white; less: recorded further down). */
  level?: number;
  /** The processor's outline: its gain (0: none), the span of its differentiator in line widths, the coring under which an edge gives nothing, and how far ahead of the picture it runs (line widths). */
  outline?: number;
  edge?: number;
  coring?: number;
  advance?: number;
  /** The processor's white clip. */
  clip?: number;
  /**
   * The colouriser: the guns the signal drives up to the key; above it, from key[0] to key[1], the
   * key switches to the matte `slice` (all 0: no key), widened by `border` samples each side as a
   * vision mixer's border generator widens it; `ground` lights the dark. `range`: the colouriser's
   * own level controls, the picture's colour none under range[0] and full over range[1].
   */
  main?: RGB;
  slice?: RGB;
  key?: [number, number];
  border?: number;
  ground?: RGB;
  range?: [number, number];
  /** The VHS deck the line signal is copied through before the colouriser (see Deck). Without one, the signal goes straight through. */
  deck?: Deck;

  // ---- stipple
  /** Size of a grain, picture px; how many of them there are (1: as the brightness says); how often the dice are thrown again, frames. */
  grain?: number;
  density?: number;
  every?: number;

  /** 0..1 bands of the picture in one colour only, as a tape that has lost its colour lock shows them. */
  bands?: number;
  /** A band of the picture, top and bottom (0..1 down): outside it the tube is left black. */
  band?: [number, number];
  /** Each seed is restless in its own way. */
  seed?: number;
};

/**
 * The VHS deck the instrument's picture is copied through (gl/pickup.ts, SHIFT to SHARP), on the line
 * signal alone, `gens` times, each copy played into the next recorder. Lengths along the line are
 * samples of its 1024 unless said otherwise. The names are the instrument's design's.
 */
export type Deck = {
  /** How many copies (0: none). */
  gens?: number;
  /** The time base: a slow sway down the picture, a jitter from line to line (its deviation; it is correlated over three or four lines), and the drag of the top lines by the head switch. */
  tbe?: number;
  tbeJit?: number;
  skew?: number;
  /** The recorder's pre-emphasis: its gain, and the length of the running average it lifts the signal from. */
  preEmph?: number;
  peTau?: number;
  /**
   * The carrier: the share of lines on which the head's contact with the tape is poor (on the rest
   * nothing an edge asks for loses it); on those, the least deviation past black that loses it and
   * how much more a line can take as its contact improves; how much a deviation past white counts.
   */
  susceptibility?: number;
  deviation?: number;
  marginSpan?: number;
  overshoot?: number;
  /** Where the demodulator's output sticks while the carrier is lost, and how much that varies from line to line (a share of it either way). */
  stick?: number;
  stickSpread?: number;
  /** Its recovery: the fast and the slow lengths (shares of the line), the slow one's share. */
  comet?: [number, number, number];
  /** As it recovers the carrier hovers at the limiter's threshold: the least of it that comes through, and over how many samples it comes and goes. */
  hover?: [number, number];
  /** The share of lines with a drop-out on every copy (the oxide missing for one to six samples). */
  dropouts?: number;
  /** Playback: the bandwidth (a gaussian's sigma), the noise along the line, the deck's sharpening. */
  bw?: number;
  noise?: number;
  sharpen?: number;
};
/** The deck as the instrument's design gives it, under what a state says. */
export const DECK: Required<Deck> = {
  gens: 4, tbe: 1.6, tbeJit: 2.6, skew: 10, preEmph: 1.2, peTau: 4,
  susceptibility: 0.1, deviation: 0.35, marginSpan: 1.6, overshoot: 0.2, stick: 1.2, stickSpread: 0.25,
  comet: [0.02, 0.09, 0.8], hover: [0.6, 24], dropouts: 0.01, bw: 1.4, noise: 0.012, sharpen: 0.3,
};

const KINDS = ["plain", "scan", "synth", "pickup", "stipple"];
/** Samples along each scan line of `pickup`, and the number its passes know it by. */
export const PICKUP_SAMPLES = 1024;
export const PICKUP_MODE = KINDS.indexOf("pickup");

/**
 * The numbers the instrument is given for one frame. `aspect` is the footage frame's width over its height.
 * The scan processor is not played by the VIDEO shader but by passes of its own (gl/scan.ts), at
 * SCAN_RES times the size of the signal: it is given its numbers as one list (`uScan`).
 */
export const videoUniforms = (v: Video, frame: number, aspect: number): Uniforms => {
  if (v.kind === "scan") return { uMode: KINDS.indexOf("scan"), uVideoScale: SCAN_RES, uScan: packScan(scanOf(v, frame)) };
  const w = v.w ?? 1;
  const t = frame + (v.seed ?? 0) * 37.7;
  let a = [0, 0, 0, 0], b = [0, 0, 0, 0], c = [0, 0, 0, 0];
  // the wheel of colours, and the parts the picture stands in
  const d = [v.wheel ?? 0, v.turns ?? 1.6, v.phase ?? 0, v.split ?? 0];
  if (v.kind === "synth") {
    a = [v.emboss ?? 1.2, v.keep ?? 0.55, v.ripple ?? 0, 0];
    b = [v.levels ?? 0, v.chatter ?? 0, v.smear ?? 0, v.gate ?? 0];
  } else if (v.kind === "pickup") {
    // its own passes (gl/pickup.ts), its own numbers; lengths along the line in samples
    const LW = PICKUP_SAMPLES;
    return {
      uMode: KINDS.indexOf(v.kind),
      uFit: [w, (w * (4 / 3)) / aspect, v.x ?? 0.5, v.y ?? 0.5],
      uFlip: v.flip ? 1 : 0,
      uLines: [LW, v.raster ?? 110],
      uLevels: [v.black ?? 0.1, v.white ?? 0.68],
      uTube: [v.gain ?? 1.5, v.spread ?? 0.8, v.lag ?? 0.35, v.reach ?? 5],
      uProc: [v.level ?? 1, v.outline ?? 0, (v.edge ?? 0.005) * LW, v.coring ?? 0.06],
      uProc2: [(v.advance ?? 0.045) * LW, v.clip ?? 1.25, v.invert ? 1 : 0, 0],
      uMain: v.main ?? [1, 0, 0],
      uSlice: v.slice ?? [0, 0, 0],
      uKey: [...(v.key ?? [1.03, 1.12]), Math.round(v.border ?? 0), 0],
      uGround: v.ground ?? [0, 0, 0],
      uRange: v.range ?? [0, 1],
      // the deck: none without one; lengths in samples
      ...(() => {
        const k = { ...DECK, ...(v.deck ?? { gens: 0 }) };
        return {
          uTape: [k.gens, k.tbe, k.tbeJit, k.skew],
          uRec: [k.preEmph, Math.exp(-1 / k.peTau), k.overshoot, 0],
          uCarrier: [k.susceptibility, k.deviation, k.marginSpan, k.dropouts],
          uComet: [k.comet[0] * LW, k.comet[1] * LW, k.comet[2], 0],
          uStick: [k.stick, k.stickSpread, k.hover[0], k.hover[1]],
          uPlay: [k.bw, k.sharpen, k.noise, 0],
        };
      })(),
      uVT: t,
    };
  } else if (v.kind === "stipple") {
    a = [v.grain ?? 5, v.density ?? 1, v.every ?? 2, 0];
  }
  return {
    uMode: KINDS.indexOf(v.kind),
    // the footage frame in the picture: its width and its height in picture units, its middle
    uFit: [w, (w * (4 / 3)) / aspect, v.x ?? 0.5, v.y ?? 0.5],
    uFlip: v.flip ? 1 : 0,
    uCurve: [v.black ?? 0.04, v.white ?? 0.8, v.gamma ?? 1, v.invert ? 1 : 0],
    uVA: a,
    uVB: b,
    uVC: c,
    uVD: d,
    uTint: v.tint ?? [1, 1, 1],
    uTint2: v.tint2 ?? [0, 0, 0],
    uBands: v.bands ?? 0,
    uBand: v.band ?? [0, 1],
    uVT: t,
  };
};

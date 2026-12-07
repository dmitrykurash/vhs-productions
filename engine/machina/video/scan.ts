import type { RGB, Video } from "./treat";

/**
 * The scan processor, as numbers: what the machine is, and the arithmetic its passes share.
 *
 * A scan processor does not show a picture. It adds the picture to the deflection of a raster,
 * so that every line of the raster is pushed out of its place by the brightness on it, and it
 * lets the same brightness drive the beam. The machine is modelled stage by stage:
 *
 *   source camera   the camera that filmed the subject: its lens, and a wide faint bloom of its
 *                   own highlights
 *   its noise       read and shot noise on its sensor, in light, before its gamma; part of it new
 *                   on every line, part of it in streaks along the source's own scan lines
 *   video input     the processor's own oscillator, free-running against the frame, and the
 *                   transient of a switch at a fixed point of the sweep are summed into the video;
 *                   then a black clamp and a white limit, both soft. What is below black is cut
 *                   off with the picture, noise, oscillator and switch alike: the lines are calm in
 *                   black and restless in the glow just above it
 *   deflection      two paths (when `dBlur` is set). The large signal: the processor takes its
 *                   displacement from a stored frame, a copy band-limited both ways and put
 *                   through a compressive curve, so that it is made where the copy's soft edge
 *                   reaches out round the subject, in the dark, and lines crowd there instead of
 *                   crossing. The small signal: the live video, not clamped, less its own average
 *                   along the line (AC-coupled: an edge the same all down a line gives nothing) and
 *                   saturating at a small fraction of the range: the tape's noise and the skin's
 *                   texture, a bump of a quarter of a spacing at most. Then, causally along the
 *                   line (filters in time, so the beam only ever lags what moves it), the
 *                   amplifier's band (two poles) and its overshoot, its slew rate, and its
 *                   large-signal band, which widens while it slews and where the trace turns.
 *                   Its electronics' own noise (one pole, then a band) moves the lines in black too.
 *                   The raster is dense, and crawls across the picture a little every frame
 *   intensity       the full-band video through one short pole, with a threshold of its own,
 *                   taken before the deflection channel's amplifier where the oscillator and the
 *                   switch come in (they move the lines but do not bead them), plus a waveform
 *                   locked to the line count that marks some lines; the gun sits under its cut-off
 *                   in black, so only the marked lines are seen there, and every line where the
 *                   picture lifts the beam. The Z amplifier's own noise is added to the drive (fast
 *                   beads, a slow wander along the line, a level of its own on every line), so a
 *                   line near cut-off beads and breaks; the cathode flickers in proportion to the
 *                   current
 *   beam            a Gaussian spot swept along each line at one speed: every step of the sweep
 *                   leaves the same charge, spread exactly over the stretch it covers, so a stretch
 *                   the deflection pushes fast is faint and thin and a turn is a bright point
 *   phosphor        light adds, and the phosphor saturates
 *   glass, lens     a spread of light measured on the reference as a sum of Gaussians
 *   rescan camera   three tubes, each exposed and clipped on its own and blooming over its knee:
 *                   bright cores go white and wear a deep blue haze; faint lines wear none
 *
 * gl/scan.ts draws it on the GPU and takes its numbers from here. (It was checked against a model
 * of the same machine in JavaScript, which is not in this repository.) Lengths are in units of the
 * picture (u: it is 1600 x 1200 of them).
 *
 * The machine and its numbers come from a study that measured a reference picture; its sets for
 * the two shots are the looks in ./looks.ts. What the study leaves off is not here: the deflection
 * channel's band across the picture's rows (`dH`) and the yoke's lag (`yoke`), both 0 in it. The
 * large-signal band's kernel takes its last tap in part.
 */

/** Pixels of the reference to a unit of the picture: the scale the spread of light and the spot were measured at. */
export const REF = 1.414;
/** The video map: cells of TC units across the lines and TA units along them. */
export const TC = 2;
export const TA = 1;
/** The picture the scan processor hands over is this many times the size of the signal: its lines are a pixel or two wide. */
export const SCAN_RES = 1.5;
/**
 * The spread of light in the processor's tube glass, its phosphor and the rescan lens: [sigma (u),
 * share of the light]. The last two are the glass's wide halation, which a look scales (`haze`):
 * where the film's own camera films the display, the haze is the film lens's.
 */
export const SPREAD: [number, number][] = [
  [1.6 / REF, 0.1],
  [3.2 / REF, 0.045],
  [6 / REF, 0.03],
  [30 / REF, 0.045],
  [80 / REF, 0.04],
];
/** The spread a look has: the glass's wide terms scaled by its `haze`, and none of share 0. */
export const spreadOf = (s: Scan): [number, number][] => SPREAD.map(([sg, w], i): [number, number] => [sg, i >= 3 ? w * s.haze : w]).filter(([, w]) => w > 0);
/** How the charge over the rescan camera's knee spreads in its tubes: [sigma (u), share]. */
export const CAM_BLOOM: [number, number][] = [
  [4 / REF, 0.6],
  [12 / REF, 0.4],
];
/** A spot wider than this (u) is drawn this wide, and the rest of its width is spread over the charge before the phosphor (the same thing, as everything before the phosphor adds). */
export const SPOT_DRAWN = 1;
/** Every line runs this far (u) past the edges of what is drawn, so that the band limits start before the picture does. */
export const OVERRUN = 20;
/** The trace (where the beam is, sample by sample) and the noises along the lines are laid out in rows this long. */
export const TRACE_ROW = 2048;
/** A step of the sweep whose current is under this at both ends leaves no charge worth drawing. */
export const DARK = 2e-4;
/**
 * The deflection's amplifier, its overshoot and its slew rate are filters in time along the line,
 * each sample of their output depending on every one before it. The GPU works them out as the
 * stages themselves do, from the line's start, in two passes: their state at every SLEW_CHUNK-th
 * sample of each line, then each sample from the last of those before it. The same additions in
 * the same order, so the same result as one pass down the whole line.
 */
export const SLEW_CHUNK = 64;
/** The Z amplifier's slow wander along a line is made on a coarser row of samples, one for this many of the line's, and read back with a cubic B-spline. */
export const SLOW_STEP = 8;
/** The most taps a causal filter along the line is given (a pole's taps to 1e-7 of its weight, the large-signal band's to seven time constants). */
export const CAUSAL_MAX = 512;
/** The switch's edges: how long a step in level takes (u, a logistic), and how much its ringing starts with. */
export const SWITCH_EDGE = 0.8;
export const SWITCH_RING = 1.2;

/** Everything the scan processor needs for one frame, resolved: no defaults left. */
export type Scan = {
  /**
   * The frame the instrument reads, in the picture: its width (u) and its middle (u). Its height
   * follows from the shape of the frame it is handed: a frame of footage as loaded, or, with a tape
   * at the source, the tape's 4:3 picture the frame was recorded into (see fitOf).
   */
  fit: [number, number, number];
  flip: boolean;
  upright: boolean;
  /** The film's frame, and the look's own seed: the noise, the crawl and the oscillator's phase follow from them. */
  frame: number;
  seed: number;
  /** Lines across the picture; how far the raster crawls across every frame (u); every `period` lines, those whose place in the period is set in `mask` (bit k: place k) are marked. */
  lines: number;
  crawl: number;
  period: number;
  mask: number;
  /** Push at full video, u, toward smaller x (upright) or up (level). */
  amp: number;
  /** u between beam samples along a line. */
  step: number;
  /** The source camera: lens sigma (u), how much of what is over its knee spreads, the knee, the spread's sigma (u), its gamma. */
  soft: number;
  glow: number;
  glowKnee: number;
  glowR: number;
  srcGamma: number;
  /** Its noise, in light (RMS, 1 = full white): new on every line, and in streaks along the source's scan lines; their length (u); how far along the line the video amplifier carries it (u); shot noise. */
  noise: number;
  streak: number;
  streakLen: number;
  noiseAlong: number;
  shot: number;
  /** The processor's oscillator in the video: amplitude (video units), period along the line (u), how far its phase moves from one line to the next (radians). */
  osc: number;
  oscPeriod: number;
  oscSlant: number;
  /** The oscillator and the switch in the drive to the gun too (true), or in the deflection only. */
  oscInZ: boolean;
  /** The switch: where along the sweep it is on (u, from and to), its step in the video's level, the period of its ringing (u). Amplitude 0: none. */
  sw: [number, number];
  swAmp: number;
  swPeriod: number;
  /** The video channel: black, white, gamma after them (the drive's), softness of the clamp and the limit. */
  black: number;
  white: number;
  gamma: number;
  knee: number;
  /**
   * The deflection's two paths. The large signal's stored copy: its band (sigma, u) along the line
   * and across it ([0, 0]: one path, the video through the clamp and `gammaD`); its curve, an
   * exponent and the offset that gives it a finite slope at black. The small signal: its gain (0:
   * none), the reach of its AC coupling along the line (sigma, u) and where it saturates (video units).
   */
  dBlur: [number, number];
  gammaD: number;
  gammaEps: number;
  dFine: number;
  dFineHP: number;
  dFineL: number;
  /**
   * The deflection amplifier along the line, causal: its band (u: two poles of this over root 2),
   * its overshoot and the overshoot's pole (u); its slew rate (u across per u along; 0: none) and
   * the band after it (u). The large-signal band, while `slewRound` is above 0: the band after the
   * slew widens by `slewRound` u for each unit of the steepest slope within `slewWin` u (smoothed over
   * as much), and by `slewTurn` u for each radian by which the trace turns past `slewTurn0` (its
   * mean slope over `slewTurnLen` u before a sample against the mean after it; the largest within
   * `slewTurnWin` u, smoothed over half that), up to `slewMax` u; it is then a causal kernel, t e^-t/tau
   * of the past with tau the band over root 2. With `slewRound` 0 the band after the slew is two
   * poles of `slewBw` over root 2.
   */
  bw: number;
  ring: number;
  ringR: number;
  slew: number;
  slewBw: number;
  slewRound: number;
  slewMax: number;
  slewWin: number;
  slewTurn: number;
  slewTurn0: number;
  slewTurnLen: number;
  slewTurnWin: number;
  /** The deflection electronics' own noise: u RMS, its pole (u along the line; 0: none) and its band (sigma, u). */
  jitter: number;
  jitterTau: number;
  jitterBw: number;
  /**
   * The gun: drive in black, its cut-off and how soft it is, drive added at full video (over the
   * Z channel's own threshold `zOff`) and on a marked line; the Z channel's band along the line (u,
   * one pole); the cathode's flicker (relative RMS), its pole and band (u). The Z amplifier's noise
   * on the drive: fast (RMS, the flicker's band), a slow wander along the line (RMS, its length in
   * u, full width at half height) and a level of its own on every line (RMS).
   */
  z0: number;
  cut: number;
  zKnee: number;
  z1: number;
  zOff: number;
  zMark: number;
  zBw: number;
  zNoise: number;
  zNoiseTau: number;
  zNoiseBw: number;
  zAmp: number;
  zSlow: number;
  zSlowLen: number;
  zLine: number;
  /** The spot (sigma at no current, u) and how it grows with current; the part of it drawn, and the rest, with the tube's focus, spread over the charge (u). */
  spot: number;
  grows: number;
  spotDrawn: number;
  defocus: number;
  /** The phosphor saturates at this (in units of a straight line's peak). How much of the glass's wide halation there is (SPREAD). */
  sat: number;
  haze: number;
  /** The rescan camera: colour of the light, exposure, overall gamma (light on the scan tube to light on the screen), toe, bloom over its knee. */
  phos: RGB;
  expo: number;
  camGamma: number;
  toe: number;
  bloom: number;
  bloomKnee: number;
  /** Share of the frame before still glowing (drawn again, from the frame of footage before, as that frame had it). */
  persist: number;
  /** The rows of the picture outside which it is left black (0..1 down). */
  rows: [number, number];
};

/** The scan processor's numbers for one frame of a shot. What a look leaves out is the study's prototype's default. */
export const scanOf = (v: Video, frame: number): Scan => {
  const upright = v.upright ?? true;
  const w = v.w ?? 1;
  const spot = v.spot ?? 0.75 / REF;
  const spotDrawn = Math.min(spot, SPOT_DRAWN);
  const focus = v.focus ?? 0;
  const mark = v.mark ?? [6, [0, 2]];
  const dBlur = v.dBlur ?? [0, 0];
  const split = dBlur[0] > 0 || dBlur[1] > 0;
  const gamma = v.gamma ?? 0.8;
  return {
    fit: [w * 1600, (v.x ?? 0.5) * 1600, (v.y ?? 0.5) * 1200],
    flip: Boolean(v.flip),
    upright,
    frame: Math.round(frame),
    seed: Math.round(v.seed ?? 0),
    lines: Math.max(2, Math.round(v.lines ?? 240)),
    crawl: v.crawl ?? 1.6,
    period: mark[0],
    mask: mark[1].reduce((m, k) => m | (1 << k), 0),
    amp: v.amp !== undefined ? v.amp * (upright ? 1600 : 1200) : 70,
    step: v.step ?? 0.5,
    soft: v.soft ?? 4,
    glow: v.glow ?? 0.25,
    glowKnee: v.glowKnee ?? 0.5,
    glowR: v.glowR ?? 40,
    srcGamma: v.srcGamma ?? 2.2,
    noise: v.noise ?? 0.0008,
    streak: v.streak ?? 0.0004,
    streakLen: v.streakLen ?? 40,
    noiseAlong: v.noiseAlong ?? 3,
    shot: v.shot ?? 1,
    osc: v.osc ?? 0.02,
    oscPeriod: v.oscPeriod ?? 10,
    oscSlant: v.oscSlant ?? 0.15,
    oscInZ: Boolean(v.oscInZ),
    sw: v.switchAt ?? [0, 0],
    swAmp: v.switchAt ? (v.switchAmp ?? 0.012) : 0,
    swPeriod: v.switchPeriod ?? 8,
    black: v.black ?? 0.08,
    white: v.white ?? 0.32,
    gamma,
    knee: v.knee ?? 0.02,
    dBlur,
    gammaD: v.gammaD ?? (split ? 0.35 : gamma),
    gammaEps: v.gammaEps ?? 0.03,
    dFine: split ? (v.dFine ?? 0) : 0,
    dFineHP: v.dFineHP ?? 12,
    dFineL: v.dFineL ?? 0.08,
    bw: v.bw ?? 2.4,
    ring: v.ring ?? 0.2,
    ringR: v.ringR ?? 5,
    slew: v.slew ?? 3.5,
    slewBw: v.slewBw ?? 1.6,
    slewRound: v.slewRound ?? 1.2,
    slewMax: v.slewMax ?? 18,
    slewWin: v.slewWin ?? 4,
    slewTurn: v.slewTurn ?? 8,
    slewTurn0: v.slewTurn0 ?? 0.35,
    slewTurnLen: v.slewTurnLen ?? 8,
    slewTurnWin: v.slewTurnWin ?? 12,
    jitter: v.jitter ?? 0.6,
    jitterTau: v.jitterTau ?? 6,
    jitterBw: v.jitterBw ?? 0.6,
    z0: v.z0 ?? 0,
    cut: v.cut ?? 0.3,
    zKnee: v.zKnee ?? 0.025,
    z1: v.z1 ?? 3.5,
    zOff: v.zOff ?? 0,
    zMark: v.zMark ?? 0.46,
    zBw: v.zBw ?? 0.5,
    zNoise: v.zNoise ?? 0.3,
    zNoiseTau: v.zNoiseTau ?? 0,
    zNoiseBw: v.zNoiseBw ?? 0.65,
    zAmp: v.zAmp ?? 0.07,
    zSlow: v.zSlow ?? 0.05,
    zSlowLen: v.zSlowLen ?? 60,
    zLine: v.zLine ?? 0.05,
    spot,
    grows: v.grows ?? 0.4,
    spotDrawn,
    defocus: Math.sqrt(Math.max(0, spot * spot - spotDrawn * spotDrawn) + focus * focus),
    sat: v.sat ?? 2,
    haze: v.haze ?? 1,
    phos: v.tint ?? [0.17, 0.5, 1],
    expo: v.expo ?? 36,
    camGamma: v.camGamma ?? 1.45,
    toe: v.toe ?? 0,
    bloom: v.bloom ?? 0.1,
    bloomKnee: v.bloomKnee ?? 2,
    persist: v.persist ?? 0,
    rows: v.band ?? [0, 1],
  };
};
/** Whether the deflection has its two paths (a stored, band-limited copy for the large signal). */
export const splitOf = (s: Scan) => s.dBlur[0] > 0 || s.dBlur[1] > 0;
/** The frame the instrument is handed, in the picture: its width and height (u) and its middle, for a frame of `w` x `h` px. */
export const fitOf = (s: Scan, w: number, h: number): [number, number, number, number] => [s.fit[0], (s.fit[0] * h) / w, s.fit[1], s.fit[2]];

// The numbers go to the engine as one list (the engine's numbers are flat), in this order.
const NUMS = ["upright", "flip", "frame", "seed", "lines", "crawl", "period", "mask", "amp", "step", "soft", "glow", "glowKnee", "glowR", "srcGamma", "noise", "streak", "streakLen", "noiseAlong", "shot", "osc", "oscPeriod", "oscSlant", "oscInZ", "swAmp", "swPeriod", "black", "white", "gamma", "knee", "gammaD", "gammaEps", "dFine", "dFineHP", "dFineL", "bw", "ring", "ringR", "slew", "slewBw", "slewRound", "slewMax", "slewWin", "slewTurn", "slewTurn0", "slewTurnLen", "slewTurnWin", "jitter", "jitterTau", "jitterBw", "z0", "cut", "zKnee", "z1", "zOff", "zMark", "zBw", "zNoise", "zNoiseTau", "zNoiseBw", "zAmp", "zSlow", "zSlowLen", "zLine", "spot", "grows", "spotDrawn", "defocus", "sat", "haze", "expo", "camGamma", "toe", "bloom", "bloomKnee", "persist"] as const;
export const packScan = (s: Scan): number[] => [...NUMS.map((k) => Number(s[k])), ...s.fit, ...s.phos, ...s.rows, ...s.sw, ...s.dBlur];
export const unpackScan = (a: number[]): Scan => {
  const s: Record<string, unknown> = {};
  NUMS.forEach((k, i) => (s[k] = k === "upright" || k === "flip" || k === "oscInZ" ? a[i] > 0.5 : a[i]));
  const n = NUMS.length;
  s.fit = a.slice(n, n + 3);
  s.phos = a.slice(n + 3, n + 6);
  s.rows = a.slice(n + 6, n + 8);
  s.sw = a.slice(n + 8, n + 10);
  s.dBlur = a.slice(n + 10, n + 12);
  return s as Scan;
};

// ------------------------------------------------------------------------------------ the hash
// Noise comes from an integer hash (lowbias32, chained) of what it belongs to: its kind, the cell
// or line and sample, and the frame. The GPU's passes compute the same bits (gl/scan-shaders.ts).
export const mix32 = (x: number) => {
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
};
export const hash4 = (a: number, b: number, c: number, d: number) => mix32(a ^ mix32(b ^ mix32(c ^ mix32(d))));
/** The noise of a frame: one number from the frame and the look's seed. */
export const seedOf = (s: Scan) => (s.frame + 7919 * s.seed) >>> 0;
/** The oscillator's phase on this frame, in turns: it runs free against the frame, so it is new on every one. */
export const phaseOf = (s: Scan) => hash4(6, seedOf(s), 0, 0) / 4294967296;

/** The video map's grid: how far the lines reach across and along (u), and its cells. */
export const gridOf = (s: Scan) => {
  const PC = s.upright ? 1600 : 1200, PA = s.upright ? 1200 : 1600;
  return { PC, PA, GC: PC / TC, GA: PA / TA };
};

/** What is drawn: a part of the picture (u), at S pixels to a unit. The film draws all of it. */
export type Win = { x0: number; y0: number; x1: number; y1: number; S: number };
export const sizeOf = (win: Win) => ({ W: Math.round((win.x1 - win.x0) * win.S), H: Math.round((win.y1 - win.y0) * win.S) });
/**
 * The raster on this frame and the part of it that is drawn. Line i rests at (i + 0.5) spacings
 * plus the crawl, which wraps by whole periods of the marks, so a marked line stays marked. Only the
 * lines that can be pushed into what is drawn are drawn: from `first`, `count` of them. Each runs
 * from `a0` (u along it) for NS samples.
 */
export const rasterOf = (s: Scan, win: Win) => {
  const { PC } = gridOf(s), sp = PC / s.lines, M = s.period;
  const off = (((s.crawl * s.frame) % (M * sp)) + M * sp) % (M * sp);
  const base = off - M * sp;
  const c0 = (s.upright ? win.x0 : win.y0) - OVERRUN, c1 = (s.upright ? win.x1 : win.y1) + s.amp + OVERRUN;
  let first = 0, count = 0;
  for (let i = -M; i < s.lines + M; i++) {
    const ci = (i + 0.5) * sp + base;
    if (ci < c0 || ci > c1 || ci < 0 || ci > PC) continue;
    if (count === 0) first = i;
    count++;
  }
  const a0 = (s.upright ? win.y0 : win.x0) - OVERRUN, a1 = (s.upright ? win.y1 : win.x1) + OVERRUN;
  return { sp, base, first, count, a0, NS: Math.floor((a1 - a0) / s.step + 1e-6) + 1 };
};
/** Charge one step of the sweep leaves, so that a straight line of current 1 peaks at 1 (before the spot grows). */
export const chargeOf = (s: Scan, S: number) => s.spot * S * Math.sqrt(2 * Math.PI) * s.step * S;

// ------------------------------------------------------------------------------------ blurs
// Every spread of light in the model is a Gaussian, done the way a GPU does it cheaply and the
// same way in the JavaScript model: a small one directly, with a kernel of radius ceil(3.2 sigma)
// and the edges held; a wide one on a copy of the field 2^k times coarser (halved k times, each
// time through a 1-3-3-1 filter), blurred there and read back with a cubic B-spline. Both of those
// are blurs too, so the sigma used at the coarse level is what is left once they are taken out. The
// B-spline keeps the slope and the bend of what is read back continuous: nothing that feeds the
// deflection may have corners. Halving by averaging pairs would be cheaper, but it lets through
// enough of what is finer than the coarse level that a point's blur changes by up to 5 per cent of
// its peak as the point moves: a moving highlight would make its glow, and the deflection the glow
// feeds, shimmer. Through 1-3-3-1 that is 0.3 per cent at most.

/** A coarse level is used only while sigma there is at least this many of its cells. */
export const LEVEL_MIN = 4;
/** The deepest level. */
export const LEVEL_MAX = 4;
export type Plan = { k: number; s: number; r: number };
/** How a Gaussian of sigma `s` (cells of the field) is done, going no coarser than `max`. */
export const planOf = (s: number, max = LEVEL_MAX): Plan => {
  if (!(s >= 0.2)) return { k: 0, s: 0, r: 0 };
  let k = 0;
  while (k < max && s / 2 ** (k + 1) >= LEVEL_MIN) k++;
  const added = k > 0 ? (4 ** k - 1) / 4 + 4 ** k / 3 : 0;
  const sk = Math.sqrt(s * s - added) / 2 ** k;
  return { k, s: sk, r: Math.ceil(3.2 * sk) };
};
/** The kernel of a direct Gaussian (unnormalised weights; their sum). */
export const weightsOf = (s: number, r: number) => {
  const w: number[] = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const v = r === 0 ? 1 : Math.exp((-i * i) / (2 * s * s));
    w.push(v);
    sum += v;
  }
  return { w, sum };
};
/** The sum of the squares of a normalised direct Gaussian: what it leaves of white noise's variance. */
export const powerOf = (s: number) => {
  const p = planOf(s, 0);
  const { w, sum } = weightsOf(p.s, p.r);
  return w.reduce((a, v) => a + (v / sum) ** 2, 0);
};

/** An RC as a sum of its first taps (to 1e-7 of its weight): its pole and how many taps (pole 0: none, one tap). */
const RC_TAPS = 512;
export const rcOf = (tau: number, du: number) => {
  const q = tau > 0 ? Math.exp(-du / tau) : 0;
  return { q, taps: q > 0 ? Math.min(RC_TAPS, Math.ceil(Math.log(1e-7) / Math.log(q))) : 1 };
};
/**
 * A noise along each line, sample by sample: white, through an RC of time constant `tau`, then a
 * Gaussian band `bw` (both u), of unit RMS (the RMS it has on average, from its filters).
 */
export const lineNoiseOf = (tau: number, bw: number, step: number) => {
  const { q, taps } = rcOf(tau, step);
  const g = planOf(bw / step, 0);
  const { w, sum } = weightsOf(g.s, g.r);
  // the filter's impulse response: the RC's taps through the Gaussian; white noise keeps the sum of its squares
  const h = new Float64Array(taps + 2 * g.r);
  for (let t = 0; t < taps; t++) for (let k = 0; k < w.length; k++) h[t + k] += (q > 0 ? (1 - q) * q ** t : 1) * (w[k] / sum);
  const power = h.reduce((a, v) => a + v * v, 0);
  return { q, taps, g, norm: 1 / Math.sqrt(power) };
};

/** Cubic B-spline weights of the four neighbours of a point a fraction f past the second. */
export const bspline = (f: number) => {
  const f2 = f * f, f3 = f2 * f;
  return [(1 - 3 * f + 3 * f2 - f3) / 6, (4 - 6 * f2 + 3 * f3) / 6, (1 + 3 * f + 3 * f2 - 3 * f3) / 6, f3 / 6];
};
/** Coarse samples of the Z amplifier's slow wander on a line of NS samples (two to spare, for the B-spline at the end). */
export const slowCells = (NS: number) => Math.ceil(NS / SLOW_STEP) + 2;
/**
 * The Z amplifier's slow wander along a line: white on a row SLOW_STEP times coarser than the
 * line's samples, a Gaussian there, read back with a cubic B-spline, so that the whole is a
 * Gaussian band of `len` u (full width at half height); of unit RMS on average over where a sample
 * falls in a coarse cell (the coarse noise's correlation through the spline's weights).
 */
export const slowNoiseOf = (len: number, step: number) => {
  const total = len / 2.355 / step;
  const g = planOf(Math.sqrt(Math.max(0, total * total - (SLOW_STEP * SLOW_STEP) / 3)) / SLOW_STEP, 0);
  const { w, sum } = weightsOf(g.s, g.r);
  const R = (d: number) => {
    let a = 0;
    for (let i = 0; i + Math.abs(d) < w.length; i++) a += w[i] * w[i + Math.abs(d)];
    return a / (sum * sum);
  };
  let p = 0;
  for (let j = 0; j < SLOW_STEP; j++) {
    const t = (j + 0.5) / SLOW_STEP - 0.5, b = bspline(t - Math.floor(t));
    for (let a = 0; a < 4; a++) for (let c = 0; c < 4; c++) p += b[a] * b[c] * R(a - c);
  }
  return { g, norm: 1 / Math.sqrt(p / SLOW_STEP) };
};
/**
 * The deflection's filters along the line, each a pole q (of time constant tau, u) per sample: the
 * amplifier's two (each of bw over root 2), its overshoot's, the Z channel's (and its taps, to 1e-7
 * of its weight), and after the slew rate, when there is no large-signal band, two of slewBw over
 * root 2 as a sum of taps: (t + 1) q^t, to 1e-7 of their weight.
 */
export const polesOf = (s: Scan) => {
  const q = (tau: number) => (tau > 0 ? Math.exp(-s.step / tau) : 0);
  const z = rcOf(s.zBw, s.step);
  const qb = q(s.slewBw / Math.SQRT2);
  let tb = 1;
  while (tb < CAUSAL_MAX && qb > 0 && qb ** tb * (tb * (1 - qb) + 1) > 1e-7) tb++;
  return { q1: q(s.bw / Math.SQRT2), qr: q(s.ringR), qz: z.q, zTaps: z.taps, qb, bTaps: tb };
};

/**
 * What follows the slew rate: `mode` 0 nothing (no slew rate), 1 two poles of slewBw (no
 * large-signal band), 2 the large-signal band; its windows in samples (the steepest slope's, the
 * turn's two, the largest turn's) and its two smoothings.
 */
export const bandOf = (s: Scan) => ({
  mode: !(s.slew > 0) ? 0 : s.slewRound > 0 ? 2 : s.slewBw > 0 ? 1 : 0,
  w: Math.round(s.slewWin / s.step),
  wl: Math.max(1, Math.round(s.slewTurnLen / s.step)),
  wt: Math.round(s.slewTurnWin / s.step),
  g1: planOf(s.slewWin / s.step, 0),
  g2: planOf(s.slewTurnWin / 2 / s.step, 0),
});

/** The source camera's noise: the RC the video amplifier is, the blurs that shape it, and what makes each of unit RMS. And the noises along the lines. */
export const noisePlan = (s: Scan) => {
  const { q, taps } = rcOf(s.noiseAlong, TA);
  const rcPower = q > 0 ? (1 - q) / (1 + q) : 1;
  const sl = s.streakLen / 2.355;
  // fine: across a little, then the RC; streaks: along the picture's rows, which run across an upright raster and along a level one
  const fineX = 0.5, streakX = s.upright ? sl / TC : 0.5, streakA = s.upright ? 0 : sl / TA;
  const fineNorm = 1 / Math.sqrt(powerOf(fineX) * rcPower);
  const streakNorm = 1 / Math.sqrt(powerOf(streakX) * (s.upright ? rcPower : powerOf(streakA)));
  return {
    q,
    taps,
    fineX,
    streakX,
    streakA,
    streakRc: s.upright,
    fineNorm,
    streakNorm,
    jitter: lineNoiseOf(s.jitterTau, s.jitterBw, s.step),
    flicker: lineNoiseOf(s.zNoiseTau, s.zNoiseBw, s.step),
    amp: lineNoiseOf(0, s.zNoiseBw, s.step),
    slow: slowNoiseOf(s.zSlowLen, s.step),
  };
};

/**
 * The dub: the instrument's picture recorded on a VHS deck, played into a second deck and recorded
 * again, N times, and what is left of it shown. NTSC, SP. See `dub.ts` for the deck's passes on the
 * GPU and `dub-stage.ts` for how the engine runs them. The shaders were written against a model of
 * the same arithmetic on the CPU and checked against it; that model is not in this repository.
 *
 * This file is what is worked out on the CPU, once per tape or once per frame: the deck's numbers,
 * its filters as tables of taps, the decks of a dub, the timing of every line, and where the tape's
 * lines lie on the picture.
 *
 * The signal is held as one row per scan line (480 visible lines, the two fields interleaved: row r
 * is line (r >> 1) + 21 of field r & 1), 760 samples a line at four times the colour subcarrier
 * (14.318 MHz, 69.8 ns a sample), luminance Y (black 0, white 1) and chrominance I, Q.
 */

export const FSC = 315e6 / 88;
export const FS = 4 * FSC;
/** Samples per active line (53.1 µs), visible lines. */
export const W = 760, H = 480;
export const US = FS / 1e6;
/** The picture the stage reads and writes, in the units its geometry is given in (the signal's size). */
export const PW = 1600, PH = 1200;
const FIELD = 263, VIS0 = 21;

/**
 * What a shot asks for (`look.dub`). Absent, or `gens` 0: the stage does not run.
 */
export type Dub = {
  /**
   * Where the tape is. "picture" (the default): on the picture the shot's instrument made, between
   * it and the tube. "source": on the frame of footage, before the instrument reads it, as when the
   * camera's picture was taped and the tape played into the instrument; the instrument then reads
   * the taped frame (and the taped frame before it, if it reads that too). A shot with no
   * instrument has only its picture to tape.
   */
  at?: "picture" | "source";
  /** Generations: 1 is a tape recorded once and played; 3.4 is three copies and a fourth made on decks only 0.4 as bad. */
  gens: number;
  /** 0..1 how worn the tapes and heads are: dropouts, and how much the heads lose at the white end (0.3). */
  wear?: number;
  /** The decks' sharpness circuits (0.035). */
  sharp?: number;
  /** A scale on the tape's noise, of the luminance and of the colour (1). */
  noise?: number;
  /** The tape's lines run down the picture: the camera, or the monitor it was filmed off, was on its side (false). */
  turned?: boolean;
  /** Frames a pattern of noise is held for (1). */
  step?: number;
  /** Which tapes and decks: each seed is another set (1). */
  seed?: number;
  /**
   * A fault the film strikes on this frame, played on this tape instead of drawn by the film's
   * signal (a scan shot's tape at the source: see film.ts): its strength, 0..1 (0, or unset: none).
   * Set by the film, frame by frame, not by a look.
   */
  struck?: number;
  /**
   * What a struck frame does to the tape, for each unit of the strike's strength a: the deck's line
   * jitter, its rate of dropouts and of FM clicks times 1 + k a, and the wear raised by k a (to 1 at
   * most). Each 0, or unset: that number is left alone. The drum's wobble, the tape's flutter and the
   * heads' skew are not touched: they move whole fields.
   */
  strike?: Partial<Strike>;
};
export type Strike = { jitter: number; drops: number; clicks: number; wear: number };
/**
 * A dub's numbers on its frame, struck or not: the decks' wear and their dropout and click rates
 * (as factors), and the deck numbers its time base is worked out with.
 */
export const struckOf = (d: Dub) => {
  const a = Math.max(0, d.struck ?? 0), k = d.strike ?? {};
  const wear = d.wear ?? 0.3;
  return {
    wear: a > 0 && k.wear ? Math.min(1, wear + k.wear * a) : wear,
    drops: 1 + (k.drops ?? 0) * a,
    clicks: 1 + (k.clicks ?? 0) * a,
    D: k.jitter && a > 0 ? { ...DECK, jitter: DECK.jitter * (1 + k.jitter * a) } : DECK,
  };
};

// ---------------------------------------------------------------------------------------- the deck
/**
 * Numbers of the deck and the tape. (spec): published for VHS; (vhs-decode): from the open decoder's
 * NTSC parameters; (est.): my estimate for a consumer deck of the eighties. All for SP.
 */
export const DECK = {
  // FM: black (7.5 IRE) at 3.74 MHz, peak white 4.4 MHz (spec)
  fPerUnit: 0.66e6,
  // main emphasis: a shelf of +14 dB, zero 122 kHz, pole 612 kHz (vhs-decode)
  preGain: 5,
  tau2: FS / (2 * Math.PI * 612e3),
  tau1: FS / (2 * Math.PI * 122.4e3),
  // sub-emphasis: a large boost is compressed (est.)
  subKnee: 0.6,
  // clip levels of the emphasised signal, units of Y (est.)
  whiteClip: 1.7,
  darkClip: -0.55,
  // the modulator's tuning curve bends at the white end: a deviation this much short at peak white, growing as the square above `bendFrom` (est.; decks are specified to a few per cent of linearity)
  whiteBend: 0.03,
  bendFrom: 0.4,
  // luminance: record low-pass, chroma trap (half width), the head and tape's gradual loss (-3 dB), playback low-pass (est.)
  recLP: [2, 4.5e6] as [number, number],
  trap: 0.3e6,
  fmLP: 2.7e6,
  playLP: [3, 4.0e6] as [number, number],
  // sharpness: a delay-line aperture corrector, 8 samples (560 ns) (est.)
  sharpDelay: 8,
  sharp: 0.035,
  // noise canceller: detail above 1 MHz smaller than nrCore is taken out, by nrAmount (est.)
  nrBand: 1.0e6,
  nrCore: 0.01,
  nrAmount: 0.5,
  // colour under at 629 kHz, ±500 kHz (spec); its filter, record and playback (est.)
  chromaLP: [3, 0.55e6] as [number, number],
  chromaLate: 1.7,
  chromaLimit: 0.5,
  // noise: FM noise before de-emphasis, colour-under noise (est.)
  fmNoise: 0.19,
  chromaNoise: 0.09,
  // the head's response falls toward the white end: the carrier is weaker by e every 1/headRoll units, x (1 + wear) (est.)
  headRoll: 0.25,
  // FM clicks: at most this many a sample where the carrier is gone; each one cycle slipped, area FS / fPerUnit (two or
  // three only where it is all but gone, under clickDeep)
  clickRate: 0.06,
  clickDeep: 0.15,
  // dropouts a field a generation, at wear 0.3; mean length (µs); samples before the compensator takes over (est.)
  dropRate: 0.35,
  dropLen: 3.0,
  docDelay: 4,
  // the compensator takes over where a dropout has taken half the carrier (-6 dB): decks set it above the FM threshold,
  // so that what is left of a dropout it lets through is noise, and a click only where a weak stretch meets bright
  docAt: 0.5,
  // time base, samples (est.): line jitter (correlated over four lines), the drum's wobble (a field long), the tape's
  // flutter, the tension field by field, the two heads apart; the line the heads change on (spec), the envelope there
  jitter: 0.3,
  wander: 3.0,
  flutter: 0.35,
  skew: 6,
  headSkew: 0.1,
  switchLine: 256,
  switchEnv: 0.7,
  // the television's line oscillator, lines (est.)
  pll: 22,
  // levels, deck to deck (est.)
  gainDrift: 0.02,
  blackDrift: 0.012,
  setupError: 0.03,
  chromaGain: 0.98,
  hueDrift: 3,
  // the read-out's aperture: a gaussian, sigma along the line (samples) and across the lines (rows)
  aperture: [0.45, 0.5] as [number, number],
};
export type DeckNumbers = typeof DECK;

// -------------------------------------------------------------------------------------- the hash
// An integer hash, the same bits here and in the shaders: every random thing is a hash of (sample,
// row, frame, salt), so any frame can be made alone, in any order.
export const hu = (a: number, b: number, c: number, d: number) => {
  let h = (Math.imul(a >>> 0, 0x8da6b343) ^ Math.imul(b >>> 0, 0xd8163841) ^ Math.imul(c >>> 0, 0xcb1ab31f) ^ Math.imul(d >>> 0, 0x165667b1)) >>> 0;
  h = (Math.imul(h, 747796405) + 2891336453) >>> 0;
  const w = Math.imul((h >>> ((h >>> 28) + 4)) ^ h, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
};
export const u01 = (a: number, b: number, c: number, d: number) => (hu(a, b, c, d) >>> 8) / 16777216;
export const gauss = (a: number, b: number, c: number, d: number) => {
  const u = Math.max(u01(a, b, c, d), 1 / 16777216), v = u01(a, b, c, d + 1);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307179586 * v);
};
/** What each hash is for (the low byte of the salt). */
export const P = { W: 2, CLICK: 4, CSIGN: 5, CCYC: 6, CAMP: 7, NI: 8, NQ: 10, DROP: 12, DSTART: 13, DLEN: 14, DDEPTH: 15, DNOISE: 16, DECK: 20, TBF: 40, TBJ: 42 };
export const saltOf = (seed: number, g: number, p: number) => ((((seed & 0xffff) << 16) | ((g & 0xff) << 8) | p) >>> 0);

// ----------------------------------------------------------------------------------------- filters
/** A filter: y[x] = sum of w[j] * s[x + o[j]]. */
export type Taps = { o: number[]; w: number[] };
const delta = (): Taps => ({ o: [0], w: [1] });
const combine = (pairs: [number, number][]): Taps => {
  const m = new Map<number, number>();
  for (const [o, w] of pairs) m.set(o, (m.get(o) ?? 0) + w);
  const ks = [...m.keys()].sort((p, q) => p - q);
  return { o: ks, w: ks.map((k) => m.get(k)!) };
};
const conv = (a: Taps, b: Taps) => {
  const pairs: [number, number][] = [];
  a.o.forEach((oa, i) => b.o.forEach((ob, j) => pairs.push([oa + ob, a.w[i] * b.w[j]])));
  return combine(pairs);
};
const add = (a: Taps, b: Taps, ka = 1, kb = 1) => combine([...a.o.map((o, i) => [o, ka * a.w[i]] as [number, number]), ...b.o.map((o, i) => [o, kb * b.w[i]] as [number, number])]);
const trim = (a: Taps, eps = 1e-5): Taps => {
  const o: number[] = [], w: number[] = [];
  a.o.forEach((k, i) => { if (Math.abs(a.w[i]) > eps) { o.push(k); w.push(a.w[i]); } });
  return { o, w };
};
const scale = (a: Taps, k: number): Taps => ({ o: [...a.o], w: a.w.map((v) => v * k) });
/** Response of a filter at f Hz. */
export const resp = (a: Taps, f: number) => {
  let re = 0, im = 0;
  a.o.forEach((o, i) => { const p = (2 * Math.PI * f * o) / FS; re += a.w[i] * Math.cos(p); im += a.w[i] * Math.sin(p); });
  return Math.hypot(re, im);
};
/** An analogue Butterworth low-pass, bilinear and prewarped: causal (it rings after an edge), moved back by its delay at DC. */
const butter = (order: number, fc: number, n = 64): Taps => {
  const K = Math.tan((Math.PI * fc) / FS);
  const secs: number[][] = [];
  for (let k = 0; k < Math.floor(order / 2); k++) {
    const q = 1 / (2 * Math.cos((Math.PI * (2 * k + 1)) / (2 * order)));
    const nrm = 1 / (1 + K / q + K * K), b0 = K * K * nrm;
    secs.push([b0, 2 * b0, b0, 2 * (K * K - 1) * nrm, (1 - K / q + K * K) * nrm]);
  }
  if (order % 2) { const b0 = K / (1 + K); secs.push([b0, b0, 0, (K - 1) / (K + 1), 0]); }
  let x = new Float64Array(n);
  x[0] = 1;
  for (const [b0, b1, b2, a1, a2] of secs) {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = b0 * x[i] + b1 * (x[i - 1] ?? 0) + b2 * (x[i - 2] ?? 0) - a1 * (y[i - 1] ?? 0) - a2 * (y[i - 2] ?? 0);
    x = y;
  }
  let s = 0, m = 0;
  for (let i = 0; i < n; i++) { s += x[i]; m += i * x[i]; }
  const d = Math.round(m / s);
  return trim({ o: [...x].map((_, k) => d - k), w: [...x].map((v) => v / s) });
};
/** A gaussian low-pass, 0.707 at f3 Hz. */
const gaussLP = (f3: number): Taps => {
  const sig = (0.1325 / f3) * FS, r = Math.ceil(sig * 3.5), o: number[] = [], w: number[] = [];
  let s = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp((-0.5 * k * k) / (sig * sig)); o.push(k); w.push(v); s += v; }
  return { o, w: w.map((v) => v / s) };
};
/** A one-pole low-pass of time constant tau samples, causal, unity at DC. */
const onePole = (tau: number, n: number): Taps => {
  const a = Math.exp(-1 / tau), o: number[] = [], w: number[] = [];
  let s = 0;
  for (let k = 0; k < n; k++) { o.push(-k); w.push((1 - a) * a ** k); s += (1 - a) * a ** k; }
  return { o, w: w.map((v) => v / s) };
};

/** The deck's filters. */
export const filters = (D: DeckNumbers = DECK) => {
  // record: the trap (a band-pass round 3.58 MHz taken away), the low-pass, the head and tape
  const base = gaussLP(D.trap);
  const trap = add(delta(), { o: base.o, w: base.o.map((k, i) => 2 * base.w[i] * Math.cos((Math.PI * k) / 2)) }, 1, -1);
  const Ky = trim(conv(conv(butter(D.recLP[0], D.recLP[1]), trap), gaussLP(D.fmLP)));
  // pre-emphasis boost: (preGain - 1) x (signal - its one-pole low-pass at tau2)
  const Kb = trim(conv(scale(add(delta(), onePole(D.tau2, 28), 1, -1), D.preGain - 1), Ky));
  // de-emphasis: 1/preGain of the signal plus the rest through a one-pole at tau1 (causal: a comet's tail)
  const De = add(scale(delta(), 1 / D.preGain), scale(onePole(D.tau1, 100), 1 - 1 / D.preGain));
  // colour under, record and playback
  const Kc = butter(D.chromaLP[0], D.chromaLP[1], 96);
  // playback: low-pass; the sharpness circuit is linear in its gain k, so it is two filters, P0 + k P1
  const playLP = butter(D.playLP[0], D.playLP[1]);
  const P0 = playLP;
  const P1 = trim(conv({ o: [-D.sharpDelay, 0, D.sharpDelay], w: [-0.5, 1, -0.5] }, playLP));
  const Khf = trim(conv(add(delta(), gaussLP(D.nrBand), 1, -1), playLP));
  // the broadcast's colour: I to 1.3 MHz, Q to 0.5 MHz
  const KI = gaussLP(1.3e6), KQ = gaussLP(0.5e6);
  return { Ky, Kb, De, Kc, P0, P1, Khf, KI, KQ };
};

/** Filters laid on one run of offsets, lo..hi, as dense tables (zero where a filter has no tap). */
export type Dense = { lo: number; hi: number; w: number[][] };
export const dense = (list: Taps[]): Dense => {
  const lo = Math.min(...list.map((t) => Math.min(...t.o))), hi = Math.max(...list.map((t) => Math.max(...t.o)));
  return { lo, hi, w: list.map((t) => { const a = new Array(hi - lo + 1).fill(0); t.o.forEach((o, i) => (a[o - lo] += t.w[i])); return a; }) };
};
/** The tables each pass runs: A record (Ky, Kb, Kc), B playback (De, Kc), C video (P0, P1, Khf), and the broadcast's I and Q. */
export const tables = (D: DeckNumbers = DECK) => {
  const K = filters(D);
  return { A: dense([K.Ky, K.Kb, K.Kc]), B: dense([K.De, K.Kc]), C: dense([K.P0, K.P1, K.Khf]), IQ: dense([K.KI, K.KQ]) };
};
export type Tables = ReturnType<typeof tables>;

// ---------------------------------------------------------------------------------- the decks
export type Deck = {
  g: number;
  /** How much of a generation this one is (1; the last of a fractional dub less). */
  f: number;
  gain: number;
  black: number;
  cgain: number;
  hue: number;
  late: number;
  sharp: number;
  mismatch: number;
  skewHead: number;
  skew0: number;
  switchAt: number;
  ph: [number, number];
  period: number;
  wear: number;
  noise: number;
  /** Factors on the deck's rates of dropouts and of FM clicks (1; raised on a struck frame). */
  drops: number;
  clicks: number;
};
/** The decks of a dub: each generation a recorder and a player with their own small errors, fixed for the tape (`seed`). */
export const decksOf = (n: number, seed = 1, o: { wear?: number; sharp?: number; noise?: number; drops?: number; clicks?: number } = {}, D: DeckNumbers = DECK): Deck[] => {
  const out: Deck[] = [];
  const full = Math.floor(n), part = n - full;
  for (let g = 1; g <= Math.ceil(n); g++) {
    const salt = saltOf(seed, g, P.DECK);
    const z = (k: number) => gauss(k, g, 7, salt);
    const u = (k: number) => u01(k, g, 9, salt);
    out.push({
      g,
      f: g <= full ? 1 : part,
      gain: 1 + D.gainDrift * z(1),
      black: D.blackDrift * z(2) + (u(1) < 0.25 ? D.setupError * Math.sign(z(3)) : 0),
      cgain: D.chromaGain * (1 + 0.03 * z(4)),
      hue: (D.hueDrift * z(5) * Math.PI) / 180,
      late: D.chromaLate * (1 + 0.3 * z(6)),
      sharp: (o.sharp ?? D.sharp) * (1 + 0.15 * z(7)),
      mismatch: 0.08 * z(8),
      skewHead: D.headSkew * z(9),
      skew0: D.skew * z(10),
      switchAt: D.switchLine + Math.round(1.2 * z(11)),
      ph: [u(2) * 6.283, u(3) * 6.283],
      period: 24 + 40 * u(4),
      wear: o.wear ?? 0.3,
      noise: o.noise ?? 1,
      drops: o.drops ?? 1,
      clicks: o.clicks ?? 1,
    });
  }
  return out;
};

// --------------------------------------------------------------------------------- the time base
/**
 * The timing of every line, in samples: what each playback adds (the heads, the drum, the tape,
 * jitter), summed over the generations, since a recorder records the timing it is given. `cum[g]`
 * is the timing after g generations (the comb and the compensator of generation g lay one line on
 * another with it); `shown` is what the television shows of the last, after its line oscillator
 * has followed what it can: the top of each field leans (the flag), the lines after the heads
 * change over are pushed aside, and verticals wander.
 */
export const timeBase = (decks: Deck[], nf: number, seed = 1, D: DeckNumbers = DECK) => {
  const G = decks.length;
  const cum = Array.from({ length: G + 1 }, () => new Float64Array(H));
  const shown = new Float64Array(H);
  const cw = [1, 0.75, 0.45, 0.2];
  for (let fd = 0; fd < 2; fd++) {
    const F = 2 * nf + fd;
    const lines: [number, number][] = [];
    for (const FF of [F - 1, F]) for (let l = 0; l < FIELD; l++) lines.push([FF, l]);
    const T = lines.map(() => new Float64Array(G + 1));
    lines.forEach(([FF, l], i) => {
      let acc = 0;
      decks.forEach((dk, gi) => {
        // which head reads this line: the field's own until the switch, then the next field's
        const fieldOf = l < dk.switchAt ? FF : FF + 1;
        const head = fieldOf & 1 ? 1 : -1;
        const sk = dk.skewHead * head + dk.skew0 + D.skew * 0.5 * gauss(fieldOf + 4, 0, 1, saltOf(seed, dk.g, P.TBF));
        const abs = FF * 262.5 + l;
        // the drum turns once a frame and each head draws a field: its wobble is the same for both fields at the same
        // height; the tape's flutter is faster and is not
        const wander = D.wander * Math.sin((6.2832 * abs) / 262.5 + dk.ph[0]) + D.flutter * Math.sin((6.2832 * abs) / dk.period + dk.ph[1]);
        const idx = (FF + 4) * FIELD + l;
        let j = 0;
        for (let m = 0; m < 4; m++) j += cw[m] * gauss(idx - m, 0, 2, saltOf(seed, dk.g, P.TBJ));
        j *= D.jitter / 1.36;
        acc += dk.f * (sk + wander + j);
        T[i][gi + 1] = acc;
      });
    });
    let L = T[0][G];
    lines.forEach(([FF, l], i) => {
      L += (T[i][G] - L) / D.pll;
      if (FF !== F || l < VIS0 || l >= VIS0 + H / 2) return;
      const r = 2 * (l - VIS0) + fd;
      shown[r] = T[i][G] - L;
      for (let g = 0; g <= G; g++) cum[g][r] = T[i][g];
    });
  }
  return { cum, shown };
};

// ---------------------------------------------------------------------------------- geometry
/**
 * Where the tape lies on the picture (in picture pixels of a 1600 x 1200 picture; a pixel i covers
 * i..i+1). Upright: the tape's lines run across, 480 rows down the picture. Turned: its lines run
 * down the picture and its 480 rows across it; the tape's 4:3 frame, on its side, covers the
 * picture, so a little more than half of each line is in it.
 */
export const geometry = (turned: boolean) => {
  const rowPitch = turned ? PW / H : PH / H;
  const samplePitch = turned ? (PW * 4) / 3 / W : PW / W;
  const along = turned ? PH : PW;
  return { turned, rowPitch, samplePitch, origin: along / 2 - (W / 2) * samplePitch };
};
export type Geometry = ReturnType<typeof geometry>;

// ---------------------------------------------------------------------------------- per frame
/** What the engine is handed for a frame of a shot that asks for a tape. */
export type DubInput = {
  at: "picture" | "source";
  gens: number;
  nf: number;
  seed: number;
  turned: boolean;
  decks: Deck[];
  /** The timing: H x (G + 2) floats, the rows cum[0..G] and then shown. */
  tb: Float32Array;
  /**
   * A tape at the source: what it played a frame earlier, for an instrument that also reads the
   * frame of footage before this one (its own noise, its own timing). Worked out afresh here, so
   * that no frame depends on another having been drawn.
   */
  before?: DubInput | null;
};
export const dubInput = (d: Dub | null | undefined, frame: number, withBefore = true): DubInput | null => {
  if (!d || !(d.gens > 0)) return null;
  const seed = d.seed ?? 1;
  const nf = Math.floor(frame / Math.max(1, d.step ?? 1));
  const st = struckOf(d);
  const decks = decksOf(d.gens, seed, { ...d, ...st });
  const { cum, shown } = timeBase(decks, nf, seed, st.D);
  const G = decks.length;
  const tb = new Float32Array(H * (G + 2));
  for (let g = 0; g <= G; g++) tb.set(cum[g], g * H);
  tb.set(shown, (G + 1) * H);
  const at = d.at ?? "picture";
  // the frame before is played as the tape played it, not struck (a strike is this frame's)
  return { at, gens: d.gens, nf, seed, turned: Boolean(d.turned), decks, tb, before: at === "source" && withBefore ? dubInput({ ...d, struck: 0 }, frame - 1, false) : null };
};

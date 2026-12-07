import { SCAN_PROGRAMS, type ScanProgram } from "./scan-shaders";
import { CAM_BLOOM, LEVEL_MAX, SLEW_CHUNK, TA, TC, TRACE_ROW, bandOf, chargeOf, fitOf, gridOf, noisePlan, phaseOf, planOf, polesOf, rasterOf, seedOf, sizeOf, slowCells, splitOf, spreadOf, weightsOf, type Plan, type Scan, type Win } from "../video/scan";

/**
 * The scan processor on the GPU (the machine is described in ../video/scan.ts, its passes in
 * ./scan-shaders.ts). For a frame of footage:
 *
 *   the video map         the frame through the source camera, its noise, the processor's video
 *                         input and the deflection's two paths, on a grid laid along the raster
 *                         (float, small)
 *   the line noises       the deflection's, the cathode's and the Z amplifier's, sample by sample
 *                         along each line
 *   along the lines       the deflection's amplifier, overshoot, slew rate and large-signal band,
 *                         and the Z channel's pole: filters in time, causal, each line from its start
 *   the trace             where the beam is at every sample of every line, and its current
 *   the beam              one instanced quad per step of the sweep, added into a float buffer
 *   development           phosphor, the spread of light, the rescan camera: the picture handed
 *                         over, into the shot's tVideo (which is SCAN_RES times the signal)
 *
 * Everything is made afresh from the frame of footage and the frame's number; nothing is kept
 * from one frame to the next. The frame of footage before can be drawn too, fainter, as the frame
 * before had it (`persist`): a phosphor and a rescan tube that have not let go of it.
 *
 * It needs float buffers (EXT_color_buffer_float). The beam is added into a 32-bit float buffer
 * where the GPU can blend into one (EXT_float_blend), else into a 16-bit one.
 */

export type Tex = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number; fmt: number };
/** Where the picture goes: a framebuffer and its size. */
export type ScanTarget = { fbo: WebGLFramebuffer | null; w: number; h: number };
/**
 * A frame of footage and its size in px (the size the texture has: WebGL cannot be asked it).
 * `luma`: the texture is luma in one channel (the tape's at the source, as it plays back), else RGB.
 */
export type ScanSource = { tex: WebGLTexture; w: number; h: number; luma?: boolean };
export type Scanner = {
  /** Draw one frame. `win` is the part of the picture drawn and its scale (default: all of it, filling `out`). */
  draw: (s: Scan, src: ScanSource, prev: ScanSource | null, out: ScanTarget, win?: Win) => void;
  /** Whether the beam is added in 32-bit floats (or 16). */
  full: boolean;
  /** The charge buffer of the last frame drawn (for the conformance test). */
  charge: () => Tex | null;
};

/**
 * Where each cell of the map lies on a frame of `w` x `h` px, for the raw pass to work out exactly:
 * on each axis of the frame, px = slope * (cell + 0.5) + offset (the model's arithmetic, in doubles
 * here). The slope goes as a part of 11 significant bits, whose product with any cell's middle (13
 * bits) a 32-bit float holds exactly, and the rest; the offset as whole px and a fraction. The
 * frame's x runs along the lines of a level raster and across those of an upright one.
 */
const placement = (s: Scan, w: number, h: number) => {
  const [cw, ch, cx, cy] = fitOf(s, w, h);
  const axis = (T: number, n: number, size: number, mid: number, flip: boolean) => {
    let A = (T * n) / size, B = 0.5 * n - 0.5 - (mid * n) / size;
    if (flip) [A, B] = [-A, n - 1 - B];
    const k = 2 ** (9 - Math.floor(Math.log2(Math.abs(A))));
    const hi = Math.round(A * k) / k, bq = Math.floor(B);
    return [hi, A - hi, bq, B - bq];
  };
  return { uPx: axis(s.upright ? TC : TA, w, cw, cx, s.flip), uPy: axis(s.upright ? TA : TC, h, ch, cy, false), uSize: [w, h] };
};

// the passes' integer numbers
const INTS = new Set(["uMode", "uDir", "uRad", "uMap", "uSeed", "uRx", "uTaps", "uStreakRc", "uRa", "uNS", "uK", "uK0", "uK1", "uK2", "uK3", "uN", "uF", "uFirst", "uMark", "uUpright", "uCh", "uOscZ", "uLuma", "uSplit", "uKb", "uKv", "uNC", "uZT", "uWins", "uBR", "uBT"]);
type Val = number | number[];
type Chan = { sx: number; sy: number; from: number };
type Field = { tex: Tex; kx: number; ky: number };

/**
 * `half`: add the beam in 16-bit floats even where 32-bit ones can be blended. `peek`: handed each
 * stage's buffer before it is let go (the conformance test reads them back).
 */
export const createScanner = (gl: WebGL2RenderingContext, opts: { half?: boolean; peek?: (stage: "map" | "lines" | "slow" | "line" | "band" | "trace", t: Tex) => void } = {}): Scanner => {
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("The scan processor (gl/scan.ts) needs float buffers (EXT_color_buffer_float), which this GPU does not offer.");
  const full = !opts.half && Boolean(gl.getExtension("EXT_float_blend"));
  const R32F = gl.R32F, RG32F = gl.RG32F, RGBA32F = gl.RGBA32F, R16F = gl.R16F, RGBA16F = gl.RGBA16F;
  const fmtE = full ? R32F : R16F;

  // ---- programs
  const shader = (type: number, src: string, name: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Scan shader "${name}" did not compile:\n${gl.getShaderInfoLog(sh)}`);
    return sh;
  };
  const progs = {} as Record<ScanProgram, { p: WebGLProgram; loc: (n: string) => WebGLUniformLocation | null; samplers: string[] }>;
  for (const name of Object.keys(SCAN_PROGRAMS) as ScanProgram[]) {
    const [vs, fs] = SCAN_PROGRAMS[name];
    const p = gl.createProgram()!;
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs, name));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs, name));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Scan shader "${name}" did not link:\n${gl.getProgramInfoLog(p)}`);
    const locs = new Map<string, WebGLUniformLocation | null>();
    const loc = (n: string) => {
      if (!locs.has(n)) locs.set(n, gl.getUniformLocation(p, n));
      return locs.get(n)!;
    };
    const samplers: string[] = [];
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(p, i)!;
      if (u.type === gl.SAMPLER_2D) samplers.push(u.name);
    }
    progs[name] = { p, loc, samplers };
  }
  // the passes make their triangles from the vertex's number: they read no attributes
  const vao = gl.createVertexArray()!;
  // what a pass's unused sampler reads (never the buffer it draws into)
  const dummy = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texStorage2D(gl.TEXTURE_2D, 1, R32F, 1, 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // ---- buffers, kept and handed out again by size and format
  const free = new Map<string, Tex[]>();
  const keyOf = (w: number, h: number, fmt: number) => `${w}x${h}/${fmt}`;
  const take = (w: number, h: number, fmt: number): Tex => {
    const t = free.get(keyOf(w, h, fmt))?.pop();
    if (t) return t;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`The scan processor could not make a float buffer of ${w}x${h} (format 0x${fmt.toString(16)}) on this GPU.`);
    return { fbo, tex, w, h, fmt };
  };
  const give = (...ts: (Tex | Field | null | undefined)[]) => {
    for (const x of ts) {
      if (!x) continue;
      const t = "kx" in x ? x.tex : x;
      const k = keyOf(t.w, t.h, t.fmt);
      if (!free.has(k)) free.set(k, []);
      free.get(k)!.push(t);
    }
  };

  // ---- one full-screen pass
  const set = (P: (typeof progs)[ScanProgram], n: string, v: Val) => {
    const l = P.loc(n);
    if (!l) return;
    if (n === "uPick") gl.uniformMatrix4fv(l, false, v as number[]);
    else if (typeof v === "number") INTS.has(n) ? gl.uniform1i(l, v) : gl.uniform1f(l, v);
    else if (INTS.has(n)) (v.length === 2 ? gl.uniform2iv : v.length === 3 ? gl.uniform3iv : gl.uniform4iv).call(gl, l, v);
    else (v.length === 2 ? gl.uniform2fv : v.length === 3 ? gl.uniform3fv : gl.uniform4fv).call(gl, l, v);
  };
  const use = (name: ScanProgram, tex: Record<string, WebGLTexture>, u: Record<string, Val>) => {
    const P = progs[name];
    gl.useProgram(P.p);
    P.samplers.forEach((n, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex[n] ?? dummy);
      gl.uniform1i(P.loc(n), unit);
    });
    for (const n in u) set(P, n, u[n]);
  };
  const run = (name: ScanProgram, to: { fbo: WebGLFramebuffer | null; w: number; h: number }, tex: Record<string, WebGLTexture>, u: Record<string, Val>) => {
    use(name, tex, u);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    gl.viewport(0, 0, to.w, to.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  // ---- Gaussians, as ../video/scan.ts plans them
  const kernels = (plans: Plan[]) => {
    const pad = <T>(a: T[], v: T) => [...a, ...Array(4 - a.length).fill(v)] as T[];
    return { uSig: pad(plans.map((p) => p.s), 0), uRad: pad(plans.map((p) => p.r), 0), uNorm: pad(plans.map((p) => 1 / weightsOf(p.s, p.r).sum), 1) };
  };
  const pick = (from: number[]) => {
    const m = Array(16).fill(0);
    from.forEach((f, c) => (m[f * 4 + c] = 1));
    return m;
  };
  /**
   * Up to four Gaussians of a field at once, each made of a channel of it, all at one level: the field made coarser,
   * blurred across and down. What comes back is that coarse field: the pass that uses it reads it back with a B-spline.
   */
  const gaussian = (src: Tex, chans: Chan[], max: number, fmt: number, mode = 0, over = [0, 0, 0, 0]): Field => {
    const px = chans.map((c) => planOf(c.sx, max)), py = chans.map((c) => planOf(c.sy, max));
    const kx = Math.max(...px.map((p) => p.k)), ky = Math.max(...py.map((p) => p.k));
    if (px.some((p) => p.k !== kx) || py.some((p) => p.k !== ky)) throw new Error("Gaussians done together must be done at one level.");
    let cur = src, first = true;
    for (let j = 0; j < Math.max(kx, ky); j++) {
      const f = [j < kx ? 2 : 1, j < ky ? 2 : 1];
      const next = take(Math.ceil(cur.w / f[0]), Math.ceil(cur.h / f[1]), fmt);
      run("down", next, { uT: cur.tex }, { uF: f, uMode: first ? mode : 0, uOver: over });
      if (!first) give(cur);
      cur = next;
      first = false;
    }
    const h = take(cur.w, cur.h, fmt);
    run("blur", h, { uT: cur.tex }, { uDir: [1, 0], ...kernels(px), uPick: pick(chans.map((c) => c.from)), uKeep: [0, 0, 0, 0], uMode: first ? mode : 0, uOver: over });
    if (!first) give(cur);
    const v = take(cur.w, cur.h, fmt);
    run("blur", v, { uT: h.tex }, { uDir: [0, 1], ...kernels(py), uPick: pick([0, 1, 2, 3]), uKeep: [0, 0, 0, 0], uMode: 0 });
    give(h);
    return { tex: v, kx, ky };
  };
  // ---- the video map: x across the lines, y along them. Channel r is the deflection's input, g the gun's video
  const map = (s: Scan, src: ScanSource): Tex => {
    const { GC, GA } = gridOf(s);
    const seed = seedOf(s);
    const raw = take(GC, GA, R32F);
    run("raw", raw, { uSrc: src.tex }, { ...placement(s, src.w, src.h), uUpright: s.upright ? 1 : 0, uLuma: src.luma ? 1 : 0 });
    // the source camera's lens (directly: it sets how round the lines turn), and its own bloom
    const pic = gaussian(raw, [{ sx: s.soft / TC, sy: s.soft / TA, from: 0 }], 0, R32F);
    give(raw);
    const glow = s.glow > 0 ? gaussian(pic.tex, [{ sx: s.glowR / TC, sy: s.glowR / TA, from: 0 }], LEVEL_MAX, R32F, 2, [0, 0, 0, s.glowKnee]) : null;
    // its noise
    const np = noisePlan(s);
    const fx = planOf(np.fineX, 0), sx = planOf(np.streakX, 0), sa = planOf(np.streakA, 0);
    const n1 = take(GC, GA, RG32F);
    run("noise", n1, {}, { uMap: [GC, GA], uSeed: seed, uSx: [fx.s, sx.s], uRx: [fx.r, sx.r], uNx: [1 / weightsOf(fx.s, fx.r).sum, 1 / weightsOf(sx.s, sx.r).sum] });
    const n2 = take(GC, GA, RG32F);
    run("noiseAlong", n2, { uT: n1.tex }, { uQ: np.q, uTaps: np.taps, uStreakRc: np.streakRc ? 1 : 0, uSa: sa.s, uRa: sa.r, uNa: 1 / weightsOf(sa.s, sa.r).sum, uNorm: [np.fineNorm, np.streakNorm] });
    give(n1);
    // the processor's video input
    const { PC } = gridOf(s);
    const split = splitOf(s);
    const ch = take(GC, GA, RGBA32F);
    run(
      "channel",
      ch,
      { uPic: pic.tex.tex, uG: glow?.tex.tex ?? dummy, uN: n2.tex },
      {
        uK: [glow?.kx ?? 0, glow?.ky ?? 0],
        uGlow: s.glow,
        uNoise: [s.noise, s.streak, s.shot, s.srcGamma],
        uOsc: [s.osc, s.oscPeriod, s.oscSlant / (2 * Math.PI * (PC / s.lines)), phaseOf(s)],
        uSw: [s.sw[0], s.sw[1], s.swAmp, s.swPeriod],
        uChan: [s.black, s.white, s.gamma, s.knee],
        uGammaD: s.gammaD,
        uSplit: split ? 1 : 0,
        uOscZ: s.oscInZ ? 1 : 0,
      },
    );
    give(pic, glow, n2);
    if (!split) return ch;
    // the deflection's two paths: the large signal's stored copy, band-limited both ways; the video's own average along the line
    const bl = gaussian(ch, [{ sx: s.dBlur[1] / TC, sy: s.dBlur[0] / TA, from: 0 }], LEVEL_MAX, R32F);
    const vb = s.dFine !== 0 ? gaussian(ch, [{ sx: 0, sy: s.dFineHP / TA, from: 3 }], LEVEL_MAX, RGBA32F) : null;
    const gm = s.gammaD, e0 = Math.pow(s.gammaEps, gm), e1 = Math.pow(1 + s.gammaEps, gm) - e0;
    const dz = take(GC, GA, RG32F);
    run("deflect", dz, { uC: ch.tex, uBl: bl.tex.tex, uVb: vb?.tex.tex ?? dummy }, { uKb: [bl.kx, bl.ky], uKv: [vb?.kx ?? 0, vb?.ky ?? 0], uCurve: [gm, s.gammaEps, e0, 1 / e1], uFine: [s.dFine, s.dFineL, vb ? 1 : 0] });
    give(ch, bl, vb);
    return dz;
  };

  /** One drawing of the raster from one frame of footage, added into the charge buffer `E`. */
  const layer = (s: Scan, src: ScanSource, weight: number, E: Tex, win: Win) => {
    const dz = map(s, src);
    const r = rasterOf(s, win);
    if (r.count === 0) return give(dz);
    const N = r.count * r.NS, rows = Math.ceil(N / TRACE_ROW), seed = seedOf(s);
    // the noises along the lines: white, through their RCs, through their bands; and the Z amplifier's slow wander, coarse
    const np = noisePlan(s), jt = np.jitter, fl = np.flicker, za = np.amp, sn = np.slow;
    const w = take(TRACE_ROW, rows, RGBA32F);
    run("lineWhite", w, {}, { uN: N, uNS: r.NS, uFirst: r.first, uSeed: seed });
    const rc = take(TRACE_ROW, rows, RGBA32F);
    run("lineRc", rc, { uT: w.tex }, { uN: N, uNS: r.NS, uQ: [jt.q, fl.q, za.q], uTaps: [jt.taps, fl.taps, za.taps] });
    give(w);
    const ln = take(TRACE_ROW, rows, RGBA32F);
    const sum = (g: Plan) => weightsOf(g.s, g.r).sum;
    run("lineBand", ln, { uT: rc.tex }, { uN: N, uNS: r.NS, uSig: [jt.g.s, fl.g.s, za.g.s], uRad: [jt.g.r, fl.g.r, za.g.r], uAmp: [(s.jitter * jt.norm) / sum(jt.g), (s.zNoise * fl.norm) / sum(fl.g), (s.zAmp * za.norm) / sum(za.g)] });
    give(rc);
    const NC = slowCells(r.NS);
    const zs = take(TRACE_ROW, Math.ceil((r.count * NC) / TRACE_ROW), R32F);
    run("lineSlow", zs, {}, { uN: r.count * NC, uNC: NC, uFirst: r.first, uSeed: seed, uSig: sn.g.s, uRad: sn.g.r, uAmp: (s.zSlow * sn.norm) / sum(sn.g) });
    // the deflection's input and the gun's video along every line; then the deflection, causal, and the gun's pole
    const raster = { uN: N, uNS: r.NS, uFirst: r.first, uRaster: [r.sp, r.base, s.amp], uWin: [win.x0, win.y0, win.S, r.a0], uStep: s.step };
    const ps = take(TRACE_ROW, rows, RG32F);
    run("sample", ps, { uDZ: dz.tex }, raster);
    const poles = polesOf(s);
    const rec = { uNS: r.NS, uCh: Math.ceil(r.NS / SLEW_CHUNK), uQ: [poles.q1, poles.qr, s.ring > 0 ? s.ring : 0, s.amp], uM: s.slew > 0 ? s.slew * s.step : 0 };
    const NCh = r.count * rec.uCh;
    const st = take(TRACE_ROW, Math.ceil(NCh / TRACE_ROW), RGBA32F);
    run("lineState", st, { uPS: ps.tex }, { ...rec, uN: NCh });
    const lp = take(TRACE_ROW, rows, RG32F);
    run("line", lp, { uPS: ps.tex, uSt: st.tex }, { ...rec, uN: N, uZq: poles.qz, uZT: poles.zTaps });
    give(st);
    // what follows the slew rate: the large-signal band (or two poles)
    const bd = bandOf(s);
    let pb: Tex | null = null;
    if (bd.mode === 2) {
      const wins = { uN: N, uNS: r.NS, uWins: [bd.w, bd.wl, bd.wt] };
      const a = take(TRACE_ROW, rows, RG32F);
      run("bandSlope", a, { uLn: lp.tex }, { ...wins, uTurn: [s.step, s.slewTurn0] });
      const b = take(TRACE_ROW, rows, RG32F);
      run("bandMax", b, { uA: a.tex }, wins);
      give(a);
      pb = take(TRACE_ROW, rows, R32F);
      run("band", pb, { uLn: lp.tex, uB: b.tex }, { ...wins, uMode: 2, uBS: [bd.g1.s, bd.g2.s], uBR: [bd.g1.r, bd.g2.r], uBN: [1 / sum(bd.g1), 1 / sum(bd.g2)], uBW: [s.slewBw, s.slewRound, s.slewTurn, s.slewMax], uStep: s.step });
      give(b);
    } else if (bd.mode === 1) {
      pb = take(TRACE_ROW, rows, R32F);
      run("band", pb, { uLn: lp.tex }, { uN: N, uNS: r.NS, uMode: 1, uQb: poles.qb, uBT: poles.bTaps });
    }
    // the trace
    const tr = take(TRACE_ROW, rows, RGBA32F);
    run("trace", tr, { uPB: (pb ?? lp).tex, uLn: lp.tex, uL: ln.tex, uZs: zs.tex }, {
      ...raster,
      uNC: NC,
      uSeed: seed,
      uMark: [s.period, s.mask],
      uGun: [s.z0, s.cut, s.zKnee, s.z1],
      uZ: [s.zMark, s.zOff, s.zLine],
      uUpright: s.upright ? 1 : 0,
    });
    opts.peek?.("map", dz);
    opts.peek?.("lines", ln);
    opts.peek?.("slow", zs);
    opts.peek?.("line", lp);
    if (pb) opts.peek?.("band", pb);
    opts.peek?.("trace", tr);
    give(dz, ps, lp, pb, ln, zs);
    // the beam
    use("beam", { uTr: tr.tex }, { uNS: r.NS, uOut: [E.w, E.h], uSpot: [s.spotDrawn * win.S, s.grows, chargeOf(s, win.S) * weight] });
    gl.bindFramebuffer(gl.FRAMEBUFFER, E.fbo);
    gl.viewport(0, 0, E.w, E.h);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.count * (r.NS - 1));
    gl.disable(gl.BLEND);
    give(tr);
  };

  /** The phosphor, the spread of light and the rescan camera: from the charge to the picture handed over. */
  const develop = (s: Scan, E: Tex, out: ScanTarget, win: Win) => {
    const S = win.S;
    // an unfocused spot: its width beyond what was drawn, spread over the charge
    const soft = s.defocus > 0 ? gaussian(E, [{ sx: s.defocus * S, sy: s.defocus * S, from: 0 }], LEVEL_MAX, R32F) : null;
    const L = take(E.w, E.h, R16F);
    run("phosphor", L, { uE: soft ? soft.tex.tex : E.tex }, { uK: soft ? [soft.kx, soft.ky] : [0, 0], uSat: s.sat });
    give(soft);
    // the spread: Gaussians that are done at the same level are done together
    const byLevel = new Map<number, [number, number][]>();
    const spread = spreadOf(s);
    for (const [sig, w] of spread) {
      const k = planOf(sig * S).k;
      const list = byLevel.get(k) ?? [];
      if (list.length === 4) throw new Error("More than four spreads at one level.");
      list.push([sig * S, w]);
      byLevel.set(k, list);
    }
    const fields = [...byLevel.values()].map((list) => ({ f: gaussian(L, list.map(([sg]) => ({ sx: sg, sy: sg, from: 0 })), LEVEL_MAX, list.length > 1 ? RGBA16F : R16F), w: [...list.map(([, w]) => w), 0, 0, 0].slice(0, 4) }));
    if (fields.length > 4) throw new Error("The spread needs more than four levels.");
    const light = take(E.w, E.h, R16F);
    const tex: Record<string, WebGLTexture> = { uL: L.tex };
    const u: Record<string, Val> = { uCore: 1 - spread.reduce((a, [, w]) => a + w, 0), uN: fields.length };
    fields.forEach(({ f, w }, i) => {
      tex[`uG${i}`] = f.tex.tex;
      u[`uK${i}`] = [f.kx, f.ky];
      u[`uW${i}`] = w;
    });
    run("spread", light, tex, u);
    give(L, ...fields.map(({ f }) => f));
    // the rescan camera: the charge over each tube's knee spreads in it
    const expo = s.phos.map((c) => s.expo * c);
    const blooms = s.bloom > 0 ? CAM_BLOOM.map(([sig]) => gaussian(light, [0, 1, 2].map((c) => ({ sx: sig * S, sy: sig * S, from: c })), LEVEL_MAX, RGBA16F, 1, [...expo, s.bloomKnee])) : [];
    run(
      "camera",
      out,
      { uOut: light.tex, uB0: blooms[0]?.tex.tex ?? dummy, uB1: blooms[1]?.tex.tex ?? dummy },
      { uN: blooms.length, uK0: [blooms[0]?.kx ?? 0, blooms[0]?.ky ?? 0], uK1: [blooms[1]?.kx ?? 0, blooms[1]?.ky ?? 0], uBW: CAM_BLOOM.map(([, share]) => s.bloom * share), uExpo: expo, uCam: [s.camGamma, s.toe], uBand: [s.rows[0], s.rows[1], win.y0 / 1200, 1200 * S] },
    );
    give(light, ...blooms);
  };

  let lastE: Tex | null = null;
  const draw = (s: Scan, src: ScanSource, prev: ScanSource | null, out: ScanTarget, win: Win = { x0: 0, y0: 0, x1: 1600, y1: 1200, S: out.w / 1600 }) => {
    const { W, H } = sizeOf(win);
    if (W !== out.w || H !== out.h) throw new Error(`The scan processor draws ${W}x${H} here, but was given a picture of ${out.w}x${out.h}.`);
    gl.bindVertexArray(vao);
    give(lastE);
    const E = take(W, H, fmtE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, E.fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // the frame before, as it was drawn on its own frame: its raster, its noise, its oscillator
    if (s.persist > 0 && prev) layer({ ...s, frame: s.frame - 1 }, prev, s.persist, E, win);
    layer(s, src, 1, E, win);
    develop(s, E, out, win);
    lastE = E;
    gl.bindVertexArray(null);
  };
  return { draw, full, charge: () => lastE };
};

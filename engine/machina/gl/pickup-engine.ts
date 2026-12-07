import { PICKUP_MODE } from "../video/treat";
import type { Uniforms } from "./engine";
import { CAM, KEY, PAINT, PROC, SCAN_RADIX, SHARP_SIGMA, SPREAD, TAPE_BLUR, TAPE_REC, TAPE_SCAN, TAPE_SHIFT, TAPE_TRIP, gauss } from "./pickup";
import { VERT } from "./shaders";

/**
 * The instrument `pickup` on the GPU (its passes are in ./pickup.ts, what they model in
 * ../video/treat.ts). The engine hands it a frame of footage, the frame before it and the buffer
 * the instrument's picture goes into; it runs the camera tube, the processor, the tape and the
 * colouriser's keyer on scan lines of its own (three buffers of them), then the colouriser writes
 * that picture. It keeps nothing between frames: every line buffer is written whole before it is
 * read.
 *
 * It is apart from the engine (its own programs, its own triangle, its own buffers) so that the
 * engine only has to ask whether a shot's instrument is this one and hand it the frame.
 */

/**
 * A buffer of scan lines: `w` samples along each of `h` lines, the line signal in the red channel.
 * The signal may go below black and above white (an outline, a comet's head). `packed`: this GPU
 * cannot render to float, and the values are held in 8 bits as (v + 0.25) / 1.75.
 */
export type Lines = { tex: WebGLTexture; fbo?: WebGLFramebuffer; w: number; h: number; packed: boolean };

/**
 * The seam where a tape goes: between the processor and the colouriser, on the line signal, so
 * that what the tape makes (a comet trailing from an edge, a line late or early) is coloured by the
 * key as the picture is. It is given the processor's lines and the instrument's numbers for the
 * frame (`uVT` is the frame, for its randomness) and a spare buffer of the same size it may write
 * into as it likes, and returns lines of that size, the signal in the red channel: its own buffer,
 * the spare, or the one it was given. The keyer reads what it returns and writes into whichever
 * of the instrument's first two buffers that is not. Unless another is given, the tape is the
 * instrument's own VHS deck (`deck` in ../video/treat.ts), which also uses the instrument's third
 * buffer; a shot without a deck goes straight through it.
 */
export type Tape = (signal: Lines, video: Uniforms, spare: Lines) => Lines;
/** No tape: the processor's signal goes to the colouriser as it is. */
export const straight: Tape = (signal) => signal;

/** Float buffers of 32 or 16 bits, or 8 bits with the values packed. */
export type LineFormat = "32f" | "16f" | "8";

type Program = { p: WebGLProgram; set: (u: Uniforms) => void; tex: (name: string, unit: number, t: WebGLTexture) => void };
/** Where the picture goes: the engine's `tVideo`, or any buffer of its kind. */
export type Out = { fbo: WebGLFramebuffer; w: number; h: number };
type Buffer = Out & { tex: WebGLTexture };

export const createPickup = (gl: WebGL2RenderingContext, o: { tape?: Tape; format?: LineFormat } = {}) => {
  const full = Boolean(gl.getExtension("EXT_color_buffer_float"));
  const half = full || Boolean(gl.getExtension("EXT_color_buffer_half_float"));
  const format: LineFormat = o.format ?? (full ? "32f" : half ? "16f" : "8");
  const packed = format === "8";

  const compile = (type: number, src: string, name: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader "${name}" did not compile:\n${gl.getShaderInfoLog(sh)}`);
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT, "vertex");
  const program = (src: string, name: string): Program => {
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, src, name));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Shader "${name}" did not link:\n${gl.getProgramInfoLog(p)}`);
    const locs = new Map<string, WebGLUniformLocation | null>();
    const loc = (u: string) => {
      if (!locs.has(u)) locs.set(u, gl.getUniformLocation(p, u));
      return locs.get(u)!;
    };
    // every number these passes take is a float, a vec2, 3 or 4, or a list of vec4s
    const set = (values: Uniforms) => {
      for (const k in values) {
        const l = loc(k);
        if (!l) continue;
        const v = values[k];
        if (typeof v === "number") gl.uniform1f(l, v);
        else if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
        else if (v.length === 4) gl.uniform4f(l, v[0], v[1], v[2], v[3]);
        else gl.uniform4fv(l, v);
      }
    };
    const tex = (u: string, unit: number, t: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(loc(u), unit);
    };
    return { p, set, tex };
  };
  const pCam = program(CAM(packed), "pickup: camera tube");
  const pSpread = program(SPREAD(packed), "pickup: spread");
  const pProc = program(PROC(packed), "pickup: processor");
  const pKey = program(KEY(packed), "pickup: keyer");
  const pPaint = program(PAINT(packed), "pickup: colouriser");
  const pShift = program(TAPE_SHIFT(packed), "pickup tape: time base");
  const pSum = program(TAPE_SCAN(packed, false), "pickup tape: pre-emphasis");
  const pPeak = program(TAPE_SCAN(packed, true), "pickup tape: hold");
  const pTrip = program(TAPE_TRIP(packed), "pickup tape: carrier");
  const pRec = program(TAPE_REC(packed), "pickup tape: demodulator");
  const pBand = program(TAPE_BLUR(packed, false), "pickup tape: bandwidth");
  const pSharp = program(TAPE_BLUR(packed, true), "pickup tape: sharpening");

  // its own triangle over the whole buffer, so that nothing the engine does with its vertex state matters here
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const tri = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, tri);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // three line buffers, made when the first shot asks for them and again if a shot wants another size
  let lines: [Buffer, Buffer, Buffer] | null = null;
  const buffer = (w: number, h: number): Buffer => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format === "32f" ? gl.RGBA32F : format === "16f" ? gl.RGBA16F : gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error(`A ${format} line buffer of ${w}x${h} could not be made on this GPU.`);
    return { fbo, tex, w, h };
  };
  const linesOf = (w: number, h: number) => {
    if (lines && lines[0].w === w && lines[0].h === h) return lines;
    lines?.forEach((b) => {
      gl.deleteFramebuffer(b.fbo);
      gl.deleteTexture(b.tex);
    });
    lines = [buffer(w, h), buffer(w, h), buffer(w, h)];
    return lines;
  };
  /** Put lines of numbers into a line buffer (for the check: made-up signals). */
  const load = (b: Buffer, d: Float32Array) => {
    gl.bindTexture(gl.TEXTURE_2D, b.tex);
    if (packed) {
      const u8 = new Uint8Array(d.length);
      for (let k = 0; k < d.length; k++) u8[k] = Math.round(Math.min(1, Math.max(0, (d[k] + 0.25) / 1.75)) * 255);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, b.w, b.h, gl.RGBA, gl.UNSIGNED_BYTE, u8);
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, b.w, b.h, gl.RGBA, gl.FLOAT, d);
  };
  const draw = (t: Out) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const weights = (sigma: number) => {
    const g = gauss(sigma), w = new Array(64).fill(0);
    g.w.forEach((x, i) => (w[i] = x));
    return { uTaps: g.r, uW: w };
  };
  const run = (p: Program, out: Buffer, u: Uniforms, input?: WebGLTexture) => {
    gl.useProgram(p.p);
    if (input) p.tex("uIn", 0, input);
    p.set(u);
    draw(out);
    return out;
  };

  /**
   * The deck's passes one at a time, each from the buffers it is given into the one it is told
   * (for the check, and for `vhs`). `g` is the copy.
   */
  const tapePasses = (video: Uniforms) => ({
    shift: (src: Buffer, dst: Buffer, g: number) => run(pShift, dst, { ...video, uGen: g }, src.tex),
    scan: (peak: boolean, src: Buffer, dst: Buffer, stride: number) => run(peak ? pPeak : pSum, dst, { uStride: stride }, src.tex),
    trip: (src: Buffer, dst: Buffer, g: number) => run(pTrip, dst, { ...video, uGen: g }, src.tex),
    rec: (y: Buffer, h: Buffer, dst: Buffer, g: number) => {
      gl.useProgram(pRec.p);
      pRec.tex("uH", 1, h.tex);
      return run(pRec, dst, { ...video, uGen: g }, y.tex);
    },
    band: (src: Buffer, dst: Buffer) => run(pBand, dst, weights((video.uPlay as number[])[0]), src.tex),
    sharp: (src: Buffer, dst: Buffer, g: number) => run(pSharp, dst, { ...video, uGen: g, ...weights(SHARP_SIGMA) }, src.tex),
  });
  // a scan over the whole line, passes back and forth between two buffers: the one it ends in, and the other
  const scanAll = (t: ReturnType<typeof tapePasses>, peak: boolean, src: Buffer, other: Buffer): [Buffer, Buffer] => {
    let from = src, to = other;
    for (let k = 1; k < src.w; k *= SCAN_RADIX) {
      t.scan(peak, from, to, k);
      [from, to] = [to, from];
    }
    return [from, to];
  };
  /**
   * The instrument's own tape: `gens` copies through the deck, in the instrument's three line
   * buffers (the signal's, the spare and the third), each copy from the last one's output.
   */
  const vhs: Tape = (signal, video) => {
    const gens = Math.round(((video.uTape as number[] | undefined) ?? [0])[0]);
    if (gens <= 0) return signal;
    const all = linesOf(signal.w, signal.h);
    let cur = all.find((b) => b.tex === signal.tex)!;
    let [free1, free2] = all.filter((b) => b !== cur);
    const t = tapePasses(video);
    for (let g = 0; g < gens; g++) {
      t.shift(cur, free1, g);
      // the signal and its running average stay in `sum` until the demodulator has read them
      const [sum, t1] = scanAll(t, false, free1, cur);
      t.trip(sum, t1, g);
      const [hold, t2] = scanAll(t, true, t1, free2);
      t.rec(sum, hold, t2, g);
      t.band(t2, sum);
      t.sharp(sum, hold, g);
      [cur, free1, free2] = [hold, t2, sum];
    }
    return { ...cur, packed };
  };
  const tape = o.tape ?? vhs;

  /** Does this instrument play the shot? */
  const owns = (video: Uniforms | null | undefined) => Boolean(video) && video!.uMode === PICKUP_MODE;

  /**
   * The passes one at a time, for a conformance test:
   * each returns the buffer it wrote. `play` is all of them in order.
   */
  const passes = (video: Uniforms, src: WebGLTexture, prev: WebGLTexture) => {
    const [w, h] = video.uLines as number[];
    const [a, b] = linesOf(w, h);
    const tube = video.uTube as number[];
    return {
      camera: () => {
        gl.useProgram(pCam.p);
        pCam.tex("uSrc", 0, src);
        pCam.tex("uPrev", 1, prev);
        return run(pCam, a, video);
      },
      // the charge spreads as far down the picture as along it: a line is 0.75 / h picture widths tall, a sample 1 / w
      along: () => run(pSpread, b, { uDir: [1, 0], ...weights(tube[3]) }, a.tex),
      across: () => run(pSpread, a, { uDir: [0, 1], ...weights((tube[3] * h) / (w * 0.75)) }, b.tex),
      processor: () => run(pProc, b, video, a.tex),
      tape: (): Lines => tape({ ...b, packed }, video, { ...a, packed }),
      // the keyer writes into whichever line buffer the tape did not hand on
      key: (signal: Lines) => run(pKey, signal.tex === a.tex ? b : a, video, signal.tex),
      paint: (keyed: Buffer, out: Out) => {
        gl.useProgram(pPaint.p);
        pPaint.tex("uIn", 0, keyed.tex);
        pPaint.set({ ...video, uOut: [out.w, out.h] });
        draw(out);
      },
    };
  };

  /** Play a frame of footage through the instrument: `src` the frame, `prev` the one before it, the picture into `out`. */
  const play = (video: Uniforms, src: WebGLTexture, prev: WebGLTexture, out: Out) => {
    gl.bindVertexArray(vao);
    const p = passes(video, src, prev);
    p.camera();
    p.along();
    p.across();
    p.processor();
    p.paint(p.key(p.tape()), out);
    gl.bindVertexArray(null);
  };

  return { owns, play, passes, tapePasses, lines: linesOf, load, format, vao };
};

export type Pickup = ReturnType<typeof createPickup>;

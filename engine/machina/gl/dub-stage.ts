import { VERT } from "../../crt/gl/shaders";
import { DECK, H, W, geometry, tables, type DubInput } from "./dub-deck";
import { dubShaders } from "./dub";

/**
 * The dub in the engine: what lies under the vectors (an instrument's picture, the foil, a plate)
 * is recorded and copied `gens` times and comes back as a picture of the same size, which the
 * signal pass then reads in its place. Or, with the tape at the source, a frame of footage is, and
 * comes back the size it was, for the instrument to read in its place. Made the first time a shot
 * asks for it: a film that never does allocates nothing and runs exactly as before.
 *
 * Its buffers: three of the tape's size (760 x 480, half floats) that the passes take turns in, the
 * timing of every line (480 x (G + 2) floats, worked out on the CPU), and the pictures it gives back
 * (8 bit, with mip levels, like the instrument's own buffer and a frame of footage): one the
 * signal's size, and one for each frame of footage taped at the source, of that frame's size. It
 * expects what the engine sets up: attribute 0 drawing one triangle over the viewport, blending off.
 */
export type DubStage = {
  /**
   * `scale`: pixels of `under` to a pixel of a 1600 x 1200 picture, one number for both axes or one
   * for each (by default the signal's, SW / 1600). `to`: where the picture goes, if not to the
   * signal-sized one: a buffer of `w` x `h` kept under the name `slot`, read and written as the
   * 4:3 picture stretched over it (so a frame of footage comes back exactly where it was). The
   * read-in's aperture is a gaussian of the tape's sampling in the source's pixels: a source under
   * 282 x 160 px would fall between its taps (a frame of footage, 752 x 560, is read with a sigma of 0.45 x 0.58 of its px).
   * `to.luma`: the slot holds the played-back luma alone, as it is (not turned into RGB, not
   * clipped), in one 32-bit float channel with no mip levels, for an instrument that reads the
   * tape's luminance with texelFetch (the scan processor; dub-model.ts toLuma). It needs
   * EXT_color_buffer_float, as the scan processor does.
   */
  run: (under: WebGLTexture, input: DubInput, scale?: number | [number, number], to?: { w: number; h: number; slot: string; luma?: boolean }) => WebGLTexture;
  /** For the conformance check: the framebuffers of the signal after the last generation (760 x 480) and of a picture (the signal-sized one, or a slot). */
  signal: () => WebGLFramebuffer;
  picture: (slot?: string) => WebGLFramebuffer;
};

export const createDubStage = (gl: WebGL2RenderingContext, SW: number, SH: number): DubStage => {
  if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("The tape stage needs float buffers, which this GPU cannot draw into.");
  const compile = (type: number, src: string, name: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader "dub ${name}" did not compile:\n${gl.getShaderInfoLog(sh)}`);
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT, "vertex");
  const program = (src: string, name: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, src, name));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Shader "dub ${name}" did not link:\n${gl.getProgramInfoLog(p)}`);
    const locs = new Map<string, WebGLUniformLocation | null>();
    const loc = (u: string) => {
      if (!locs.has(u)) locs.set(u, gl.getUniformLocation(p, u));
      return locs.get(u)!;
    };
    return {
      use: () => gl.useProgram(p),
      f: (u: string, ...v: number[]) => { const l = loc(u); if (!l) return; if (v.length === 1) gl.uniform1f(l, v[0]); else if (v.length === 2) gl.uniform2f(l, v[0], v[1]); else gl.uniform3f(l, v[0], v[1], v[2]); },
      i: (u: string, v: number) => { const l = loc(u); if (l) gl.uniform1i(l, v); },
      u: (u: string, v: number) => { const l = loc(u); if (l) gl.uniform1ui(l, v >>> 0); },
      tex: (u: string, unit: number, t: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); const l = loc(u); if (l) gl.uniform1i(l, unit); },
    };
  };
  const S = dubShaders(tables());
  const pIn = program(S.IN, "in"), pIQ = program(S.IQ, "iq"), pA = program(S.A, "record"), pB1 = program(S.B1, "playback 1"), pB2 = program(S.B2, "playback 2"), pC = program(S.C, "video"), pOut = program(S.OUT, "out");

  type T = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number };
  // float: RGBA16F (the passes' buffers), or R32F (`luma`: one channel, read with texelFetch); else RGBA8
  const target = (w: number, h: number, float: boolean, mips: boolean, luma = false): T => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, float ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, luma ? gl.R32F : float ? gl.RGBA16F : gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error(`The tape stage's ${float ? "float" : "8-bit"} buffer of ${w}x${h} could not be made on this GPU.`);
    return { fbo, tex, w, h };
  };
  const s = [0, 1, 2].map(() => target(W, H, true, false));
  const out = target(SW, SH, false, true);
  const slots = new Map<string, T & { luma: boolean }>();
  const slot = (name: string, w: number, h: number, luma: boolean) => {
    let t = slots.get(name);
    if (t && (t.w !== w || t.h !== h || t.luma !== luma)) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
      t = undefined;
    }
    if (!t) slots.set(name, (t = { ...(luma ? target(w, h, true, false, true) : target(w, h, false, true)), luma }));
    return t;
  };
  const tb = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tb);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const draw = (t: T) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const run = (under: WebGLTexture, input: DubInput, scale: number | [number, number] = SW / 1600, to?: { w: number; h: number; slot: string; luma?: boolean }) => {
    const geo = geometry(input.turned);
    const [sx, sy] = typeof scale === "number" ? [scale, scale] : scale;
    const luma = Boolean(to?.luma);
    const dst = to ? slot(to.slot, to.w, to.h, luma) : out;
    const G = input.decks.length;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tb);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, H, G + 2, 0, gl.RED, gl.FLOAT, input.tb);
    // in: the picture read by the tape's lines, then the broadcast's colour
    pIn.use();
    pIn.tex("uSrc", 0, under);
    pIn.f("uScale", sx, sy);
    pIn.i("uTurned", geo.turned ? 1 : 0);
    pIn.f("uGeo", geo.rowPitch, geo.samplePitch, geo.origin);
    pIn.f("uAp", DECK.aperture[0], DECK.aperture[1]);
    draw(s[0]);
    pIQ.use();
    pIQ.tex("uS", 0, s[0].tex);
    draw(s[1]);
    for (const dk of input.decks) {
      const common = (p: ReturnType<typeof program>) => {
        p.u("uSeed", input.seed);
        p.u("uG", dk.g);
        p.u("uNF", input.nf);
        p.f("uF", dk.f);
        p.f("uWear", dk.wear);
        p.f("uDrops", dk.drops);
        p.f("uClicks", dk.clicks);
      };
      pA.use();
      common(pA);
      pA.tex("uS", 0, s[1].tex);
      pA.f("uMismatch", dk.mismatch);
      pA.f("uNoise", dk.noise);
      pA.i("uSwitch", dk.switchAt);
      draw(s[0]);
      pB1.use();
      pB1.f("uF", dk.f);
      pB1.tex("uS", 0, s[0].tex);
      draw(s[2]);
      pB2.use();
      common(pB2);
      pB2.tex("uS", 0, s[2].tex);
      pB2.tex("uTB", 1, tb);
      pB2.f("uLate", dk.late * dk.f);
      pB2.f("uHue", dk.hue * dk.f);
      pB2.f("uCg", Math.pow(dk.cgain, dk.f));
      draw(s[0]);
      pC.use();
      pC.f("uF", dk.f);
      pC.f("uSharp", dk.sharp);
      pC.f("uGain", dk.gain);
      pC.f("uBlack", dk.black);
      pC.tex("uS", 0, s[0].tex);
      draw(s[1]);
    }
    pOut.use();
    pOut.tex("uS", 0, s[1].tex);
    pOut.tex("uTB", 1, tb);
    pOut.i("uShown", G + 1);
    pOut.f("uScale", dst.w / 1600, to ? dst.h / 1200 : dst.w / 1600);
    pOut.i("uTurned", geo.turned ? 1 : 0);
    pOut.f("uGeo", geo.rowPitch, geo.samplePitch, geo.origin);
    pOut.i("uLuma", luma ? 1 : 0);
    draw(dst);
    if (!luma) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, dst.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return dst.tex;
  };
  return { run, signal: () => s[1].fbo, picture: (name?: string) => (name ? slots.get(name)!.fbo : out.fbo) };
};

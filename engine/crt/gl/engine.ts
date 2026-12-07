import { VERT, SIGNAL, down, final, focus, tube, up } from "./shaders";

/** Everything the tube needs to draw one frame. All numbers; see `look.ts` for what they mean. */
export type Uniforms = Record<string, number | number[]>;

export type FrameInput = {
  /** The vector layer: a 2D canvas the size of the signal, transparent where nothing is drawn. */
  vec: HTMLCanvasElement;
  /** One frame of footage, or null. */
  plate: TexImageSource | null;
  signal: Uniforms;
  tube: Uniforms;
  focus: Uniforms;
  /** Weight of each level of the bloom pyramid, finest first. */
  bloom: number[];
  final: Uniforms;
};

const LEVELS = 7;
const INTS = new Set(["uPlateFx", "uMaskType"]);

type Target = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number };

export type Engine = {
  render: (input: FrameInput) => void;
  /** The photograph of the set, for the shots that show it. */
  setSet: (img: TexImageSource) => void;
  hdr: boolean;
  dispose: () => void;
};

/**
 * The WebGL side of the film: compiles the five shaders once, keeps the buffers between them,
 * and draws a frame from a vector canvas, a footage frame and a list of numbers. Nothing is
 * kept from one frame to the next, so frames can be rendered in any order.
 */
export const createEngine = (canvas: HTMLCanvasElement, W: number, H: number, SW: number, SH: number): Engine => {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  if (!gl) throw new Error("The CRT film needs WebGL 2. Render with --gl=angle (or --gl=swangle on a machine without a GPU).");
  canvas.width = W;
  canvas.height = H;

  // float buffers keep cells that are brighter than white; without them values are packed into 8 bits
  const hdr = Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  gl.getExtension("OES_texture_float_linear");

  const compile = (type: number, src: string, name: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      throw new Error(`CRT shader "${name}" did not compile:\n${log}`);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT, "vertex");
  const program = (src: string, name: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, src, name));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`CRT shader "${name}" did not link:\n${gl.getProgramInfoLog(p)}`);
    const locs = new Map<string, WebGLUniformLocation | null>();
    const loc = (u: string) => {
      if (!locs.has(u)) locs.set(u, gl.getUniformLocation(p, u));
      return locs.get(u)!;
    };
    const set = (values: Uniforms) => {
      for (const k in values) {
        const l = loc(k);
        if (!l) continue;
        const v = values[k];
        if (typeof v === "number") {
          if (INTS.has(k)) gl.uniform1i(l, v);
          else gl.uniform1f(l, v);
        } else if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
        else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
      }
    };
    const tex = (u: string, unit: number, t: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(loc(u), unit);
    };
    return { p, set, tex };
  };

  const pSignal = program(SIGNAL, "signal");
  const pTube = program(tube(hdr), "tube");
  const pFocus = program(focus(hdr, 64), "focus");
  const pDown = program(down(hdr), "bloom down");
  const pUp = program(up(hdr), "bloom up");
  const pFinal = program(final(hdr), "final");

  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);

  const texture = (min: number, wrap: number = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  };
  const target = (w: number, h: number, float: boolean, mips: boolean): Target => {
    const tex = texture(mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, float ? gl.RGBA16F : gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error(`CRT: a ${float ? "float" : "8-bit"} buffer of ${w}x${h} could not be made on this GPU.`);
    return { fbo, tex, w, h };
  };

  // can this GPU build mip levels of a float buffer? (the focus pass reads blurred levels for wide discs)
  let floatMips = true;
  if (hdr) {
    const probe = target(8, 8, true, true);
    gl.bindTexture(gl.TEXTURE_2D, probe.tex);
    while (gl.getError() !== gl.NO_ERROR);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) floatMips = false;
    gl.deleteFramebuffer(probe.fbo);
    gl.deleteTexture(probe.tex);
  }

  const tSignal = target(SW, SH, false, true);
  const tTube = target(W, H, hdr, floatMips);
  const tFocus = target(W, H, hdr, false);
  const downs: Target[] = [];
  const ups: Target[] = [];
  for (let i = 0; i < LEVELS; i++) {
    const w = Math.max(2, Math.round(W / 2 ** (i + 1))), h = Math.max(2, Math.round(H / 2 ** (i + 1)));
    downs.push(target(w, h, hdr, false));
    ups.push(target(w, h, hdr, false));
  }

  const tVec = texture(gl.LINEAR);
  const tPlate = texture(gl.LINEAR_MIPMAP_LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, tPlate);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);
  const tSet = texture(gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

  const draw = (t: Target | null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : W, t ? t.h : H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const render = (input: FrameInput) => {
    // ---- uploads
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tVec);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input.vec);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (input.plate) {
      gl.bindTexture(gl.TEXTURE_2D, tPlate);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input.plate);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    // ---- signal
    gl.useProgram(pSignal.p);
    pSignal.tex("uVec", 0, tVec);
    pSignal.tex("uPlate", 1, tPlate);
    pSignal.set({ uRes: [SW, SH], uPlateOn: input.plate ? 1 : 0, ...input.signal });
    draw(tSignal);
    gl.bindTexture(gl.TEXTURE_2D, tSignal.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // ---- tube
    gl.useProgram(pTube.p);
    pTube.tex("uSig", 0, tSignal.tex);
    pTube.tex("uSet", 1, tSet);
    pTube.set({ uSigRes: [SW, SH], ...input.tube });
    draw(tTube);

    // ---- focus
    if (floatMips) {
      gl.bindTexture(gl.TEXTURE_2D, tTube.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const wide = (input.focus.uAperture as number) > 0.01 || (input.focus.uDefocus as number) > 0.01;
    let sharp = tTube;
    if (wide) {
      gl.useProgram(pFocus.p);
      pFocus.tex("uT", 0, tTube.tex);
      pFocus.set({ uPx: [1 / W, 1 / H], uMips: floatMips ? 1 : 0, ...input.tube, ...input.focus });
      draw(tFocus);
      sharp = tFocus;
    }

    // ---- bloom: down the pyramid, then back up, adding each level with its weight
    gl.useProgram(pDown.p);
    let src = sharp;
    for (let i = 0; i < LEVELS; i++) {
      pDown.tex("uTex", 0, src.tex);
      pDown.set({ uPx: [1 / src.w, 1 / src.h] });
      draw(downs[i]);
      src = downs[i];
    }
    gl.useProgram(pUp.p);
    let coarse = downs[LEVELS - 1];
    for (let i = LEVELS - 2; i >= 0; i--) {
      pUp.tex("uTex", 0, coarse.tex);
      pUp.tex("uBase", 1, downs[i].tex);
      pUp.set({ uPx: [1 / coarse.w, 1 / coarse.h], uW: input.bloom[i] ?? 0, uC: i === LEVELS - 2 ? (input.bloom[LEVELS - 1] ?? 0) : 1 });
      draw(ups[i]);
      coarse = ups[i];
    }

    // ---- final
    gl.useProgram(pFinal.p);
    pFinal.tex("uD", 0, sharp.tex);
    pFinal.tex("uBloom", 1, coarse.tex);
    pFinal.set({ uPx: [1 / W, 1 / H], ...input.final });
    draw(null);
    gl.flush();
  };

  const setSet = (img: TexImageSource) => {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tSet);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  };

  // nothing is released by hand: the context goes with its canvas, and a canvas may be given a
  // second engine (React mounts a component twice in development), which must find it alive
  const dispose = () => undefined;

  return { render, setSet, hdr, dispose };
};

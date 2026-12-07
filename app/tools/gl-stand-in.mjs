// A stand-in for a WebGL 2 context that draws nothing: every call is accepted, recorded as far as
// it needs to be, and checked. Used by app/tools/smoke.mjs to run the engine view's live path
// (app/src/engine/index.tsx, frame.ts, sources.ts) in a DOM emulation, where there is no WebGL.
//
// What it checks, per call (a breach is a "problem", with the call and the reason):
//   - no argument is undefined, NaN or infinite;
//   - a uniform is set through a location of the program in use, with the call that matches its
//     declared type (uniform1f for float, 1i for int, bool and samplers, 1ui for uint, 2f or 2fv for
//     vec2, 3f or 3fv for vec3, 4f for vec4, 4fv for an array of vec4 no longer than declared, 2iv to
//     4iv for ivec2 to ivec4, Matrix4fv for mat4), each with as many numbers as the type has;
//   - an instanced draw (the scan processor's beam) has a program in use and a count of instances;
//   - a fence is made only after work was sent, and is let go once (the page's frame timing);
//   - a picture handed to texImage2D has something in it: a video with a frame (readyState 2 or
//     more, a width), an image that has loaded (complete, a natural width), a canvas with a size;
//   - texStorage2D gets a size and a number of levels that fit it; a draw has a program in use;
//   - nothing deleted is used again: a texture, buffer, framebuffer, vertex array, shader or program
//     handed to a call after it was deleted, a uniform set through a location of a deleted program,
//     or a draw with a deleted program in use (the page's stage deletes everything an engine made
//     when it makes the engine again at another size, app/src/engine/stage.ts).
// Names asked for with getUniformLocation that the program's shaders do not declare get null, as
// a browser gives them; they are counted (`undeclared`), not treated as problems, since the engine
// hands each pass every number of its stage and lets the pass take what it declares.
//
// The extensions it offers are those of a desktop Chrome: float and half-float buffers, float
// blending, linear filtering of floats; `noFloat` takes the float buffers (EXT_color_buffer_float)
// away, as a browser that has only half floats would. A fence is done at once, or `slow` ms after
// it was made: a graphics card that takes that long over a frame.
//
// Nothing is drawn and nothing can be read back: readPixels is not provided. The context says what it
// is (`standIn: true`, not a WebGL name), so that a check can run here what a browser could not afford.

/** The WebGL 2 constants the engine uses, with their real values. */
const C = {
  NO_ERROR: 0, TRIANGLES: 0x0004, DEPTH_TEST: 0x0b71, BLEND: 0x0be2, TEXTURE_2D: 0x0de1, UNSIGNED_BYTE: 0x1401, FLOAT: 0x1406, RGBA: 0x1908,
  LINEAR: 0x2601, LINEAR_MIPMAP_LINEAR: 0x2703, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
  CLAMP_TO_EDGE: 0x812f, MIRRORED_REPEAT: 0x8370, TEXTURE0: 0x84c0, ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, FRAGMENT_SHADER: 0x8b30, VERTEX_SHADER: 0x8b31,
  COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82, FRAMEBUFFER: 0x8d40, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5, RGBA8: 0x8058, RGBA16F: 0x881a,
  UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  NEAREST: 0x2600, RED: 0x1903, R16F: 0x822d, R32F: 0x822e, RG32F: 0x8230, RGBA32F: 0x8814, ONE: 1, FUNC_ADD: 0x8006, COLOR_BUFFER_BIT: 0x4000,
  TRIANGLE_STRIP: 0x0005, ACTIVE_UNIFORMS: 0x8b86, SAMPLER_2D: 0x8b5e, SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS: 0x9114, SIGNALED: 0x9119,
};
/** The formats a buffer may be made in, and how many numbers a pixel of each takes from texImage2D. */
const FORMATS = new Set([C.RGBA8, C.RGBA16F, C.RGBA32F, C.R16F, C.R32F, C.RG32F]);

/** `uniform <type> <name>[N], ...;` in a shader's source: name -> { type, size }. */
const declared = (src) => {
  const out = new Map();
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const m of clean.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+([^;]+);/g)) {
    for (const part of m[2].split(",")) {
      const d = /^\s*(\w+)\s*(?:\[\s*(\w+)\s*\])?\s*$/.exec(part);
      if (d) out.set(d[1], { type: m[1], size: d[2] ? (Number.isFinite(Number(d[2])) ? Number(d[2]) : Infinity) : 1 });
    }
  }
  return out;
};

/** What each uniform call may set. */
const FITS = {
  uniform1f: ["float"],
  uniform1i: ["int", "bool", "sampler2D", "sampler3D", "samplerCube", "sampler2DArray", "isampler2D", "usampler2D"],
  uniform1ui: ["uint"],
  uniform2f: ["vec2"],
  uniform3f: ["vec3"],
  uniform4f: ["vec4"],
  uniform2fv: ["vec2"],
  uniform3fv: ["vec3"],
  uniform4fv: ["vec4"],
  uniform2iv: ["ivec2"],
  uniform3iv: ["ivec3"],
  uniform4iv: ["ivec4"],
  uniformMatrix4fv: ["mat4"],
};
/** How many numbers one of each type takes. */
const WIDTH = { vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, mat4: 16 };

/**
 * A new stand-in. `isElement(x, name)` tells whether x is an element of that class in the page
 * (the page's own classes, which a node script does not have); `onProblem(text)` is told of each problem.
 * `errors`: getError() answers INVALID_VALUE once after any problem (so that a check written for a
 * real context, app/tools/engine-smoke.ts, puts the problem down to the frame that made it).
 */
export const makeGL = ({ canvas, isElement, onProblem, noFloat = false, slow = 0, errors = false }) => {
  const problems = [];
  const undeclared = new Map(); // program name -> Set of names
  let pending = false;
  const problem = (text) => {
    problems.push(text);
    if (errors) pending = true;
    onProblem?.(text);
  };
  const bad = (v) => v === undefined || (typeof v === "number" && !Number.isFinite(v));
  /** Deleting marks the object; using it again is a problem (deleting it twice is not: GL allows that). */
  const gone = (o) => {
    if (o && typeof o === "object") o.deleted = true;
  };
  let shaders = 0, programs = 0;
  let using = null;
  // work sent since the last fence, and the fences not let go
  let sent = false;
  const fences = new Set();
  const calls = new Map();
  const count = (name) => calls.set(name, (calls.get(name) ?? 0) + 1);

  const picture = (src, where) => {
    if (src === null || src === undefined) return problem(`${where}: no picture (${src})`);
    if (ArrayBuffer.isView(src)) return;
    if (isElement(src, "HTMLVideoElement")) {
      if (!(src.readyState >= 2) || !(src.videoWidth > 0)) problem(`${where}: a video with no frame (readyState ${src.readyState}, ${src.videoWidth} px wide, ${src.getAttribute("src")})`);
    } else if (isElement(src, "HTMLImageElement")) {
      if (!src.complete || !(src.naturalWidth > 0)) problem(`${where}: an image that has not loaded (complete ${src.complete}, ${src.naturalWidth} px wide, ${src.getAttribute("src")})`);
    } else if (isElement(src, "HTMLCanvasElement")) {
      if (!(src.width > 0 && src.height > 0)) problem(`${where}: a canvas of ${src.width}x${src.height}`);
    } else problem(`${where}: a picture of an unknown kind (${Object.prototype.toString.call(src)})`);
  };

  const gl = {
    ...C,
    standIn: true,
    canvas,
    drawingBufferWidth: 0,
    drawingBufferHeight: 0,
    getExtension: (name) => (noFloat && /^EXT_color_buffer_float$/i.test(name) ? null : /color_buffer_float|color_buffer_half_float|texture_float_linear|float_blend/i.test(name) ? {} : null),
    isContextLost: () => false,
    getError: () => {
      if (!pending) return C.NO_ERROR;
      pending = false;
      return 0x0501; // INVALID_VALUE
    },
    createShader: (type) => ({ kind: "shader", type, n: ++shaders, src: "" }),
    shaderSource: (sh, src) => void (sh.src = src),
    compileShader: () => undefined,
    getShaderParameter: () => true,
    getShaderInfoLog: () => "",
    createProgram: () => ({ kind: "program", n: ++programs, shaders: [], uniforms: new Map() }),
    attachShader: (p, sh) => void p.shaders.push(sh),
    bindAttribLocation: () => undefined,
    linkProgram: (p) => {
      for (const sh of p.shaders) for (const [k, v] of declared(sh.src)) p.uniforms.set(k, v);
    },
    // the uniforms a program has: every one its shaders declare (a GL counts only those used)
    getProgramParameter: (p, what) => (what === C.ACTIVE_UNIFORMS ? p.uniforms.size : true),
    getActiveUniform: (p, i) => {
      const e = [...p.uniforms.entries()][i];
      if (!e) return problem(`getActiveUniform(${i}): the program has ${p.uniforms.size} uniforms`), null;
      return { name: e[0], type: e[1].type === "sampler2D" ? C.SAMPLER_2D : 0x1406, size: Number.isFinite(e[1].size) ? e[1].size : 1 };
    },
    getProgramInfoLog: () => "",
    getUniformLocation: (p, name) => {
      const d = p.uniforms.get(name);
      if (!d) {
        const key = `program ${p.n}`;
        if (!undeclared.has(key)) undeclared.set(key, new Set());
        undeclared.get(key).add(name);
        return null;
      }
      return { kind: "location", program: p, name, ...d };
    },
    useProgram: (p) => void (using = p),
    deleteProgram: gone,
    deleteShader: gone,
    createBuffer: () => ({ kind: "buffer" }),
    deleteBuffer: gone,
    bindBuffer: () => undefined,
    bufferData: () => undefined,
    enableVertexAttribArray: () => undefined,
    vertexAttribPointer: () => undefined,
    enable: () => undefined,
    disable: () => undefined,
    createTexture: () => ({ kind: "texture" }),
    deleteTexture: gone,
    bindTexture: () => undefined,
    activeTexture: (unit) => {
      if (!(unit >= C.TEXTURE0 && unit < C.TEXTURE0 + 16)) problem(`activeTexture(${unit})`);
    },
    texParameteri: () => undefined,
    texStorage2D: (target, levels, format, w, h) => {
      if (!(w > 0 && h > 0) || !(levels >= 1) || levels > Math.floor(Math.log2(Math.max(w, h))) + 1) problem(`texStorage2D: ${levels} levels of ${w}x${h}`);
      if (!FORMATS.has(format)) problem(`texStorage2D: format 0x${Number(format).toString(16)}`);
      if (format !== C.RGBA8 && noFloat && format !== C.RGBA16F && format !== C.R16F) problem(`texStorage2D: a float buffer (0x${Number(format).toString(16)}) where the browser has none`);
      // WebGL 2 promises 2048 at the least
      if (w > 4096 || h > 4096) problem(`texStorage2D: ${w}x${h}, over what most GPUs take`);
    },
    texImage2D: (...a) => {
      if (a.length === 6) picture(a[5], "texImage2D");
      else if (!(a[3] > 0 && a[4] > 0)) problem(`texImage2D: ${a[3]}x${a[4]}`);
      else if (a.length === 9 && a[8] && ArrayBuffer.isView(a[8]) && a[8].length < a[3] * a[4]) problem(`texImage2D: ${a[8].length} numbers for ${a[3]}x${a[4]}`);
    },
    texSubImage2D: () => undefined,
    generateMipmap: () => undefined,
    pixelStorei: () => undefined,
    createFramebuffer: () => ({ kind: "framebuffer" }),
    deleteFramebuffer: gone,
    deleteRenderbuffer: gone,
    bindFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    checkFramebufferStatus: () => C.FRAMEBUFFER_COMPLETE,
    viewport: (x, y, w, h) => {
      if (!(w > 0 && h > 0)) problem(`viewport ${w}x${h}`);
    },
    drawArrays: () => {
      if (!using) problem("drawArrays with no program in use");
      else if (using.deleted) problem("drawArrays with a deleted program in use");
      sent = true;
    },
    drawArraysInstanced: (mode, first, count, instances) => {
      if (!using) problem("drawArraysInstanced with no program in use");
      else if (using.deleted) problem("drawArraysInstanced with a deleted program in use");
      if (!(instances >= 1) || !(count >= 1)) problem(`drawArraysInstanced: ${count} vertices, ${instances} instances`);
      sent = true;
    },
    createVertexArray: () => ({ kind: "vertex array" }),
    deleteVertexArray: gone,
    bindVertexArray: () => undefined,
    blendEquation: () => undefined,
    blendFunc: () => undefined,
    clearColor: () => undefined,
    clear: () => {
      sent = true;
    },
    flush: () => undefined,
    finish: () => undefined,
    // a fence is done at once (nothing is drawn), or `slow` ms on
    fenceSync: () => {
      if (!sent) problem("fenceSync with no work sent since the last one");
      sent = false;
      const f = { kind: "sync", at: Date.now() };
      fences.add(f);
      return f;
    },
    getSyncParameter: (f, what) => {
      if (!fences.has(f)) problem("getSyncParameter of a fence that was let go");
      return what === C.SYNC_STATUS ? (Date.now() - f.at >= slow ? C.SIGNALED : 0x9118) : 0;
    },
    deleteSync: (f) => {
      if (!fences.delete(f)) problem("deleteSync of a fence that was let go or never made");
    },
  };
  // the uniform setters: the location belongs to the program in use, the call fits the declared type
  for (const name of Object.keys(FITS))
    gl[name] = (loc, ...v) => {
      if (loc === null) return;
      if (!loc || loc.kind !== "location") return problem(`${name}(${loc}): not a location`);
      if (loc.program.deleted) problem(`${name} ${loc.name}: a location of a deleted program`);
      if (loc.program !== using) problem(`${name} ${loc.name}: the location is of another program than the one in use`);
      if (!FITS[name].includes(loc.type)) problem(`${name} ${loc.name}: declared ${loc.type}`);
      const values = name === "uniformMatrix4fv" ? Array.from(v[1] ?? []) : name.endsWith("v") ? Array.from(v[0] ?? []) : v;
      const n = WIDTH[loc.type] ?? 1;
      if (name.endsWith("v") && (values.length % n || values.length / n > loc.size)) problem(`${name} ${loc.name}: ${values.length} numbers for ${loc.size} ${loc.type}`);
      if (!name.endsWith("v") && values.length !== n) problem(`${name} ${loc.name}: ${values.length} numbers for a ${loc.type}`);
      const i = values.findIndex(bad);
      if (i >= 0 || !values.length) problem(`${name} ${loc.name}: value ${i >= 0 ? values[i] : "missing"}`);
    };
  // every call: no undefined, NaN or infinite argument
  const checked = {};
  for (const [k, f] of Object.entries(gl)) {
    if (typeof f !== "function") {
      checked[k] = f;
      continue;
    }
    checked[k] = (...a) => {
      count(k);
      const i = a.findIndex(bad);
      if (i >= 0 && !k.startsWith("uniform")) problem(`${k}: argument ${i + 1} is ${a[i]}`);
      if (!k.startsWith("delete")) {
        const j = a.findIndex((x) => x && typeof x === "object" && x.deleted === true);
        if (j >= 0) problem(`${k}: argument ${j + 1} is a ${a[j].kind} that was deleted`);
      }
      return f(...a);
    };
  }
  return { gl: checked, problems, undeclared, calls };
};

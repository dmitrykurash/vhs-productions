import { SH, SW } from "../../../engine/machina/config";
import { createEngine, type Engine } from "../../../engine/machina/gl/engine";
import type { PlaceName } from "../../../engine/machina/places";

/**
 * The page's one canvas, one WebGL context and one engine (engine/machina/gl/engine.ts), for the live
 * View and for a file alike (never both at once: the shell unmounts the View during an export).
 *
 * An engine has one size for life, and no way to give back what it took. So the stage makes the
 * context itself (with the engine's own attributes, so that the engine's getContext is handed this
 * one), records every GPU object made on it, and when another size is wanted (footage of another
 * shape, another Quality, a file's own size) deletes all of them and makes the engine again on the
 * same canvas and context. The canvas element stays the same throughout: `picture()` (index.tsx)
 * hands it out once and for all.
 *
 * The engine keeps nothing from one frame to the next (an instrument's frame before is handed in;
 * a tape's state is worked out on the CPU from the frame number), so the engine made again draws the
 * next frame as the old one would have, at its new size.
 */

/** The context's attributes, as engine/machina/gl/engine.ts asks for them. */
const ATTRS: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: "high-performance" };

/** A GPU object of the context (a texture, a framebuffer, a program, ...). */
type GLThing = object;
/** The GPU objects a context can make, and how each is deleted. */
const KINDS = [
  ["createTexture", "deleteTexture"],
  ["createFramebuffer", "deleteFramebuffer"],
  ["createRenderbuffer", "deleteRenderbuffer"],
  ["createBuffer", "deleteBuffer"],
  ["createProgram", "deleteProgram"],
  ["createShader", "deleteShader"],
  ["createVertexArray", "deleteVertexArray"],
  ["createQuery", "deleteQuery"],
  ["createSampler", "deleteSampler"],
] as const;

export type Stage = {
  canvas: HTMLCanvasElement;
  /** The engine's context (a second getContext on the canvas gives the same one): for fences, and to ask whether it can draw into floats. */
  gl: WebGL2RenderingContext;
  engine: Engine;
  float: boolean;
  W: number;
  H: number;
  /** The photographs of places this engine has been given. */
  photos: Set<string>;
  /** How many times an engine has been made on this stage (a View notices a new one by it). */
  made: number;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The engine's own message for a missing WebGL 2 speaks of rendering films; the site says it its own way. */
export const NO_WEBGL2 = "This browser has no WebGL 2, which these filters need. Try a recent version of Chrome, Edge, Firefox or Safari.";
export const LOST = "The picture was lost: the browser took the graphics card back (after sleep, or a reset of the card). Reload the page to start it again.";
/** Said on a stack whose instrument needs float buffers, in a browser that cannot draw into them. */
export const NO_FLOAT =
  "This filter needs a browser that can draw into float buffers, a part of WebGL 2, and this one cannot, so nothing is shown rather than a wrong picture. The other filters work here. To use this one, try another browser or computer.";

type Base = { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; float: boolean; owned: [string, GLThing][] };
let base: Base | null = null;
let stage: Stage | null = null;
let made = 0;
/** Why there is no engine on this page: it could not be started, or its WebGL context was lost. Shown for every effect from then on. */
let stageError: string | null = null;
export const stageFailed = () => stageError;

const baseOf = (): Base => {
  if (base) return base;
  const canvas = document.createElement("canvas");
  canvas.className = "engine-canvas";
  const gl = canvas.getContext("webgl2", ATTRS) as WebGL2RenderingContext | null;
  if (!gl) {
    stageError = NO_WEBGL2;
    throw new Error(stageError);
  }
  const owned: [string, GLThing][] = [];
  // every object made on the context is recorded, to be deleted when the engine is made again
  const g = gl as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const [make, del] of KINDS) {
    const own = g[make];
    if (typeof own !== "function") continue;
    g[make] = (...a: unknown[]) => {
      const o = own.apply(gl, a) as GLThing | null;
      if (o) owned.push([del, o]);
      return o;
    };
  }
  // no attempt is made to get it back (preventDefault is not called): the page says to reload
  canvas.addEventListener("webglcontextlost", () => {
    stageError = LOST;
    stage = null;
    base = null;
  });
  base = { canvas, gl, float: Boolean(gl.getExtension("EXT_color_buffer_float")), owned };
  return base;
};

/** Delete every GPU object the engine made: what is still in use on the card is freed when the card is done with it. */
const free = (b: Base) => {
  const g = b.gl as unknown as Record<string, (o: GLThing) => void>;
  for (const [del, o] of b.owned) {
    try {
      g[del].call(b.gl, o);
    } catch {
      // a context that is going away: nothing to give back
    }
  }
  b.owned.length = 0;
};

/**
 * The stage at W x H: the one there is if it has that size, else the engine made again at it (or
 * for the first time). Throws with a sentence for the visitor where there is no engine.
 */
export const getStage = (W: number, H: number): Stage => {
  if (stageError) throw new Error(stageError);
  if (stage && stage.W === W && stage.H === H) return stage;
  const b = baseOf();
  if (stage) free(b);
  stage = null;
  let engine: Engine;
  try {
    engine = createEngine(b.canvas, W, H, SW, SH);
  } catch (e) {
    // what was made before it failed is given back; a later size may still be made
    free(b);
    const m = message(e);
    if (/needs WebGL 2/.test(m)) {
      stageError = NO_WEBGL2;
      throw new Error(stageError);
    }
    throw new Error(made ? `The picture could not be set up at ${W} x ${H} (${m}). Choose a lower Quality and try again.` : `The filters could not be started in this browser (${m}). Reload the page to try again.`);
  }
  made++;
  stage = { canvas: b.canvas, gl: b.gl, engine, float: b.float, W, H, photos: new Set(), made };
  return stage;
};

/** The stage as it is, without making one (null before the first, or after the context was lost). */
export const currentStage = () => stage;

/**
 * A file being made holds the stage (offline.ts): a live View still mounted meanwhile draws nothing
 * and leaves the size alone, and draws again when the file lets go. The shell unmounts the Views
 * during an export (types.ts Offline.dispose); this keeps the two apart if one is not.
 */
let heldBy: object | null = null;
export const holdStage = (who: object) => {
  heldBy = who;
};
export const releaseStage = (who: object) => {
  if (heldBy === who) heldBy = null;
};
export const stageHeld = () => heldBy !== null;

/** Give a photograph of a place to the stage's engine once. */
export const givePhoto = (s: Stage, name: PlaceName, img: TexImageSource) => {
  if (s.photos.has(name)) return;
  s.engine.setPhoto(name, img);
  s.photos.add(name);
};

import type { FrameInput, SceneInput } from "../../../engine/machina/gl/engine";
import type { PlaceName } from "../../../engine/machina/places";
import type { FootageDef } from "../types";
import type { Built } from "./effects";
import { finishOf, planAt, type Part, type Plan } from "./plan";
import { dropSource, ReelSource, sourceOf } from "./sources";

/**
 * What the engine is given for one frame, from what `frameAt` says the frame is made of: the
 * engine's FrameInput (engine/machina/gl/engine.ts). The numbers come from plan.ts; here the
 * pictures are added (from `Pictures`, below). A reel shot is the video as it plays, a vector-film
 * clip the JPEG frame of that number, and for an instrument the frame before it (the film's own
 * frame files, clamped at the first). Nothing here draws vectors: the tube is given an empty layer.
 * A visitor's video is the video as it plays, like a reel shot; under the scan processor it is
 * first laid in a 4:3 picture of its own (`fitted`, plan.ts Part.fit). The page's pictures come from
 * `livePictures`; a file's from the export (./offline.ts).
 *
 * While a picture the frame needs is not there, the engine is not called: `{ wait }` says whether
 * that is loading (a source that has never had a frame, a photograph not yet arrived) or a moment
 * without a frame in a source that has had one (a video going back to the start of its stretch),
 * when the last drawing stays and nothing is said. Throws with the name of a file that could not
 * be loaded.
 */

let empty: HTMLCanvasElement | null = null;
const noVectors = () => {
  if (!empty) {
    empty = document.createElement("canvas");
    empty.width = 4;
    empty.height = 4;
  }
  return empty;
};

/** A photograph of a place is on the engine by the time a frame in that place is drawn: `photo` says whether it is. */
export type Photos = (name: PlaceName) => boolean;
export type Wait = { wait: "loading" | "hold" };

/**
 * Where the pictures of footage come from. The page uses its live sources (`livePictures`, from
 * ./sources.ts); the engine check (app/tools/engine-smoke.ts) hands in flat grey stand-ins.
 *   frame    the frame a shot shows (`index`: a clip's frame; a reel shot shows what its video shows
 *            now), or null while there is none; throws with the name of a file that could not be loaded
 *   before   the frame before it, for an instrument
 *   started  whether the footage has ever had a frame (then a moment without one is a hold, not loading)
 */
export type Pictures = {
  frame: (f: FootageDef, index: number) => TexImageSource | null;
  before: (f: FootageDef, index: number) => TexImageSource | null;
  started: (f: FootageDef) => boolean;
};
export const livePictures: Pictures = {
  frame: (f, index) => {
    const src = sourceOf(f);
    if (src.error) {
      // reported by the caller; the next ask makes a new source and tries again
      dropSource(f);
      throw new Error(src.error);
    }
    return src instanceof ReelSource ? src.frame() : src.frame(index);
  },
  before: (f, index) => {
    const src = sourceOf(f);
    return src instanceof ReelSource ? src.before() : src.frame(Math.round(index) - 1);
  },
  started: (f) => sourceOf(f).started,
};

/** A picture's own size in pixels, whatever kind of picture it is (a video, an image, a canvas, a bitmap, a VideoFrame). */
export const sizeOf = (img: TexImageSource): [number, number] => {
  const q = img as { videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number; displayWidth?: number; displayHeight?: number; width?: number; height?: number };
  return [q.videoWidth || q.naturalWidth || q.displayWidth || q.width || 0, q.videoHeight || q.naturalHeight || q.displayHeight || q.height || 0];
};

/**
 * A visitor's video laid in a 4:3 picture of its own (Part.fit): `fit` picture widths wide, centred,
 * in its own shape, black round it. Two of them, the frame and the frame before, drawn again for
 * every frame. 1024 x 768: more than the vector film's clips (752 x 560), which is all the scan
 * processor was made for; its tape reads 760 x 480.
 */
const FIT_W = 1024, FIT_H = 768;
const fits: HTMLCanvasElement[] = [];
export const fitted = (img: TexImageSource, fit: number, slot: 0 | 1): HTMLCanvasElement => {
  let c = fits[slot];
  if (!c) {
    c = fits[slot] = document.createElement("canvas");
    c.width = FIT_W;
    c.height = FIT_H;
  }
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, FIT_W, FIT_H);
  const [sw, sh] = sizeOf(img);
  if (sw > 0 && sh > 0) {
    const w = fit * FIT_W, h = (w * sh) / sw;
    g.drawImage(img as CanvasImageSource, (FIT_W - w) / 2, (FIT_H - h) / 2, w, h);
  }
  return c;
};

export const inputs = (plan: Plan, photo: Photos, pictures: Pictures = livePictures): FrameInput | Wait => {
  const scene = (p: Part, slot: 0 | 1): SceneInput | Wait => {
    const { spec, ref, u, video } = p;
    let plate: TexImageSource | null = null;
    let before: TexImageSource | null = null;
    if (ref) {
      plate = pictures.frame(ref.footage, ref.index);
      if (plate && spec.look.video) before = pictures.before(ref.footage, ref.index);
      if (!plate) return { wait: pictures.started(ref.footage) ? "hold" : "loading" };
      // only one shot of a frame is ever of the scan processor (the film's shot is never in a transition)
      if (p.fit !== undefined && slot === 0) {
        plate = fitted(plate, p.fit, 0);
        if (before) before = fitted(before, p.fit, 1);
      }
    }
    if (spec.look.room && !photo(spec.look.room.place)) return { wait: "loading" };
    return { vec: noVectors(), plate, before, fluid: u.fluid, video, signal: u.signal, tube: u.tube, focus: u.focus, room: u.room, dub: u.dub };
  };
  const a = scene(plan.a, 0);
  const b = plan.b ? scene(plan.b, 1) : null;
  if ("wait" in a) return a;
  if (b && "wait" in b) return b;
  return { a, b, warp: plan.warp, ...finishOf(plan) };
};

/** Frame `t` of the page of an effect, as the engine is given it (plan.ts planAt, then the pictures): what the page draws. */
export const inputsAt = (b: Built, t: number, scale: number, photo: Photos, pictures: Pictures = livePictures): FrameInput | Wait => inputs(planAt(b, t, scale), photo, pictures);

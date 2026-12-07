import type { Frame, Spec } from "../../../engine/machina/film";
import type { Uniforms } from "../../../engine/machina/gl/engine";
import { uniformsFor, warpUniforms } from "../../../engine/machina/gl/look";
import { videoUniforms } from "../../../engine/machina/video/treat";
import { footageById } from "../footage";
import type { FootageDef } from "../types";
import { shotFrame, type Built } from "./effects";
import { FILM_ASPECT, fitWidth, footageAspect, spanFactor } from "./shape";

/**
 * What a frame is made of before any picture is fetched: which footage each shot shows and every
 * number the engine is given. Nothing here touches the page, so the dry run (app/tools/dry-run.mjs)
 * checks exactly the numbers the page hands the engine (frame.ts adds the pictures).
 *
 * A shot's numbers are made as the vector film made them: the look's
 * uniforms by uniformsFor, the instrument's by videoUniforms with the footage's own shape, the tape
 * that goes with the look (uniformsFor's `dub`), the warp by warpUniforms, and the lens and bloom
 * of two shots mixed as the transition goes.
 *
 * In a picture that is not the films' 16:9 (Built.aspect, ./shape.ts) the films' numbers for the
 * frame are made for its shape here, after src/ has made them for 16:9: every camera's span is
 * narrowed by spanFactor, the camera's ray (the tube and the focus pass), the warp and a place's
 * frame are given the picture's height over its width, and the last pass's lens is given it too
 * where the picture is wider than tall. In a picture taller than wide the lens is given 1: the last
 * pass measures its distortion, fringes and vignette in widths of the frame, and the films' vignette
 * would close over the top and bottom of a tall frame; given 1 it is the square frame's lens,
 * stretched to the frame's height. A 16:9 picture is made exactly as before.
 */

/**
 * The frame number the noise of the picture is seeded by, for an effect on the page's own clock, is
 * wrapped at this (two minutes): the shaders hash it in single floats, which go blocky on very large
 * numbers. Only that number: the shots, their cameras and their events run on the frame as it is.
 */
export const NOISE_LOOP = 3600;

/** The footage a shot shows and the frame of it: through an instrument (`footage`) or as it is (`plate`). */
export type Ref = { footage: FootageDef; index: number };
/**
 * `fit`: the footage is handed to the engine laid in a 4:3 picture of its own first, this many
 * picture widths wide and centred, black round it (frame.ts): a visitor's video under the scan
 * processor, whose tape at the source reads a 4:3 picture (engine/machina/gl/engine.ts).
 */
export type Part = { spec: Spec; ref: Ref | null; u: ReturnType<typeof uniformsFor>; video: Uniforms | null; fit?: number };
export type Plan = { a: Part; b: Part | null; warp: Uniforms | null; mix: number };
/** The footage of an id: the stack's own (a visitor's video is not among the site's), else the site's. */
export type Lookup = (id: string) => FootageDef | undefined;

export const refOf = (spec: Spec, lookup: Lookup = footageById): Ref | null => {
  const r = spec.footage && spec.look.video ? { id: spec.footage.clip, index: spec.footage.index } : spec.plate ? { id: spec.plate.name, index: spec.plate.index } : null;
  if (!r) return null;
  const footage = lookup(r.id);
  if (!footage) throw new Error(`No footage called "${r.id}".`);
  return { footage, index: r.index };
};

export const partOf = (spec: Spec, frame: number, scale: number, aspect = FILM_ASPECT, lookup: Lookup = footageById): Part => {
  const ref = refOf(spec, lookup);
  const af = ref ? (ref.footage.kind === "upload" ? footageAspect(ref.footage) : ref.footage.aspect) : 1;
  const fit = ref?.footage.kind === "upload" && spec.look.video?.kind === "scan" ? fitWidth(af, aspect, "cover") : undefined;
  if (aspect === FILM_ASPECT) {
    const u = uniformsFor(spec.look, frame, Boolean(ref), scale);
    const video = ref && spec.look.video ? videoUniforms(spec.look.video, frame, af) : null;
    return fit === undefined ? { spec, ref, u, video } : { spec, ref, u, video, fit };
  }
  // the frame's shape (see the head of this file); a place's camera moves over its photograph, not the tube
  const look = spec.look.room ? spec.look : { ...spec.look, cam: { ...spec.look.cam, span: spec.look.cam.span * spanFactor(aspect) } };
  const shaped: Spec = { ...spec, look };
  const u0 = uniformsFor(look, frame, Boolean(ref), scale);
  const u = {
    ...u0,
    tube: look.room ? u0.tube : { ...u0.tube, uAspect: 1 / aspect },
    final: { ...u0.final, uAspect: aspect >= 1 ? 1 / aspect : 1 },
    room: u0.room ? { ...u0.room, uniforms: { ...u0.room.uniforms, uFrameAspect: 1 / aspect, uFrameW: 1920 * scale * Math.min(1, aspect) } } : u0.room,
  };
  const video = ref && look.video ? videoUniforms(look.video, frame, af) : null;
  return fit === undefined ? { spec: shaped, ref, u, video } : { spec: shaped, ref, u, video, fit };
};

export const planOf = (fr: Frame, frame: number, scale: number, aspect = FILM_ASPECT, lookup: Lookup = footageById): Plan => {
  const warp = fr.warp ? warpUniforms(fr.warp, frame) : null;
  return {
    a: partOf(fr.a, frame, scale, aspect, lookup),
    b: fr.b ? partOf(fr.b, frame, scale, aspect, lookup) : null,
    warp: warp && aspect !== FILM_ASPECT ? { ...warp, uAspect: 1 / aspect } : warp,
    mix: fr.mix,
  };
};

/** Two shots' uniforms of the same pass, `k` of the way from the first to the second. */
export const mixed = (a: Uniforms, b: Uniforms, k: number): Uniforms => {
  const out: Uniforms = {};
  for (const key in a) {
    const x = a[key], y = b[key] ?? x;
    out[key] = typeof x === "number" ? x + ((y as number) - x) * k : x.map((v, i) => v + ((y as number[])[i] - v) * k);
  }
  return out;
};

/** The bloom and final passes of a frame: one shot's, or two mixed as a transition says. */
export const finishOf = (p: Plan): { bloom: number[]; final: Uniforms } =>
  p.b ? { bloom: p.a.u.bloom.map((v, i) => v + (p.b!.u.bloom[i] - v) * p.mix), final: mixed(p.a.u.final, p.b.u.final, p.mix) } : { bloom: p.a.u.bloom, final: p.a.u.final };

/**
 * Frame `t` of the page (frames since the stack's effects or footage last changed): the frame of
 * its shots it shows (Built.frame, which is frameAt at the frame of the shots, with the rest of the
 * stack laid on at `t`), and the number the engine is handed as the frame. A stack whose shots are
 * a shot of the film (`filmFrame`) is handed the film's own frame number; any other the page's,
 * wrapped at NOISE_LOOP. A clip that plays at its own speed in place of the shot's own
 * (`footageAt`) is shown at its frame for `t`. `scale`: the picture's long side against 1920
 * (./shape.ts scaleOf); its shape is the stack's (Built.aspect).
 */
export const planAt = (b: Built, t: number, scale: number): Plan => {
  const at = shotFrame(b, t);
  let fr = b.frame(t);
  if (b.footageAt) {
    const index = b.footageAt(t);
    const moved = (s: Spec): Spec => (s.footage ? { ...s, footage: { ...s.footage, index } } : s);
    fr = { ...fr, a: moved(fr.a), b: fr.b ? moved(fr.b) : null };
  }
  const lookup: Lookup = (id) => b.uses.find((u) => u.id === id) ?? footageById(id);
  return planOf(fr, b.filmFrame ? at : t % NOISE_LOOP, scale, b.aspect ?? FILM_ASPECT, lookup);
};

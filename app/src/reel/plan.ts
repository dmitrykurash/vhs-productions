/**
 * What a stack of reel effects draws on, and for how long: shared by the live View (./index.tsx) and
 * the frames of a file (./offline.tsx).
 */
import type { EffectMeta, FootageDef, Layer, Params } from "../types";
import { FILM_ASPECT } from "./config-shim";
import { SHOTS, type ShotName } from "./dc/Footage";
import { DRAW, type LayerSpec, leftOut, rateOf } from "./draw";
import { FPS, shotFrames } from "./parts";
import { type Feed, uploadFrames } from "./source";

export const defaultsOf = (effect: EffectMeta): Params => Object.fromEntries(effect.params.map((d) => [d.key, d.value]));

/**
 * Width over height of the picture this side draws for these layers on this footage: the visitor's
 * video's own shape, else 16:9 (the reel's shots; a vector-film clip is shown as a reel shot here).
 * No reel effect keeps a shape of its own. Over the engine's picture the reel side takes the
 * engine's shape (live: its canvas's; in a file: the size it is given).
 */
export const aspect = (_layers: Layer[], footage: FootageDef): number => {
  const u = footage.kind === "upload" ? footage.upload : undefined;
  return u && u.width > 0 && u.height > 0 ? u.width / u.height : FILM_ASPECT;
};

/** The visitor's video as the composition gets it (null for any other footage). */
export const feedOf = (footage: FootageDef, moments: Feed["moments"] = null): Feed => {
  const u = footage.kind === "upload" ? footage.upload : undefined;
  if (!u) return { kind: "shot", moments };
  return { kind: "upload", url: u.url, duration: u.duration, frames: uploadFrames(u.duration), aspect: u.width > 0 && u.height > 0 ? u.width / u.height : FILM_ASPECT, moments };
};

/**
 * With the engine's picture under the stack there is no shot to time it by: the loop is 8 s, made a
 * whole number of the longest cycle of an effect in it (the TV switch-on's).
 */
const UNDER_SPAN = 8 * FPS;

/**
 * Frames of the Player's loop: the first effect's own loop, or its shot at its speed, or the visitor's
 * video's whole length (`upload`: its steps of 1/FPS s); with `under`, see UNDER_SPAN.
 */
export const lengthOf = (layers: LayerSpec[], shot: ShotName, under: boolean, upload?: number) => {
  if (under) {
    const cycle = Math.max(0, ...layers.map((l) => DRAW[l.id]?.cycle?.(l.p) ?? 0));
    return cycle > 0 ? cycle * Math.ceil(UNDER_SPAN / cycle) : UNDER_SPAN;
  }
  return DRAW[layers[0].id]?.frames ?? (upload ? Math.max(upload, 2) : shotFrames(shot, rateOf(layers)));
};

/**
 * The Player's key: a new Player for a new stack (its tree and its length change), a new shot or
 * upload, a switch between the footage and the engine's picture, or a new shape or scale of the frame.
 * With the engine's picture the shot is not shown.
 */
export const keyOf = (ids: string[], shot: string, under: boolean, frame = "") => `${ids.join("+")}|${under ? "under" : shot}|${frame}`;

/** What the stack draws on: the shot to time it by (and draw, unless the footage is an upload), and what is told about it. */
export const plan = (layers: Layer[], footage: FootageDef, under: boolean) => {
  const ids = layers.map((l) => l.effect.id);
  const first = layers[0]?.effect;
  const takesFootage = !!first && first.footageKinds.length > 0;
  const upload = footage.kind === "upload" && footage.upload ? footage.upload : null;
  const fits = (footage.kind === "reel" && footage.id in SHOTS) || !!upload;
  const shot = (takesFootage && footage.kind === "reel" && footage.id in SHOTS ? footage.id : first && first.footage in SHOTS ? first.footage : "look") as ShotName;
  // what is wrong with the stack (errors), and what is shown in another way than asked (notes)
  const problems: string[] = [];
  const notes: string[] = [];
  ids.forEach((id, i) => {
    if (!DRAW[id]) problems.push(`There is no filter ${id} here.`);
    else if (leftOut(id, i, under)) notes.push(`${id} ${layers[i].effect.name} ${layers[i].effect.footageKinds.length ? "draws from the footage itself" : "draws its own picture"}, so it can only be first in a stack: it is left out here`);
  });
  if (!under && first && takesFootage && !fits && DRAW[first.id]) notes.push(`${first.id} ${first.name} cannot use this sample video: another sample is shown in its place`);
  const told = problems[0] ?? (notes.length ? `note: ${notes.join("; ")}.` : undefined);
  return { ids, first, takesFootage, upload: takesFootage && !under ? upload : null, shot, told };
};

/** Every parameter of every layer with a value. */
export const specsOf = (layers: Layer[]): LayerSpec[] => layers.map((l) => ({ id: l.effect.id, p: { ...defaultsOf(l.effect), ...l.params } }));

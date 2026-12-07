import { footageById } from "../footage";
import type { FootageDef, Layer } from "../types";
import { engineEffect, stackOf, takes, type EngineEffect } from "./effects";
import { planAt } from "./plan";

/**
 * Which layers of a stack do nothing at the moment because the rest of it replaces all they set
 * (two transitions: the last gives the shots; two kinds of tube; a camera after a camera; an
 * instrument after an instrument). Judged by the numbers the engine would be given, nothing
 * drawn: a layer is idle when the stack makes the same frames with it as without it, at frames 0,
 * 20 and 45, on a reel shot and on a clip (of the kinds every layer of the stack takes); and it is not idle if on its own
 * it makes no frame different from the clean picture (a slider at the clean value: it replaces
 * nothing and is replaced by nothing, it simply has nothing to show). Most often a layer is idle
 * because later ones set all it sets; it is also idle when an earlier one leaves it nothing to act
 * on (a camera over a place, which has its own; a treatment of footage that is switched off).
 */

const FRAMES = [0, 20, 45];
/** A reel shot and a clip: the judgement is made on both kinds. */
const ON = ["look", "m-hand"].map((id) => footageById(id)).filter(Boolean) as FootageDef[];
const SCALE = 1280 / 1920;

/** Whether two values are the same, number for number (arrays and objects by their contents). */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/** The numbers the engine is given for a frame of the page (as the page makes them), and which footage it shows: what two stacks are compared by. */
export const numbersAt = (layers: { e: EngineEffect; p: Layer["params"] }[], f: FootageDef, t: number) => {
  const p = planAt(stackOf(layers, f), t, SCALE);
  const part = (x: typeof p.a | null) => (x ? { ref: x.ref ? [x.ref.footage.id, x.ref.index] : null, u: x.u, video: x.video } : null);
  return { a: part(p.a), b: part(p.b), warp: p.warp, mix: p.mix };
};

const sameFrames = (x: { e: EngineEffect; p: Layer["params"] }[], y: { e: EngineEffect; p: Layer["params"] }[], f: FootageDef) => FRAMES.every((t) => same(numbersAt(x, f, t), numbersAt(y, f, t)));

/** The last answer, for the shell asking again about the same stack (a few ms for six layers). */
let last: { key: string; out: string[] } | null = null;

export const idleOf = (layers: Layer[]): string[] => {
  const key = JSON.stringify(layers.map((l) => [l.effect.id, l.params]));
  if (last?.key === key) return [...last.out];
  const out = judge(layers);
  last = { key, out };
  return [...out];
};

const judge = (layers: Layer[]): string[] => {
  const ls = layers.flatMap((l) => {
    const e = engineEffect(l.effect.id);
    return e ? [{ e, p: l.params }] : [];
  });
  if (ls.length < 2) return [];
  const out: string[] = [];
  ls.forEach((l, i) => {
    try {
      const rest = ls.filter((_, j) => j !== i);
      const on = ON.filter((f) => ls.every(({ e }) => takes(e, f)));
      if (!on.length) return;
      const replaced = on.every((f) => sameFrames(ls, rest, f));
      if (replaced && !on.every((f) => sameFrames([l], [], f))) out.push(l.e.id);
    } catch {
      // a stack that cannot be judged is not dimmed
    }
  });
  return out;
};

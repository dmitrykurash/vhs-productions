import { Easing, interpolate } from "remotion";

export type Ease = (t: number) => number;

/** The motion vocabulary of the piece. Fast attacks, long settles, hard whips. */
export const E = {
  linear: Easing.linear as Ease,
  // settles
  outExpo: Easing.bezier(0.16, 1, 0.3, 1) as Ease,
  outQuint: Easing.bezier(0.22, 1, 0.36, 1) as Ease,
  outQuart: Easing.bezier(0.25, 1, 0.5, 1) as Ease,
  outCirc: Easing.bezier(0, 0.55, 0.45, 1) as Ease,
  outBack: Easing.bezier(0.34, 1.56, 0.64, 1) as Ease,
  outBackSoft: Easing.bezier(0.3, 1.28, 0.6, 1) as Ease,
  // attacks
  inExpo: Easing.bezier(0.7, 0, 0.84, 0) as Ease,
  inQuint: Easing.bezier(0.64, 0, 0.78, 0) as Ease,
  inBack: Easing.bezier(0.36, 0, 0.66, -0.56) as Ease,
  // through moves
  inOutExpo: Easing.bezier(0.87, 0, 0.13, 1) as Ease,
  inOutQuint: Easing.bezier(0.83, 0, 0.17, 1) as Ease,
  inOutCirc: Easing.bezier(0.85, 0, 0.15, 1) as Ease,
  inOutCubic: Easing.bezier(0.65, 0, 0.35, 1) as Ease,
  // signature curves
  snap: Easing.bezier(0.2, 0, 0, 1) as Ease, // instant launch, glides into place
  whip: Easing.bezier(0.9, 0, 0.1, 1) as Ease, // holds, cracks across, holds
  drift: Easing.bezier(0.45, 0.05, 0.25, 1) as Ease, // slow mechanical travel
} as const;

/** value from a to b between frames f0 and f1, clamped outside. */
export const tween = (
  frame: number,
  f0: number,
  f1: number,
  a: number,
  b: number,
  ease: Ease = E.outExpo,
): number => {
  if (f1 <= f0) return frame >= f1 ? b : a;
  return interpolate(frame, [f0, f1], [a, b], {
    easing: ease,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
};

/** 0..1 progress between two frames. */
export const prog = (frame: number, f0: number, f1: number, ease: Ease = E.outExpo) =>
  tween(frame, f0, f1, 0, 1, ease);

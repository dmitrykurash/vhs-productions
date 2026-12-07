import React from "react";
import { H, W } from "../square";
import { hash, shash } from "../../../../engine/lib/rand";

const STOPS: [number, [number, number, number]][] = [
  [0.0, [5, 5, 5]],
  [0.14, [8, 18, 120]],
  [0.32, [24, 56, 255]],
  [0.5, [34, 198, 242]],
  [0.6, [244, 251, 255]],
  [0.7, [255, 227, 77]],
  [0.84, [255, 138, 26]],
  [1.0, [242, 40, 27]],
];
const LEVELS = 20;
const COLORS = Array.from({ length: LEVELS + 1 }, (_, i) => {
  const v = i / LEVELS;
  let k = 0;
  while (k < STOPS.length - 2 && v > STOPS[k + 1][0]) k++;
  const [a, ca] = STOPS[k];
  const [b, cb] = STOPS[k + 1];
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * t)).join(",")})`;
});

type Props = {
  /** Heat 0..1 at a point of the frame. */
  field: (x: number, y: number) => number;
  cols?: number;
  /** Height of one sample in px: smaller = finer bands. */
  cell?: number;
  /** 0..1: columns switch on from the left. */
  reveal?: number;
  /** 0..1 share of the column pitch that is painted. */
  fill?: number;
  seed?: number;
  /** How far columns slip against each other vertically, in px. */
  slip?: number;
};

/**
 * Thermal read-out built from vector bars: the frame is cut into columns, every column
 * samples the heat field with its own vertical slip and stretch, and equal readings merge
 * into bands. The result is the stretched-pixel look of the inspiration prints, fully animatable.
 */
export const Thermal: React.FC<Props> = ({ field, cols = 48, cell = 10, reveal = 1, fill = 0.94, seed = 1, slip = 90 }) => {
  const pitch = W / cols;
  const bars: React.ReactNode[] = [];
  const n = Math.ceil(H / cell);
  for (let c = 0; c < cols; c++) {
    if (c / cols >= reveal) break;
    const xc = (c + 0.5) * pitch;
    const off = shash(c, seed) * slip;
    const stretch = 1 + hash(c, seed, 2) * 0.9;
    const w = pitch * fill;
    let runStart = 0;
    let runLevel = -1;
    for (let i = 0; i <= n; i++) {
      let level = -1;
      if (i < n) {
        const y = (i + 0.5) * cell;
        const v = field(xc, (y - H / 2) / stretch + H / 2 + off);
        level = Math.max(0, Math.min(LEVELS, Math.floor(v * LEVELS)));
      }
      if (level !== runLevel) {
        if (runLevel >= 2) {
          bars.push(<rect key={`${c}-${runStart}`} x={xc - w / 2} y={runStart * cell} width={w} height={(i - runStart) * cell} fill={COLORS[runLevel]} />);
        }
        runStart = i;
        runLevel = level;
      }
    }
  }
  return <g shapeRendering="crispEdges">{bars}</g>;
};

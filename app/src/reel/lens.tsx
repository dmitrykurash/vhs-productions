// The reel's lens: chromatic aberration, curvature and the tear. It differs from the film's own file
// in the import paths (the config shim) and in the lens map, which is made for the shape of the
// plate it is laid over (lensMap's `w` and `h`), so that the aberration stays radial in a frame of
// any shape. For a 16:9 plate the map is the film's, 320 x 180, value for value.
import React, { useEffect, useId, useMemo, useState } from "react";
import { AbsoluteFill, continueRender, delayRender } from "remotion";
import { mulberry32 } from "../../../engine/lib/rand";
import { BLEED, BLEED_Y, INK, K, PLATE_H, PLATE_W, RH } from "./config-shim";

export type Tear = {
  /** Largest sideways displacement, in design px. */
  amt: number;
  /** New value = new band layout. */
  seed: number;
  /** Roughly how many bands fit the frame height. */
  bands?: number;
};

export type Curve = "lens" | "scale";

type Props = {
  /**
   * Chromatic aberration: how far the two ends of the spectrum are pulled apart at the corners of
   * the frame, in design px (1920 wide). 3 is a quiet lens, 12 a strong one, 30+ a hit.
   */
  ca?: number;
  /** Spectral samples. More = smoother fringes; fewer = visible colour steps. */
  steps?: number;
  /** lens: nothing at the centre, growing fast toward the corners. scale: grows evenly from the centre. */
  curve?: Curve;
  /** 0..1 glow around bright areas. */
  bloom?: number;
  /** Blur over the whole picture, in design px: a focus pull. */
  defocus?: number;
  invert?: boolean;
  tear?: Tear | null;
  /** Drawn over the finished picture: film grain, dust, vignette. */
  overlay?: React.ReactNode;
  children: React.ReactNode;
};

/** The film's map: 320 x 180 for its 16:9 plate. Other shapes get a map of about the same area. */
const MAP_AREA = 320 * 180;
const maps = new Map<string, string>();

/** The size of the map for a plate `w` x `h` (any unit): its shape, 320 x 180 for 16:9. */
export const mapSize = (w = 16, h = 9) => {
  const a = w > 0 && h > 0 ? w / h : 16 / 9;
  const mw = Math.max(8, Math.round(Math.sqrt(MAP_AREA * a)));
  return { MAP_W: mw, MAP_H: Math.max(8, Math.round(MAP_AREA / mw)) };
};

/**
 * The displacement map of the lens. Red holds the sideways part and green the vertical part of a
 * vector that points from the frame centre outward; its length is the radial profile of the lens.
 * Made for a plate of the shape `w` x `h` (16:9 when not given), so the vectors are radial on it.
 */
export const lensMap = (curve: Curve, w?: number, h?: number): string => {
  const { MAP_W, MAP_H } = mapSize(w, h);
  const key = `${curve} ${MAP_W}x${MAP_H}`;
  const hit = maps.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = MAP_W;
  canvas.height = MAP_H;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const img = ctx.createImageData(MAP_W, MAP_H);
  const cx = (MAP_W - 1) / 2, cy = (MAP_H - 1) / 2;
  const corner = Math.hypot(cx, cy);
  const power = curve === "lens" ? 2 : 1;
  const rnd = mulberry32(7);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const dx = (x - cx) / corner, dy = (y - cy) / corner;
      const gain = Math.pow(Math.hypot(dx, dy), power - 1);
      const i = (y * MAP_W + x) * 4;
      // half a level of noise hides the 8-bit steps of the map
      img.data[i] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * dx * gain + (rnd() - 0.5))));
      img.data[i + 1] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * dy * gain + (rnd() - 0.5))));
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL("image/png");
  maps.set(key, url);
  return url;
};

const tri = (t: number, centre: number, half: number) => Math.max(0, 1 - Math.abs(t - centre) / half);

/** Where each spectral sample sits (-1 red end .. +1 blue end) and how much red, green and blue it carries. */
const spectrum = (steps: number) => {
  const n = Math.max(3, steps | 1);
  const ts = Array.from({ length: n }, (_, i) => -1 + (2 * i) / (n - 1));
  const raw = ts.map((t) => [tri(t, -0.75, 0.8), tri(t, 0, 0.8), tri(t, 0.75, 0.8)]);
  const sum = [0, 1, 2].map((c) => raw.reduce((s, w) => s + w[c], 0));
  return ts.map((t, i) => ({ t, w: raw[i].map((v, c) => v / sum[c]) }));
};

const OPAQUE = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1";

/**
 * The lens and the finishing pass over the whole frame.
 *
 * Chromatic aberration is built the way glass makes it. The picture is not split into three
 * shifted colour layers. It is resampled once for each of several points along the spectrum, each
 * point magnified by a slightly different amount about the centre of the frame, and the results
 * are added with the colour that part of the spectrum has. Every edge therefore smears into a
 * continuous rainbow that runs radially, is zero at the centre and widest in the corners, and the
 * picture softens a little where the smear is wide. The plate is larger than the frame, so at the
 * borders the lens pulls in real picture from outside instead of darkness.
 */
export const Lens: React.FC<Props> = ({ ca = 0, steps = 9, curve = "lens", bloom = 0, defocus = 0, invert = false, tear, overlay, children }) => {
  const id = `ln${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const pw = PLATE_W * K, ph = PLATE_H * K;
  const hasCA = ca > 0.15;
  const hasTear = !!tear && Math.abs(tear.amt) > 0.25;
  const hasBloom = bloom > 0.01;

  // the two maps are decoded before the first frame is taken, so no frame is drawn without the lens
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender("lens maps"));
  useEffect(() => {
    let live = true;
    Promise.all(
      (["lens", "scale"] as const).map(
        (c) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => img.decode().then(() => resolve(), () => resolve());
            img.onerror = () => resolve();
            img.src = lensMap(c, pw, ph);
          }),
      ),
    ).then(() => {
      if (live) setReady(true);
      continueRender(handle);
    });
    return () => {
      live = false;
    };
  }, [handle]);

  const samples = useMemo(() => spectrum(steps), [steps]);
  const table = useMemo(() => {
    if (!hasTear || !tear) return "";
    const rnd = mulberry32(Math.round(tear.seed * 7919) + 13);
    return Array.from({ length: 7 }, (_, i) => (i % 2 === 1 ? (rnd() < 0.5 ? 0.12 + rnd() * 0.2 : 0.68 + rnd() * 0.2) : 0.5).toFixed(3)).join(" ");
  }, [hasTear, tear]);

  const chain = [
    defocus > 0.15 ? `blur(${(defocus * K).toFixed(2)}px)` : "",
    hasBloom ? `url(#${id}glow)` : "",
    hasCA && ready ? `url(#${id}ca)` : "",
    hasTear ? `url(#${id}tear)` : "",
    invert ? "invert(1)" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          {hasCA && ready ? (
            <filter id={`${id}ca`} filterUnits="userSpaceOnUse" x="0" y="0" width={pw} height={ph} colorInterpolationFilters="sRGB">
              <feImage href={lensMap(curve, pw, ph)} x="0" y="0" width={pw} height={ph} preserveAspectRatio="none" result="map" />
              {samples.map((s, i) => {
                const m = `${s.w[0].toFixed(4)} 0 0 0 0  0 ${s.w[1].toFixed(4)} 0 0 0  0 0 ${s.w[2].toFixed(4)} 0 0  0 0 0 1 0`;
                // the red end is magnified most: it is read from nearer the centre
                const scale = 2 * ca * K * s.t;
                return (
                  <React.Fragment key={i}>
                    {Math.abs(scale) > 0.01 ? <feDisplacementMap in="SourceGraphic" in2="map" scale={scale.toFixed(3)} xChannelSelector="R" yChannelSelector="G" result={`d${i}`} /> : null}
                    <feColorMatrix in={Math.abs(scale) > 0.01 ? `d${i}` : "SourceGraphic"} type="matrix" values={m} result={`c${i}`} />
                    {i > 0 ? <feComposite in={i === 1 ? "c0" : `s${i - 1}`} in2={`c${i}`} operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result={`s${i}`} /> : null}
                  </React.Fragment>
                );
              })}
            </filter>
          ) : null}
          {hasBloom ? (
            <filter id={`${id}glow`} filterUnits="userSpaceOnUse" x="0" y="0" width={pw} height={ph} colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation={22 * K} result="soft" />
              <feColorMatrix in="soft" type="matrix" values={`${bloom} 0 0 0 0  0 ${bloom} 0 0 0  0 0 ${bloom} 0 0  0 0 0 1 0`} result="glow" />
              <feBlend in="SourceGraphic" in2="glow" mode="screen" />
            </filter>
          ) : null}
          {hasTear && tear ? (
            <filter id={`${id}tear`} filterUnits="userSpaceOnUse" x="0" y="0" width={pw} height={ph} colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency={`0.00001 ${((tear.bands ?? 6) / (RH * K)).toFixed(6)}`} numOctaves={1} seed={Math.round(tear.seed)} result="n0" />
              <feColorMatrix in="n0" type="matrix" values={OPAQUE} result="n1" />
              <feComponentTransfer in="n1" result="bands">
                <feFuncR type="discrete" tableValues={table} />
                <feFuncG type="discrete" tableValues="0.5" />
              </feComponentTransfer>
              <feDisplacementMap in="SourceGraphic" in2="bands" scale={tear.amt * 2 * K} xChannelSelector="R" yChannelSelector="G" />
            </filter>
          ) : null}
        </defs>
      </svg>
      {/* the plate: the frame plus its bleed */}
      <div style={{ position: "absolute", left: -BLEED * K, top: -BLEED_Y * K, width: pw, height: ph, backgroundColor: INK, overflow: "hidden", filter: chain || undefined }}>{children}</div>
      {overlay}
    </AbsoluteFill>
  );
};

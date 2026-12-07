import React, { useId, useMemo } from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { H, W } from "../square";
import { hash, mulberry32, shash } from "../../../../engine/lib/rand";

/** The scratch sheet: a grey photograph of a scratched, dusty surface, laid over the picture. */
const SCRATCH = staticFile("textures/scratch.jpg");

type Speck = { x: number; y: number; rx: number; ry: number; a: number; o: number };
type Line = { d: string; w: number; o: number; dash?: string };
type Plate = { specks: Speck[]; scratches: Line[]; fibres: Line[] };

const f1 = (n: number) => n.toFixed(1);

const makePlate = (seed: number, n: { specks: number; scratches: number; fibres: number }): Plate => {
  const r = mulberry32(seed);
  const specks: Speck[] = [];
  for (let i = 0; i < n.specks; i++) {
    const big = r() < 0.05;
    const rad = big ? 1.5 + r() * 2.4 : 0.35 + r() * r() * 1.3;
    specks.push({ x: r() * W, y: r() * H, rx: rad, ry: rad * (0.45 + r() * 0.55), a: r() * 180, o: 0.16 + r() * 0.6 });
  }
  const scratches: Line[] = [];
  for (let i = 0; i < n.scratches; i++) {
    const x0 = r() * W;
    const y0 = r() * H;
    // Most wear runs along one diagonal, the way a sheet gets dragged; the rest is stray.
    const ang = ((r() < 0.6 ? -62 + r() * 34 : r() * 180) * Math.PI) / 180;
    const len = 90 + r() * r() * 1200;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    const bend = (r() - 0.5) * len * 0.07;
    const cx = (x0 + x1) / 2 - Math.sin(ang) * bend;
    const cy = (y0 + y1) / 2 + Math.cos(ang) * bend;
    scratches.push({
      d: `M${f1(x0)} ${f1(y0)}Q${f1(cx)} ${f1(cy)} ${f1(x1)} ${f1(y1)}`,
      w: 0.5 + r() * 1.0,
      o: 0.05 + r() * 0.2,
      dash: r() < 0.45 ? `${f1(18 + r() * 220)} ${f1(3 + r() * 46)}` : undefined,
    });
  }
  const fibres: Line[] = [];
  for (let i = 0; i < n.fibres; i++) {
    const x = r() * W;
    const y = r() * H;
    const s = 10 + r() * 34;
    const p = () => `${f1(x + (r() - 0.5) * s * 2)} ${f1(y + (r() - 0.5) * s * 2)}`;
    fibres.push({ d: `M${f1(x)} ${f1(y)}C${p()} ${p()} ${p()}S${p()} ${p()}`, w: 0.6 + r() * 0.8, o: 0.12 + r() * 0.3 });
  }
  return { specks, scratches, fibres };
};

const PlateLayer: React.FC<{ plate: Plate; color: string; opacity: number }> = ({ plate, color, opacity }) => (
  <g opacity={opacity}>
    {plate.scratches.map((s, i) => (
      <path key={`s${i}`} d={s.d} stroke={color} strokeWidth={s.w} strokeOpacity={s.o} strokeDasharray={s.dash} strokeLinecap="round" fill="none" />
    ))}
    {plate.fibres.map((s, i) => (
      <path key={`f${i}`} d={s.d} stroke={color} strokeWidth={s.w} strokeOpacity={s.o} strokeLinecap="round" fill="none" />
    ))}
    {plate.specks.map((s, i) => (
      <ellipse key={`d${i}`} cx={s.x} cy={s.y} rx={s.rx} ry={s.ry} transform={`rotate(${f1(s.a)} ${f1(s.x)} ${f1(s.y)})`} fill={color} fillOpacity={s.o} />
    ))}
  </g>
);

type Props = {
  /** Frames each texture drawing is held. Match the stop-motion step of the picture. */
  step?: number;
  /** 0..1+ strength of the fine film grain. */
  grain?: number;
  /** 0..1+ strength of specks, scratches and fibres. */
  dust?: number;
  /** 0..1+ strength of the large cloudy wear. */
  haze?: number;
  /** dark: wear shows light on black. light: wear shows dark on white. */
  mode?: "dark" | "light";
  vignette?: number;
  seed?: number;
  /** 0..1+ strength of the photographed scratch sheet. */
  sheet?: number;
  /** Which crop of the scratch sheet is on screen. Change it on a cut to swap the surface. */
  plate?: number;
};

/**
 * Worn-sheet surface over the picture: persistent scratches that barely move,
 * dust that changes with every held drawing, cloudy wear and film grain.
 * Fully procedural and deterministic, so renders match frame for frame.
 */
export const Texture: React.FC<Props> = ({ step = 2, grain = 1, dust = 1, haze = 1, mode = "dark", vignette = 0.35, seed = 1, sheet = 1, plate = 0 }) => {
  const frame = useCurrentFrame();
  const k = Math.floor(frame / Math.max(1, step));
  const id = `tx${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const color = mode === "dark" ? "#ffffff" : "#000000";
  const tone = mode === "dark" ? 1 : 0;

  const fixed = useMemo(() => makePlate(seed * 101 + 7, { specks: 240, scratches: 16, fibres: 9 }), [seed]);
  const liveIndex = Math.floor(hash(k, seed) * 14);
  const live = useMemo(() => makePlate(seed * 977 + liveIndex * 31 + 3, { specks: 150, scratches: 3, fibres: 4 }), [seed, liveIndex]);

  const jx = shash(k, 5, seed) * 2.2;
  const jy = shash(k, 9, seed) * 2.2;
  const flip = hash(k, 17, seed) < 0.5 ? -1 : 1;

  // The sheet is larger than the frame: every plate is a different crop, turn and flip of it.
  const sheetW = 3700;
  const sheetH = (sheetW * 2731) / 4096;
  const px = -hash(plate, 3, seed) * (sheetW - W) + jx * 0.8;
  const py = -hash(plate, 5, seed) * (sheetH - H) + jy * 0.8;
  const turn = hash(plate, 7, seed) < 0.5 ? 0 : 180;
  const mirror = hash(plate, 11, seed) < 0.5 ? 1 : -1;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {sheet > 0 && (
        <AbsoluteFill
          style={{
            mixBlendMode: mode === "dark" ? "screen" : "multiply",
            opacity: Math.min(1, (mode === "dark" ? 0.62 : 0.5) * sheet),
            transform: `rotate(${turn}deg) scaleX(${mirror})`,
            overflow: "hidden",
          }}
        >
          <Img
            src={SCRATCH}
            style={{
              position: "absolute",
              left: px,
              top: py,
              width: sheetW,
              height: sheetH,
              maxWidth: "none",
              filter: mode === "dark" ? "contrast(1.25) brightness(0.95)" : "invert(1) contrast(1.3) brightness(1.05)",
            }}
          />
        </AbsoluteFill>
      )}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <filter id={`${id}h`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.0019 0.0027" numOctaves={4} seed={seed * 3 + 2} />
            <feColorMatrix type="matrix" values={`0 0 0 0 ${tone}  0 0 0 0 ${tone}  0 0 0 0 ${tone}  2.6 0 0 0 -1.05`} />
          </filter>
          <filter id={`${id}g`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves={2} seed={(k * 13 + seed) % 9973} />
            <feColorMatrix type="matrix" values={`0 0 0 0 ${tone}  0 0 0 0 ${tone}  0 0 0 0 ${tone}  3.4 0 0 0 -1.42`} />
          </filter>
          <filter id={`${id}m`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={(k * 29 + seed + 500) % 9973} />
            <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 3.2 0 0 -1.3" />
          </filter>
          <radialGradient id={`${id}v`} cx="50%" cy="50%" r="72%">
            <stop offset="0.55" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity={vignette} />
          </radialGradient>
        </defs>

        {haze > 0 && (
          <rect width={W} height={H} filter={`url(#${id}h)`} opacity={0.085 * haze} transform={`translate(${f1(jx * 0.6)} ${f1(jy * 0.6)})`} />
        )}

        {dust > 0 && (
          <>
            <g transform={`translate(${f1(jx)} ${f1(jy)})`}>
              <PlateLayer plate={fixed} color={color} opacity={0.75 * dust} />
            </g>
            <g transform={`translate(${flip < 0 ? W : 0} 0) scale(${flip} 1)`}>
              <PlateLayer plate={live} color={color} opacity={0.6 * dust} />
            </g>
          </>
        )}

        {grain > 0 && (
          <>
            <rect width={W} height={H} filter={`url(#${id}g)`} opacity={0.13 * grain} />
            {/* The opposite tone at the same density, so bright fills pick up grain too. */}
            <rect width={W} height={H} filter={`url(#${id}m)`} opacity={(mode === "dark" ? 0.2 : 0) * grain} />
          </>
        )}

        {vignette > 0 && mode === "dark" && <rect width={W} height={H} fill={`url(#${id}v)`} />}
      </svg>
    </AbsoluteFill>
  );
};

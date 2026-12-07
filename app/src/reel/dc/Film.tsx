// The film surface of the reel and its director's cut (a short film these filters were made for):
// grain, dust, a scratch sheet, a vignette, flicker, and the light leak. The editor draws both its
// film surface (C08) and its leak (C10) with this component. It differs from the film's own file
// (at 16:9 every number is the film's):
//   - the import paths (the config shim);
//   - the grain tile is the film's 760 px at the film's scale (K = 2), so 380 design px, whatever K
//     the editor draws at (the film's code has 760 drawing px; the editor used to draw it at the film's
//     scale and zoom it down, which gives the same picture);
//   - the scratch sheet covers a frame of any shape (the same size as before on a landscape one), and
//     the dust is spread over the frame as it is now.
import React, { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, staticFile, useCurrentFrame } from "remotion";
import { hash, mulberry32, shash } from "../../../../engine/lib/rand";
import { FILM_K, K, RH, RW } from "../config-shim";

const GRAIN = [1, 2, 3, 4].map((n) => staticFile(`reel/tex/grain-${n}.png`));
const SHEET = staticFile("textures/scratch.jpg");

const keep: HTMLImageElement[] = [];
let loaded: Promise<void> | null = null;
const preload = () => {
  loaded ??= Promise.all(
    [...GRAIN, SHEET].map(
      (src) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          keep.push(img);
          img.onload = () => img.decode().then(() => resolve(), () => resolve());
          img.onerror = () => resolve();
          img.src = src;
        }),
    ),
  ).then(() => undefined);
  return loaded;
};

type Speck = { x: number; y: number; rx: number; ry: number; a: number; o: number };
type Line = { d: string; w: number; o: number; dash?: string };
type Dust = { specks: Speck[]; lines: Line[] };

const f1 = (n: number) => n.toFixed(1);

const makeDust = (seed: number, n: { specks: number; scratches: number; fibres: number }): Dust => {
  const r = mulberry32(seed);
  const specks: Speck[] = [];
  for (let i = 0; i < n.specks; i++) {
    const big = r() < 0.05;
    const rad = big ? 1.4 + r() * 2.2 : 0.3 + r() * r() * 1.2;
    specks.push({ x: r() * RW, y: r() * RH, rx: rad, ry: rad * (0.45 + r() * 0.55), a: r() * 180, o: 0.16 + r() * 0.6 });
  }
  const lines: Line[] = [];
  for (let i = 0; i < n.scratches; i++) {
    const x0 = r() * RW, y0 = r() * RH;
    // most wear runs along one diagonal, the way a sheet gets dragged; the rest is stray
    const ang = ((r() < 0.6 ? -62 + r() * 34 : 20 + r() * 140) * Math.PI) / 180;
    const len = 70 + r() * r() * 900;
    const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
    const bend = (r() - 0.5) * len * 0.07;
    const cx = (x0 + x1) / 2 - Math.sin(ang) * bend, cy = (y0 + y1) / 2 + Math.cos(ang) * bend;
    lines.push({ d: `M${f1(x0)} ${f1(y0)}Q${f1(cx)} ${f1(cy)} ${f1(x1)} ${f1(y1)}`, w: 0.45 + r() * 0.9, o: 0.05 + r() * 0.2, dash: r() < 0.45 ? `${f1(18 + r() * 200)} ${f1(3 + r() * 46)}` : undefined });
  }
  for (let i = 0; i < n.fibres; i++) {
    const x = r() * RW, y = r() * RH, s = 9 + r() * 30;
    const p = () => `${f1(x + (r() - 0.5) * s * 2)} ${f1(y + (r() - 0.5) * s * 2)}`;
    lines.push({ d: `M${f1(x)} ${f1(y)}C${p()} ${p()} ${p()}S${p()} ${p()}`, w: 0.55 + r() * 0.7, o: 0.12 + r() * 0.3 });
  }
  return { specks, lines };
};

const DustLayer: React.FC<{ dust: Dust; color: string; opacity: number }> = ({ dust, color, opacity }) => (
  <g opacity={opacity}>
    {dust.lines.map((s, i) => (
      <path key={`l${i}`} d={s.d} stroke={color} strokeWidth={s.w} strokeOpacity={s.o} strokeDasharray={s.dash} strokeLinecap="round" fill="none" />
    ))}
    {dust.specks.map((s, i) => (
      <ellipse key={`d${i}`} cx={s.x} cy={s.y} rx={s.rx} ry={s.ry} transform={`rotate(${f1(s.a)} ${f1(s.x)} ${f1(s.y)})`} fill={color} fillOpacity={s.o} />
    ))}
  </g>
);

type Props = {
  /** Frames each drawing of the surface is held. */
  step?: number;
  /** 0..1+ film grain. */
  grain?: number;
  /** 0..1+ specks, scratches and fibres. */
  dust?: number;
  /** 0..1+ the photographed scratch sheet. */
  sheet?: number;
  /** Which crop of the scratch sheet is on screen; change it on a cut. */
  plate?: number;
  vignette?: number;
  /** 0..1 how much the exposure wavers from drawing to drawing. */
  flicker?: number;
  /** dark: wear shows light on black. light: wear shows dark on a bright picture. */
  mode?: "dark" | "light";
  /** Light that got into the camera: 0..1 how much of the frame it floods on this drawing, and which leak it is. */
  leak?: { amount: number; seed: number } | null;
  seed?: number;
};

/**
 * A light leak: daylight that reached the film through the back of the camera. It comes in from
 * one edge, white where it is strongest, then yellow, orange and a deep red where it thins out,
 * and its edge is never straight.
 */
const Leak: React.FC<{ amount: number; seed: number }> = ({ amount, seed }) => {
  const a = Math.min(1, amount);
  const side = Math.floor(hash(seed, 1) * 3); // 0 from the left, 1 from the right, 2 from above
  const dir = ["90deg", "270deg", "180deg"][side];
  const reach = 26 + 70 * a;
  const at = side === 2 ? `${(20 + hash(seed, 3) * 60).toFixed(0)}% 0%` : `${side === 0 ? 0 : 100}% ${(20 + hash(seed, 3) * 60).toFixed(0)}%`;
  const id = `lk${seed}`;
  return (
    <AbsoluteFill style={{ mixBlendMode: "screen", opacity: Math.min(1, 0.35 + a) }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          <filter id={id} filterUnits="userSpaceOnUse" x="0" y="0" width={(RW + 400) * K} height={(RH + 400) * K} colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency={`${(0.0011 / K).toFixed(5)} ${(0.0016 / K).toFixed(5)}`} numOctaves="2" seed={1 + Math.floor(hash(seed, 5) * 90)} result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale={420 * K} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <div style={{ position: "absolute", inset: -200 * K, filter: `url(#${id})` }}>
        <div style={{ position: "absolute", inset: 0, background: `linear-gradient(${dir}, rgba(255,246,222,1) 0%, rgba(255,196,64,0.96) ${(reach * 0.2).toFixed(1)}%, rgba(249,105,40,0.82) ${(reach * 0.45).toFixed(1)}%, rgba(205,28,18,0.44) ${(reach * 0.74).toFixed(1)}%, rgba(90,6,6,0) ${reach.toFixed(1)}%)` }} />
        <div style={{ position: "absolute", inset: 0, mixBlendMode: "screen", background: `radial-gradient(ellipse ${(30 + 50 * a).toFixed(0)}% ${(40 + 50 * a).toFixed(0)}% at ${at}, rgba(255,236,190,0.95) 0%, rgba(255,140,40,0.6) 42%, rgba(230,40,20,0) 100%)` }} />
      </div>
    </AbsoluteFill>
  );
};

/**
 * The film and the worn sheet over the finished picture: grain that changes with every held
 * drawing, dust and scratches, cloudy wear, a vignette and a wavering exposure.
 * Everything is derived from the frame number, so every render gives the same frames.
 */
export const Film: React.FC<Props> = ({ step = 2, grain = 1, dust = 1, sheet = 1, plate = 0, vignette = 0.5, flicker = 0.5, mode = "dark", leak, seed = 1 }) => {
  const frame = useCurrentFrame();
  const k = Math.floor(frame / Math.max(1, step));
  const [handle] = useState(() => delayRender("film textures"));
  useEffect(() => {
    preload().then(() => continueRender(handle));
  }, [handle]);

  // (makeDust reads the frame's size: RW and RH are in the keys)
  const fixed = useMemo(() => makeDust(seed * 101 + 7, { specks: 190, scratches: 12, fibres: 7 }), [seed, RW, RH]); // eslint-disable-line react-hooks/exhaustive-deps
  const liveIndex = Math.floor(hash(k, seed) * 14);
  const live = useMemo(() => makeDust(seed * 977 + liveIndex * 31 + 3, { specks: 120, scratches: 3, fibres: 4 }), [seed, liveIndex, RW, RH]); // eslint-disable-line react-hooks/exhaustive-deps

  const color = mode === "dark" ? "#fff" : "#000";
  const jx = shash(k, 5, seed) * 1.6, jy = shash(k, 9, seed) * 1.6;
  const flip = hash(k, 17, seed) < 0.5 ? -1 : 1;
  // the film's 760 px grain tile and its offsets, at the film's scale
  const toFilm = K / FILM_K;
  const tile = 760 * toFilm;
  const gx = Math.floor(hash(k, 21, seed) * 760) * toFilm, gy = Math.floor(hash(k, 23, seed) * 760) * toFilm;
  const g1 = GRAIN[Math.floor(hash(k, 31, seed) * 4)], g2 = GRAIN[Math.floor(hash(k, 37, seed) * 4)];

  // the sheet is wider than the frame: every plate is a different crop, turn and flip of it
  // (and at least a tenth taller than a tall frame)
  const sheetW = Math.max(RW * K * 1.55, (RH * K * 1.1 * 4096) / 2731), sheetH = (sheetW * 2731) / 4096;
  const px = -hash(plate, 3, seed) * (sheetW - RW * K) + jx * K, py = -hash(plate, 5, seed) * (sheetH - RH * K) + jy * K;
  const turn = hash(plate, 7, seed) < 0.5 ? 0 : 180;
  const mirror = hash(plate, 11, seed) < 0.5 ? 1 : -1;
  const dip = flicker > 0 ? Math.max(0, hash(k, 41, seed) - 0.55) * 0.2 * flicker + (hash(k, 43, seed) < 0.06 ? 0.07 * flicker : 0) : 0;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {sheet > 0 ? (
        <AbsoluteFill style={{ mixBlendMode: mode === "dark" ? "screen" : "multiply", opacity: Math.min(1, (mode === "dark" ? 0.5 : 0.42) * sheet), transform: `rotate(${turn}deg) scaleX(${mirror})`, overflow: "hidden" }}>
          <img src={SHEET} style={{ position: "absolute", left: px, top: py, width: sheetW, height: sheetH, maxWidth: "none", filter: mode === "dark" ? "contrast(1.25) brightness(0.95)" : "invert(1) contrast(1.3) brightness(1.05)" }} />
        </AbsoluteFill>
      ) : null}
      {dust > 0 ? (
        <svg viewBox={`0 0 ${RW} ${RH}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          <g transform={`translate(${f1(jx)} ${f1(jy)})`}>
            <DustLayer dust={fixed} color={color} opacity={0.7 * dust} />
          </g>
          <g transform={`translate(${flip < 0 ? RW : 0} 0) scale(${flip} 1)`}>
            <DustLayer dust={live} color={color} opacity={0.55 * dust} />
          </g>
        </svg>
      ) : null}
      {grain > 0 ? (
        <>
          {/* grain that lives in the tones of the picture */}
          <AbsoluteFill style={{ backgroundImage: `url(${g1})`, backgroundSize: `${tile}px ${tile}px`, backgroundPosition: `${gx}px ${gy}px`, mixBlendMode: "overlay", opacity: Math.min(1, 0.55 * grain) }} />
          {/* and a little that shows even in the blacks, like the fog of a film base */}
          <AbsoluteFill style={{ backgroundImage: `url(${g2})`, backgroundSize: `${tile}px ${tile}px`, backgroundPosition: `${-gy}px ${gx}px`, mixBlendMode: mode === "dark" ? "screen" : "multiply", opacity: 0.085 * grain, filter: mode === "dark" ? "brightness(0.62) contrast(1.9)" : "brightness(1.5) contrast(1.9)" }} />
        </>
      ) : null}
      {leak && leak.amount > 0.03 ? <Leak amount={leak.amount} seed={leak.seed} /> : null}
      {vignette > 0 && mode === "dark" ? <AbsoluteFill style={{ background: `radial-gradient(ellipse 74% 78% at 50% 50%, rgba(0,0,0,0) 52%, rgba(0,0,0,${vignette}) 100%)` }} /> : null}
      {dip > 0.003 ? <AbsoluteFill style={{ backgroundColor: "#000", opacity: dip }} /> : null}
    </AbsoluteFill>
  );
};

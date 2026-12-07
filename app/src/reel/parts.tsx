/**
 * Glue between the films' components and the editor's stage: the baseline picture every reel entry
 * starts from, the box the square films' components are drawn in, and the brightness of the footage
 * for the thermal bars. Everything here reads the frame when it draws (./config-shim.ts).
 */
import React, { useContext, useEffect, useRef, useState } from "react";
import { AbsoluteFill, Freeze, staticFile, useCurrentFrame } from "remotion";
import { H as SQ_H, W as SQ_W } from "./square";
import { Footage as DcFootage, SHOTS, type ShotName } from "./dc/Footage";
import { held, INK, OUT_H, OUT_W } from "./config-shim";
import { Lens } from "./lens";
import { type Feed, FeedCtx, type Levels, PlateCtx, SourceCtx, SourcePlate, UPLOAD } from "./source";

export type LensProps = Omit<React.ComponentProps<typeof Lens>, "children" | "overlay">;
export type Look = Omit<React.ComponentProps<typeof DcFootage>, "shot">;

/** Footage seconds the shot starts at, and how far before its end it stops (as Footage clamps it). */
const HEAD = 0.05, TAIL = 0.1;

/** Seconds into the shot at the composition's frame 0: 0.05 in the live View, a file's stretch's start in a file. */
export const shotStart = (feed: Feed) => Math.max(HEAD, feed.kind === "shot" ? feed.start ?? 0 : 0);
export const FPS = 30;

/** Frames the shot lasts at this speed, at least a second. */
export const shotFrames = (shot: ShotName, rate: number) => {
  const [, t0, t1] = SHOTS[shot];
  return Math.max(FPS, Math.round(((t1 - t0 - HEAD - TAIL) / rate) * FPS));
};

/**
 * The shot as every footage entry starts from it: Footage in mode "plain" (grey, on held frames,
 * weaving a little in the gate), framed as the reel frames most shots (zoom 1.03, contrast 1.08).
 * Drawn with the director's cut's Footage (./dc/Footage.tsx), which has every prop of the reel's.
 *
 * A visitor's video (FeedCtx) is played in its place: from its start, at its own speed, covering the
 * plate without the reel's extra zoom (the bleed and the weave already take a little of its edges).
 */
export const Shot: React.FC<{ shot: ShotName; rate: number; look?: Look }> = ({ shot, rate, look }) => {
  const feed = useContext(FeedCtx);
  const props: React.ComponentProps<typeof DcFootage> =
    feed.kind === "upload"
      ? { shot: UPLOAD, source: feed.aspect, from: 0, rate: 1, zoom: 1, contrast: 1.08, seed: 7, ...look }
      : { shot, from: shotStart(feed), rate, zoom: 1.03, contrast: 1.08, seed: 7, ...look };
  return <DcFootage {...props} />;
};

/**
 * A picture that another effect treats shows its whole plate: the Lens keeps its plate inside the
 * frame (overflow: hidden on its outer box), and a stylesheet rule lets it out, for these pictures
 * only, so the effect over it has real picture in its bleed (see ./source.tsx). The rule beats the
 * Lens's inline style because it is marked important. A file's frames carry the same rule (./offline.tsx).
 */
export const PLATE_RULE = "[data-reel-plate] > div { overflow: visible !important; }";
if (typeof document !== "undefined" && !document.getElementById("reel-plate-rule")) {
  const rule = document.createElement("style");
  rule.id = "reel-plate-rule";
  rule.textContent = PLATE_RULE;
  document.head.appendChild(rule);
}

/**
 * The reel's frame without its finishing: the lens with no aberration, no bloom and no film over
 * it, and the picture drawn on twos, as Reel.tsx draws it. An entry adds its one thing.
 */
export const Picture: React.FC<{ lens?: LensProps; overlay?: React.ReactNode; children: React.ReactNode }> = ({ lens, overlay, children }) => {
  const frame = useCurrentFrame();
  const plate = useContext(PlateCtx);
  return (
    <div data-reel-plate={plate ? "" : undefined} style={{ position: "absolute", inset: 0, backgroundColor: "#000" }}>
      <Lens ca={0} bloom={0} {...lens} overlay={overlay}>
        <Freeze frame={held(frame)}>{children}</Freeze>
      </Lens>
    </div>
  );
};

/**
 * The picture an entry lays its lens or surface over: the shot (as Shot draws it) for the first
 * effect of a stack, otherwise the picture under it as it is, on the plate.
 */
export const Source: React.FC<{ shot: ShotName; rate: number }> = ({ shot, rate }) => {
  const below = useContext(SourceCtx)?.source;
  if (!below || below.kind === "footage") return <Shot shot={shot} rate={rate} />;
  return <SourcePlate source={below} />;
};

/**
 * The square films' frame (1920 x 1920 of their own px) on the stage: scaled to cover it and centred,
 * so the stage shows its middle band, across a landscape frame (its middle 16:9 band at 16:9) or
 * down a portrait one. `SQ`: its scale; the window: the part of it the stage shows, in its px.
 */
export const squareWindow = () => {
  const SQ = Math.max(OUT_W, OUT_H) / SQ_W;
  const WIN_W = OUT_W / SQ, WIN_H = OUT_H / SQ;
  return { SQ, WIN_W, WIN_H, WIN_LEFT: (SQ_W - WIN_W) / 2, WIN_TOP: (SQ_H - WIN_H) / 2 };
};

/**
 * The square films' frame on the stage (see squareWindow). Their components are drawn in it as in
 * the films; the box is one group, so their blend modes reach what is drawn inside it.
 */
export const SquareBox: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { SQ } = squareWindow();
  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: (OUT_W - SQ_W * SQ) / 2, top: (OUT_H - SQ_H * SQ) / 2, width: SQ_W, height: SQ_H, transformOrigin: "0 0", transform: `scale(${SQ})` }}>{children}</div>
    </AbsoluteFill>
  );
};

/** Inside a SquareBox: a stage-sized picture laid back over the window the stage shows (or `w` wide at x, y). */
export const InSquare: React.FC<{ x?: number; y?: number; w?: number; children: React.ReactNode }> = ({ x, y, w, children }) => {
  const win = squareWindow();
  const width = w ?? win.WIN_W;
  const s = width / OUT_W;
  return (
    <div style={{ position: "absolute", left: x ?? win.WIN_LEFT, top: y ?? win.WIN_TOP, width, height: OUT_H * s, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: OUT_W, height: OUT_H, transformOrigin: "0 0", transform: `scale(${s})` }}>{children}</div>
    </div>
  );
};

/**
 * Loading and errors the View cannot see in the page (it polls these), by source. Only what is on
 * screen is in here: a component puts its entries in while it is mounted and takes them out when it
 * goes, so nothing outlives the effect that needs it.
 */
export const bus = { pending: new Set<string>(), errors: new Map<string, string>() };

/**
 * The brightness of every frame of a clip, 64 x 36, for the thermal bars: app/src/reel/heat/<clip>.png
 * (served as reel-heat/<clip>.png), the clip's frames stacked top to bottom, made once with ffmpeg
 * by app/reel-harness.mjs. A visitor's video is measured as it plays (useUploadLevels): one frame,
 * on a grid of its own shape.
 */
export const HEAT_W = 64, HEAT_H = 36, CLIP_FPS = 24;
export type Heat = { w: number; h: number; frames: number; data: Uint8Array };
const heats = new Map<string, Heat>();
/** Loads under way. A load that failed is dropped from here, so the next mount tries again. */
const loading = new Map<string, Promise<Heat>>();

const loadHeat = (clip: string): Promise<Heat> => {
  let p = loading.get(clip);
  if (p) return p;
  p = new Promise<Heat>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
      const data = new Uint8Array(c.width * c.height);
      for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
      const heat = { w: HEAT_W, h: HEAT_H, frames: Math.floor(c.height / HEAT_H), data };
      heats.set(clip, heat);
      resolve(heat);
    };
    img.onerror = () => {
      loading.delete(clip);
      reject(new Error(`Could not load ${img.src}`));
    };
    img.src = staticFile(`reel-heat/${clip}.png`);
  });
  loading.set(clip, p);
  return p;
};

/**
 * The brightness of a clip, once loaded (null before, or if it failed). While the caller (the effect
 * `owner`) is mounted its load is pending on the bus, and a failure is the bus's error, named after
 * it; both go when it unmounts.
 */
export const useHeat = (clip: string | null, owner: string): Heat | null => {
  const [heat, setHeat] = useState<Heat | null>(() => (clip ? heats.get(clip) ?? null : null));
  useEffect(() => {
    if (!clip) return;
    const ready = heats.get(clip);
    setHeat(ready ?? null);
    if (ready) return;
    let live = true;
    const key = `heat ${clip}`;
    bus.pending.add(key);
    loadHeat(clip).then(
      (h) => {
        if (!live) return;
        bus.pending.delete(key);
        setHeat(h);
      },
      (e: Error) => {
        if (!live) return;
        bus.pending.delete(key);
        bus.errors.set(key, `${owner}: ${e.message}`);
      },
    );
    return () => {
      live = false;
      bus.pending.delete(key);
      bus.errors.delete(key);
    };
  }, [clip, owner]);
  return heat;
};

/** About as many cells as a clip's 64 x 36, on a grid of the footage's shape (64 x 36 for 16:9). */
export const levelsGrid = (aspect: number) => {
  const w = Math.max(4, Math.round(Math.sqrt(HEAT_W * HEAT_H * aspect)));
  return { w, h: Math.max(4, Math.round((HEAT_W * HEAT_H) / w)) };
};

/** The grey levels (luma, as ffmpeg's gray) of a picture scaled onto a w x h grid. */
export const measureLevels = (src: CanvasImageSource, w: number, h: number, canvas?: HTMLCanvasElement): Levels => {
  const c = canvas ?? document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
  return { w, h, data };
};

/**
 * The brightness of the visitor's video at `seconds`, measured as it plays in the live View: a video
 * of its own, sought to the moment the bars show (the latest asked for wins), and copied onto a small
 * grid. Null until the first moment is measured; loading and errors are on the bus, as useHeat's.
 */
export const useUploadLevels = (url: string | null, aspect: number, seconds: number, owner: string): Levels | null => {
  const [levels, setLevels] = useState<Levels | null>(null);
  const seek = useRef<(() => void) | null>(null);
  const want = useRef(seconds);
  want.current = seconds;
  useEffect(() => {
    if (!url) return;
    const key = `levels ${owner}`;
    const v = document.createElement("video");
    const grid = levelsGrid(aspect);
    const canvas = document.createElement("canvas");
    let live = true;
    let asked = -1;
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const ask = () => {
      if (!live || v.readyState < 1 || v.seeking || asked === want.current) return;
      asked = want.current;
      v.currentTime = asked;
    };
    v.addEventListener("loadedmetadata", ask);
    v.addEventListener("seeked", () => {
      if (!live) return;
      try {
        setLevels(measureLevels(v, grid.w, grid.h, canvas));
        bus.pending.delete(key);
      } catch (e) {
        bus.errors.set(key, `${owner}: ${(e as Error).message}`);
      }
      ask();
    });
    v.addEventListener("error", () => {
      if (!live) return;
      bus.pending.delete(key);
      bus.errors.set(key, `${owner}: the video could not be read (${v.error?.message ?? v.error?.code ?? "unknown error"})`);
    });
    bus.pending.add(key);
    v.src = url;
    seek.current = ask;
    return () => {
      live = false;
      seek.current = null;
      bus.pending.delete(key);
      bus.errors.delete(key);
      v.removeAttribute("src");
      v.load();
    };
  }, [url, aspect, owner]);
  // a new moment: sought now if the video is free, else as soon as its seek lands
  useEffect(() => seek.current?.(), [seconds]);
  return levels;
};

/** Brightness 0..1 of a grid's frame at (u, v), 0..1 across and down, between its samples. */
export const heatAt = (h: { w: number; h: number; data: Uint8Array }, frame: number, u: number, v: number, frames = 1) => {
  const f = Math.max(0, Math.min(frames - 1, frame));
  const W = h.w, H = h.h;
  const x = Math.max(0, Math.min(1, u)) * (W - 1), y = Math.max(0, Math.min(1, v)) * (H - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const row = (yy: number) => (f * H + yy) * W;
  const a = h.data[row(y0) + x0] * (1 - fx) + h.data[row(y0) + x1] * fx;
  const b = h.data[row(y1) + x0] * (1 - fx) + h.data[row(y1) + x1] * fx;
  return (a * (1 - fy) + b * fy) / 255;
};

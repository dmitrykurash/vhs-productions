/**
 * The frames of a file, drawn one by one (`Side.offline`, ../types.ts): the reel side's own picture,
 * the one the live View shows, rasterised by the browser.
 *
 * The stack is mounted off screen (a hidden box, its own shadow root, so no rule of the page reaches it)
 * in a Remotion Thumbnail at the frame asked for, the size of the file. Its footage is not a playing
 * video: every moment of it a frame shows is asked for (./source.tsx, `Moments`), taken from the
 * picture the export hands over (when it is that moment) or from `footageAt`, and drawn as an image;
 * the engine's picture (`under`) likewise. When nothing is asked for any more, no image is loading,
 * no delayRender of the films' components is open and nothing has changed for two turns, the picture
 * is written as one SVG document (./raster.ts) and drawn onto the file's canvas by an <img>.
 *
 * Every effect goes this way ("route a"): none is a plain chain of filters (see the reel notes).
 * Nothing reads the clock: the picture of frame i depends on i (and the footage) only. A frame whose
 * document is the same text as the last one (the films draw on twos) is the last canvas again.
 */
import { Thumbnail } from "@remotion/player";
import React from "react";
// @ts-expect-error -- @types/react-dom is not installed
import { flushSync as flushSyncUntyped } from "react-dom";
// @ts-expect-error -- as above; createRoot is used as React 19 documents it
import { createRoot as createRootUntyped } from "react-dom/client";
import type { Layer, Offline, OfflineArgs, Still } from "../types";
import { FPS, setFrame } from "./config-shim";
import { SHOTS, type ShotName } from "./dc/Footage";
import { type LayerSpec, ReelComp } from "./draw";
import { feedOf, lengthOf, plan, specsOf } from "./plan";
import { EFFECTS } from "./meta";
import { bus, levelsGrid, measureLevels, PLATE_RULE } from "./parts";
import { type Assets, needsOf, serialise, SVG_NS, svgUrl, XHTML } from "./raster";
import { type Feed, type Levels, type MomentAsk, type Moments, platePicture, plateNow, plateSize } from "./source";

type Root = { render: (node: React.ReactNode) => void; unmount: () => void };
const createRoot = createRootUntyped as (el: Element) => Root;
const flushSync = flushSyncUntyped as (f: () => void) => void;

/** The rules that apply to the picture, where it is mounted and in its document. */
export const OFFLINE_CSS = `*, *::before, *::after { box-sizing: border-box; }\n${PLATE_RULE}`;

/** The longest a frame may take to settle before the export is given up, ms. */
const SETTLE_LIMIT = 60_000;
/** Moments of the footage kept as images (an echo of several moments needs them all). */
const KEEP_MOMENTS = 48;
/** A texture larger than this is drawn at the size the picture needs it, not as it is. */
const BIG_TEXTURE = 512 * 1024;
const JPEG = 0.92;

/**
 * Seams for the check (./check.mjs) and nothing else: `canRasterise` and `load` stand for the browser's
 * own (an emulated DOM cannot load an SVG image), `document` hears every document drawn.
 */
export const offlineHooks: {
  canRasterise?: () => Promise<boolean>;
  load?: (url: string) => Promise<CanvasImageSource>;
  document?: (i: number, svg: string) => void;
} = {};

// ------------------------------------------------------------------------------- this browser

/** The size of a picture handed over. */
export const stillSize = (s: Still | CanvasImageSource): { w: number; h: number } => {
  const v = s as { displayWidth?: number; displayHeight?: number; naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  if (typeof v.displayWidth === "number") return { w: v.displayWidth, h: v.displayHeight ?? 0 };
  if (typeof v.naturalWidth === "number" && v.naturalWidth > 0) return { w: v.naturalWidth, h: v.naturalHeight ?? 0 };
  return { w: Number(v.width) || 0, h: Number(v.height) || 0 };
};

const canvasOf = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** An image from an address, decoded (the SVG documents, and the textures where the browser has no createImageBitmap). */
const loadImage = (url: string): Promise<CanvasImageSource> => {
  if (offlineHooks.load) return offlineHooks.load(url);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // decoded before it is drawn; a browser that will not decode it ahead still draws it
      img.decode().then(
        () => resolve(img),
        () => resolve(img),
      );
    };
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
};

const SAFARI_ONLY = "can be rendered to a file in Chrome, Edge or Firefox, not yet in Safari.";

let rasterises: Promise<boolean> | null = null;
/**
 * Whether this browser lets a page draw an SVG image with HTML inside it (a foreignObject) and still
 * use the canvas: Safari marks the canvas as tainted, and a file cannot be made from it. Tried once, on
 * a picture of 2 x 2.
 */
export const canRasterise = (): Promise<boolean> =>
  offlineHooks.canRasterise?.() ??
  (rasterises ??= (async () => {
    try {
      const svg = `<svg xmlns="${SVG_NS}" width="2" height="2"><foreignObject width="2" height="2"><div xmlns="${XHTML}" style="width: 2px; height: 2px; background-color: rgb(255, 255, 255);"></div></foreignObject></svg>`;
      const img = await loadImage(svgUrl(svg));
      const c = canvasOf(2, 2);
      const ctx = c.getContext("2d");
      if (!ctx) return false;
      ctx.drawImage(img, 0, 0);
      ctx.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
  })());

/** "A", "A and B", "A, B and C". */
const listOf = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const namesOf = (layers: Layer[]) => listOf([...new Set(layers.map((l) => (EFFECTS.find((e) => e.id === l.effect.id)?.name ?? l.effect.name ?? l.effect.id).toUpperCase()))]);

// ------------------------------------------------------------------------------- textures

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("read"));
    r.readAsDataURL(blob);
  });

const decodeBlob = async (blob: Blob): Promise<CanvasImageSource> => {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    return await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/**
 * A fetched picture with the type its first bytes say when they say JPEG (ff d8 ff), whatever its
 * name or its server said: the grain tiles are JPEGs under .png names (app/media.mjs), and an inline
 * copy (a data URL) takes its type from the blob.
 */
const typedByBytes = async (blob: Blob): Promise<Blob> => {
  const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  const jpeg = head.length === 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  return jpeg && blob.type !== "image/jpeg" ? blob.slice(0, blob.size, "image/jpeg") : blob;
};

/** Round a size up to a step of 256 px, so a texture drawn at sizes that waver is made once. */
const bucket = (v: number) => Math.ceil(v / 256) * 256;

/**
 * The textures of one export, as data URLs: fetched once, and the large ones (the scratch sheet, the
 * wheel) made as large as the picture draws them, no larger (the largest size asked for so far).
 */
const textureStore = () => {
  const blobs = new Map<string, Promise<Blob>>();
  const made = new Map<string, { w: number; h: number; data: Promise<string> }>();
  const blobOf = (url: string) => {
    let p = blobs.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`${url}: ${r.status}`);
          return r.blob();
        })
        .then(typedByBytes);
      blobs.set(url, p);
      // a failed fetch is tried again by the next frame
      p.catch(() => blobs.delete(url));
    }
    return p;
  };
  const make = async (url: string, w: number, h: number): Promise<string> => {
    const blob = await blobOf(url);
    if (blob.size <= BIG_TEXTURE) return readAsDataUrl(blob);
    const img = await decodeBlob(blob);
    const n = stillSize(img);
    const s = Math.min(1, Math.max(w / Math.max(1, n.w), h / Math.max(1, n.h)));
    if (s > 0.8) {
      (img as ImageBitmap).close?.();
      return readAsDataUrl(blob);
    }
    const c = canvasOf(n.w * s, n.h * s);
    const ctx = c.getContext("2d");
    if (!ctx) return readAsDataUrl(blob);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, c.width, c.height);
    (img as ImageBitmap).close?.();
    return /jpe?g/i.test(blob.type) || /\.jpe?g$/i.test(url) ? c.toDataURL("image/jpeg", JPEG) : c.toDataURL("image/png");
  };
  return {
    get: (url: string, w: number, h: number): Promise<string> => {
      const bw = bucket(w), bh = bucket(h);
      const have = made.get(url);
      if (have && have.w >= bw && have.h >= bh) return have.data;
      const nw = Math.max(bw, have?.w ?? 0), nh = Math.max(bh, have?.h ?? 0);
      const data = make(url, nw, nh);
      made.set(url, { w: nw, h: nh, data });
      data.catch(() => made.delete(url));
      return data;
    },
    clear: () => {
      blobs.clear();
      made.clear();
    },
  };
};

/** The picture of a canvas or a video, for its <img> in the document. */
const pictureOf = (el: Element): string => {
  if (el.localName === "canvas") {
    try {
      return (el as HTMLCanvasElement).toDataURL("image/png");
    } catch {
      return "";
    }
  }
  const v = el as HTMLVideoElement;
  const c = canvasOf(v.videoWidth || 2, v.videoHeight || 2);
  try {
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
  } catch {
    /* nothing drawn: black */
  }
  return c.toDataURL("image/jpeg", JPEG);
};

// ------------------------------------------------------------------------------- the composition

type CompProps = { layers: LayerSpec[]; shot: ShotName; under: string | null; feed: Feed; width: number; height: number; version: number };

/** The stack in a box of the file's size, marked so the picture is found. */
const OfflineComp: React.FC<CompProps> = ({ layers, shot, under, feed, width, height }) => (
  <div data-reel-offline-root="" style={{ position: "absolute", left: 0, top: 0, width, height, overflow: "hidden", backgroundColor: "#000" }}>
    <ReelComp layers={layers} shot={shot} under={under} feed={feed} />
  </div>
);

/**
 * One turn of the event loop: a message, not a timer (a page in a background tab gets its timers once
 * a second, later once a minute; an export goes on when the visitor looks at another tab).
 */
const channel = typeof MessageChannel === "undefined" ? null : new MessageChannel();
const waiting: (() => void)[] = [];
if (channel) channel.port1.onmessage = () => waiting.shift()?.();
const turn = () =>
  new Promise<void>((resolve) => {
    if (!channel) return void setTimeout(resolve, 0);
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });

type Handles = { remotion_delayRenderHandles?: number[] };

/** Why a frame cannot be made, for the visitor. */
const failed = (what: string) => new Error(`Some filters of this stack could not draw ${what}. Try again.`);

class Disposed extends Error {
  constructor() {
    super("The export was stopped.");
    this.name = "AbortError";
  }
}

// ------------------------------------------------------------------------------- offline

/**
 * Get ready to draw the frames of a file (see ../types.ts). Rejects with a sentence for the visitor
 * when this browser cannot (Safari), when the footage is not one the reel effects play on, or when the
 * stack has nothing of this side.
 */
export const offline = async (args: OfflineArgs): Promise<Offline> => {
  const { layers, footage, footageAt } = args;
  const W = Math.round(args.width), H = Math.round(args.height);
  // the start of the file's stretch of the footage
  const from = Math.max(0, Number(args.from) || 0);
  if (!layers.length) throw new Error("There is no filter to draw into the file. Add a filter and try again.");
  if (!(W > 0 && H > 0)) throw new Error("The file has no size.");

  const p = plan(layers, footage, args.under);
  if (p.told && !p.told.startsWith("note:")) throw new Error(p.told);
  const upload = p.upload;
  const onShot = !args.under && p.takesFootage && !upload;
  if (onShot && !(footage.kind === "reel" && footage.id in SHOTS)) {
    throw new Error(`${namesOf(layers)} cannot be rendered on this sample video. Your own video, or any sample video that is not dimmed, will do.`);
  }
  if (!(await canRasterise())) throw new Error(`${namesOf(layers)} ${SAFARI_ONLY}`);

  // the frame: the file's shape and size (its long side is 1920 design px)
  setFrame(W / H, Math.max(W, H) / 1920);
  const specs = specsOf(layers);
  const shot = p.shot;
  const [, t0] = SHOTS[shot];

  // ---- the footage's moments
  const pictures = new Map<string, string>();
  const levels = new Map<string, Levels>();
  const missing = new Map<string, { ask: MomentAsk; levels: boolean }>();
  const touch = <T,>(m: Map<string, T>, key: string): T | undefined => {
    const v = m.get(key);
    if (v !== undefined) {
      m.delete(key);
      m.set(key, v);
    }
    return v;
  };
  const moments: Moments = {
    picture: (ask) => {
      const v = touch(pictures, ask.key);
      if (v === undefined && !missing.has(ask.key)) missing.set(ask.key, { ask, levels: false });
      return v;
    },
    levels: (ask) => {
      const v = touch(levels, ask.key);
      if (v === undefined) missing.set(`levels ${ask.key}`, { ask, levels: true });
      return v;
    },
  };
  const feed: Feed = upload ? { ...feedOf(footage, moments), offset: Math.round(from * FPS) } as Feed : { kind: "shot", moments, start: from };
  const loop = lengthOf(specs, shot, args.under, feed.kind === "upload" ? feed.frames : undefined);

  /** Seconds from the footage's start of a moment asked for (a shot's moments are seconds of its clip). */
  const footageSeconds = (ask: MomentAsk) => (feed.kind === "upload" ? ask.seconds : ask.seconds - t0);

  /** A moment as an image covering the plate (no larger than the picture handed over). */
  const momentImage = (still: Still): string => {
    const n = stillSize(still);
    const { PW, PH } = plateNow();
    const s = Math.min(1, Math.max((PW * 1.1) / Math.max(1, n.w), (PH * 1.1) / Math.max(1, n.h)));
    const c = canvasOf(n.w * s, n.h * s);
    const ctx = c.getContext("2d");
    if (!ctx) throw failed("the footage");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(still as CanvasImageSource, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", JPEG);
  };

  /**
   * Every moment the last drawing asked for: the picture of frame i when it is that very moment (the
   * footage's frame shown then, as footageAt would give it), else from footageAt, one at a time (its
   * picture is copied before the next is asked for).
   */
  const fetchMissing = async (i: number, picture: Still) => {
    const now = from + i / FPS;
    const asks = [...missing.values()];
    missing.clear();
    for (const { ask, levels: wantLevels } of asks) {
      if (disposed) throw new Disposed();
      const seconds = Math.max(0, footageSeconds(ask));
      let still: Still;
      if (Math.abs(seconds - now) < 5e-4) still = picture;
      else {
        try {
          still = await footageAt(seconds);
        } catch (e) {
          throw new Error(`The video could not be read at ${seconds.toFixed(2)} s (${(e as Error)?.message ?? e}). Try again, or choose another stretch.`);
        }
        if (disposed) throw new Disposed();
      }
      if (wantLevels) {
        const grid = levelsGrid(feed.kind === "upload" ? feed.aspect : 16 / 9);
        levels.set(ask.key, measureLevels(still as CanvasImageSource, grid.w, grid.h));
      } else pictures.set(ask.key, momentImage(still));
    }
    for (const m of [pictures, levels] as Map<string, unknown>[]) while (m.size > KEEP_MOMENTS) m.delete(m.keys().next().value as string);
  };

  // ---- the engine's picture, on the plate
  const plateCanvas = args.under ? canvasOf(plateSize().w, plateSize().h) : null;
  const underImage = (picture: Still) => {
    if (!plateCanvas) return null;
    const ctx = plateCanvas.getContext("2d");
    if (!ctx) throw failed("the picture under them");
    const n = stillSize(picture);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, plateCanvas.width, plateCanvas.height);
    platePicture(ctx, picture as CanvasImageSource, n.w, n.h);
    return plateCanvas.toDataURL("image/jpeg", 0.95);
  };

  // ---- the mount
  const host = document.createElement("div");
  host.setAttribute("data-reel-offline", "");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, { position: "fixed", left: "0px", top: "0px", width: `${W}px`, height: `${H}px`, overflow: "hidden", visibility: "hidden", pointerEvents: "none", zIndex: "-1", contain: "strict" });
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const rules = document.createElement("style");
  rules.textContent = OFFLINE_CSS;
  shadow.appendChild(rules);
  const mountPoint = document.createElement("div");
  mountPoint.style.cssText = `position: absolute; left: 0px; top: 0px; width: ${W}px; height: ${H}px; overflow: hidden;`;
  shadow.appendChild(mountPoint);
  const root: Root = createRoot(mountPoint);
  const baseline = new Set((window as unknown as Handles).remotion_delayRenderHandles ?? []);

  const textures = textureStore();
  const out = canvasOf(W, H);
  let disposed = false;
  let version = 0;
  let lastSvg = "";

  let renderError: Error | null = null;
  const render = (f: number, under: string | null) => {
    const props: CompProps = { layers: specs, shot, under, feed, width: W, height: H, version: ++version };
    flushSync(() =>
      root.render(
        <Thumbnail
          component={OfflineComp as React.FC<Record<string, unknown>>}
          inputProps={props as unknown as Record<string, unknown>}
          compositionWidth={W}
          compositionHeight={H}
          durationInFrames={loop}
          fps={FPS}
          frameToDisplay={f}
          noSuspense
          errorFallback={({ error }) => {
            renderError = error;
            return null;
          }}
          style={{ width: W, height: H }}
        />,
      ),
    );
  };

  /** Until the picture is complete: nothing asked for, nothing loading, nothing open, nothing changing. */
  const settle = async () => {
    const until = performance.now() + SETTLE_LIMIT;
    let changed = true;
    const watch = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => (changed = true));
    watch?.observe(mountPoint, { subtree: true, childList: true, attributes: true, characterData: true });
    try {
      let quiet = 0;
      while (quiet < 2) {
        await turn();
        if (disposed) throw new Disposed();
        if (renderError) throw failed(`this frame (${renderError.message})`);
        const open = ((window as unknown as Handles).remotion_delayRenderHandles ?? []).some((h) => !baseline.has(h));
        const imgs = Array.from(mountPoint.querySelectorAll("img"));
        const loading = imgs.some((img) => !img.complete) || bus.pending.size > 0 || !mountPoint.querySelector("[data-reel-offline-root]");
        const busy = changed || open || loading || missing.size > 0;
        changed = false;
        quiet = busy ? 0 : quiet + 1;
        if (missing.size > 0) return;
        if (performance.now() > until) throw failed(`this frame in time (${open ? "a texture" : loading ? "an image" : "the picture"} did not finish loading)`);
      }
      const error = Array.from(bus.errors.values()).pop();
      if (error) throw failed(`this frame (${error})`);
      await Promise.all(Array.from(mountPoint.querySelectorAll("img")).map((img) => img.decode?.().catch(() => undefined)));
    } finally {
      watch?.disconnect();
    }
  };

  /** The SVG document of the picture now mounted. */
  const documentNow = async (): Promise<string> => {
    const pictureRoot = mountPoint.querySelector("[data-reel-offline-root]");
    if (!pictureRoot) throw failed("this frame");
    const assets: Assets = { data: new Map(), pictures: new Map() };
    for (const el of Array.from(pictureRoot.querySelectorAll("canvas, video"))) assets.pictures.set(el, pictureOf(el));
    for (const need of needsOf(pictureRoot)) {
      const abs = new URL(need.url, document.baseURI).href;
      try {
        assets.data.set(need.url, await textures.get(abs, need.w, need.h));
      } catch (e) {
        throw failed(`a texture (${need.url}: ${(e as Error)?.message ?? e})`);
      }
      if (disposed) throw new Disposed();
    }
    return serialise(pictureRoot, assets, { width: W, height: H, css: OFFLINE_CSS });
  };

  const frame = async (i: number, picture: Still): Promise<HTMLCanvasElement> => {
    if (disposed) throw new Disposed();
    // (the frame is the file's, whatever else set it since)
    setFrame(W / H, Math.max(W, H) / 1920);
    const f = ((i % loop) + loop) % loop;
    const under = underImage(picture);
    // drawn until every moment it shows is there (a new moment can come into view only once the ones before it are drawn)
    for (let round = 0; ; round++) {
      render(f, under);
      await settle();
      if (!missing.size) break;
      if (round > 8) throw failed("the footage (it kept asking for new moments)");
      await fetchMissing(i, picture);
    }
    const svg = await documentNow();
    offlineHooks.document?.(i, svg);
    if (svg === lastSvg) return out;
    const img = await loadImage(svgUrl(svg)).catch(() => {
      throw failed("this frame (the browser could not draw it)");
    });
    if (disposed) throw new Disposed();
    const ctx = out.getContext("2d");
    if (!ctx) throw failed("this frame");
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);
    lastSvg = svg;
    return out;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try {
      root.unmount();
    } catch {
      /* unmounted while it was rendering: the box goes anyway */
    }
    host.remove();
    pictures.clear();
    levels.clear();
    missing.clear();
    textures.clear();
    lastSvg = "";
    out.width = out.height = 1;
    if (plateCanvas) plateCanvas.width = plateCanvas.height = 1;
  };

  return { frame: (i, picture) => frame(i, picture), dispose };
};

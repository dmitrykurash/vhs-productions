/**
 * The picture a reel effect treats, so that effects can be stacked (see ../types.ts):
 *
 *   footage   the shot, or the visitor's video, as the films draw footage (the first layer, with no
 *             engine effect before it)
 *   canvas    the engine's live picture (`under`): copied into a 2D canvas at the drawing size
 *   still     the engine's picture of one frame of a file (`under` offline): an image of the plate
 *   layer     the reel effect before it in the stack: its whole element tree
 *
 * Every place that drew the shot's video now draws through SourceCtx:
 *   - the films' Footage (the director's cut's copy, ./dc/Footage.tsx) gets SourceVideo in place of
 *     Remotion's OffthreadVideo: ./esbuild-plugin.mjs redirects its import of "remotion" to
 *     ./remotion-footage.ts. With the footage it is the OffthreadVideo it was (for an upload, of the
 *     visitor's video; in a file, an image of the moment asked for); otherwise it draws the picture
 *     under it with the video's filter (the mode's tone) in place of the clip;
 *   - the entries that lay a lens or a surface over the shot draw <Source> (./parts.tsx) in place of
 *     the shot.
 *
 * Every picture is drawn on the plate: the frame and its bleed, in the reel's design space at the
 * editor's scale (PW x PH, the frame at BX, BY). The footage covers the whole plate. The engine's picture
 * has no bleed, so its outermost rows and columns are stretched over it (as a texture clamped to its
 * edge). The effect before it is drawn on its own plate, which shows through in the bleed (PlateCtx).
 * The plate follows the frame's shape (./config-shim.ts), so none of it is kept from module load.
 */
import React, { createContext, useContext, useEffect, useRef } from "react";
import { Freeze, OffthreadVideo } from "remotion";
import type { LivePicture } from "../types";
import { BLEED, BLEED_Y, FPS, K, OUT_H, OUT_W, PLATE_H, PLATE_W } from "./config-shim";

/** The visitor's own video, as the films' Footage is given it in place of a shot (./dc/Footage.tsx). */
export const UPLOAD = "upload";
/** What the pictures of an upload ask OffthreadVideo for: SourceVideo draws the visitor's video for it. */
export const UPLOAD_SRC = "upload:the-visitors-video";

export type Source =
  | { kind: "footage" }
  | { kind: "canvas"; live: LivePicture }
  /** `src`: an image of the whole plate (see platePicture). */
  | { kind: "still"; src: string }
  /** `frame`: the Player's frame, for the effect below (it is drawn inside this effect's Freeze). */
  | { kind: "layer"; frame: number; draw: () => React.ReactNode };

/**
 * What the layer being drawn treats. `colour`: keep the colour of a picture that is not the footage
 * (the films grey their footage first). `ownColour`: keep the footage's own colour too (a visitor's
 * video, under an effect that is not a black-and-white or false-colour treatment).
 */
export const SourceCtx = createContext<{ source: Source; colour: boolean; ownColour?: boolean } | null>(null);

/** True inside the picture of an effect that another effect treats: it shows its whole plate, bleed and all. */
export const PlateCtx = createContext(false);

/** The plate in drawing px, and where the frame sits on it: read when drawing (the frame's shape can change). */
export const plateNow = () => ({ PW: PLATE_W * K, PH: PLATE_H * K, BX: BLEED * K, BY: BLEED_Y * K });

const noGrey = (filter: string | undefined) => filter?.replace(/grayscale\(1\)\s*/g, "").trim() || undefined;

// ------------------------------------------------------------------------------- the footage

/** A moment of the footage a picture of a file needs: `key` names it, `seconds` from the footage's start. */
export type MomentAsk = { key: string; seconds: number };

/** A small grey copy of a moment of the footage, for the thermal bars: `w` x `h` levels 0..255. */
export type Levels = { w: number; h: number; data: Uint8Array };

/**
 * The pictures of the footage a file is drawn from (./offline.tsx): what is ready is returned; what
 * is not is asked for and comes in a later drawing of the same frame (nothing is drawn into the file
 * until nothing is asked for).
 */
export type Moments = {
  /** A data URL of the moment, covering the plate. */
  picture: (ask: MomentAsk) => string | undefined;
  /** Its grey levels on a grid of the footage's shape. */
  levels: (ask: MomentAsk) => Levels | undefined;
};

/**
 * The footage the first layer draws: the reel shot named in the composition, or the visitor's video
 * (`frames`: how many 1/FPS steps it has, the length of its loop). `moments`: in a file, where its
 * pictures come from (null in the live View, which plays the video). Where the footage is at the
 * composition's frame 0: a shot at `start` seconds after its first (the live View: 0.05, see
 * ./parts.tsx), an upload `offset` steps after its start (the live View: 0); a file starts where the
 * stretch of footage it is made of starts.
 */
export type Feed =
  | { kind: "shot"; moments: Moments | null; start?: number }
  | { kind: "upload"; url: string; duration: number; frames: number; aspect: number; moments: Moments | null; offset?: number };

export const FeedCtx = createContext<Feed>({ kind: "shot", moments: null });

/** Steps of 1/FPS s in a video of this length: the upload's loop, in the composition's frames. */
export const uploadFrames = (duration: number) => Math.max(1, Math.floor(duration * FPS + 1e-6));

/** The step of the upload a picture asks for (any whole number of steps, before or after), inside its loop. */
export const uploadStep = (trimBefore: number, frames: number) => (((Math.round(trimBefore) % frames) + frames) % frames);

/** The reel shot's clip a src names ("reel/clips/look.mp4" -> "look"). */
const clipOf = (src: string) => /reel\/clips\/([a-z]+)\.mp4/.exec(src)?.[1] ?? src;

type VideoProps = React.ComponentProps<typeof OffthreadVideo>;

/**
 * In the films' Footage, in place of OffthreadVideo. With the footage under it, the video (the reel's
 * clip, or the visitor's video looping over its whole length; in a file, an image of the moment).
 * Otherwise the picture under it, on the whole plate (the video's position, which frames the shot, is
 * left out), with the video's filter and its blend: the mode's tone, without the grey for the effects
 * that keep the picture's colour.
 */
export const SourceVideo: React.FC<VideoProps> = (props) => {
  const ctx = useContext(SourceCtx);
  const feed = useContext(FeedCtx);
  const { filter, mixBlendMode, opacity } = props.style ?? {};
  if (ctx && ctx.source.kind !== "footage") return <SourcePlate source={ctx.source} filter={ctx.colour ? noGrey(filter) : filter} style={{ mixBlendMode, opacity }} />;
  const style: React.CSSProperties = { ...props.style, filter: ctx?.ownColour ? noGrey(filter) : filter };
  const upload = feed.kind === "upload" && props.src === UPLOAD_SRC ? feed : null;
  const trim = props.trimBefore ?? 0;
  if (feed.moments) {
    // (a file is a stretch of the upload, not its loop: a moment before its start or after its end is its first or last)
    const step = upload ? Math.max(0, Math.min(upload.frames - 1, Math.round(trim + (upload.offset ?? 0)))) : Math.round(trim);
    // an upload's moments are its own seconds; a shot's are seconds of its clip, made seconds of the shot by the caller
    const ask: MomentAsk = upload ? { key: `upload ${step}`, seconds: step / FPS } : { key: `${clipOf(String(props.src))} ${step}`, seconds: step / FPS };
    return <Moment src={feed.moments.picture(ask)} style={style} />;
  }
  if (upload) {
    // the src keeps a fragment of its own, so Remotion does not append one that changes with every trim (see ./media.ts)
    return <OffthreadVideo {...props} src={`${upload.url}#upload`} trimBefore={uploadStep(trim + (upload.offset ?? 0), upload.frames)} style={style} />;
  }
  return <OffthreadVideo {...props} style={style} />;
};

/** A moment of the footage in a file: drawn where the video would be, as the video would be (covering its box). Black until it has come. */
const Moment: React.FC<{ src: string | undefined; style: React.CSSProperties }> = ({ src, style }) =>
  src ? <img src={src} alt="" style={{ ...style, objectFit: "cover" }} /> : <div data-reel-waiting="" style={{ ...style, backgroundColor: "#000" }} />;

/**
 * The picture under this effect on its plate, with a filter. For a layer, the effect below is drawn
 * at the size of the stage over the frame part of the plate, with its own bleed round it.
 */
export const SourcePlate: React.FC<{ source: Exclude<Source, { kind: "footage" }>; filter?: string; style?: React.CSSProperties }> = ({ source, filter, style }) => {
  const { PW, PH, BX, BY } = plateNow();
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: PW, height: PH, overflow: "hidden", filter, ...style }}>
      {source.kind === "canvas" ? (
        <CanvasCopy live={source.live} />
      ) : source.kind === "still" ? (
        <img src={source.src} alt="" style={{ position: "absolute", left: 0, top: 0, width: Math.ceil(PW), height: Math.ceil(PH), maxWidth: "none" }} />
      ) : (
        <div style={{ position: "absolute", left: BX, top: BY, width: OUT_W, height: OUT_H }}>
          <PlateCtx.Provider value={true}>
            <Freeze frame={source.frame}>{source.draw()}</Freeze>
          </PlateCtx.Provider>
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------------------------- the engine's picture

/**
 * A picture of the engine (any canvas or image) laid on the plate of a canvas `c` of the plate's size:
 * cover-fitted to the frame (it has the frame's shape when the engine draws at it, and is then only
 * scaled), and its outermost rows and columns stretched over the bleed. The live copy and a file's
 * frames are made by this one function.
 */
export const platePicture = (c: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number) => {
  const { PW, PH, BX, BY } = plateNow();
  if (sw < 1 || sh < 1) return;
  const fw = OUT_W, fh = OUT_H;
  // the part of the picture that covers the frame
  const s = Math.max(fw / sw, fh / sh);
  const cw = fw / s, ch = fh / s;
  c.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, BX, BY, fw, fh);
  // the bleed, from the copy's own edge pixels (so the picture is read once)
  const own = c.canvas;
  const x1 = BX + fw, y1 = BY + fh, w = PW, h = PH;
  const l = Math.ceil(BX), t = Math.ceil(BY), r = Math.floor(x1) - 1, b = Math.floor(y1) - 1;
  c.drawImage(own, l, t, r - l + 1, 1, BX, 0, fw, BY);
  c.drawImage(own, l, b, r - l + 1, 1, BX, y1, fw, h - y1);
  c.drawImage(own, l, t, 1, b - t + 1, 0, BY, BX, fh);
  c.drawImage(own, r, t, 1, b - t + 1, x1, BY, w - x1, fh);
  c.drawImage(own, l, t, 1, 1, 0, 0, BX, BY);
  c.drawImage(own, r, t, 1, 1, x1, 0, w - x1, BY);
  c.drawImage(own, l, b, 1, 1, 0, y1, BX, h - y1);
  c.drawImage(own, r, b, 1, 1, x1, y1, w - x1, h - y1);
};

/** The plate's size in whole pixels. */
export const plateSize = () => {
  const { PW, PH } = plateNow();
  return { w: Math.ceil(PW), h: Math.ceil(PH) };
};

/**
 * One copy of an engine picture for all who show it: copied from the engine's canvas inside its
 * `drawn` (the only moment its WebGL canvas holds the frame), at the size of the plate, and kept, so
 * a copy that mounts later (a tube switched on again) has a picture at once.
 */
type Store = { copy: HTMLCanvasElement; frames: number; users: number; listeners: Set<() => void>; stop: (() => void) | null };
const stores = new WeakMap<LivePicture, Store>();

const storeOf = (live: LivePicture): Store => {
  let s = stores.get(live);
  if (!s) {
    const copy = document.createElement("canvas");
    const { w, h } = plateSize();
    copy.width = w;
    copy.height = h;
    s = { copy, frames: 0, users: 0, listeners: new Set(), stop: null };
    stores.set(live, s);
  }
  return s;
};

/** The frame in the middle of the plate, and its outermost rows and columns stretched over the bleed. */
const copyFrame = (s: Store, live: LivePicture) => {
  const src = live.canvas;
  const { w, h } = plateSize();
  // the plate follows the frame's shape: a new size clears the copy, which is drawn again at once
  if (s.copy.width !== w || s.copy.height !== h) {
    s.copy.width = w;
    s.copy.height = h;
  }
  const c = s.copy.getContext("2d");
  if (!c) return;
  platePicture(c, src, src.width, src.height);
  s.frames++;
};

const join = (live: LivePicture, listener: () => void) => {
  const s = storeOf(live);
  s.listeners.add(listener);
  if (s.users++ === 0) {
    s.stop = live.subscribe(() => {
      copyFrame(s, live);
      for (const f of s.listeners) f();
    });
  }
  return () => {
    s.listeners.delete(listener);
    if (--s.users === 0) {
      s.stop?.();
      s.stop = null;
    }
  };
};

/** Has this engine picture been drawn yet (since the page opened)? */
export const pictureArrived = (live: LivePicture) => (stores.get(live)?.frames ?? 0) > 0;

/** A canvas showing the engine's picture on the plate: updated on every drawing of the engine, not on the Player's frames. */
export const CanvasCopy: React.FC<{ live: LivePicture }> = ({ live }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = plateSize();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const s = storeOf(live);
    const show = () => {
      if (el.width !== s.copy.width || el.height !== s.copy.height) {
        el.width = s.copy.width;
        el.height = s.copy.height;
      }
      el.getContext("2d")?.drawImage(s.copy, 0, 0);
    };
    if (s.frames > 0) show();
    return join(live, show);
  }, [live]);
  return <canvas ref={ref} width={w} height={h} style={{ position: "absolute", left: 0, top: 0, width: w, height: h }} />;
};

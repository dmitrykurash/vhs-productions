import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { bufferedShare } from "../buffered";
import { footageUrl } from "../footage";
import type { FootageDef, Layer, LivePicture, Side, ViewStatus } from "../types";
import { cls } from "./controls";

/**
 * The picture: the whole centre cell, from under the top bar to the foot of the page. In it a frame
 * in the picture's shape (main.tsx asks the side that draws it) holds the footage as it is when
 * nothing is applied, or the views of the two sides (both when the stack has both kinds: the
 * engine's hidden, the reel's treating the engine's picture). In fill (the default) the frame covers
 * the cell, centred, and what overflows is cut off; in fit it is as large as the cell allows, whole,
 * centred. The sides know nothing of this: they draw into the frame as into any box of their shape.
 * Over the cell, not the frame (so cutting never moves them): Play/Pause at the bottom left, what a
 * view says above it, and at the bottom right the frame rate and the fit/fill button; in the middle
 * (the frame's middle too: it is centred), while the footage loads, the loader (`Loader`, below).
 *
 * A view is keyed by the Reset counter only, so changes of the stack or the settings never mount
 * it again (the engine keeps one WebGL canvas for the page). What a view has said is cleared only
 * when it is taken off the stage or Reset is pressed.
 */

/** How the picture takes the cell: covering it (cut where it overflows), or whole inside it. */
export type ViewMode = "fill" | "fit";

/**
 * What a view has said, and the way for it to say more. Cleared, during the drawing that takes the
 * view off or mounts it again (before the new view's first report, which comes in its first effect),
 * when `on` turns off or `mount` changes; a report from a view that is not on the stage is dropped.
 */
const useViewStatus = (on: boolean, mount: number): [ViewStatus, (s: ViewStatus) => void] => {
  const [held, setHeld] = useState<{ s: ViewStatus; on: boolean; mount: number }>({ s: {}, on, mount });
  let now = held;
  if (held.on !== on || held.mount !== mount) {
    now = { s: {}, on, mount };
    setHeld(now);
  }
  const live = useRef({ on, mount });
  live.current = { on, mount };
  const report = useCallback((s: ViewStatus) => {
    if (!live.current.on) return;
    const { mount } = live.current;
    setHeld((h) => (h.mount === mount && h.on ? { ...h, s: s ?? {} } : h));
  }, []);
  return [now.s, report];
};

const isNote = (t: string) => /^note:/i.test(t);

/** The time a frame takes, as shown: one decimal under 10 ms, decided on the rounded value (9.96 is "10", not "10.0"). */
export const showMs = (ms: number) => {
  const tenth = Math.round(ms * 10) / 10;
  return tenth < 10 ? tenth.toFixed(1) : Math.round(ms).toFixed(0);
};

/**
 * Two (or more) views' reports as one: the first failure (the engine's first), the first notice,
 * loading if any loads, how much has come (the least share told by a view that loads; none if none
 * tells one), the lowest frame rate.
 */
export const combine = (all: ViewStatus[]) => {
  const said = all.map((s) => (typeof s.error === "string" ? s.error.trim() : "")).filter(Boolean);
  const failure = said.find((t) => !isNote(t)) ?? "";
  const notice = (said.find(isNote) ?? "").replace(/^note:\s*/i, "");
  const loading = all.some((s) => s.loading);
  const shares = all.filter((s) => s.loading).map((s) => s.progress).filter((p): p is number => typeof p === "number" && Number.isFinite(p));
  const progress = shares.length ? Math.max(0, Math.min(1, ...shares)) : undefined;
  const rates = all.map((s) => s.fps).filter((f): f is number => typeof f === "number" && Number.isFinite(f));
  // the time a frame takes: the first view's that says it (the engine's, when both are mounted: it comes first)
  const ms = all.map((s) => s.ms).find((t): t is number => typeof t === "number" && Number.isFinite(t) && t >= 0);
  return { failure, notice, loading, progress, fps: rates.length ? Math.min(...rates) : undefined, ms };
};

/** How long a load lasts before the loader shows (a quick one shows nothing), and how long it fades in and out, ms (style.css, .stage-loader). */
export const LOADER_DELAY = 150;
export const LOADER_FADE = 150;
/** The ring's radius in its 44 x 44 drawing, and its length (its arc is drawn as a dash of it). */
const RING_R = 21;
const RING = 2 * Math.PI * RING_R;

/**
 * The picture's loader: a thin ring in the middle of the picture while the footage is not ready (a
 * sample video coming or going to its first frame, a clip's frames, the visitor's video being read or
 * loaded, a filter's own files). It shows only once a load has lasted LOADER_DELAY, and fades in and
 * out. How much has come, when it is known, is the arc, from the top clockwise; until then a short arc
 * turns (with reduced motion it stands and its light breathes). The share shown never goes back within
 * one load (a load: the same footage, from the moment loading starts until it stops); a new load
 * starts with no share. No number in it: the share is of the file, and the picture often comes before
 * all of it has (a video shows its first frame with a part buffered), so a percentage would stop short
 * and vanish; and in a ring of 44 px it would crowd. It takes no pointer, and stands under the chips
 * and buttons.
 */
const Loader: React.FC<{ active: boolean; share?: number; load: string }> = ({ active, share, load }) => {
  const [phase, setPhase] = useState<"off" | "on" | "leaving">("off");
  /** The best share told in this load, and whether the last drawing was of a load. */
  const kept = useRef<{ load: string; best?: number; was: boolean }>({ load, was: false });
  const k = kept.current;
  if (k.load !== load || (active && !k.was)) {
    k.load = load;
    k.best = undefined;
  }
  k.was = active;
  if (active && typeof share === "number" && Number.isFinite(share)) k.best = Math.max(k.best ?? 0, Math.max(0, Math.min(1, share)));

  useEffect(() => {
    if (active) {
      if (phase === "leaving") setPhase("on");
      if (phase !== "off") return;
      const t = window.setTimeout(() => setPhase("on"), LOADER_DELAY);
      return () => window.clearTimeout(t);
    }
    if (phase === "on") setPhase("leaving");
    if (phase !== "leaving") return;
    const t = window.setTimeout(() => setPhase("off"), LOADER_FADE);
    return () => window.clearTimeout(t);
  }, [active, phase]);

  if (phase === "off") return null;
  const best = k.best;
  const known = best !== undefined;
  return (
    <div
      className={cls("stage-loader", phase === "leaving" && "is-leaving", !known && "is-unknown")}
      data-loader={phase}
      role="progressbar"
      aria-label="Loading the footage"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(best * 100) : undefined}
    >
      <svg className="loader-ring" viewBox="0 0 44 44" aria-hidden="true" focusable="false">
        <circle className="loader-track" cx="22" cy="22" r={RING_R} />
        {/* the arc: the share of the ring's length, or a quarter of it turning while the share is not known; nothing at none */}
        {!known || best > 0 ? <circle className="loader-arc" cx="22" cy="22" r={RING_R} style={{ strokeDasharray: `${((known ? best : 0.25) * RING).toFixed(2)} ${RING.toFixed(2)}` }} /> : null}
      </svg>
    </div>
  );
};

/**
 * The footage as it is. A reel shot is its clip, muted, kept inside its stretch (t0 + 0.05 to
 * t1 - 0.1) on every frame of the page (timeupdate comes about every 250 ms, and the shots that end
 * their clip have only 100 ms before the file ends), and played again if it has stopped; the
 * visitor's video is played the same way from its start to its end, muted; a clip of the vector film
 * is its frames at its rate.
 *
 * What it says: loading until its file (or frame) has come, then nothing, or that it could not be
 * loaded. A file can fail, or come, before the first effect runs: what its element heard is kept
 * (with the address it heard it for), so the effect does not cover a failure with "loading".
 */
const Untreated: React.FC<{ footage: FootageDef; playing: boolean; onStatus: (s: ViewStatus) => void }> = ({ footage, playing, onStatus }) => {
  const video = useRef<HTMLVideoElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState(0);
  const live = useRef({ playing, onStatus });
  live.current = { playing, onStatus };
  /** The last load or error the element heard, and for which address. */
  const heard = useRef<{ src: string | null; ok: boolean } | null>(null);
  const failure = footage.kind === "upload" ? "Your video could not be played here." : "This footage could not be loaded.";
  /** Played as a video: a reel shot or the visitor's video. */
  const moving = footage.kind === "reel" || footage.kind === "upload";

  useEffect(() => {
    const v = video.current;
    const el = moving ? v : picture.current;
    const h = heard.current && el && heard.current.src === el.getAttribute("src") ? heard.current : null;
    if ((h && !h.ok) || (moving && v?.error)) live.current.onStatus({ error: failure });
    // (another shot of the same clip keeps the file it has: no new loadeddata comes for it)
    else if (!h?.ok && (!moving || !v || v.readyState < 2)) live.current.onStatus({ loading: true });
    if (!moving || !v) return;
    const t0 = footage.kind === "upload" ? 0 : (footage.t0 ?? 0) + 0.05;
    const t1 = footage.kind === "upload" ? Math.max(0.05, (footage.upload?.duration ?? 1) - 0.05) : (footage.t1 ?? 1) - 0.1;
    let raf = 0;
    let asking = false;
    const keep = () => {
      raf = requestAnimationFrame(keep);
      if (v.readyState >= 1 && (v.ended || v.currentTime >= t1 || v.currentTime < t0 - 0.2)) v.currentTime = t0;
      if (!live.current.playing) {
        if (!v.paused) v.pause();
        return;
      }
      if (v.paused && !asking) {
        asking = true;
        v.play().then(
          () => (asking = false),
          () => window.setTimeout(() => (asking = false), 500),
        );
      }
    };
    raf = requestAnimationFrame(keep);
    return () => cancelAnimationFrame(raf);
  }, [footage]);

  useEffect(() => {
    if (moving || !playing) return;
    const n = Math.max(1, footage.count ?? 97);
    const id = window.setInterval(() => setFrame((f) => (f + 1) % n), 1000 / (footage.fps || 24));
    return () => window.clearInterval(id);
  }, [footage, playing]);

  const loaded = (e: React.SyntheticEvent<HTMLElement>) => {
    heard.current = { src: e.currentTarget.getAttribute("src"), ok: true };
    live.current.onStatus({ loading: false });
  };
  const failed = (e: React.SyntheticEvent<HTMLElement>) => {
    heard.current = { src: e.currentTarget.getAttribute("src"), ok: false };
    live.current.onStatus({ error: failure });
  };
  // while a video loads, how much of the stretch it plays has come (a clip's frame tells nothing)
  const coming = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (heard.current?.src === v.getAttribute("src") || v.readyState >= 2 || v.error) return;
    const share = bufferedShare(v, footage.kind === "upload" ? 0 : (footage.t0 ?? 0), footage.kind === "upload" ? Infinity : (footage.t1 ?? Infinity));
    if (share !== undefined) live.current.onStatus({ loading: true, progress: share });
  };
  return moving ? (
    <video
      ref={video}
      className="untreated"
      src={footage.kind === "upload" ? (footage.upload?.url ?? "") : footageUrl(footage)}
      muted
      playsInline
      autoPlay={playing}
      preload="auto"
      onLoadedData={loaded}
      onLoadedMetadata={coming}
      onProgress={coming}
      onError={failed}
    />
  ) : (
    <img ref={picture} className="untreated" src={footageUrl(footage, frame % Math.max(1, footage.count ?? 97))} alt="" onLoad={loaded} onError={failed} draggable={false} />
  );
};

/**
 * Play (a filled triangle) and Pause (two filled bars), both drawn, the button's data-play saying
 * which is shown: a change turns the one out (a quarter turn, smaller, fading) as the other turns in
 * (style.css, .play-glyph). A true morph of the triangle's halves into the bars cannot be made with
 * transforms and opacity alone (no turn or scale makes a bar of a triangle's half), so it is this.
 */
const PlayIcon: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <path className="play-glyph play-triangle" d="M3.5 1.8v10.4a.5.5 0 0 0 .76.43l8.3-5.2a.5.5 0 0 0 0-.86l-8.3-5.2a.5.5 0 0 0-.76.43z" fill="currentColor" />
    <path className="play-glyph play-bars" d="M3 2h3v10H3zM8 2h3v10H8z" fill="currentColor" />
  </svg>
);

/**
 * Four arrows, one for each corner, each drawn pointing out (in fit: press to fill); in fill each is
 * turned half round about its own middle and points in (press to fit). A change turns them, and
 * under the pointer they move a pixel and a half the way they point (style.css, .fit-arrow: the
 * corner's direction is --dx, --dy).
 */
const ARROWS: [string, number, number][] = [
  ["M6 6L1.75 1.75M1.75 5.5V1.75H5.5", -1, -1],
  ["M10 6l4.25-4.25M10.5 1.75h3.75V5.5", 1, -1],
  ["M6 10l-4.25 4.25M1.75 10.5v3.75H5.5", -1, 1],
  ["M10 10l4.25 4.25M14.25 10.5v3.75H10.5", 1, 1],
];
const FitIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    {ARROWS.map(([d, dx, dy]) => (
      <path
        key={d}
        className="fit-arrow"
        d={d}
        style={{ "--dx": String(dx), "--dy": String(dy) } as React.CSSProperties}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ))}
  </svg>
);

/** Whether a picture of this shape, filling a cell of that size, is cut (by more than a hair). */
export const cropped = (aspect: number, width: number, height: number) => width > 0 && height > 0 && Math.abs(Math.log(width / height / aspect)) > 0.01;

export const Stage: React.FC<{
  engine: Side;
  reel: Side;
  engineLayers: Layer[];
  reelLayers: Layer[];
  footage: FootageDef;
  playing: boolean;
  onPlay: () => void;
  /** The Reset counter. */
  mount: number;
  /** Whether a row of the list is being dragged (the picture takes it too). */
  taking: boolean;
  onOver: (over: boolean) => void;
  onDrop: (id: string) => void;
  /** The id a drop carries, or null if it is not one of ours. */
  dropped: (e: React.DragEvent) => string | null;
  accepts: (e: React.DragEvent) => boolean;
  /** While a file is made: shown in the cell, and no view is mounted (types.ts). */
  exporting?: React.ReactNode;
  /** Width over height of the picture (main.tsx asks the side that draws it): the frame takes that shape. */
  aspect: number;
  /** Fill or fit. */
  view: ViewMode;
  /** The fit/fill button's press; without it (a phone) there is no button. */
  onView?: (v: ViewMode) => void;
  /** Told whether the cell cuts the picture now (in fill, a cell of another shape). */
  onCropped?: (cut: boolean) => void;
  /** A visitor's video is being read (upload.tsx): the loader shows, its share not known. */
  reading?: boolean;
}> = ({ engine, reel, engineLayers, reelLayers, footage, playing, onPlay, mount, taking, onOver, onDrop, dropped, accepts, exporting, aspect: asked, view, onView, onCropped, reading = false }) => {
  const off = Boolean(exporting);
  const hasEngine = !off && engineLayers.length > 0;
  const hasReel = !off && reelLayers.length > 0;
  const none = !off && !hasEngine && !hasReel;
  const [engineSaid, engineReport] = useViewStatus(hasEngine, mount);
  const [reelSaid, reelReport] = useViewStatus(hasReel, mount);
  const [footageSaid, footageReport] = useViewStatus(none, mount);
  const stage = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  /** The same, for the listeners below, which must read it at once (the render that draws it comes later). */
  const overNow = useRef(false);
  const tell = useRef(onOver);
  tell.current = onOver;
  /** A row held over the picture, or no longer: drawn at the next render, and told to the page at once, so that the layers show where it lands in the same render. */
  const hold = useCallback((v: boolean) => {
    if (overNow.current === v) return;
    overNow.current = v;
    setOver(v);
    tell.current(v);
  }, []);
  /** The cell's size, for whether fill cuts the picture. */
  const [cell, setCell] = useState<[number, number]>([0, 0]);
  /** The frame (the picture's shape in the cell), for fit and fill changing smoothly. */
  const frame = useRef<HTMLDivElement>(null);
  /** The frame's width as drawn when fit/fill was pressed (its scale counted: pressed again mid-change, where it is then), for the change to start from. */
  const pressedAt = useRef<number | null>(null);
  const changeEnd = useRef(0);
  /** The change over, or cut short: the frame at its own size, nothing on it of the change. */
  const settleFrame = useCallback(() => {
    window.clearTimeout(changeEnd.current);
    changeEnd.current = 0;
    const el = frame.current;
    if (!el) return;
    el.classList.remove("is-changing");
    el.style.transition = "";
    el.style.transform = "";
  }, []);

  useEffect(() => {
    if (!taking) hold(false);
  }, [taking]);
  // a row held over the picture is forgotten when the drag ends anywhere, or goes on over something
  // else (the views redraw under the pointer, and a node taken away gets no dragleave). Listened for
  // from the start, not from the render that shows it: no moment in which a dragover elsewhere is missed
  useEffect(() => {
    const forget = () => hold(false);
    const elsewhere = (e: DragEvent) => {
      if (overNow.current && stage.current && !stage.current.contains(e.target as Node)) hold(false);
    };
    document.addEventListener("dragend", forget, true);
    document.addEventListener("drop", forget, true);
    document.addEventListener("dragover", elsewhere, true);
    return () => {
      document.removeEventListener("dragend", forget, true);
      document.removeEventListener("drop", forget, true);
      document.removeEventListener("dragover", elsewhere, true);
    };
  }, []);
  // the cell's size: now, and whenever it changes (the window, the columns)
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let had: [number, number] = [0, 0];
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (had[0] === r.width && had[1] === r.height) return;
      // the cell changed size under a change of fit and fill: the change ends there (no size is ever eased but that one press's)
      if (had[0] || had[1]) settleFrame();
      had = [r.width, r.height];
      setCell(had);
    };
    // a resize of the window: never a change of its own, and one under way ends at once
    const resized = () => {
      settleFrame();
      measure();
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", resized);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", resized);
      settleFrame();
    };
  }, []);

  let under: LivePicture | null = null;
  if (hasEngine && hasReel) {
    try {
      under = engine.picture?.() ?? null;
    } catch (e) {
      console.error(e);
    }
  }
  const { failure, notice, loading, progress, fps, ms } = combine([engineSaid, reelSaid, footageSaid]);
  // the loader: while the footage loads (not over a failure), or a visitor's video is read; never while a file is made
  const loaderOn = !off && (reading || (loading && !failure));
  const load = `${mount}|${footage.id}|${footage.upload?.url ?? ""}|${reading ? "reading" : ""}`;
  const EngineView = engine.View;
  const ReelView = reel.View;

  const aspect = Number.isFinite(asked) && asked > 0 ? asked : 16 / 9;
  const mode: ViewMode = onView ? view : "fit";
  const cut = mode === "fill" && cropped(aspect, cell[0], cell[1]);
  useEffect(() => onCropped?.(cut), [cut]);
  // Fit and fill change smoothly: the frame takes its new size at once (nothing in it is made again:
  // the engine draws at the Quality's size whatever the frame's, the plain footage is fitted by CSS,
  // the reel's Player fits its picture to the frame's box when that box changes), and is drawn
  // scaled from the size it had to its own over 350 ms from its middle (style.css, .is-changing),
  // only after a press, never with reduced motion. Pressed again mid-change, it starts from where it
  // is then, so it turns back.
  useLayoutEffect(() => {
    const el = frame.current;
    const w0 = pressedAt.current;
    pressedAt.current = null;
    if (!el || w0 === null) return;
    // its new width as laid out, with nothing of a change on it
    el.style.transition = "none";
    el.style.transform = "translate(-50%, -50%)";
    const w1 = el.getBoundingClientRect().width;
    if (!(w0 > 0 && w1 > 0) || Math.abs(w1 - w0) < 0.5) {
      settleFrame();
      return;
    }
    // drawn at the size it had, that laid down, then let go to its own under the transition
    el.style.transform = `translate(-50%, -50%) scale(${w0 / w1})`;
    void el.getBoundingClientRect();
    el.classList.add("is-changing");
    el.style.transition = "";
    el.style.transform = "";
    window.clearTimeout(changeEnd.current);
    // (its transitionend ends it; this, if that never comes)
    changeEnd.current = window.setTimeout(settleFrame, 350 + 150);
  }, [mode]);
  // the small chip at the bottom right: the frame rate and the time a frame takes while it plays (not
  // while it loads: the loader says that), paused; with nothing to say it is not drawn (the corner is
  // held at the right, so the button beside it does not move when it comes and goes)
  const rate = playing && !loading && !failure;
  const status = [rate && fps !== undefined ? `${fps.toFixed(0)} fps` : "", rate && ms !== undefined ? `${showMs(ms)} ms a frame` : "", playing ? "" : "paused"].filter(Boolean);

  return (
    <div
      ref={stage}
      className={cls("stage", `is-${mode}`, over && "is-over", off && "is-exporting")}
      data-stage=""
      data-loading={!off && loading && !failure ? "" : undefined}
      data-view={mode}
      data-aspect={aspect.toFixed(4)}
      style={{ "--aspect": String(aspect) } as React.CSSProperties}
      onDragEnter={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        hold(true);
      }}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        hold(true);
      }}
      onDragLeave={(e) => {
        // only when the pointer is outside the cell (not between its own children)
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) hold(false);
      }}
      onDrop={(e) => {
        hold(false);
        if (!accepts(e)) return;
        e.preventDefault();
        const id = dropped(e);
        if (id) onDrop(id);
      }}
    >
      {off ? (
        <div className="stage-export">{exporting}</div>
      ) : (
        <>
          {/* the frame: the picture's shape, covering the cell (fill) or inside it (fit); the views fill it */}
          <div
            ref={frame}
            className="stage-frame"
            data-frame=""
            onTransitionEnd={(e) => {
              if (e.target === e.currentTarget && e.propertyName === "transform") settleFrame();
            }}
          >
            <div className="stage-picture">
              {hasEngine ? <EngineView key={`engine:${mount}`} layers={engineLayers} footage={footage} playing={playing} hidden={hasReel} onStatus={engineReport} /> : null}
              {hasReel ? <ReelView key={`reel:${mount}`} layers={reelLayers} footage={footage} playing={playing} under={under} onStatus={reelReport} /> : null}
              {none ? <Untreated key={`footage:${mount}`} footage={footage} playing={playing} onStatus={footageReport} /> : null}
            </div>
          </div>
          <Loader active={loaderOn} share={reading ? undefined : progress} load={load} />
          {failure ? (
            <pre className="stage-error" data-error="">
              {failure}
            </pre>
          ) : notice ? (
            <div className="stage-notice" data-notice="">
              {notice}
            </div>
          ) : null}
          <button
            type="button"
            className="stage-button stage-play"
            data-play={playing ? "playing" : "paused"}
            aria-label={playing ? "Pause" : "Play"}
            title={playing ? "Pause (Space)" : "Play (Space)"}
            onClick={onPlay}
          >
            <PlayIcon />
          </button>
          <div className="stage-corner">
            {status.length ? (
              <div className="stage-status" data-status="" title={rate && ms !== undefined ? "The frame rate, and the time from starting a frame to the graphics card having finished it" : undefined}>
                {status.map((s, i) => (
                  <React.Fragment key={s}>
                    {i ? <span aria-hidden="true"> · </span> : null}
                    <span>{s}</span>
                  </React.Fragment>
                ))}
              </div>
            ) : null}
            {onView ? (
              <button
                type="button"
                className="stage-button"
                data-fit={mode}
                aria-label={mode === "fill" ? "Fit the whole picture" : "Fill the space"}
                title={mode === "fill" ? "Fit the whole picture" : "Fill the space"}
                onClick={() => {
                  // where the frame is drawn now, for the change to start from (none with reduced motion: at once)
                  const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                  pressedAt.current = frame.current && !still ? frame.current.getBoundingClientRect().width : null;
                  onView(mode === "fill" ? "fit" : "fill");
                }}
              >
                <FitIcon />
              </button>
            ) : null}
          </div>
        </>
      )}
      {over ? (
        <div className="stage-drop" aria-hidden="true">
          <span className="stage-chip">Drop to apply</span>
        </div>
      ) : null}
    </div>
  );
};

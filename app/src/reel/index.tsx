/**
 * The reel side of the editor: effects made of SVG and CSS filters, from the reel, its
 * director's cut and the square films, played live in a Remotion Player. See ../types.ts.
 *
 *   EFFECTS   what the list shows (./meta.ts)
 *   View      a stack of these effects on one piece of footage (a reel shot, or the visitor's video),
 *             or on the engine's live picture (`under`); the drawing of each entry is in ./draw.tsx,
 *             the picture each treats in ./source.tsx
 *   aspect    the shape of the picture this side draws for a stack on a piece of footage
 *   offline   the frames of a file, drawn one by one (./offline.tsx)
 *
 * The picture has the footage's shape: a visitor's video its own, the reel's shots 16:9 (over the
 * engine's picture, the engine's shape). The reel's design space follows it (./config-shim.ts).
 *
 * The reel's components are bundled at a smaller drawing scale, and the films' Footage is given the
 * picture under it in place of its clip: bundle this with the plugin of ./esbuild-plugin.mjs. Files
 * the page needs at run time, at these paths relative to the page: reel/clips/*.mp4,
 * reel/tex/grain-1..4.png, reel/img/wheel.png, textures/scratch.jpg (all from public/), and
 * reel-heat/*.png (from app/src/reel/heat/).
 */
import "./media";
import { Player, type PlayerRef } from "@remotion/player";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bufferedShare } from "../buffered";
import type { ViewProps, ViewStatus } from "../types";
import { FILM_ASPECT, frameKey, OUT_H, OUT_W, pageK, setFrame } from "./config-shim";
import { type LayerSpec, ReelComp } from "./draw";
import { EFFECTS } from "./meta";
import { bus, FPS } from "./parts";
import { aspect, feedOf, keyOf, lengthOf, plan, specsOf } from "./plan";
import { type Feed, pictureArrived } from "./source";

export { EFFECTS };
export { offline } from "./offline";
export { aspect, defaultsOf, feedOf, keyOf, lengthOf, plan, specsOf } from "./plan";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

/**
 * React writes SVG 2's `href` on the films' feImage (the lens maps of Lens and Crt); WebKit has long
 * read only the old `xlink:href`, and without it the map would be empty. Every feImage under the
 * stage gets both, equal: set when one is added or its href changes (a MutationObserver on the stage,
 * which hears nothing while nothing changes). React never writes xlink:href, so the two do not fight.
 */
export const linkImage = (el: Element) => {
  const v = el.getAttribute("href");
  if (v !== null && el.getAttributeNS(XLINK_NS, "href") !== v) el.setAttributeNS(XLINK_NS, "xlink:href", v);
};
export const linkImagesIn = (node: Node) => {
  if (node.nodeType !== 1) return;
  const el = node as Element;
  if (el.localName === "feImage") linkImage(el);
  for (const img of Array.from(el.getElementsByTagNameNS(SVG_NS, "feImage"))) linkImage(img);
};

/** How often the View looks at the page for loading media, ms. */
const POLL = 400;
const shown = new WeakSet<HTMLVideoElement>();

const aspectOfCanvas = (c: HTMLCanvasElement | undefined) => (c && c.width > 0 && c.height > 0 ? c.width / c.height : FILM_ASPECT);

export const View: React.FC<ViewProps> = ({ layers, footage, playing, under, onStatus }) => {
  const player = useRef<PlayerRef>(null);
  const box = useRef<HTMLDivElement>(null);
  const report = useRef(onStatus);
  report.current = onStatus;
  const playingNow = useRef(playing);
  playingNow.current = playing;
  const live = under ?? null;

  const { ids, upload, shot, told } = plan(layers, footage, !!live);

  // the frame's shape: the footage's, or over the engine's picture that of its canvas (followed as it changes)
  const [underAspect, setUnderAspect] = useState(() => aspectOfCanvas(live?.canvas));
  const shape = live ? underAspect : aspect(layers, footage);
  // the design space is shared by every reel component: set before the Player's tree draws, at the
  // scale the address asks for now (Quality changes it without a reload)
  setFrame(shape, pageK());
  const frame = frameKey();

  // the stack as the composition gets it: every parameter with a value
  const sig = JSON.stringify(layers.map((l) => [l.effect.id, l.params]));
  const specs = useMemo<LayerSpec[]>(() => specsOf(layers), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const feed = useMemo<Feed>(() => (upload ? feedOf(footage) : { kind: "shot", moments: null }), [upload, footage]);
  const inputProps = useMemo(() => ({ layers: specs, shot, under: live, feed }), [specs, shot, live, feed]);
  const stack = keyOf(ids, upload ? `upload ${upload.url}` : shot, !!live);
  const key = `${stack}${frame}`;
  const duration = specs.length ? lengthOf(specs, shot, !!live, feed.kind === "upload" ? feed.frames : undefined) : FPS;
  // the clock: a new Player for a new size or shape of the same stack goes on from the frame the last one showed
  const clock = useRef({ stack: "", frame: 0 });
  if (clock.current.stack !== stack) clock.current = { stack, frame: 0 };
  const initialFrame = Math.min(clock.current.frame, duration - 1);

  useEffect(() => {
    const pl = player.current;
    if (!pl) return;
    if (playing) pl.play();
    else pl.pause();
  }, [playing, key]);

  // xlink:href beside href on every feImage of every layer (see linkImage); before the first paint of each change
  useLayoutEffect(() => {
    const root = box.current;
    if (!root || typeof MutationObserver === "undefined") return;
    linkImagesIn(root);
    const watch = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "childList") r.addedNodes.forEach(linkImagesIn);
        // an href written by React (the xlink:href written here is heard too, and left alone)
        else if (r.attributeNamespace === null && (r.target as Element).localName === "feImage") linkImage(r.target as Element);
      }
    });
    watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
    return () => watch.disconnect();
  }, []);

  // frames per second, loading and errors, sent to the shell when they change (and afresh for every new stack)
  useEffect(() => {
    const pl = player.current;
    let frames = 0;
    let since = performance.now();
    let fps: number | undefined;
    let playerError: string | undefined;
    let last = "";
    const onFrame = (e: { detail: { frame: number } }) => {
      frames++;
      clock.current.frame = e.detail.frame;
    };
    const onError = (e: { detail: { error: Error } }) => {
      playerError = `${ids.join(" + ")}: ${e.detail.error?.message ?? String(e.detail.error)}`;
    };
    pl?.addEventListener("frameupdate", onFrame);
    pl?.addEventListener("error", onError);
    (window as unknown as { __reelPlayer?: PlayerRef | null }).__reelPlayer = pl;
    const tick = () => {
      const now = performance.now();
      if (now - since >= 1000) {
        fps = pl?.isPlaying() ? Math.round((frames * 1000) / (now - since)) : undefined;
        frames = 0;
        since = now;
      }
      // the engine's canvas takes a new shape (a new size of its machine): the frame follows it
      if (live) {
        const a = aspectOfCanvas(live.canvas);
        if (Math.abs(a - underAspect) > 1e-3) setUnderAspect(a);
      }
      const root = box.current;
      const videos = root ? Array.from(root.querySelectorAll("video")) : [];
      const images = root ? Array.from(root.querySelectorAll("img")) : [];
      // a clip is loaded once it has had a picture: it drops back to HAVE_METADATA on every seek after that
      for (const v of videos) if (v.readyState >= 2) shown.add(v);
      // the engine's picture has arrived once it has been drawn (it is not drawn while the page is paused)
      const waiting = !!live && playingNow.current && !pictureArrived(live);
      const coming = videos.filter((v) => !shown.has(v) && !v.error);
      const loading = waiting || coming.length > 0 || images.some((i) => !i.complete) || bus.pending.size > 0;
      // how much has come: told only when what loads is videos alone (the least of their files buffered
      // of their length); of the engine's picture, images and the parts' files nothing can be told
      let progress: number | undefined;
      if (loading && coming.length && !waiting && !images.some((i) => !i.complete) && bus.pending.size === 0) {
        const shares = coming.map((v) => bufferedShare(v));
        progress = shares.every((s): s is number => s !== undefined) ? Math.min(...shares) : undefined;
      }
      const mediaError = videos.find((v) => v.error)?.error;
      // the bus holds only what the stack on screen put there (see parts.tsx); only the first effect plays the clip
      const busError = Array.from(bus.errors.values()).pop();
      const said = upload ? "your video could not be played in this browser" : "the sample video could not be played";
      const error = playerError ?? (mediaError ? `${ids[0]}: ${said} (${mediaError.code}${mediaError.message ? `: ${mediaError.message}` : ""})` : undefined) ?? busError ?? told;
      const s: ViewStatus = { fps, loading, error, progress };
      const json = JSON.stringify(s);
      if (json !== last) {
        last = json;
        report.current?.(s);
      }
    };
    tick();
    const timer = window.setInterval(tick, POLL);
    return () => {
      window.clearInterval(timer);
      pl?.removeEventListener("frameupdate", onFrame);
      pl?.removeEventListener("error", onError);
    };
  }, [key, told, live, underAspect]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} data-reel-view="" style={{ position: "relative", width: "100%", height: "100%", backgroundColor: "#000", overflow: "hidden" }}>
      {specs.length ? (
        <Player
          key={key}
          ref={player}
          initialFrame={initialFrame}
          component={ReelComp}
          inputProps={inputProps}
          durationInFrames={duration}
          compositionWidth={OUT_W}
          compositionHeight={OUT_H}
          fps={FPS}
          controls={false}
          loop
          autoPlay={playing}
          initiallyMuted
          numberOfSharedAudioTags={0}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          spaceKeyToPlayOrPause={false}
          acknowledgeRemotionLicense
          errorFallback={({ error }) => <div style={{ color: "#f66", font: "12px monospace", padding: 12 }}>{error.message}</div>}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
        />
      ) : null}
    </div>
  );
};

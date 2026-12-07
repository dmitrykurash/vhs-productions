import React, { useEffect, useRef } from "react";
import type { PlaceName } from "../../../engine/machina/places";
import type { EffectMeta, FootageDef, Layer, LivePicture, ViewProps, ViewStatus } from "../types";
import { aspectOf, pagePlan } from "./drive";
import { ENGINE_EFFECTS, buildStack, type Built } from "./effects";
import { inputs } from "./frame";
import { idleOf } from "./idle";
import { FILM_ASPECT, footageKey, sizeFor } from "./shape";
import { blockedSources, keepSources, photoOf, retryPlay, shareOf, sourceOf, stillComing } from "./sources";
import { NO_FLOAT, currentStage, getStage, givePhoto, stageFailed, stageHeld, type Stage } from "./stage";

/**
 * The engine side of the editor: the effects of the picture-tube engine of the CRT film and the
 * vector film (engine/machina/gl/engine.ts), drawn live on one canvas, and frame by frame for a file
 * (`offline`, ./offline.ts).
 *
 * The view is given the engine's layers of the stack (app/src/types.ts): together they make one
 * picture (effects.ts, stackOf). `t` is frames since the set of effects in the stack or the footage
 * last changed (or the view was mounted again, which is what the shell's Reset does); a change of
 * a setting, or of the order, does not start it again, nor does a change of the picture's size.
 *
 * The film's frames are thirty a second, and every one is drawn, in order: `t` goes up by one for
 * each frame drawn, when the clock says the next is due. A frame is not drawn until the graphics
 * card has finished the one before (a fence), so a machine that takes longer than a thirtieth of a
 * second over a frame plays slower: it never skips one, nor a short state of an instrument's
 * schedule (the figure's chain has states two frames long, and its lag and its tape read the frame
 * before). The time from starting a frame to the card having finished it is measured and reported
 * with the frame rate (`ms`). Nothing is drawn while paused or while the tab is hidden.
 *
 * The picture's shape is the stack's (./shape.ts: the films' 16:9 for the samples and under a
 * place, a visitor's video's own otherwise; `aspect` below), and its long side the Quality's, read
 * from the address on every frame (`?w=`: 640, 960, 1920; none: 1280), so a change of Quality needs
 * no reload: the stage is made again at the new size (./stage.ts) and the clock goes on. The signal
 * is the films' 1600 x 1200 whatever the canvas: the instruments' own buffers (the scan processor's
 * 2400 x 1800, the tape's 760 x 480 and its frames, the camera tube's lines) follow the signal, not
 * the canvas. Lengths in px are the film's at the canvas's long side against the film's 1920.
 *
 * `picture()` is the page's one canvas for the reel side to draw from, told of every new drawing;
 * `hidden` keeps the canvas out of sight while it goes on drawing; `idle(layers)` names the layers
 * the rest of the stack has made pointless (./idle.ts); `aspect(layers, footage)` is the shape of
 * the picture; `offline(args)` draws a file's frames.
 *
 * Page options (in the query, not the hash): `?w=<px>` the long side of the canvas (default 1280);
 * `?at=<frame>` hold that frame (also `window.__engineAt`).
 */

export const EFFECTS: EffectMeta[] = ENGINE_EFFECTS.map(({ build: _build, recipe: _recipe, transition: _transition, ...meta }) => meta);
export { offline } from "./offline";

/** The canvas's long side, from the address (as the Quality writes it), read again only when the address changes. */
let searchSeen: string | null = null;
let longSeen = 1280;
const longSide = (): number => {
  const search = window.location.search;
  if (search !== searchSeen) {
    searchSeen = search;
    const q = Number(new URLSearchParams(search).get("w"));
    longSeen = Number.isFinite(q) && q >= 64 && q <= 3840 ? Math.round(q / 2) * 2 : 1280;
  }
  return longSeen;
};

type Debug = { __engineAt?: number; __engine?: { draws: number; t: number; id: string; status: ViewStatus; size?: [number, number] } };
const debug = window as unknown as Debug;
{
  const at = new URLSearchParams(window.location.search).get("at");
  if (at !== null && Number.isFinite(Number(at))) debug.__engineAt = Number(at);
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** What the view says while a video waits for a click: a note, which the shell shows quietly. */
const BLOCKED = "note: The browser did not let the video play. Click the picture to start it.";

/** Those told of every new drawing (the reel side, drawing from the canvas). */
const listeners = new Set<() => void>();
const told = () => {
  for (const fn of listeners) {
    try {
      fn();
    } catch (e) {
      console.error("engine picture listener:", e);
    }
  }
};
let live: LivePicture | null = null;
/**
 * The page's one live picture: the stage canvas, and a way to hear of each new drawing (told in the
 * same task as engine.render, so a 2D drawImage of the canvas then gets the frame). Makes the
 * stage if no view has yet (at 16:9). The same object every time, and the same canvas whatever
 * size the picture has (read its width and height when told); null where the engine cannot start
 * or its picture was lost (the view says why).
 */
export const picture = (): LivePicture | null => {
  if (stageFailed()) return null;
  let s: Stage;
  try {
    s = currentStage() ?? getStage(...sizeFor(FILM_ASPECT, longSide()));
  } catch {
    return null;
  }
  if (!live) {
    live = {
      canvas: s.canvas,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    };
  }
  return live;
};

/** Of these layers (all of this side), the ids of those the later ones make pointless. */
export const idle = (layers: Layer[]): string[] => idleOf(layers);

/**
 * Width over height of the picture the engine draws for these layers on this footage: 16:9 for the
 * samples and under a place (E07), a visitor's video's own shape otherwise (./shape.ts). A file of
 * these layers is to be made at this shape; its long side is the caller's.
 */
export const aspect = (layers: Layer[], footage: FootageDef): number => aspectOf(layers, footage);

export const View: React.FC<ViewProps> = (props) => {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;

  // A page with no engine says so for every stack shown: this view is not mounted again for them.
  const ids = props.layers.map((l) => l.effect.id).join(",");
  useEffect(() => {
    const failed = stageFailed();
    if (failed) latest.current.onStatus?.({ error: failed });
  }, [ids, props.footage.id]);

  // hidden: the canvas stays in the document and goes on drawing (the reel side draws from it),
  // only out of sight; the host is hidden, not the canvas, whose own visibility waits for a frame
  useEffect(() => {
    if (host.current) host.current.style.visibility = props.hidden ? "hidden" : "";
  }, [props.hidden]);

  useEffect(() => {
    // the shell is told when loading or an error comes or goes at once, and how much of what loads has
    // come (in hundredths) as it changes; of the frame rate and the time a frame takes twice a second at most
    let sentShape = "";
    let sentFps: number | undefined;
    let sentMs: number | undefined;
    let sentAt = 0;
    const status = (st: ViewStatus, force = false) => {
      const now = performance.now();
      const shape = `${st.error ?? ""}|${st.loading ? 1 : 0}|${st.progress ?? ""}`;
      if (!force && shape === sentShape && ((st.fps === sentFps && st.ms === sentMs) || now - sentAt < 500)) return;
      sentShape = shape;
      sentFps = st.fps;
      sentMs = st.ms;
      sentAt = now;
      if (debug.__engine) debug.__engine.status = st;
      latest.current.onStatus?.(st);
    };

    // the stage at the size the stack's picture and the Quality ask for (made again when they change)
    let s: Stage;
    try {
      const { layers, footage } = latest.current;
      s = getStage(...sizeFor(aspectOf(layers, footage), longSide()));
    } catch (e) {
      status({ error: message(e) }, true);
      return;
    }
    const canvas = s.canvas;
    const gl = s.gl;
    // hidden until this view has drawn its first frame: the canvas keeps the last effect's picture
    canvas.style.visibility = "hidden";
    host.current?.appendChild(canvas);
    debug.__engine = { draws: 0, t: -1, id: "", status: {} };

    const photo = (name: PlaceName) => {
      if (s.photos.has(name)) return true;
      const p = photoOf(name);
      if (p.error) throw new Error(p.error);
      if (!p.img) return false;
      givePhoto(s, name, p.img);
      return true;
    };

    let raf = 0;
    let last = performance.now();
    // where the clock is, in frames of the page: never more than the frame after the last drawn and most of one more
    let clock = 0;
    let drawn = -1;
    let dirty = true;
    // the frame the card is still at (a fence, and when the frame was started), and how long the last ones took, ms
    let busy: { sync: WebGLSync; from: number } | null = null;
    let poll = 0;
    const costs: number[] = [];
    const cost = () => (costs.length ? Math.round(costs.reduce((a, b) => a + b, 0) / costs.length) : undefined);
    // the first frame of a stack (or of an engine made again) also compiles programs and makes buffers: it is not counted
    let fresh = true;
    const watch = (from: number, counted: boolean) => {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) return;
      busy = { sync, from };
      const check = () => {
        if (!busy || busy.sync !== sync) return;
        // a lost context answers nothing: the frame is taken as done
        const st = gl.isContextLost() ? gl.SIGNALED : gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st !== gl.SIGNALED) {
          poll = window.setTimeout(check, 2);
          return;
        }
        if (counted) costs.push(performance.now() - from);
        if (costs.length > 8) costs.shift();
        gl.deleteSync(sync);
        busy = null;
      };
      poll = window.setTimeout(check, 0);
    };
    const letGo = () => {
      if (busy) gl.deleteSync(busy.sync);
      busy = null;
      window.clearTimeout(poll);
    };
    let key = "", which = "";
    let built: Built | null = null;
    let failed: string | null = null;
    /** A size the engine could not be made at: not tried again until the size asked for changes. */
    let refused = "";
    const times: number[] = [];
    let wanted = new Set<string>();
    /** Said with every status while a video waits for a click. */
    const quiet = (st: ViewStatus): ViewStatus => (!st.error && blockedSources(wanted) ? { ...st, error: BLOCKED } : st);
    /** The frame rate last measured; whether the last status said footage was still coming with the picture up. */
    let rate = 0;
    let comingSaid = false;
    /**
     * The status with the picture up: loading while some of the stack's footage is still coming (a
     * clip plays the frames it has meanwhile), with how much has come; else the frame rate.
     */
    const drawnStatus = (b: Built) => {
      const coming = stillComing(b.uses);
      comingSaid = Boolean(coming);
      status(quiet(coming ? { loading: true, progress: coming.share !== undefined && coming.share < 1 ? coming.share : undefined } : { fps: rate, ms: cost(), loading: false }));
    };

    const tick = (now: number) => {
      const lost = stageFailed();
      if (lost) {
        // the WebGL context was lost: say so, let the videos stand, and stop
        status({ error: lost }, true);
        keepSources(new Set(), false);
        return;
      }
      raf = requestAnimationFrame(tick);
      const { layers, footage, playing } = latest.current;
      const k = `${layers.map((l) => `${l.effect.id}${JSON.stringify(l.params)}`).join("|")}|${footageKey(footage)}`;
      if (k !== key) {
        key = k;
        dirty = true;
        failed = null;
        // every change of the layers is said again: the first status after it always goes out
        sentShape = "";
        sentFps = undefined;
        // a new set of effects or new footage starts from its first frame; new settings or a new order do not
        const w = `${layers
          .map((l) => l.effect.id)
          .sort()
          .join(",")}|${footageKey(footage)}`;
        if (w !== which) {
          which = w;
          clock = 0;
          drawn = -1;
          costs.length = 0;
          sentMs = undefined;
          fresh = true;
          // the last stack's picture is not left on screen under this one's name
          canvas.style.visibility = "hidden";
        }
        try {
          if (!layers.length) throw new Error("There is no filter to draw.");
          built = buildStack(layers, footage);
          wanted = new Set(built.uses.map(footageKey));
          if (built.float && !s.float) throw new Error(NO_FLOAT);
        } catch (e) {
          built = null;
          wanted = new Set();
          failed = message(e);
          status({ error: failed }, true);
        }
      }
      // a file being made has the stage: nothing is drawn, the clock waits, the picture is drawn again after
      if (stageHeld()) {
        keepSources(wanted, false);
        letGo();
        last = now;
        dirty = true;
        return;
      }
      const running = playing && !document.hidden;
      keepSources(wanted, running);
      // the clock runs at thirty frames a second (a step of two seconds at most, after a pause), but never
      // further ahead than most of a frame past the next one to draw: a machine that cannot keep up draws
      // every frame all the same, later
      if (running) clock = Math.min(clock + Math.min(2, Math.max(0, now - last) / 1000) * 30, drawn + 1.999);
      last = now;
      if (failed || !built) return;

      // the size the picture should have now: the stack's shape, the Quality's long side
      const [W, H] = sizeFor(built.aspect ?? FILM_ASPECT, longSide());
      if (s.W !== W || s.H !== H || currentStage() !== s) {
        const size = `${W}x${H}`;
        if (refused === size) return;
        letGo();
        try {
          s = getStage(W, H);
          refused = "";
        } catch (e) {
          refused = size;
          status({ error: message(e) }, true);
          return;
        }
        // the clock goes on; the frame is drawn again at the new size, and not counted (it compiles)
        dirty = true;
        fresh = true;
        canvas.style.visibility = "hidden";
        if (built.float && !s.float) {
          failed = NO_FLOAT;
          status({ error: failed }, true);
          return;
        }
      }

      const t = debug.__engineAt !== undefined ? Math.max(0, Math.floor(debug.__engineAt)) : Math.min(drawn + 1, Math.floor(clock));
      if (t === drawn && !dirty) {
        if (times.length && now - times[times.length - 1] > 1500) {
          times.length = 0;
          rate = 0;
          drawnStatus(built);
        } else if (comingSaid) drawnStatus(built);
        return;
      }
      // the card has not finished the frame before: this one waits
      if (busy) return;
      const started = performance.now();
      try {
        const input = inputs(pagePlan(built, t, s.W, s.H), photo);
        if ("wait" in input) {
          // a source that has had a frame and has none for a moment (a video going back to the
          // start of its stretch): the last drawing stays and nothing is said. Loading: with how much
          // of the footage has come when the sources can tell (all of it come, it is a photograph
          // that is awaited, of which nothing can be told)
          if (input.wait === "loading") {
            const share = shareOf(built.uses);
            status({ loading: true, progress: share !== undefined && share < 1 ? share : undefined });
          }
          return;
        }
        s.engine.render(input);
        watch(started, !fresh);
        fresh = false;
        told();
      } catch (e) {
        failed = message(e);
        status({ error: failed }, true);
        return;
      }
      canvas.style.visibility = "";
      drawn = t;
      dirty = false;
      times.push(now);
      while (times.length && now - times[0] > 1000) times.shift();
      const fps = times.length > 1 ? ((times.length - 1) * 1000) / Math.max(1, now - times[0]) : 0;
      if (debug.__engine) {
        debug.__engine.draws++;
        debug.__engine.t = t;
        debug.__engine.id = layers.map((l) => l.effect.id).join(",");
        debug.__engine.size = [s.W, s.H];
      }
      rate = Math.round(fps * 10) / 10;
      // the picture is up: the rest of the footage the stack plays (a transition's other picture) is
      // asked for now, not when its turn comes
      for (const f of built.uses) sourceOf(f);
      drawnStatus(built);
    };
    raf = requestAnimationFrame(tick);
    const wake = () => {
      last = performance.now();
    };
    // a video the browser would not play is asked again from a press on the stage: a gesture it counts
    const stageEl = host.current?.parentElement ?? host.current;
    const press = () => retryPlay(wanted);
    stageEl?.addEventListener("pointerdown", press);
    document.addEventListener("visibilitychange", wake);
    return () => {
      cancelAnimationFrame(raf);
      letGo();
      stageEl?.removeEventListener("pointerdown", press);
      document.removeEventListener("visibilitychange", wake);
      keepSources(new Set(), false);
      canvas.remove();
    };
  }, []);

  return <div ref={host} className="engine-host" />;
};

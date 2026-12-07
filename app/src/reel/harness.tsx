/**
 * A bare page for testing the reel side without the shell: built by app/reel-harness.mjs into
 * app/dist-reel/. It shows one stack of the reel side's effects, full width:
 *
 *   /?id=B05                     one effect with its defaults, on its default footage
 *   /?id=B05,C06,C02             a stack, applied in that order (the first to the footage)
 *   &footage=chase               another shot
 *   &glitch=0.8&C02.ca=50        parameter values: `key` for every effect of the stack that has it,
 *                                `ID.key` for one (toggles: 1 or true)
 *   &under=1                     the stack over a stand-in for the engine's live picture: the shot
 *                                drawn into a 1280 x 720 canvas on every animation frame, tinted amber
 *                                so it is not taken for the footage itself
 *   &paused=1&frame=40           paused on a frame
 *   &label=1                     the stack's ids in the corner (for contact sheets)
 *   &zoom=3,0.2,0.8              the stage magnified 3x about a point (0..1 across, down), for detail
 *   &k=1                         draw at 1920x1080 instead of 960x540
 *
 * window.__reel holds every status the View reported; window.__reelPlayer is the Player.
 */
import "./media";
import React from "react";
// @ts-expect-error -- @types/react-dom is not installed
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { SHOTS, type ShotName } from "./dc/Footage";
import type { FootageDef, Layer, LivePicture, Params, ViewStatus } from "../types";
import { EFFECTS, View } from "./index";

const q = new URLSearchParams(window.location.search);
const ids = (q.get("id") ?? EFFECTS[0].id).split(",").map((s) => s.trim()).filter(Boolean);
const chosen = ids.map((id) => EFFECTS.find((e) => e.id === id)).filter((e) => e !== undefined);
const effects = chosen.length ? chosen : [EFFECTS[0]];
const shot = (q.get("footage") ?? effects[0].footage) as ShotName;
const [clip, t0, t1] = SHOTS[shot] ?? SHOTS.look;
const footage: FootageDef = { id: shot, label: shot, kind: "reel", clip, t0, t1, fps: 24, aspect: 16 / 9 };
const layers: Layer[] = effects.map((effect) => {
  const params: Params = {};
  for (const d of effect.params) {
    const v = q.get(`${effect.id}.${d.key}`) ?? q.get(d.key);
    if (v === null) continue;
    params[d.key] = d.type === "range" ? Number(v) : d.type === "toggle" ? v === "1" || v === "true" : v;
  }
  return { effect, params };
});
const playing = q.get("paused") !== "1";
const frame = q.get("frame");

/** A stand-in for the engine's picture: the shot played into a canvas, and every drawing announced in the same task. */
const standIn = (): LivePicture => {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.src = `reel/clips/${clip}.mp4`;
  v.addEventListener("loadedmetadata", () => {
    v.currentTime = t0 + 0.05;
    v.play().catch(() => undefined);
  });
  const heard = new Set<() => void>();
  const draw = () => {
    if (v.readyState >= 2) {
      if (v.currentTime > t1 - 0.1) v.currentTime = t0 + 0.05;
      c.globalCompositeOperation = "source-over";
      c.drawImage(v, 0, 0, canvas.width, canvas.height);
      c.globalCompositeOperation = "multiply";
      c.fillStyle = "#ffb35c";
      c.fillRect(0, 0, canvas.width, canvas.height);
      for (const f of heard) f();
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  return {
    canvas,
    subscribe: (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
  };
};
const under = q.get("under") === "1" ? standIn() : null;

type Log = { statuses: (ViewStatus & { t: number })[] };
const log: Log = { statuses: [] };
(window as unknown as { __reel: Log }).__reel = log;
const onStatus = (s: ViewStatus) => log.statuses.push({ t: Math.round(performance.now()), ...s });

if (frame !== null) {
  const seek = () => {
    const pl = (window as unknown as { __reelPlayer?: PlayerRef | null }).__reelPlayer;
    if (pl) pl.seekTo(Number(frame));
    else setTimeout(seek, 50);
  };
  setTimeout(seek, 50);
}

// &zoom=3,0.5,0.5: the stage magnified 3 times about that point (0..1 across and down), to look at detail
const [zs, zx, zy] = (q.get("zoom") ?? "1,0.5,0.5").split(",").map(Number);
const magnify: React.CSSProperties | undefined = zs > 1 ? { transformOrigin: `${zx * 100}% ${zy * 100}%`, transform: `scale(${zs})` } : undefined;

const App = () => (
  <div style={{ position: "relative", overflow: "hidden" }}>
    <div style={magnify}>
      <View layers={layers} footage={footage} playing={playing} under={under} onStatus={onStatus} />
    </div>
    {q.get("label") ? (
      <div style={{ position: "absolute", zIndex: 10, left: 0, top: 0, padding: "3px 7px 2px", background: "#E2FF23", color: "#000", font: "15px/1.2 'DM Mono', monospace" }}>
        {layers.map((l) => l.effect.id).join(" + ")} {layers.length === 1 ? layers[0].effect.name : ""}
        {under ? " (over the engine stand-in)" : ""}
      </div>
    ) : null}
  </div>
);

document.body.style.margin = "0";
document.body.style.background = "#111";
// the label's font (the server this is tested on has none)
fetch("fonts/dm-mono-latin-400-normal.woff2")
  .then((r) => r.arrayBuffer())
  .then((b) => new FontFace("DM Mono", b).load())
  .then((f) => document.fonts.add(f))
  .catch(() => undefined);
createRoot(document.getElementById("root") as HTMLElement).render(<App />);

// A dry run of the engine side of the editor: everything but the drawing. No browser, no
// canvas, no GL: nothing here makes a picture, so it may run on a machine that must not draw frames.
//
//   node app/tools/dry-run.mjs [--frames 240] [--only A13,B12] [--stacks 400] [--seed 8]
//
// The engine side's effects (app/src/engine/effects.ts), the module that turns a frame into the
// engine's numbers (app/src/engine/plan.ts, the same code the page runs) and the judge of idle
// layers (idle.ts) are bundled for node with esbuild, in memory, with the frozen copy of the
// effects as they were before stacks (legacy.ts). Then:
//
//   - the catalogue: the 49 engine ids exactly as the brief lists them, 69 in all with the reel
//     side's 20 (app/src/reel/meta.ts, which has no browser code; counted by its list), no id
//     twice, every group one of GROUPS, every default footage known and of a kind the effect
//     takes, every default inside its range (and every select's default one of its options);
//   - every engine entry is built with its defaults, then with each range parameter at its minimum
//     and at its maximum, each select at each option and each toggle the other way, on a reel shot
//     and on a clip (where it takes both); for frames 0 to 240 of each, plan.ts planAt as the page
//     runs it (Built.frame: shotFrame, frameAt; uniformsFor, videoUniforms, the tape's dubInput,
//     warpUniforms, the mixing of two shots) at the page's two scales. A failure is an exception; a
//     NaN, undefined, null or infinite number in any uniform; footage that `footageById` does not
//     know, or that the entry does not say it uses (the page would not load or play it); a place
//     that is not in PLACES; the flowing foil (the page has no picture of it); a tape with no decks.
//   - how each entry runs over time, with its defaults (timing() below): an entry of one shot plays
//     a clip that is not its default footage whole; a shot taken whole from the film shows its
//     frames in order with the film's frame numbers, and on its own clip hands the engine what the
//     film does (asFilm() below); an entry that loops over more than one shot (the transitions)
//     opens on the footage chosen, alone, and its loop closes without a jump.
//   - the one-layer regression: for every entry, footage kind and parameter set above, a stack of
//     that one entry gives, frame for frame and number for number, the plan the entry gave before
//     stacks (legacy.ts: the filters as they were before stacks, run as their planAt ran them; the
//     tube's five entries against the old E01 with that kind, E06 and E07 against the old E02 and
//     E03, C11 against the old C03 with the lens's other settings at the films' defaults), and the
//     same footage, loop, start, film frame numbers, footage played whole and need of floats.
//   - stacks: every ordered pair of entries at their defaults on a reel shot and a clip, frames 0,
//     1, 20, 45 and 100; and --stacks random stacks of 3 to 6 entries at random settings inside
//     their ranges on random footage (seeded: --seed repeats a run): every plan finite and complete,
//     the stack's `uses` exactly the footage it shows, idle() answering. Then cases built to be
//     known: a later entry wins where two set the same thing; idle() names exactly the replaced
//     layers; a transition under other entries opens on the footage chosen and loops without a jump.
//
// Prints one line an entry: its id and "ok", or what failed; then a line for each of the stack
// checks. Exits with 1 if anything failed.
import * as esbuild from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const FRAMES = Number(arg("frames", 240));
const ONLY = arg("only", "") ? new Set(arg("only", "").split(",")) : null;
const STACKS = Number(arg("stacks", 400));
const SEED = Number(arg("seed", 8));

/** The 49 effects of the engine side, as the brief lists them. */
const BRIEF = [
  ...Array.from({ length: 18 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 10 }, (_, i) => `B${String(i + 7).padStart(2, "0")}`),
  "C03", "C04", "C05", "C11",
  ...Array.from({ length: 10 }, (_, i) => `D${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 7 }, (_, i) => `E0${i + 1}`),
];
/**
 * The reel side's 20 (its first 20, less F02 "Liquid line", taken out in eaec99d, and B17 "Worn
 * tape" added). Kept a number on purpose: counted from its own list it could not notice a filter
 * lost from that list. Change it when the reel side adds or takes out a filter.
 */
const REEL_COUNT = 20;
const ALL = BRIEF.length + REEL_COUNT;
/** The page's two scales: the engine canvas 1280 px wide (Standard) and 1920 (Sharp). */
const SCALES = [1280 / 1920, 1];

// ------------------------------------------------------------------------------- the bundle
const reelMeta = path.join(DEMO, "src/reel/meta.ts");
const hasReel = fs.existsSync(reelMeta);
const entry = `
export { ENGINE_EFFECTS, stackOf, engineEffect, shotFrame } from "./src/engine/effects";
export { ENGINE_EFFECTS as LEGACY_EFFECTS, shotFrame as legacyShotFrame } from "./src/engine/legacy";
export { idleOf, same } from "./src/engine/idle";
export { LENS } from "../engine/crt/gl/look";
export { planOf, planAt, finishOf, NOISE_LOOP } from "./src/engine/plan";
export { FILM_SHOTS } from "../engine/machina/shots";
export { uniformsFor } from "../engine/machina/gl/look";
export { videoUniforms } from "../engine/machina/video/treat";
export { LOOKS } from "../engine/machina/video/looks";
export { FOOTAGE, footageById } from "./src/footage";
export { GROUPS, EXPORT_SIZES, FPS_OUT } from "./src/types";
export { aspectOf, pagePlan, filePlanner, needsOf, partnerTime, followsPlayer } from "./src/engine/drive";
export { FILM_ASPECT, sizeFor, spanFactor, fitWidth, footageAspect, scaleOf, footageKey } from "./src/engine/shape";
export { frameAt } from "../engine/machina/film";
export { PLACES } from "../engine/machina/places";
${hasReel ? 'export { EFFECTS as REEL_EFFECTS } from "./src/reel/meta";' : "export const REEL_EFFECTS = null;"}
`;
/** Nothing the checked code needs touches a document; anything that would, at load, is stubbed here. */
const noPage = {
  name: "no-page",
  setup(b) {
    b.onResolve({ filter: /^\.\/sources$/ }, (a) => (a.resolveDir.endsWith(path.join("src", "engine")) ? { path: a.path, namespace: "no-page" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "no-page" }, () => ({ contents: "module.exports = new Proxy({}, { get: () => () => { throw new Error('a page-only module was used in the dry run'); } });", loader: "js" }));
  },
};
const built = await esbuild.build({
  stdin: { contents: entry, resolveDir: DEMO, loader: "ts", sourcefile: "dry-run-entry.ts" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  write: false,
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".png": "empty", ".jpg": "empty", ".css": "empty", ".mp4": "empty" },
  plugins: [noPage],
});
const mod = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const { ENGINE_EFFECTS, stackOf, engineEffect, shotFrame, LEGACY_EFFECTS, legacyShotFrame, idleOf, same, LENS, planOf, planAt, finishOf, NOISE_LOOP, FOOTAGE, footageById, GROUPS, frameAt, PLACES, REEL_EFFECTS, FILM_SHOTS, uniformsFor, videoUniforms, LOOKS } = mod.exports;
const { EXPORT_SIZES, FPS_OUT, aspectOf, pagePlan, filePlanner, needsOf, partnerTime, followsPlayer, FILM_ASPECT, sizeFor, spanFactor, fitWidth, footageAspect, scaleOf, footageKey } = mod.exports;

// ---------------------------------------------------------------------------- the catalogue
const catalogue = [];
const ids = ENGINE_EFFECTS.map((e) => e.id);
const missing = BRIEF.filter((id) => !ids.includes(id));
const extra = ids.filter((id) => !BRIEF.includes(id));
if (missing.length) catalogue.push(`engine side lacks ${missing.join(", ")}`);
if (extra.length) catalogue.push(`engine side has ids the brief does not list: ${extra.join(", ")}`);
if (ids.length !== BRIEF.length) catalogue.push(`engine side has ${ids.length} entries, the brief ${BRIEF.length}`);
const every = [...ENGINE_EFFECTS.map((e) => ({ e, side: "engine" })), ...(REEL_EFFECTS ?? []).map((e) => ({ e, side: "reel" }))];
if (!REEL_EFFECTS) catalogue.push(`the reel side's meta.ts is not there: the total of ${ALL} is not checked`);
else {
  if (REEL_EFFECTS.length !== REEL_COUNT) catalogue.push(`the reel side lists ${REEL_EFFECTS.length} effects, not ${REEL_COUNT}`);
  if (every.length !== ALL) catalogue.push(`${every.length} effects in all, not ${ALL}`);
}
const seen = new Map();
for (const { e, side } of every) if (seen.has(e.id)) catalogue.push(`${e.id} is on both the ${seen.get(e.id)} side and the ${side} side`);
  else seen.set(e.id, side);
const groupNames = new Set(GROUPS.map((g) => g[1]));

/** What is wrong with an entry's description, whichever side it is on. */
const metaFaults = (e, side) => {
  const out = [];
  if (!groupNames.has(e.group)) out.push(`group "${e.group}" is not one of GROUPS`);
  if (e.renderer !== side) out.push(`renderer "${e.renderer}" on the ${side} side`);
  for (const k of ["name", "about", "source", "film"]) if (!e[k] || typeof e[k] !== "string") out.push(`no ${k}`);
  if (e.footageKinds.length) {
    const f = footageById(e.footage);
    if (!f) out.push(`default footage "${e.footage}" is not known`);
    else if (!e.footageKinds.includes(f.kind)) out.push(`default footage "${e.footage}" is a ${f.kind}, which it does not take`);
  }
  const keys = new Set();
  for (const p of e.params) {
    if (keys.has(p.key)) out.push(`parameter ${p.key} twice`);
    keys.add(p.key);
    if (p.type === "range" && !(p.min <= p.value && p.value <= p.max)) out.push(`${p.key}: default ${p.value} outside ${p.min} to ${p.max}`);
    if (p.type === "range" && !(p.min < p.max)) out.push(`${p.key}: range ${p.min} to ${p.max}`);
    if (p.type === "select" && !p.options.some((o) => o.value === p.value)) out.push(`${p.key}: default "${p.value}" is not one of its options`);
    if (p.type === "toggle" && typeof p.value !== "boolean") out.push(`${p.key}: default is not true or false`);
  }
  return out;
};

// ---------------------------------------------------------------------------------- the runs
/** Every number in a pass's uniforms is a finite number: the first that is not, or null. */
const badIn = (u, where) => {
  if (u === null || u === undefined || typeof u !== "object") return `${where} is ${u}`;
  for (const [k, v] of Object.entries(u)) {
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return `${where}.${k} = ${v}`;
    } else if (Array.isArray(v)) {
      const i = v.findIndex((x) => typeof x !== "number" || !Number.isFinite(x));
      if (i >= 0) return `${where}.${k}[${i}] = ${v[i]}`;
      if (!v.length) return `${where}.${k} is empty`;
    } else return `${where}.${k} = ${v === null ? "null" : typeof v}`;
  }
  return null;
};
const partFaults = (part, uses, where) => {
  const u = part.u;
  for (const [name, pass] of [["signal", u.signal], ["tube", u.tube], ["focus", u.focus], ["final", u.final]]) {
    const b = badIn(pass, `${where} ${name}`);
    if (b) return b;
  }
  if (!Array.isArray(u.bloom) || u.bloom.some((x) => !Number.isFinite(x))) return `${where} bloom = ${JSON.stringify(u.bloom)}`;
  if (part.video) {
    const b = badIn(part.video, `${where} video`);
    if (b) return b;
  }
  if (part.spec.look.video && !part.ref) return `${where}: an instrument with no footage`;
  // the page has no picture of the foil (the engine would flow a flat grey)
  if (u.fluid) return `${where}: the flowing foil, which the page has no picture of`;
  if (u.dub && !(u.dub.gens > 0 && u.dub.tb instanceof Float32Array && u.dub.decks.length)) return `${where}: a tape with ${u.dub.gens} copies, ${u.dub.decks?.length} decks`;
  if (part.ref && !uses.has(part.ref.footage.id)) return `${where}: shows "${part.ref.footage.id}", which the entry does not say it uses`;
  if (part.ref && !Number.isFinite(part.ref.index)) return `${where}: frame of footage ${part.ref.index}`;
  const room = part.spec.look.room;
  if (room) {
    if (!PLACES[room.place]) return `${where}: place "${room.place}" is not in PLACES`;
    if (!u.room || u.room.photo !== room.place) return `${where}: the room's photograph is "${u.room?.photo}"`;
    const b = badIn(u.room.uniforms, `${where} room`);
    if (b) return b;
  }
  return null;
};

/** The parameter sets an entry is run with. */
const variants = (e) => {
  const base = Object.fromEntries(e.params.map((p) => [p.key, p.value]));
  const out = [["defaults", base]];
  for (const p of e.params) {
    if (p.type === "range") out.push([`${p.key}=${p.min}`, { ...base, [p.key]: p.min }], [`${p.key}=${p.max}`, { ...base, [p.key]: p.max }]);
    if (p.type === "select") for (const o of p.options) if (o.value !== p.value) out.push([`${p.key}=${o.value}`, { ...base, [p.key]: o.value }]);
    if (p.type === "toggle") out.push([`${p.key}=${!p.value}`, { ...base, [p.key]: !p.value }]);
  }
  return out;
};
/** Its default footage, and the first of the other kind it takes. */
const footagesOf = (e) => {
  const first = footageById(e.footage);
  const out = first ? [first] : [];
  for (const kind of e.footageKinds) if (!out.some((f) => f.kind === kind)) out.push(FOOTAGE.find((f) => f.kind === kind && f.id !== e.footage));
  return out.filter(Boolean);
};

/**
 * How an entry runs over time, with its defaults:
 *   - an entry of one shot that takes clips plays a clip that is not its default footage whole:
 *     over the 240 frames, every frame of the clip is shown (none is left out by a loop);
 *   - an entry of one shot that loops (a shot taken whole from the film) shows that shot's frames,
 *     all of them, in order, from its first, and the engine is handed the film's frame numbers; and
 *     with its defaults, on its own clip, it hands the engine what the film does on the same frame
 *     (engine/machina/shots.ts: uniformsFor, videoUniforms and the tape), every number, on every frame but those of the cut into the shot and out of it;
 *   - an entry that loops over more than one shot (the transitions) opens on the footage chosen,
 *     alone, and its loop closes: the frame before its first is the frame at the end of the loop
 *     (the same footage, the same frame of it, the same point of the transition).
 */
const refName = (s) => (s.footage && s.look.video ? `${s.footage.clip}#${s.footage.index}` : s.plate ? `${s.plate.name}#${s.plate.index}` : "no footage");
const shotAt = (b, t) => (b.loop ? (b.start ?? 0) + (t % b.loop) : t);
const timing = (e, base = Object.fromEntries(e.params.map((p) => [p.key, p.value]))) => {
  const out = [];
  try {
    // a clip that is not its default footage, and not one it shows as a shot of the film shows it (its own frames of that clip)
    const filmsOwn = (f) => {
      const b = e.build({ p: base, f });
      return Boolean(b.filmFrame && !b.footageAt);
    };
    const clip = e.footageKinds.includes("clip") ? FOOTAGE.find((f) => f.kind === "clip" && f.id !== e.footage && !filmsOwn(f)) : null;
    if (clip) {
      const b = e.build({ p: base, f: clip });
      if (b.shots.length === 1) {
        const shown = new Set();
        for (let t = 0; t <= FRAMES; t++) {
          const part = planAt(b, t, 1).a;
          if (part.ref?.footage.id === clip.id) shown.add(Math.round(part.ref.index));
        }
        const missing = Array.from({ length: clip.count }, (_, i) => i).filter((i) => !shown.has(i));
        if (missing.length) out.push(`on ${clip.id} (not its own clip) ${missing.length} of its ${clip.count} frames are never shown in ${FRAMES} frames (${missing.slice(0, 3).join(", ")}...)`);
      }
    }
    // its default footage and footage of the other kind, and every clip it shows as a shot of the film shows it
    const owns = e.footageKinds.includes("clip") ? FOOTAGE.filter((f) => f.kind === "clip" && filmsOwn(f)) : [];
    for (const f of [...new Set([...footagesOf(e), ...owns])]) {
      const b = e.build({ p: base, f });
      if (!b.loop) continue;
      if (b.shots.length === 1) {
        const s = b.shots[0];
        if (b.start !== s.from || b.loop !== s.to - s.from) out.push(`on ${f.id}: the loop is frames ${b.start} to ${(b.start ?? 0) + b.loop - 1}, not its shot's ${s.from} to ${s.to - 1}`);
        if (!b.filmFrame) out.push(`on ${f.id}: a shot of the film whose engine is not handed the film's frame numbers`);
        const order = Array.from({ length: Math.min(FRAMES, 2 * b.loop) }, (_, t) => shotAt(b, t));
        const bad = order.findIndex((at, t) => at !== s.from + (t % b.loop));
        if (bad >= 0) out.push(`on ${f.id}: page frame ${bad} shows frame ${order[bad]} of the film, not ${s.from + (bad % b.loop)}`);
        if (!b.footageAt) out.push(...asFilm(e, b, f));
        continue;
      }
      const first = b.frame(0);
      if (first.b || !refName(first.a).startsWith(`${f.id}#`)) out.push(`on ${f.id}: frame 0 shows ${refName(first.a)}${first.b ? ` and ${refName(first.b)}` : ""}, not ${f.id} alone`);
      const sig = (t) => {
        const fr = b.frame(t);
        return JSON.stringify({ a: refName(fr.a), b: fr.b ? refName(fr.b) : null, mix: Number(fr.mix.toFixed(6)), warp: fr.warp });
      };
      // page frame -1 is the shots' frame just before the first; loop - 1 the last of the loop
      const before = sig(-1), end = sig(b.loop - 1);
      if (before !== end) out.push(`on ${f.id}: the loop does not close: the frame before its first is ${before}, its last is ${end}`);
    }
  } catch (err) {
    out.push(`timing: threw ${String(err?.stack ?? err).split("\n").slice(0, 2).join(" | ")}`);
  }
  return out;
};

/**
 * A shot kept whole (engine/machina/shots.ts), on its own clip with its defaults, against the shot
 * itself: on every frame of it, what the page hands the engine (planAt) and what the shot hands it
 * on that frame number (the look's uniforms, the instrument's, the tape), number by number.
 * The frames of the cut into the shot and out of it (a transition's, a tape edit's, the frame
 * before the next cut) are the edit's, which the page leaves out: they are counted, not failed.
 */
const asFilm = (e, b, f) => {
  const out = [];
  const shot = b.shots[0];
  const film = Object.values(FILM_SHOTS).find((s) => s.from === shot.from && s.to === shot.to && s.name === shot.name);
  if (!film) return [`on ${f.id}: no shot of engine/machina/shots.ts is frames ${shot.from} to ${shot.to - 1} (${shot.name})`];
  const len = film.to - film.from;
  // the cut in: a transition's frames after the cut, or the tape edit's three; the cut out: the frame before a tape edit
  const edge = (t) => t < Math.max(3, film.enter?.post ?? 0) || t >= len - 1;
  const numbers = (u, video) => JSON.stringify({ signal: u.signal, tube: u.tube, focus: u.focus, final: u.final, bloom: u.bloom, room: u.room, fluid: u.fluid, video, dub: u.dub && { ...u.dub, tb: [...u.dub.tb], before: u.dub.before && { ...u.dub.before, tb: [...u.dub.before.tb] } } });
  let same = 0, edgeSame = 0, edges = 0;
  for (let t = 0; t < len; t++) {
    const at = film.from + t;
    const fr = frameAt([film], at);
    // in a transition the film's frame is the shot before (a) and this one arriving (b)
    const spec = fr.b ?? fr.a;
    const part = planAt(b, t, 1).a;
    const theirs = spec.footage && spec.look.video ? numbers(uniformsFor(spec.look, at, true, 1), videoUniforms(spec.look.video, at, f.aspect)) : "not this shot";
    const ours = numbers(part.u, part.video);
    const footageSame = Boolean(spec.footage && part.ref && Math.round(spec.footage.index) === Math.round(part.ref.index));
    const ok = theirs === ours && footageSame && !fr.b;
    if (edge(t)) {
      edges++;
      if (ok) edgeSame++;
    } else if (ok) same++;
    else out.push(`on ${f.id}: frame ${at} of the film (${t} of the shot) is not what the shot hands the engine${footageSame ? "" : ` (its frame of footage ${part.ref?.index} against the film's ${spec.footage?.index})`}`);
  }
  if (!out.length) filmRows.push(`${e.id} on ${f.id}: ${same} of the ${len - edges} frames of the kept shot ${film.from} to ${film.to - 1} away from its cuts hand the engine the shot's own numbers, every one (and ${edgeSame} of the ${edges} frames of the cut into it and out of it, which are the edit's)`);
  return out.slice(0, 3);
};
const filmRows = [];

const rows = [];
let frames = 0;
const t0 = Date.now();
for (const e of ENGINE_EFFECTS) {
  if (ONLY && !ONLY.has(e.id)) continue;
  const faults = metaFaults(e, "engine");
  let runs = 0;
  if (typeof e.build !== "function") faults.push("no build()");
  else
    for (const f of footagesOf(e))
      for (const [label, p] of variants(e)) {
        if (faults.length > 3) break;
        const at = `${f.id}, ${label}`;
        try {
          const b = e.build({ p, f });
          runs++;
          if (!Array.isArray(b.shots) || !b.shots.length) throw new Error("no shots");
          if (b.loop !== undefined && !(b.loop > 0)) throw new Error(`loop ${b.loop}`);
          const unknown = b.uses.filter((u) => !footageById(u.id));
          if (unknown.length) throw new Error(`uses footage that is not known: ${unknown.map((u) => u.id).join(", ")}`);
          const uses = new Set(b.uses.map((u) => u.id));
          let bad = null;
          const shown = new Set();
          for (let t = 0; t <= FRAMES && !bad; t++) {
            for (const scale of SCALES) {
              const plan = planAt(b, t, scale);
              frames++;
              for (const part of [plan.a, plan.b]) if (part?.ref) shown.add(part.ref.footage.id);
              bad = partFaults(plan.a, uses, `t=${t} a`) ?? (plan.b ? partFaults(plan.b, uses, `t=${t} b`) : null) ?? (plan.warp ? badIn(plan.warp, `t=${t} warp`) : null);
              if (!bad) {
                const fin = finishOf(plan);
                bad = badIn(fin.final, `t=${t} final (mixed)`) ?? (fin.bloom.some((x) => !Number.isFinite(x)) ? `t=${t} bloom (mixed)` : null);
              }
              if (!Number.isFinite(plan.mix)) bad = `t=${t} mix = ${plan.mix}`;
              if (bad) break;
            }
          }
          // and the other way: footage it says it uses but never shows would be loaded (and played) for nothing
          const idle = [...uses].filter((u) => !shown.has(u));
          if (!bad && idle.length) bad = `uses ${idle.join(", ")}, which it never shows in frames 0 to ${FRAMES} (the page would load it for nothing)`;
          if (bad) faults.push(`${at}: ${bad}`);
        } catch (err) {
          faults.push(`${at}: threw ${String(err?.stack ?? err).split("\n").slice(0, 2).join(" | ")}`);
        }
      }
  if (typeof e.build === "function" && faults.length <= 3) faults.push(...timing(e));
  // a shot of the film that plays the clip whole by default: its original shot is timed (and held against the film) too
  if (typeof e.build === "function" && faults.length <= 3 && e.params.some((q) => q.key === "plays")) faults.push(...timing(e, { ...Object.fromEntries(e.params.map((q) => [q.key, q.value])), plays: "shot" }).map((x) => `plays=shot: ${x}`));
  rows.push([e.id, faults.length ? faults.join("; ") : `ok (${runs} runs, ${footagesOf(e).map((f) => f.id).join(" and ")})`]);
}
const reelRows = (REEL_EFFECTS ?? []).filter((e) => !ONLY || ONLY.has(e.id)).map((e) => [e.id, metaFaults(e, "reel")]);

// ------------------------------------------------------------------ the one-layer regression
/** The numbers of a plan, without the functions of its specs (each bundle has its own). */
const numbers = (plan) => {
  const part = (x) => (x ? { ref: x.ref ? [x.ref.footage.id, x.ref.index] : null, u: x.u, video: x.video } : null);
  return { a: part(plan.a), b: part(plan.b), warp: plan.warp, mix: plan.mix };
};
/** Where two values first differ (a key that is undefined counts as absent), or null. */
const diff = (a, b, at = "") => {
  if (a === b) return null;
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b)) ? null : `${at} ${a} against ${b}`;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${at} ${JSON.stringify(a)} against ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${at} an array against a non-array`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (a[k] === undefined && b[k] === undefined) continue;
    const d = diff(a[k], b[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
};
const LEGACY = new Map(LEGACY_EFFECTS.map((e) => [e.id, e]));
const TUBE_KIND = { E01: "cells", E02: "grille", E03: "coarse", E04: "lines" };
/** The entry of before, and its settings, that an entry of now with these settings was split or renamed from. */
const legacyOf = (e, p) => {
  if (TUBE_KIND[e.id]) return ["E01", { kind: TUBE_KIND[e.id], closer: p.closer }];
  if (e.id === "E05") return ["E01", { kind: p.colour, closer: p.closer }];
  if (e.id === "E06") return ["E02", p];
  if (e.id === "E07") return ["E03", p];
  if (e.id === "C11") return ["C03", { distort: LENS.distort, ca: p.ca, vignette: LENS.vignette, grain: LENS.grain }];
  // B12 and B14 were the original shot before they could play the clip whole: held against that, with the rest of their settings
  if (p.plays !== undefined) {
    const { plays: _plays, ...rest } = p;
    return [e.id, rest];
  }
  return [e.id, p];
};
/** The settings an entry of now is run with against before: B12 and B14 as the original shot (their `plays=shot` variant is then the defaults again, and is left out). */
const asBefore = (e, label, p) => {
  // a tube filter's Scale and Depth have nothing before them: only their 1 (the defaults) is held against it ("tube Scale and Depth" below)
  if (TUBE_KIND[e.id] || e.id === "E05") {
    if (/^(scale|depth)=/.test(label)) return null;
  }
  return p.plays === undefined ? p : label === "plays=shot" ? null : { ...p, plays: "shot" };
};
/** planAt as it was before stacks, for the effects of legacy.ts (whose Built has no frame()): frameAt at the frame of the shots, the footage played whole, the film's frame numbers. */
const legacyPlanAt = (b, t, scale) => {
  const at = legacyShotFrame(b, t);
  let fr = frameAt(b.shots, at);
  if (b.footageAt) {
    const index = b.footageAt(t);
    const moved = (s) => (s.footage ? { ...s, footage: { ...s.footage, index } } : s);
    fr = { ...fr, a: moved(fr.a), b: fr.b ? moved(fr.b) : null };
  }
  return planOf(fr, b.filmFrame ? at : t % NOISE_LOOP, scale);
};
const regression = { plans: 0, differed: 0, settings: 0, first: [], reached: new Set() };
const t1 = Date.now();
for (const e of ENGINE_EFFECTS) {
  if (ONLY && !ONLY.has(e.id)) continue;
  for (const f of footagesOf(e))
    for (const [label, p0] of variants(e)) {
      const p = asBefore(e, label, p0);
      if (!p) continue;
      const [oldId, oldP] = legacyOf(e, p);
      const old = LEGACY.get(oldId);
      const where = `${e.id} ${label} on ${f.id} (before: ${oldId} ${JSON.stringify(oldP)})`;
      if (!old) {
        regression.first.push(`${where}: no entry ${oldId} before`);
        regression.differed++;
        continue;
      }
      regression.settings++;
      regression.reached.add(`${oldId}${oldId === "E01" ? `:${oldP.kind}` : ""}`);
      try {
        const now = stackOf([{ e, p }], f);
        const was = old.build({ p: oldP, f });
        const shapeOf = (b) => ({ loop: b.loop, start: b.start ?? 0, shots: b.shots.length, uses: b.uses.map((u) => u.id), filmFrame: Boolean(b.filmFrame), footageAt: Boolean(b.footageAt), float: Boolean(b.float) });
        const shape = diff(shapeOf(now), shapeOf(was), "built");
        if (shape) {
          regression.differed++;
          regression.first.push(`${where}: ${shape}`);
          continue;
        }
        for (let t = 0; t <= FRAMES; t++) {
          for (const scale of SCALES) {
            regression.plans++;
            const d = diff(numbers(planAt(now, t, scale)), numbers(legacyPlanAt(was, t, scale)), "plan");
            if (d) {
              regression.differed++;
              if (regression.first.length < 8) regression.first.push(`${where}, frame ${t}, scale ${scale.toFixed(3)}: ${d}`);
            }
          }
        }
      } catch (err) {
        regression.differed++;
        regression.first.push(`${where}: threw ${String(err?.stack ?? err).split("\n").slice(0, 2).join(" | ")}`);
      }
    }
}
const legacyAll = LEGACY_EFFECTS.flatMap((e) => (e.id === "E01" ? e.params.find((q) => q.key === "kind").options.map((o) => `E01:${o.value}`) : [e.id]));
const unreached = ONLY ? [] : legacyAll.filter((k) => !regression.reached.has(k));

// ------------------------------------------------------------------------------- the stacks
/** A seeded random number in [0, 1) (mulberry32). */
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const defaults = (e) => Object.fromEntries(e.params.map((q) => [q.key, q.value]));
const REEL = footageById("look"), CLIP = footageById("m-hand");
/** What is wrong with a stack's plan at these frames, and whether it uses exactly the footage it shows (over a whole loop). */
const stackFaults = (layers, f, frames) => {
  const b = stackOf(layers, f);
  const uses = new Set(b.uses.map((u) => u.id));
  for (const t of frames) {
    const plan = planAt(b, t, SCALES[0]);
    const bad = partFaults(plan.a, uses, `t=${t} a`) ?? (plan.b ? partFaults(plan.b, uses, `t=${t} b`) : null) ?? (plan.warp ? badIn(plan.warp, `t=${t} warp`) : null) ?? (Number.isFinite(plan.mix) ? null : `t=${t} mix ${plan.mix}`);
    if (bad) return bad;
    const fin = finishOf(plan);
    const bf = badIn(fin.final, `t=${t} final (mixed)`) ?? (fin.bloom.some((x) => !Number.isFinite(x)) ? `t=${t} bloom (mixed)` : null);
    if (bf) return bf;
  }
  const shown = new Set();
  for (let t = 0; t < (b.loop ?? 1); t++) {
    const fr = b.frame(t);
    for (const s of [fr.a, fr.b]) if (s) for (const r of [s.footage && s.look.video ? s.footage.clip : null, !s.look.video && s.plate ? s.plate.name : null]) if (r) shown.add(r);
  }
  const extra = [...uses].filter((u) => !shown.has(u)), unsaid = [...shown].filter((u) => !uses.has(u));
  if (extra.length) return `uses ${extra.join(", ")} but never shows it over ${b.loop ?? 1} frames`;
  if (unsaid.length) return `shows ${unsaid.join(", ")} but does not say it uses it`;
  return null;
};
const name = (layers) => layers.map(({ e, p }) => (p === undefined ? e.id : `${e.id}${JSON.stringify(p)}`)).join(" > ");
const stackRows = [];
const t2 = Date.now();
{
  // every ordered pair at the defaults, on a reel shot and on a clip
  let n = 0;
  const bad = [];
  for (const x of ENGINE_EFFECTS)
    for (const y of ENGINE_EFFECTS) {
      if (x === y) continue;
      for (const f of [REEL, CLIP]) {
        if (!x.footageKinds.includes(f.kind) || !y.footageKinds.includes(f.kind)) continue;
        n++;
        const layers = [{ e: x, p: defaults(x) }, { e: y, p: defaults(y) }];
        try {
          const fault = stackFaults(layers, f, [0, 1, 20, 45, 100]);
          if (fault) bad.push(`${x.id} > ${y.id} on ${f.id}: ${fault}`);
        } catch (err) {
          bad.push(`${x.id} > ${y.id} on ${f.id}: threw ${String(err?.message ?? err)}`);
        }
      }
    }
  stackRows.push([`pairs: ${n} ordered pairs at their defaults on ${REEL.id} and ${CLIP.id}, frames 0, 1, 20, 45, 100`, bad]);
}
{
  // random stacks of 3 to 6 at random settings
  const rnd = random(SEED);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const valueOf = (q) => (q.type === "range" ? Math.min(q.max, q.min + rnd() * (q.max - q.min)) : q.type === "select" ? pick(q.options).value : rnd() < 0.5);
  const bad = [];
  let idles = 0, idleNamed = 0;
  for (let i = 0; i < STACKS; i++) {
    const size = 3 + Math.floor(rnd() * 4);
    const pool = [...ENGINE_EFFECTS];
    const layers = [];
    while (layers.length < size) {
      const e = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
      layers.push({ e, p: Object.fromEntries(e.params.map((q) => [q.key, valueOf(q)])) });
    }
    const kinds = ["reel", "clip"].filter((k) => layers.every(({ e }) => e.footageKinds.includes(k)));
    const choices = FOOTAGE.filter((g) => kinds.includes(g.kind));
    if (!choices.length) continue;
    const f = pick(choices);
    const at = `#${i} ${name(layers)} on ${f.id}`;
    try {
      const fault = stackFaults(layers, f, [0, 1, 20, 45, 100, Math.floor(rnd() * 2000)]);
      if (fault) bad.push(`${at}: ${fault}`);
      const named = idleOf(layers.map(({ e, p }) => ({ effect: e, params: p })));
      idles++;
      idleNamed += named.length;
      if (named.some((id) => !layers.some(({ e }) => e.id === id))) bad.push(`${at}: idle() named ${named.join(", ")}, not all in the stack`);
    } catch (err) {
      bad.push(`${at}: threw ${String(err?.message ?? err)}`);
    }
  }
  stackRows.push([`random: ${STACKS} stacks of 3 to 6 at random settings on random footage (seed ${SEED}), frames 0, 1, 20, 45, 100 and one up to 2000; idle() asked of ${idles}, ${idleNamed} layers named in all`, bad]);
}
{
  // cases whose answer is known
  const E = (id, p = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...p } });
  const plans = (layers, f, frames = [0, 20, 45, 101]) => frames.map((t) => numbers(planAt(stackOf(layers, f), t, SCALES[0])));
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok) bad.push(what);
  };
  for (const f of [REEL, CLIP]) {
    const eq = (x, y) => !diff(plans(x, f), plans(y, f));
    // the later one wins where they set the same thing, and only there
    check(`C11 > C03 is C03 on ${f.id}`, eq([E("C11", { ca: 0.15 }), E("C03")], [E("C03")]));
    check(`C03 > C11 is not C03 on ${f.id}`, !eq([E("C03"), E("C11", { ca: 0.15 })], [E("C03")]));
    const lensOf = (layers) => stackOf(layers, f).frame(20).a.look.lens;
    const l = lensOf([E("C03"), E("C11", { ca: 0.15 })]);
    check(`C03 > C11 keeps C03's distort and grain and takes C11's ca on ${f.id} (${JSON.stringify(l)})`, l.ca === 0.15 && l.distort === 0.14 && l.grain === 0.06);
    check(`E01 > E02 is E02 on ${f.id}`, eq([E("E01"), E("E02")], [E("E02")]));
    check(`E05 amber > E04 is E04 on ${f.id}`, eq([E("E05", { colour: "amber" }), E("E04")], [E("E04")]));
    check(`E04 > E05 is E05 on ${f.id}`, eq([E("E04"), E("E05")], [E("E05")]));
    check(`B07 > B08 is B08 on ${f.id}`, eq([E("B07"), E("B08")], [E("B08")]));
    check(`B15 > B13 is B13 on ${f.id}`, eq([E("B15"), E("B13")], [E("B13")]));
    check(`D01 > D02 is D02 on ${f.id}`, eq([E("D01"), E("D02")], [E("D02")]));
    check(`B15 > D08 keeps the ring on the instrument's picture on ${f.id}`, Boolean(stackOf([E("B15"), E("D08")], f).frame(0).warp?.ring));
    check(`A01 > C11 is C11 > A01 on ${f.id} (nothing in common)`, eq([E("A01"), E("C11")], [E("C11"), E("A01")]));
    const sig = (layers) => stackOf(layers, f).frame(20).a.look.signal;
    check(`A01 soft 9 > A01's own setting stays under C05 on ${f.id}`, sig([E("A01", { soft: 9 }), E("C05")]).soft === 9);
    // the shutter's settings are not the kind's: a tube kind after E06 keeps its shutter, takes its own mask
    const tb = stackOf([E("E06"), E("E02")], f).frame(20).a.look.tube;
    check(`E06 > E02: the grille with E06's shutter on ${f.id}`, tb.mask === "grille" && tb.shutter === stackOf([E("E06")], f).frame(20).a.look.tube.shutter);
    const camAt = (layers) => stackOf(layers, f).frame(20).a.look.cam;
    check(`C04 > A05 at "Fills the frame" keeps C04's camera on ${f.id}`, !diff(camAt([E("C04"), E("A05", { view: "fill" })]), camAt([E("C04")])));
    check(`C04 > A05 at "Whole tube" takes A05's camera on ${f.id}`, !diff(camAt([E("C04"), E("A05", { view: "whole" })]), camAt([E("A05", { view: "whole" })])));
    check(`C04 > E02 at Closer 0 keeps C04's camera on ${f.id}`, !diff(camAt([E("C04"), E("E02", { closer: 0 })]), camAt([E("C04")])));
    // the footage switched off after an instrument takes its picture too; an instrument after it brings it back
    check(`B15 > A17 without picture shows no footage on ${f.id}`, stackOf([E("B15"), E("A17", { picture: false })], f).uses.length === 0 && !planAt(stackOf([E("B15"), E("A17", { picture: false })], f), 0, 1).a.ref);
    check(`A17 without picture > B15 shows the footage through B15 on ${f.id}`, planAt(stackOf([E("A17", { picture: false }), E("B15")], f), 0, 1).a.video !== null);
    // idle(): exactly the replaced layers
    const idle = (layers) => idleOf(layers.map(({ e, p }) => ({ effect: e, params: p }))).join(",");
    // the film's own shots (B12, B14, clips only): the last instrument gives the instrument and, being the film's shot, the shots;
    // the rest changes the signal, and the tube's settings and the lens set after it, nothing else
    if (f.kind === "clip")
      for (const W of ["B12", "B14"])
        for (const plays of ["clip", "shot"]) {
        // E(W) below is the entry as it plays, the clip whole or its original shot
        const E = (id, q = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...(id === W ? { plays } : {}), ...q } });
        const at = `${f.id}${plays === "shot" ? ", the original shot" : ""}`;
        const alone = stackOf([E(W)], f);
        check(`${W} on ${at} is the film's shot (loop ${alone.loop} from ${alone.start}, the film's frame numbers, floats)`, alone.filmFrame && alone.float && alone.shots.length === 1 && alone.loop === alone.shots[0].to - alone.shots[0].from);
        check(`${W} > C11 is not ${W} on ${at}`, !eq([E(W), E("C11", { ca: 0.15 })], [E(W)]));
        check(`C11 > ${W} is ${W} on ${at} (an instrument forgets the lens before it)`, eq([E("C11", { ca: 0.15 }), E(W)], [E(W)]));
        check(`E02 > ${W} and ${W} > E02 are ${W} on ${at} (its tube's kind is the film's)`, eq([E("E02"), E(W)], [E(W)]) && eq([E(W), E("E02")], [E(W)]));
        check(`${W} > C04 is ${W} on ${at} (its camera is the film's)`, eq([E(W), E("C04")], [E(W)]));
        check(`${W} > B13 is B13 and B13 > ${W} is ${W} on ${at}`, eq([E(W), E("B13")], [E("B13")]) && eq([E("B13"), E(W)], [E(W)]));
        check(`${W} > D01 is D01 and D01 > ${W} is ${W} on ${at}`, eq([E(W), E("D01")], [E("D01")]) && eq([E("D01"), E(W)], [E(W)]));
        check(`${W} > A17 without picture shows no footage on ${at}`, stackOf([E(W), E("A17", { picture: false })], f).uses.length === 0);
        const soft = stackOf([E(W), E("A01", { soft: 9 })], f).frame(20).a.look.signal?.soft;
        check(`${W} > A01 soft 9: the smear is A01's on ${at} (${soft})`, soft === 9 && !eq([E(W), E("A01", { soft: 9 })], [E(W)]));
        const ring = stackOf([E(W), E("D08")], f);
        check(`${W} > D08 keeps the ring on ${at}`, Boolean(ring.frame(0).warp?.ring));
        const lensAt = (layers) => stackOf(layers, f).frame(20).a.look.lens;
        const ca = lensAt([E(W), E("C11", { ca: 0.15 })]).ca;
        check(`${W} > C11 ca 0.15: the lens's aberration is C11's on ${at} (${ca})`, ca === 0.15);
        // a shot of the film under the rest of a stack still runs in order, with the film's frame numbers, and opens on its first frame
        const st = stackOf([E("A01"), E(W), E("C11")], f);
        check(`A01 > ${W} > C11 on ${at} runs the film's frames in order`, st.filmFrame && Array.from({ length: 2 * st.loop }, (_, t) => shotFrame(st, t)).every((at, t) => at === st.start + (t % st.loop)));
        for (const [layers, want] of [
          [[E("E02"), E(W)], "E02"],
          [[E(W), E("C04")], "C04"],
          [[E(W), E("E02")], "E02"],
          [[E(W), E("B13")], W],
          [[E("B13"), E(W)], "B13"],
          [[E("D01"), E(W)], "D01"],
          [[E(W), E("D01")], W],
          [[E(W), E("C11")], ""],
          // a fault before it is replaced only where the film's shot sets the same thing: the scan processor's own smear, not the figure's
          [[E("A01"), E(W), E("C05", { bloom: 2.5 })], alone.frame(20).a.look.signal?.soft !== undefined ? "A01" : ""],
          [[E("A02"), E(W)], alone.frame(20).a.look.signal?.chroma !== undefined ? "A02" : ""],
          [[E(W), E("A01"), E("C05", { bloom: 2.5 })], ""],
        ])
          check(`idle(${name(layers.map(({ e }) => ({ e })))}) is "${want}" on ${at} (said "${idle(layers)}")`, idle(layers) === want);
      }
    for (const [layers, want] of [
      [[E("D01"), E("D02")], "D01"],
      [[E("D01"), E("A01"), E("D03")], "D01"],
      [[E("E01"), E("E02")], "E01"],
      [[E("E02"), E("E01")], "E02"],
      [[E("B15"), E("B13")], "B15"],
      [[E("B07"), E("B08")], "B07"],
      [[E("C11"), E("C03")], "C11"],
      [[E("C03"), E("C11")], ""],
      [[E("A01"), E("C11"), E("B07")], ""],
      // at its clean value a layer shows nothing, so it is not dimmed as replaced
      [[E("C11", { ca: stackOf([], f).frame(0).a.look.lens.ca }), E("C03")], ""],
      [[E("D01"), E("D02"), E("E01"), E("E04")], "D01,E01"],
      // the clean picture's camera is no camera: a View at "Fills the frame" and Closer at 0 leave the other's
      [[E("C04"), E("A05", { view: "fill" })], ""],
      [[E("C04"), E("A05", { view: "whole" })], "C04"],
      [[E("C04"), E("E02", { closer: 0 })], ""],
      // made pointless by an earlier layer: a camera over a place, a treatment of footage switched off
      [[E("E07"), E("C04")], "C04"],
      [[E("A17", { picture: false }), E("B07")], "B07"],
      [[E("B15"), E("A17", { picture: false })], ""],
    ])
      check(`idle(${name(layers.map(({ e }) => ({ e })))}) is "${want}" (said "${idle(layers)}")`, idle(layers) === want);
    // a transition under other layers opens on the footage chosen, alone, and loops without a jump; the others are on both shots
    const refAt = (s) => (s.footage && s.look.video ? `${s.footage.clip}#${s.footage.index}` : s.plate ? `${s.plate.name}#${s.plate.index}` : "no footage");
    for (const layers of [
      [E("A01"), E("D01"), E("E02")],
      [E("D04"), E("A12"), E("E05", { colour: "amber" })],
      [E("E07"), E("D03")],
      [E("B08"), E("D05"), E("A05", { view: "whole" })],
      [E("D10"), E("A18"), E("C04")],
    ]) {
      const b = stackOf(layers, f);
      const at = `${name(layers.map(({ e }) => ({ e })))} on ${f.id}`;
      const first = b.frame(0);
      check(`${at} opens on ${f.id} alone (${refAt(first.a)}${first.b ? ` and ${refAt(first.b)}` : ""})`, !first.b && refAt(first.a).startsWith(`${f.id}#`));
      const sg = (t) => {
        const fr = b.frame(t);
        return JSON.stringify({ a: refAt(fr.a), b: fr.b ? refAt(fr.b) : null, mix: Number(fr.mix.toFixed(6)), warp: fr.warp });
      };
      check(`${at} loops without a jump`, b.loop > 0 && sg(-1) === sg(b.loop - 1));
      const both = Array.from({ length: b.loop }, (_, t) => b.frame(t)).find((fr) => fr.b);
      check(`${at} has a frame with both shots`, Boolean(both));
      if (both) {
        // what the transition does not touch (it adds faults and lens hits of its own to the shot coming in)
        const r = (s) => JSON.stringify([s.look.tube?.mask, s.look.tube?.triads, s.look.tube?.phosphor, s.look.plate?.cell, s.look.tile, s.look.room?.place, s.look.cam?.yaw]);
        check(`${at}: both shots have the rest of the stack (${r(both.a)} / ${r(both.b)})`, r(both.a) === r(both.b));
      }
    }
  }
  stackRows.push([`known cases: ${n} on ${REEL.id} and ${CLIP.id}`, bad]);
}
{
  // B12 and B14 playing the clip whole (their default, `plays=clip`), against the original shot
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok) bad.push(what);
  };
  const E = (id, p = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...p } });
  const clips = ["m-hand", "m-profile", "m-figure", "m-eye"].map(footageById);
  /** A plan's numbers by path; a typed array (the tape's time base) as its length, sum and a few of its values, the footage as its frame. */
  const flat = (v, key = "", out = new Map()) => {
    if (v === null || v === undefined) out.set(key, String(v));
    else if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.set(key, v);
    else if (ArrayBuffer.isView(v)) {
      let sum = 0;
      for (let i = 0; i < v.length; i++) sum += v[i] * ((i % 97) + 1);
      out.set(key, `${v.length}:${sum}:${v[0]}:${v[v.length >> 1]}:${v[v.length - 1]}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => flat(x, `${key}[${i}]`, out));
    else if (typeof v === "object") for (const k of Object.keys(v)) flat(v[k], key ? `${key}.${k}` : k, out);
    return out;
  };
  const planNumbers = (b, t) => {
    const plan = planAt(b, t, 1);
    const part = (x) => (x ? { index: x.ref ? x.ref.index : null, u: x.u, video: x.video } : null);
    return flat({ a: part(plan.a), b: part(plan.b), warp: plan.warp, mix: plan.mix });
  };
  /** The paths of a plan whose numbers go round every 40 frames over frames 0 to T (and change). */
  const T = 400;
  const fortyOf = (b) => {
    const series = new Map();
    for (let t = 0; t <= T; t++) for (const [k, v] of planNumbers(b, t)) (series.get(k) ?? series.set(k, []).get(k))[t] = v;
    const out = [];
    for (const [k, xs] of series) {
      if (xs.every((x) => x === xs[0])) continue;
      let forty = true;
      for (let t = 0; t + 40 <= T && forty; t++) if (xs[t] !== xs[t + 40]) forty = false;
      if (forty) out.push([k, xs]);
    }
    return out;
  };
  const SETTLED = { "m-hand": "hand", "m-profile": "profile" };
  for (const W of ["B12", "B14"])
    for (const f of clips) {
      const b = stackOf([E(W)], f);
      const at = `${W} on ${f.id}`;
      // the clip whole, in order, at its own speed: frame floor(t * fps / 30) of it on page frame t, round and round
      const period = Math.round((f.count * 30) / f.fps);
      const idx = Array.from({ length: 2 * period + 8 }, (_, t) => planAt(b, t, 1).a.ref?.index);
      const speed = idx.every((i, t) => i === Math.floor((t * f.fps) / 30) % f.count);
      const pass = idx.slice(0, idx.findIndex((i, t) => t > 0 && i === 0 && idx[t - 1] !== 0));
      const once = pass.length > 0 && Array.from({ length: f.count }, (_, i) => i).every((i) => pass.includes(i)) && pass.every((i, t) => t === 0 || i - pass[t - 1] === 0 || i - pass[t - 1] === 1);
      check(`${at}: a pass shows every frame of the clip, in order (frames 0 to ${pass[pass.length - 1]} over page frames 0 to ${pass.length - 1}, then frame 0)`, once);
      check(`${at}: on page frame t it shows frame floor(t x ${f.fps} / 30) of the clip, the clip's own speed`, speed);
      check(`${at}: plays the clip whole, on every clip (loop ${b.loop}, from ${b.start}; the frame numbers run on, the footage at its own speed)`, b.filmFrame && Boolean(b.footageAt) && b.loop >= 3600);
      // the round: the frame numbers go back to the first only where the clip goes back to its first frame
      check(`${at}: the frame numbers go back to the first on page frame ${b.loop}, where the clip is on its frame ${b.footageAt(b.loop)}`, b.footageAt(b.loop) === 0 && shotFrame(b, b.loop) === b.start && shotFrame(b, b.loop - 1) === b.start + b.loop - 1);
      // frame t + 1 follows frame t: the frame number, the tape at the source (its frame before is this frame as it played), the frame of footage before
      let follows = true, tape = 0;
      let was = planAt(b, 0, 1).a;
      for (let t = 1; t <= T && follows; t++) {
        const now = planAt(b, t, 1).a;
        if (shotFrame(b, t) !== shotFrame(b, t - 1) + 1) follows = false;
        const step = now.ref.index - was.ref.index;
        if (!(step === 0 || step === 1 || (now.ref.index === 0 && was.ref.index === f.count - 1))) follows = false;
        if (now.u.dub || was.u.dub) {
          tape++;
          const d = now.u.dub?.before, w = was.u.dub;
          if (!d || !w || d.nf !== w.nf || d.tb.length !== w.tb.length || d.tb.some((x, i) => x !== w.tb[i])) follows = false;
        }
        was = now;
      }
      check(`${at}: every frame follows the one before (its number one on, its footage the same frame or the next, ${tape ? "the tape's frame before it the tape's last frame" : "no tape at the source"})`, follows && (W !== "B12" || tape === T));
      // nothing goes round every 40 frames: the original shot's length
      const forty = fortyOf(b);
      if (W === "B12") check(`${at}: no number handed to the engine goes round every 40 frames${forty.length ? ` (${forty.slice(0, 3).map(([k]) => k).join(", ")})` : ""}`, !forty.length);
      else {
        // the states do, on their schedule, and the two faults struck with them on their frames (12 and 27, two frames each): nothing else
        const hitFrames = new Set([12, 13, 27, 28]);
        const other = forty.filter(([k, xs]) => {
          if (k.startsWith("a.video.")) return false;
          const usual = xs.filter((_, t) => !hitFrames.has(t % 40));
          return !usual.every((x) => x === usual[0]);
        });
        check(`${at}: only the states and the faults struck with them go round every 40 frames${other.length ? ` (also ${other.slice(0, 3).map(([k]) => k).join(", ")})` : ""}`, !other.length);
        const held = fortyOf(stackOf([E(W, { state: "dark" })], f));
        check(`${at} with a state held: nothing goes round every 40 frames${held.length ? ` (${held.slice(0, 3).map(([k]) => k).join(", ")})` : ""}`, !held.length);
        // the faults struck: on the schedule's frames, each time a fault of its own
        const struck = Array.from({ length: 4 }, (_, k) => JSON.stringify(b.frame(12 + 40 * k).a.look.signal));
        check(`${at}: the faults are struck on the bright states, a fault of its own each time round (${new Set(struck).size} of 4 differ)`, new Set(struck).size > 1 && JSON.stringify(b.frame(20).a.look.signal) !== struck[0]);
      }
      // the same machine on any clip: the hand's processor on all but the face's, the figure's chain on all
      const home = footageById(W === "B14" ? "m-figure" : f.id === "m-profile" ? "m-profile" : "m-hand");
      if (home.id !== f.id) {
        const there = stackOf([E(W)], home);
        let same = true;
        for (const t of [0, 1, 15, 40, 121, 122, 300]) {
          const x = planNumbers(b, t), y = planNumbers(there, t);
          if (x.size !== y.size || [...x].some(([k, v]) => y.get(k) !== v)) same = false;
        }
        check(`${at}: the same machine, number for number, as on ${home.id}`, same);
      }
      if (W === "B12" && SETTLED[f.id]) {
        // the processor settled on every frame: its focus found, its deflection and marks full, as the original shot's last frame (the hand's from its frame 15 on)
        const L = LOOKS[SETTLED[f.id]];
        const keys = ["focus", "amp", "zMark", "lines", "mark"];
        const pick = (v) => JSON.stringify(keys.map((k) => v[k]));
        const settled = pick(L.video(39));
        const shot = stackOf([E(W, { plays: "shot" })], f);
        check(`${at}: focus, deflection and marks on every frame are the original shot's settled ones ${settled}${SETTLED[f.id] === "hand" ? `, its frame 15's ${pick(L.video(15))}` : ""}`, (SETTLED[f.id] !== "hand" || pick(L.video(15)) === settled) && Array.from({ length: T }, (_, t) => pick(b.frame(t).a.look.video)).every((x) => x === settled));
        // the frame the original shot opens on is not (the hand's out of focus), and the check has teeth: the original shot goes round every 40 frames
        if (SETTLED[f.id] === "hand") check(`${at}: the original shot opens out of focus (${pick(shot.frame(0).a.look.video)}), the whole clip does not`, pick(shot.frame(0).a.look.video) !== settled);
        check(`${at}: the original shot does go round every 40 frames (the check above can fail)`, fortyOf(shot).length > 0);
      }
    }
  stackRows.push([`the clip whole (B12, B14 by default): ${n} on ${clips.map((f) => f.id).join(", ")}, frames 0 to ${T}`, bad]);
}
const stackTime = ((Date.now() - t2) / 1000).toFixed(1);

// ------------------------------------------------------------------------------------ uploads
/**
 * A visitor's video (FootageDef kind "upload"), as stand-ins: no file, since the numbers the engine
 * is given do not depend on the video's pictures, only on its shape. Four shapes at four rates.
 *
 *   - every engine entry at its defaults (B12 and B14 playing the whole clip and the original
 *     shot) on every stand-in, frames 0 to --upload-frames (120) at the page's size for its shape
 *     (Standard, 1280 on the long side): the plan well formed, as for the samples; the picture's
 *     shape the video's own, or 16:9 under a place (drive.ts aspectOf); the frame a file would draw
 *     at frame i (drive.ts filePlanner, what offline.ts draws) the page's at t = i, number for
 *     number; the same numbers at every rate (a video is shown as a player shows it); the camera's
 *     window onto the tube covered by the video wherever the camera looks square on; a frame asked
 *     twice or out of order refused;
 *   - the shapes of a file: sizeFor at every export size, even, its long side that size, its shape
 *     within a pixel of the video's;
 *   - B12 and B14 on a 16:9 video: the same machine as on a clip that is not their own, number
 *     for number, but for where the footage lies in the instrument's picture; the scan processor
 *     given the video laid in a 4:3 picture of its own; the frame numbers run on over two minutes;
 *   - random stacks of 3 to 6 at random settings on the stand-ins: well formed, the footage they
 *     use exactly the footage they show, the file's frames the page's; the transitions open on the
 *     video alone and loop without a jump.
 */
const UPLOAD_FRAMES = Number(arg("upload-frames", 120));
const SHAPES = [["16:9", 1920, 1080], ["9:16", 1080, 1920], ["1:1", 1080, 1080], ["4:3", 1440, 1080]];
const RATES = [24, 25, 30, 60];
const standIn = (name, w, h, fps) => ({ id: "upload", label: `a stand-in ${name} at ${fps} fps`, kind: "upload", clip: "", fps, aspect: w / h, upload: { file: null, url: `blob:stand-in/${name}/${fps}`, width: w, height: h, duration: 9.6, audio: false } });
const STAND_INS = SHAPES.flatMap(([name, w, h]) => RATES.map((fps) => ({ name: `${name} at ${fps}`, shape: name, f: standIn(name, w, h, fps) })));
const asLayers = (ls) => ls.map(({ e, p }) => ({ effect: e, params: p }));
/**
 * Where the camera looks square on (no yaw, pitch or roll to speak of), what it sees of the tube
 * (its span across, the frame's shape down; clipped to the tube) lies under the video: the plate's
 * box, an instrument's fit, or the 4:3 picture the scan processor is handed. Null where it does.
 */
const windowFault = (part, a, where) => {
  if (!part?.ref || part.spec.look.room) return null;
  const cam = part.spec.look.cam;
  if (Math.abs(cam.yaw ?? 0) > 0.5 || Math.abs(cam.pitch ?? 0) > 0.5 || Math.abs(cam.roll ?? 0) > 1) return null;
  const af = footageAspect(part.ref.footage);
  const hw = cam.span / 2, hh = cam.span / a / 0.75 / 2;
  const win = [Math.max(0, cam.at[0] - hw), Math.min(1, cam.at[0] + hw), Math.max(0, cam.at[1] - hh), Math.min(1, cam.at[1] + hh)];
  let box;
  if (part.fit !== undefined) box = [0.5, 0.5, part.fit, (part.fit * 4) / 3 / af];
  else if (part.video) {
    if (!part.video.uFit) return null;
    const [w, h, x, y] = part.video.uFit;
    box = [x, y, w, h];
  } else box = part.u.signal.uPlateBox;
  const [bx, by, bw, bh] = box;
  const lies = [bx - bw / 2, bx + bw / 2, by - bh / 2, by + bh / 2];
  const e = 1e-9;
  if (lies[0] > win[0] + e || lies[1] < win[1] - e || lies[2] > win[2] + e || lies[3] < win[3] - e)
    return `${where}: the camera sees ${win.map((v) => v.toFixed(3)).join(" ")} of the tube (across, down), the video lies over ${lies.map((v) => v.toFixed(3)).join(" ")}`;
  return null;
};
const uploadRows = [];
const t3 = Date.now();
let uploadPlans = 0;
{
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok) bad.push(what);
  };
  for (const e of ENGINE_EFFECTS) {
    if (ONLY && !ONLY.has(e.id)) continue;
    check(`${e.id} takes a visitor's video`, e.footageKinds.length > 0);
    const plays = e.params.some((q) => q.key === "plays") ? ["clip", "shot"] : [null];
    for (const pl of plays) {
      const p = { ...defaults(e), ...(pl ? { plays: pl } : {}) };
      const ls = [{ e, p }];
      const tag = `${e.id}${pl ? ` plays=${pl}` : ""}`;
      // the numbers at the first rate of each shape, every tenth frame, for the other rates to be held against
      const firstRate = new Map();
      for (const { name, shape, f } of STAND_INS) {
        const at = `${tag} on ${name}`;
        try {
          const b = stackOf(ls, f);
          const room = Boolean(b.frame(0).a.look.room);
          const a = aspectOf(asLayers(ls), f);
          const want = f.upload.width / f.upload.height;
          check(`${at}: the picture is ${room ? "16:9 (a place)" : "the video's own shape"} (said ${a})`, room ? a === FILM_ASPECT : Math.abs(a - want) < 1e-12 && (b.aspect ?? FILM_ASPECT) === a);
          const [W, H] = sizeFor(a, 1280);
          const uses = new Set(b.uses.map((u) => u.id));
          const file = filePlanner(asLayers(ls), f, W, H);
          let fault = null;
          const kept = [];
          for (let t = 0; t <= UPLOAD_FRAMES && !fault; t++) {
            const live = pagePlan(b, t, W, H), drawn = file.plan(t);
            uploadPlans += 2;
            fault = partFaults(live.a, uses, `t=${t} a`) ?? (live.b ? partFaults(live.b, uses, `t=${t} b`) : null) ?? (live.warp ? badIn(live.warp, `t=${t} warp`) : null) ?? (Number.isFinite(live.mix) ? null : `t=${t} mix = ${live.mix}`);
            if (!fault) {
              const fin = finishOf(live);
              fault = badIn(fin.final, `t=${t} final (mixed)`) ?? (fin.bloom.some((x) => !Number.isFinite(x)) ? `t=${t} bloom (mixed)` : null);
            }
            if (!fault) {
              const d = diff(numbers(live), numbers(drawn), "plan");
              if (d) fault = `t=${t}: the file's frame is not the page's: ${d}`;
            }
            if (!fault) fault = windowFault(live.a, a, `t=${t} a`) ?? windowFault(live.b, a, `t=${t} b`);
            if (!fault && t % 10 === 0) kept.push(numbers(live));
          }
          check(`${at}: frames 0 to ${UPLOAD_FRAMES} at ${W} x ${H} well formed, the video over what the camera sees, the file's frame i the page's frame i${fault ? `: ${fault}` : ""}`, !fault);
          if (!firstRate.has(shape)) firstRate.set(shape, { rate: f.fps, kept });
          else {
            const d = kept.length === firstRate.get(shape).kept.length ? kept.map((x, i) => diff(x, firstRate.get(shape).kept[i], `frame ${i * 10}`)).find(Boolean) : "a different count of frames";
            check(`${at}: the same numbers as at ${firstRate.get(shape).rate} fps${d ? ` (${d})` : ""}`, !d);
          }
          // asked twice or out of order, the file refuses
          const order = filePlanner(asLayers(ls), f, W, H);
          order.plan(0);
          let twice = false, skipped = false;
          try {
            order.plan(0);
          } catch {
            twice = true;
          }
          try {
            order.plan(2);
          } catch {
            skipped = true;
          }
          check(`${at}: a frame asked twice or out of order is refused`, twice && skipped);
        } catch (err) {
          bad.push(`${at}: threw ${String(err?.stack ?? err).split("\n").slice(0, 2).join(" | ")}`);
        }
      }
    }
  }
  uploadRows.push([`uploads: ${n} checks of every engine entry at its defaults (B12, B14 as the whole clip and as the original shot) on stand-ins of ${SHAPES.map(([x]) => x).join(", ")} at ${RATES.join(", ")} fps, frames 0 to ${UPLOAD_FRAMES} at the page's size; the file's frame i against the page's frame i, number for number`, bad]);
}
{
  // the sizes of a file and of the page: even, the long side the size asked for, the shape the picture's
  const bad = [];
  let n = 0;
  for (const [name, w, h] of [...SHAPES, ["2.39:1", 2390, 1000], ["4:5", 1080, 1350], ["1:3", 600, 1800]])
    for (const long of [...EXPORT_SIZES, 1280]) {
      n++;
      const a = w / h;
      const [W, H] = sizeFor(a, long);
      const ok = W % 2 === 0 && H % 2 === 0 && Math.max(W, H) === long && Math.abs((a >= 1 ? long / a : long * a) - Math.min(W, H)) <= 1;
      if (!ok) bad.push(`${name} at ${long}: ${W} x ${H}`);
    }
  const film = sizeFor(FILM_ASPECT, 1280);
  n++;
  if (film[0] !== 1280 || film[1] !== 720) bad.push(`16:9 at 1280 is ${film.join(" x ")}, not the page's 1280 x 720`);
  uploadRows.push([`sizes: ${n} shapes and long sides (${EXPORT_SIZES.join(", ")}), even, the long side as asked, the shape within a pixel`, bad]);
}
{
  // B12 and B14 on a visitor's 16:9 video: the same machine as on a clip not their own
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok) bad.push(what);
  };
  const E = (id, q = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...q } });
  const wide = standIn("16:9", 1920, 1080, 30), tall = standIn("9:16", 1080, 1920, 30);
  const flatNumbers = (plan, skip) => {
    const out = new Map();
    const walk = (v, key) => {
      if (skip.some((k) => key === k || key.startsWith(`${k}.`) || key.startsWith(`${k}[`))) return;
      if (v === null || v === undefined || typeof v !== "object") out.set(key, v);
      else if (ArrayBuffer.isView(v)) out.set(key, Array.from(v).join(","));
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${key}[${i}]`));
      else for (const k of Object.keys(v)) walk(v[k], key ? `${key}.${k}` : k);
    };
    walk(numbers(plan), "");
    return out;
  };
  for (const [W, other, own] of [["B12", "m-eye", "uScan"], ["B14", "m-eye", "uFit"]])
    for (const plays of ["clip", "shot"]) {
      if (ONLY && !ONLY.has(W)) continue;
      const at = `${W}${plays === "shot" ? " (the original shot)" : ""} on a 16:9 video`;
      const up = stackOf([E(W, { plays })], wide), clip = stackOf([E(W, { plays })], footageById(other));
      check(`${at}: loops as on ${other} (${up.loop} from ${up.start}), the film's frame numbers, floats`, up.filmFrame && up.float && (plays === "clip" ? up.loop === 3600 : up.loop === clip.loop && up.start === clip.start));
      let same = true, where = "";
      for (const t of [0, 1, 12, 13, 27, 39, 40, 121, 300]) {
        const x = flatNumbers(planAt(up, t, 1), ["a.ref", `a.video.${own}`]), y = flatNumbers(planAt(clip, t, 1), ["a.ref", `a.video.${own}`]);
        const k = [...new Set([...x.keys(), ...y.keys()])].find((k) => x.get(k) !== y.get(k));
        if (k !== undefined) {
          same = false;
          where = `frame ${t}: ${k} ${x.get(k)} against ${y.get(k)}`;
          break;
        }
      }
      check(`${at}: the same machine, number for number, as on ${other}, but for where the footage lies in the instrument's picture${where ? ` (${where})` : ""}`, same);
      const part = planAt(up, 0, 1).a;
      if (W === "B12") {
        check(`${at}: the scan processor is handed the video laid in a 4:3 picture, ${part.fit?.toFixed(3)} wide, which fills its picture`, part.fit !== undefined && part.spec.look.video.w === 1 && part.spec.look.video.x === 0.5 && part.spec.look.video.y === 0.5);
        const vert = planAt(stackOf([E(W, { plays })], tall), 0, sizeFor(9 / 16, 1280)[1] / 1920).a;
        check(`${at}: a 9:16 video is laid ${vert.fit?.toFixed(3)} wide in it, its whole height and more`, vert.fit !== undefined && (vert.fit * 4) / 3 / (9 / 16) >= 1);
      } else check(`${at}: the chain fits the video itself, centred`, part.fit === undefined && part.video.uFit[2] === 0.5 && part.video.uFit[3] === 0.5);
      // the frame numbers follow one another over the whole round
      const order = Array.from({ length: Math.min(up.loop + 2, 4000) }, (_, t) => shotFrame(up, t));
      check(`${at}: the film's frame numbers run in order over the round and come back to the first`, order.every((x, t) => x === up.start + (t % up.loop)));
    }
  uploadRows.push([`B12 and B14 on a visitor's video: ${n}`, bad]);
}
{
  // random stacks on the stand-ins, and transitions on a video
  const rnd = random(SEED + 1);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const valueOf = (q) => (q.type === "range" ? Math.min(q.max, q.min + rnd() * (q.max - q.min)) : q.type === "select" ? pick(q.options).value : rnd() < 0.5);
  const bad = [];
  const count = Math.round(STACKS / 2);
  for (let i = 0; i < count; i++) {
    const size = 3 + Math.floor(rnd() * 4);
    const pool = [...ENGINE_EFFECTS];
    const layers = [];
    while (layers.length < size) {
      const e = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
      layers.push({ e, p: Object.fromEntries(e.params.map((q) => [q.key, valueOf(q)])) });
    }
    const { name: fname, f } = pick(STAND_INS);
    const at = `#${i} ${name(layers)} on ${fname}`;
    try {
      const frames = [0, 1, 20, 45, 100, Math.floor(rnd() * 2000)];
      const fault = stackFaults(layers, f, frames);
      if (fault) bad.push(`${at}: ${fault}`);
      const a = aspectOf(asLayers(layers), f);
      const [W, H] = sizeFor(a, 1280);
      const b = stackOf(layers, f);
      const file = filePlanner(asLayers(layers), f, W, H);
      for (let t = 0; t <= 45; t++) {
        const d = diff(numbers(pagePlan(b, t, W, H)), numbers(file.plan(t)), "plan");
        if (d) {
          bad.push(`${at}: frame ${t} of the file is not the page's: ${d}`);
          break;
        }
        const wf = windowFault(pagePlan(b, t, W, H).a, a, `t=${t}`);
        if (wf) {
          bad.push(`${at}: ${wf}`);
          break;
        }
      }
    } catch (err) {
      bad.push(`${at}: threw ${String(err?.message ?? err)}`);
    }
  }
  const E = (id, q = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...q } });
  const refAt = (s) => (s.footage && s.look.video ? `${s.footage.clip}#${s.footage.index}` : s.plate ? `${s.plate.name}#${s.plate.index}` : "no footage");
  let known = 0;
  for (const { name: fname, f } of STAND_INS.filter((x) => x.f.fps === 30))
    for (const layers of [[E("D01")], [E("D04"), E("A12")], [E("E07"), E("D03")], [E("B13"), E("D09")], [E("D10"), E("A18"), E("C04")]]) {
      known++;
      const b = stackOf(layers, f);
      const at = `${name(layers.map(({ e }) => ({ e })))} on ${fname}`;
      const first = b.frame(0);
      if (first.b || !refAt(first.a).startsWith("upload#")) bad.push(`${at}: opens on ${refAt(first.a)}${first.b ? ` and ${refAt(first.b)}` : ""}, not the video alone`);
      const sg = (t) => {
        const fr = b.frame(t);
        return JSON.stringify({ a: refAt(fr.a), b: fr.b ? refAt(fr.b) : null, mix: Number(fr.mix.toFixed(6)), warp: fr.warp });
      };
      if (!(b.loop > 0 && sg(-1) === sg(b.loop - 1))) bad.push(`${at}: the loop does not close`);
      const needs = needsOf(b, f, 600);
      const others = b.uses.filter((u) => footageKey(u) !== footageKey(f));
      if (needs.footage.length !== others.length || !others.every((u) => u.kind === "reel")) bad.push(`${at}: the file would load ${needs.footage.map((u) => u.id).join(", ")} besides the video`);
      if (layers.some(({ e }) => e.id === "E07") !== needs.places.length > 0) bad.push(`${at}: the file would load the photographs ${needs.places.join(", ") || "none"}`);
      // the other footage stands where the page's video of it is: in its stretch, on the middle of a frame, one frame on in a frame's time or the same
      for (const u of needs.footage)
        for (let t = 0; t < 200; t++) {
          const x = partnerTime(u, t), y = partnerTime(u, t + 1);
          const ok = x >= (u.t0 ?? 0) + 0.05 - 1 / u.fps && x <= (u.t1 ?? 1) - 0.1 + 1 / u.fps && (Math.abs(y - x) < 1e-9 || Math.abs(y - x - 1 / u.fps) < 1e-9 || y < x);
          if (!ok) {
            bad.push(`${at}: ${u.id} at ${x} on frame ${t}, ${y} on the next`);
            break;
          }
        }
    }
  uploadRows.push([`random: ${count} stacks of 3 to 6 at random settings on the stand-ins (seed ${SEED + 1}), frames 0, 1, 20, 45, 100 and one up to 2000, the file's frames 0 to 45 against the page's; ${known} transitions on a video opening on it and looping, what a file loads for them`, bad]);
}
{
  // A vector-film clip in a file (offline.ts, drive.ts): where the stack shows the clip as a player
  // would (followsPlayer), the frames the export hands in, which follow the stretch chosen; where it
  // does not, the page's own frames by number, round(from x 30) frames of the page on through the
  // same rule (an instrument's own, a transition's shot, the film's frame numbers), and every other
  // number of the file's frame i the page's frame i. Proved on every clip for stretches starting
  // 0.5 s and 1.7 s in: a transition's shot shows frame floor((tau + F) x fps / 30) of its clip
  // (tau: the shot's own frame, read from the shots themselves); any other stack the frame the page
  // shows at i + F.
  const bad = [];
  const own = [];
  let n = 0, compared = 0;
  const CLIPS = FOOTAGE.filter((f) => f.kind === "clip");
  const STRETCH = [0.5, 1.7];
  const mainParts = (plan, fid) => [plan.a, plan.b].map((p) => (p?.ref && p.ref.footage.id === fid ? p : null));
  const blank = (plan, fid) => {
    const x = numbers(plan);
    for (const k of ["a", "b"]) if (x[k]?.ref && x[k].ref[0] === fid) x[k] = { ...x[k], ref: [fid, 0] };
    return x;
  };
  for (const e of ENGINE_EFFECTS) {
    if (ONLY && !ONLY.has(e.id)) continue;
    for (const f of CLIPS) {
      if (!e.footageKinds.includes(f.kind)) continue;
      const count = f.count ?? 97;
      for (const pl of e.params.some((q) => q.key === "plays") ? ["clip", "shot"] : [null]) {
        n++;
        const ls = [{ e, p: { ...defaults(e), ...(pl ? { plays: pl } : {}) } }];
        const tag = `${e.id}${pl ? ` plays=${pl}` : ""} on ${f.id}`;
        const page = stackOf(ls, f);
        // (over the longest file, as offline.ts decides for a file of that length)
        const player = followsPlayer(page, f, 3600);
        if (player) {
          // said to show the clip as a player does: every frame of it is the player's
          for (let t = 0; t < 300; t++) {
            const wrong = mainParts(planAt(page, t, 1), f.id).find((p) => p && p.ref.index !== Math.floor((t * f.fps) / 30) % count);
            if (wrong) {
              bad.push(`${tag}: said to show the clip as a player does, frame ${t} shows ${wrong.ref.index}`);
              break;
            }
          }
          continue;
        }
        own.push(tag);
        // tau of each part, from the stack's own shots (a transition)
        const probe = e.transition ? page.shots.map((sh) => ({ ...sh, make: (t, fr) => ({ ...sh.make(t, fr), __tau: t }) })) : null;
        const [W, H] = sizeFor(FILM_ASPECT, 640);
        for (const from of STRETCH) {
          const F = Math.round(from * 30);
          const file = filePlanner(asLayers(ls), f, W, H, from);
          if (file.shift !== F) {
            bad.push(`${tag} from ${from} s: the file runs ${file.shift} frames on, not ${F}`);
            continue;
          }
          let fault = null;
          for (let i = 0; i < 240 && !fault; i++) {
            const fp = file.plan(i), pp = pagePlan(page, i, W, H);
            compared++;
            const d = diff(blank(fp, f.id), blank(pp, f.id), "plan");
            if (d) {
              fault = `frame ${i}: besides the clip's frame, the file differs from the page: ${d}`;
              break;
            }
            const got = mainParts(fp, f.id);
            let want;
            if (probe) {
              const fr = frameAt(probe, shotFrame(page, i));
              want = [fr.a, fr.b].map((sp, k) => {
                if (!got[k]) return null;
                if (sp?.__tau === undefined) return "no tau";
                return Math.floor(((sp.__tau + F) * f.fps) / 30) % count;
              });
            } else want = mainParts(pagePlan(page, i + F, W, H), f.id).map((p, k) => (got[k] ? (p ? p.ref.index : "not shown") : null));
            for (let k = 0; k < 2; k++) {
              if (!got[k] && want[k] === null) continue;
              if (!got[k] || got[k].ref.index !== want[k]) fault = `frame ${i}, part ${"ab"[k]}: the clip's frame is ${got[k]?.ref.index ?? "not shown"}, not ${want[k]}`;
            }
          }
          if (fault) bad.push(`${tag} from ${from} s (${F} frames on): ${fault}`);
        }
      }
    }
  }
  // the original shot on its own clip shows the film's frames; the clip whole, on any clip, its own
  // included, plays it as a player does (effects.ts fromFilm: Built.footageAt)
  const mustOwn = ["B12 plays=shot on m-hand", "B12 plays=shot on m-profile", "B14 plays=shot on m-figure"].filter((x) => !ONLY || ONLY.has(x.slice(0, 3)));
  for (const w of mustOwn) if (!own.includes(w)) bad.push(`${w} is said to show its own clip as a player does: the film's frame numbers would be lost in a file`);
  for (const w of ["B12 plays=clip on m-hand", "B12 plays=clip on m-profile", "B14 plays=clip on m-figure", "B12 plays=clip on m-figure", "B14 plays=clip on m-hand"].filter((x) => !ONLY || ONLY.has(x.slice(0, 3)))) if (own.includes(w)) bad.push(`${w} (the clip whole, played as a player plays it) is said not to follow the player`);
  if (own.some((x) => /^A/.test(x))) bad.push(`a fault takes the page's own frames of a clip in a file: ${own.filter((x) => /^A/.test(x)).join(", ")}`);
  uploadRows.push([`a clip in a file: ${n} entries on the ${CLIPS.length} clips; the frames handed in for ${n - own.length}, the page's own for ${own.length} (${own.join(", ") || "none"}), proved for stretches from ${STRETCH.join(" s and ")} s over ${compared} frames: the clip's frame round(from x 30) frames of the page on, every other number the page's`, bad]);
}
{
  // ------------------------------------------------------------ the tube filters' Scale and Depth
  // E01 to E05: Scale (the tube's own cells and lines this many times coarser) and Depth (how hard
  // they are cut). At 1 and 1 nothing is set: the frames are the tube's as before, alone and in
  // stacks. Across their ranges, with Closer at 0, 0.6 and 1: complete, finite settings; the
  // triads and lines (lines alone on a one-phosphor tube) s times fewer and the rest of the tube
  // as it was; along Depth, the gain times the tube's light for an even picture level (the
  // brightness kept), the mask's and the lines' depth falling to 0 at 0. In stacks with a tape fault
  // before and a lens filter after; a later tube filter's settings replacing an earlier one's; an
  // instrument after a tube filter keeping its own tube; on a visitor's 9:16 video, the file's
  // frames the page's.
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok && bad.length < 400) bad.push(what);
  };
  const TUBES = ["E01", "E02", "E03", "E04", "E05"].filter((id) => !ONLY || ONLY.has(id));
  const E = (id, q = {}) => ({ e: engineEffect(id), p: { ...defaults(engineEffect(id)), ...q } });
  const tubeU = (layers, f, t = 0) => planAt(stackOf(layers, f), t, 1).a.u.tube;
  const sigU = (layers, f, t = 0) => planAt(stackOf(layers, f), t, 1).a.u.signal;
  const lightU = (u) => {
    if (u.uMono > 0.5) return 1 + u.uHalo;
    const avg = (u.uFill[0] * (u.uMaskType === 2 ? 1 : u.uFill[1]) * (1 - 0.14 * u.uCore)) / 3;
    return 1 + (u.uMask * 0.45 * u.uSkirt[0]) / avg + u.uHalo;
  };
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  const lamp = footageById("lamp"), hand = footageById("m-hand");
  const strip = (e) => ({ ...e, recipe: (...a) => { const { tubeScale: _s, tubeDepth: _d, ...r } = e.recipe(...a); return r; } });
  const FR = [0, 1, 20, 45, 100];
  for (const id of TUBES) {
    const e = engineEffect(id);
    const sp = e.params.find((q) => q.key === "scale"), dp = e.params.find((q) => q.key === "depth");
    check(`${id} has Scale (from 1, default 1) and Depth (0 to above 1, default 1), after Closer`, sp && dp && sp.min === 1 && sp.value === 1 && sp.max > 1 && dp.min === 0 && dp.value === 1 && dp.max > 1 && e.params.findIndex((q) => q.key === "closer") < e.params.indexOf(sp) && e.params.indexOf(sp) < e.params.indexOf(dp));
    if (!sp || !dp) continue;
    // at the defaults: nothing set, and the same numbers as the filter that sets nothing of them, alone and in stacks; a link from before (no scale, no depth) the same
    for (const closer of [0, 0.6, 1]) {
      const r = e.recipe({ ...defaults(e), closer }, lamp, 5, FILM_ASPECT, 0);
      check(`${id} at its defaults (Closer ${closer}) sets no Scale or Depth`, r.tubeScale === undefined && r.tubeDepth === undefined);
    }
    const others = ENGINE_EFFECTS.filter((x) => x.id !== id && (!ONLY || ONLY.has(x.id)));
    let same = 0, differ = [];
    for (const o of others)
      for (const f of [lamp, hand]) {
        if (!o.footageKinds.includes(f.kind)) continue;
        for (const order of [0, 1]) {
          const mine = { e, p: defaults(e) }, today = { e: strip(e), p: defaults(e) }, old = { e, p: Object.fromEntries(Object.entries(defaults(e)).filter(([k]) => k !== "scale" && k !== "depth")) };
          const other = { e: o, p: defaults(o) };
          const L = (x) => (order ? [other, x] : [x, other]);
          for (const t of [0, 45]) {
            const a = numbers(planAt(stackOf(L(mine), f), t, 1)), b = numbers(planAt(stackOf(L(today), f), t, 1)), c = numbers(planAt(stackOf(L(old), f), t, 1));
            const d = diff(a, b, "plan") ?? diff(a, c, "plan");
            if (d) differ.push(`${L(mine).map((x) => x.e.id).join(" > ")} on ${f.id} at ${t}: ${d}`);
            else same++;
          }
        }
      }
    check(`${id} at its defaults in ${same + differ.length} stacks of two (both orders, on lamp and m-hand, frames 0 and 45): the numbers of a filter that sets no Scale or Depth, and of a link with neither${differ.length ? `: ${differ.slice(0, 2).join("; ")}` : ""}`, !differ.length);
    // across the ranges, with Closer at 0, 0.6 and 1
    const scales = [...new Set([1, 1.5, 2, 3, sp.max])].filter((x) => x <= sp.max);
    const depths = [0, 0.25, 0.5, 1, 1.5, 2, dp.max];
    for (const closer of [0, 0.6, 1])
      for (const f of [lamp, hand]) {
        const base = tubeU([E(id, { closer })], f);
        const baseSig = sigU([E(id, { closer })], f);
        for (const sc of scales)
          for (const dd of depths) {
            const where = `${id} Scale ${sc}, Depth ${dd}, Closer ${closer} on ${f.id}`;
            const ls = [E(id, { closer, scale: sc, depth: dd })];
            const fault = stackFaults(ls, f, FR);
            check(`${where}: complete, finite${fault ? `: ${fault}` : ""}`, !fault);
            if (fault) continue;
            const u = tubeU(ls, f), sg = sigU(ls, f);
            const mono = u.uMono > 0.5;
            check(`${where}: ${mono ? "the lines" : "the triads and the lines"} ${sc} times fewer (${u.uTriads} triads, ${u.uLines} lines; the signal's lines ${sg.uLines})`, near(u.uLines * sc, base.uLines) && near(sg.uLines, u.uLines) && (mono ? near(u.uTriads, base.uTriads) : near(u.uTriads * sc, base.uTriads)));
            check(`${where}: the spot, the cells and the depths sane`, u.uBeam[0] > 0 && u.uBeam[1] >= u.uBeam[0] && u.uFill[0] > 0 && u.uFill[1] > 0 && u.uFill[0] <= 1 && u.uMask >= 0 && u.uMask <= 1 && u.uScan >= 0 && u.uScan <= 1 && u.uScanNear >= 0 && u.uScanNear <= 1 && u.uGain > 0 && u.uHalo >= 0 && u.uSkirt[0] >= 0);
            if (dd === 0) check(`${where}: Depth 0 leaves an even picture (mask ${u.uMask}, lines ${u.uScan}, near ${u.uScanNear})`, u.uMask === 0 && u.uScan === 0 && u.uScanNear === 0);
            if (dd === 1) {
              // Scale alone: the rest of the tube as it was (the gain apart: the stop-down follows the cells in view)
              const keys = ["uBeam", "uFill", "uSkirt", "uRow", "uCore", "uMask", "uScan", "uScanNear", "uHalo", "uGlare", "uMaskType", "uMono", "uPhos", "uBulge"];
              const d = keys.map((k) => diff(u[k], base[k], k)).find(Boolean);
              check(`${where}: Scale leaves the rest of the tube as it was${d ? ` (${d})` : ""}`, !d);
            }
          }
        // along Depth at each Scale: the gain times the tube's light level (the stop-down, which follows the cells, is the same at every depth)
        for (const sc of scales) {
          const ref = tubeU([E(id, { closer, scale: sc, depth: 1 })], f);
          const level = ref.uGain * lightU(ref);
          const off = depths.map((dd) => [dd, tubeU([E(id, { closer, scale: sc, depth: dd })], f)]).find(([, u]) => !near(u.uGain * lightU(u), level));
          check(`${id} Scale ${sc}, Closer ${closer} on ${f.id}: the brightness level along Depth${off ? ` (at ${off[0]}: ${off[1].uGain * lightU(off[1])} against ${level})` : ""}`, !off);
        }
        check(`${id} Closer ${closer} on ${f.id}: the signal's lines are the tube's`, near(baseSig.uLines, base.uLines));
      }
    // in stacks: a tape fault before, a lens filter after
    for (const f of [lamp, hand])
      for (const lens of ["C11", "C05"]) {
        const sc = Math.min(3, sp.max), dd = 2;
        const ls = [E("A13"), E(id, { scale: sc, depth: dd }), E(lens)];
        const fault = stackFaults(ls, f, FR);
        check(`A13 > ${id} (Scale ${sc}, Depth ${dd}) > ${lens} on ${f.id}: complete, finite${fault ? `: ${fault}` : ""}`, !fault);
        if (fault) continue;
        const u = tubeU(ls, f), alone = tubeU([E(id, { scale: sc, depth: dd })], f), plain = tubeU([E(id)], f);
        const mono = u.uMono > 0.5;
        check(`A13 > ${id} > ${lens} on ${f.id}: the tube coarser as alone (${u.uTriads} triads, ${u.uLines} lines)`, near(u.uLines * sc, plain.uLines) && (mono || near(u.uTriads * sc, plain.uTriads)) && near(u.uBeam[0], alone.uBeam[0]) && near(u.uScan, alone.uScan));
      }
    // a later tube filter replaces an earlier one's settings with the rest of its kind; an instrument keeps its own tube
    const other = id === "E01" ? "E02" : "E01";
    const later = tubeU([E(id, { scale: 2, depth: 2 }), E(other)], lamp), otherAlone = tubeU([E(other)], lamp);
    check(`${id} (Scale 2, Depth 2) > ${other}: ${other}'s tube as it is (${later.uTriads} triads, ${later.uLines} lines)`, !diff(later, otherAlone, "tube"));
    const over = tubeU([E(other), E(id, { scale: 2, depth: 2 })], lamp), mineAlone = tubeU([E(id, { scale: 2, depth: 2 })], lamp);
    check(`${other} > ${id} (Scale 2, Depth 2): ${id}'s, Scale and Depth included`, !diff(over, mineAlone, "tube"));
    const inst = tubeU([E(id, { scale: 3, depth: 2 }), E("B13")], hand), instAlone = tubeU([E("B13")], hand);
    check(`${id} (Scale 3, Depth 2) > B13 on m-hand: the instrument's own tube`, !diff(inst, instAlone, "tube"));
    // a visitor's 9:16 video: the picture's shape, well formed, the file's frames the page's
    {
      const f = standIn("9:16", 1080, 1920, 30);
      const ls = [E(id, { scale: sp.max, depth: dp.max, closer: 0.6 })];
      const fault = stackFaults(ls, f, FR);
      const a = aspectOf(asLayers(ls), f);
      const [W, H] = sizeFor(a, 1280);
      const b = stackOf(ls, f), file = filePlanner(asLayers(ls), f, W, H);
      let d = null;
      for (let t = 0; t <= 45 && !d; t++) d = diff(numbers(pagePlan(b, t, W, H)), numbers(file.plan(t)), `frame ${t}`);
      check(`${id} (Scale ${sp.max}, Depth ${dp.max}) on a 9:16 video at ${W} x ${H}: complete, the video's shape, the file's frames the page's${fault ? `: ${fault}` : ""}${d ? `: ${d}` : ""}`, !fault && Math.abs(a - 9 / 16) < 1e-12 && !d);
    }
  }
  uploadRows.push([`tube Scale and Depth: ${n} checks on ${TUBES.join(", ")} (the defaults the numbers of before alone and in stacks of two, the ranges with Closer at 0, 0.6 and 1, the brightness along Depth, a tape fault before and a lens after, a later tube, an instrument, a 9:16 video and its file)`, bad]);
}
const uploadTime = ((Date.now() - t3) / 1000).toFixed(1);

// ----------------------------------------------------------- a file's frames on the WebGL stand-in
/**
 * The page's one stage and a file's frames (app/src/engine/stage.ts, offline.ts), run in node on
 * the WebGL stand-in of ./gl-stand-in.mjs, which draws nothing (every call is accepted and checked:
 * numbers, uniforms, sizes, and nothing deleted used again), in a stand-in document whose videos and
 * images load at once and whose canvases have a size and no picture. Nothing is drawn or read back.
 *
 *   - the stage made at the page's size, then a file at its own size and shape: the stage held
 *     meanwhile, every frame drawn on the one canvas at exactly the file's size, the frames asked
 *     out of order refused, then given back at the page's size and no longer held;
 *   - every engine object of the last size deleted when the engine is made again, and none of them
 *     used after (the stand-in says so of any call that is handed one);
 *   - a visitor's video of each shape under a fault, B12 (the clip whole and the original shot), B14,
 *     a place (E07, a 16:9 file of a tall video), a transition (D01, its other footage a reel shot
 *     sought frame by frame), a clip (its own frames, loaded before the first), a reel shot;
 *   - dispose while a frame waits on a seek: the frame is refused, nothing more is drawn;
 *   - a file asked of no layers, of an odd size: refused with a sentence.
 */
const fileRows = [];
const t4 = Date.now();
{
  const bad = [];
  let n = 0;
  const check = (what, ok) => {
    n++;
    if (!ok) bad.push(what);
  };
  const { makeGL } = await import("./gl-stand-in.mjs");
  // a document whose pictures load at once
  const later = (f) => setTimeout(f, 0);
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.style = {};
      this.attrs = new Map();
      this.listeners = new Map();
      this.children = [];
      this.parent = null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.get(k) ?? null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k === "src") this._src = "";
    }
    appendChild(c) {
      c.parent = this;
      this.children.push(c);
      return c;
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
    addEventListener(name, f) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name).add(f);
    }
    removeEventListener(name, f) {
      this.listeners.get(name)?.delete(f);
    }
    fire(name) {
      for (const f of [...(this.listeners.get(name) ?? [])]) f({ type: name, target: this });
    }
  }
  const glOf = new WeakMap();
  const glProblems = [];
  const glMade = [];
  const flat2d = { fillStyle: "", fillRect() {}, drawImage() {}, clearRect() {} };
  class Canvas extends El {
    width = 300;
    height = 150;
    getContext(type) {
      if (type === "2d") return flat2d;
      if (type !== "webgl2") return null;
      if (!glOf.has(this)) {
        const made = makeGL({ canvas: this, isElement: (x, name) => x instanceof { HTMLCanvasElement: Canvas, HTMLVideoElement: Video, HTMLImageElement: Img }[name], onProblem: (text) => glProblems.push(text) });
        glOf.set(this, made);
        glMade.push(made);
      }
      return glOf.get(this).gl;
    }
  }
  class Video extends El {
    readyState = 0;
    videoWidth = 0;
    videoHeight = 0;
    _t = 0;
    _src = "";
    /** Seeks answered: none while `stall` (a seek still under way when the file is stopped). */
    stall = false;
    get src() {
      return this._src;
    }
    set src(v) {
      this._src = v;
      later(() => {
        if (!this._src) return;
        this.readyState = 4;
        this.videoWidth = 640;
        this.videoHeight = 360;
        this.fire("loadedmetadata");
        this.fire("loadeddata");
      });
    }
    get currentTime() {
      return this._t;
    }
    set currentTime(v) {
      this._t = v;
      if (!this.stall) later(() => this.fire("seeked"));
    }
    play() {
      return Promise.resolve();
    }
    pause() {}
    load() {}
  }
  class Img extends El {
    constructor() {
      super("img");
    }
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    onload = null;
    onerror = null;
    _src = "";
    get src() {
      return this._src;
    }
    set src(v) {
      this._src = v;
      later(() => {
        if (!this._src) return;
        this.complete = true;
        this.naturalWidth = 752;
        this.naturalHeight = 560;
        this.onload?.();
      });
    }
  }
  const body = new El("body");
  globalThis.document = { createElement: (tag) => (tag === "canvas" ? new Canvas(tag) : tag === "video" ? new Video(tag) : new El(tag)), baseURI: "http://stand-in/", body, hidden: false };
  // (a window of timers; the films' modules bundled here look for a window's events, and are given none)
  globalThis.window ??= { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, location: { href: "http://stand-in/", search: "", hash: "" } };
  globalThis.Image = Img;
  const fileEntry = `
export { offline } from "./src/engine/offline";
export { getStage, currentStage, stageHeld } from "./src/engine/stage";
export { aspectOf } from "./src/engine/drive";
export { sizeFor } from "./src/engine/shape";
export { engineEffect } from "./src/engine/effects";
export { footageById } from "./src/footage";
`;
  const fb = await esbuild.build({
    stdin: { contents: fileEntry, resolveDir: DEMO, loader: "ts", sourcefile: "dry-run-file-entry.ts" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    write: false,
    logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".png": "empty", ".jpg": "empty", ".css": "empty", ".mp4": "empty" },
  });
  const fm = { exports: {} };
  new Function("module", "exports", "require", fb.outputFiles[0].text)(fm, fm.exports, createRequire(import.meta.url));
  const F = fm.exports;
  const sentence = (m) => typeof m === "string" && /^[A-Z]/.test(m) && /[.!]$/.test(m) && !/undefined|NaN|\[object/.test(m);
  const E = (id, q = {}) => ({ effect: F.engineEffect(id), params: { ...defaults(F.engineEffect(id)), ...q } });
  const pic = (w, h) => Object.assign(new Canvas("canvas"), { width: w, height: h });
  const PAGE = [1280, 720];
  const page = F.getStage(...PAGE);
  const pageMade = page.made;
  check("the stage is made at the page's size", page.W === PAGE[0] && page.H === PAGE[1] && page.canvas.width === PAGE[0] && page.canvas.height === PAGE[1]);
  const deleted = () => glMade.reduce((k, m) => k + [...m.calls].filter(([name]) => name.startsWith("delete") && name !== "deleteSync").reduce((a, [, c]) => a + c, 0), 0);
  const cases = [
    ["A01 on a 9:16 video at 24", [E("A01")], standIn("9:16", 1080, 1920, 24), 40],
    ["B12 (the clip whole) on a 9:16 video at 30", [E("B12")], standIn("9:16", 1080, 1920, 30), 30],
    ["B12 (the original shot) on a 16:9 video at 60", [E("B12", { plays: "shot" })], standIn("16:9", 1920, 1080, 60), 30],
    ["B14 on a 1:1 video at 25", [E("B14")], standIn("1:1", 1080, 1080, 25), 30],
    ["B14 (the original shot) on a 4:3 video at 30", [E("B14", { plays: "shot" })], standIn("4:3", 1440, 1080, 30), 30],
    ["E07 and A13 on a 9:16 video", [E("E07"), E("A13")], standIn("9:16", 1080, 1920, 30), 20],
    ["D01 on a 9:16 video (a reel shot sought)", [E("D01")], standIn("9:16", 1080, 1920, 30), 60],
    ["A06 (fill) and C11 on a 1:1 video", [E("A06", { view: "fill" }), E("C11")], standIn("1:1", 1080, 1080, 30), 20],
    ["B12 on its clip", [E("B12")], footageById("m-hand"), 20],
    ["A12 on a reel shot", [E("A12")], footageById("look"), 20],
    ["A12 on a clip (the frames handed in)", [E("A12")], footageById("m-figure"), 20],
  ];
  for (const [what, layers, f, frames] of cases) {
    const p0 = glProblems.length;
    try {
      const a = F.aspectOf(layers, f);
      const [w, h] = F.sizeFor(a, 640);
      const d0 = deleted();
      const file = await F.offline({ layers, footage: f, width: w, height: h, frames, under: false, footageAt: async () => pic(64, 36) });
      const s = F.currentStage();
      check(`${what}: the stage made again at the file's ${w} x ${h} and held, the last engine's objects deleted`, s && s.W === w && s.H === h && s.canvas === page.canvas && F.stageHeld() && deleted() > d0);
      const size = f.kind === "upload" ? [Math.round(f.upload.width / 3), Math.round(f.upload.height / 3)] : [64, 36];
      let prev = null;
      let fault = null;
      for (let i = 0; i < frames && !fault; i++) {
        const cur = pic(...size);
        const out = await file.frame(i, cur, prev);
        prev = cur;
        if (out !== page.canvas || out.width !== w || out.height !== h) fault = `frame ${i} came back as a canvas of ${out?.width} x ${out?.height}${out === page.canvas ? "" : ", not the stage's"}`;
        else if (glProblems.length > p0) fault = `frame ${i}: ${glProblems.slice(p0, p0 + 3).join("; ")}`;
      }
      check(`${what}: frames 0 to ${frames - 1} drawn on the stage's canvas at the file's size, the stand-in content${fault ? `: ${fault}` : ""}`, !fault);
      let refused = "";
      try {
        await file.frame(frames + 3, pic(...size), null);
      } catch (e) {
        refused = e.message;
      }
      check(`${what}: a frame out of order refused with a sentence ("${refused}")`, sentence(refused));
      file.dispose();
      file.dispose();
      const back = F.currentStage();
      check(`${what}: given back at the page's size and no longer held`, back && back.W === PAGE[0] && back.H === PAGE[1] && !F.stageHeld() && back.made > pageMade);
      check(`${what}: the stand-in said nothing${glProblems.length > p0 ? `: ${glProblems.slice(p0, p0 + 3).join("; ")}` : ""}`, glProblems.length === p0);
    } catch (e) {
      bad.push(`${what}: threw ${String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")}`);
    }
  }
  // dispose while a frame waits on a seek
  {
    const what = "D01 stopped while a frame waits on a seek";
    try {
      const f = standIn("16:9", 1920, 1080, 30);
      const file = await F.offline({ layers: [E("D01")], footage: f, width: 640, height: 360, frames: 90, under: false, footageAt: async () => pic(64, 36) });
      // the first frames, then one whose seek is not answered
      let i = 0;
      for (; i < 3; i++) await file.frame(i, pic(640, 360), null);
      const videos = body.children.filter((c) => c instanceof Video);
      videos.forEach((v) => (v.stall = true));
      let said = "";
      const pending = (async () => {
        // on to a frame where the other footage moves on, and seeks, unanswered
        for (; i < 90; i++) await file.frame(i, pic(640, 360), null);
      })().catch((e) => (said = e.message));
      await new Promise((r) => setTimeout(r, 20));
      const before = glMade.reduce((k, m) => k + (m.calls.get("drawArrays") ?? 0), 0);
      const waiting = i;
      file.dispose();
      videos.forEach((v) => v.fire("seeked"));
      await pending;
      const after = glMade.reduce((k, m) => k + (m.calls.get("drawArrays") ?? 0), 0);
      check(`${what}: frame ${waiting} refused with a sentence ("${said}"), nothing drawn after (${after - before} draws), the stage the page's again (${F.currentStage()?.W} x ${F.currentStage()?.H}${F.stageHeld() ? ", still held" : ""})`, sentence(said) && waiting < 89 && after === before && !F.stageHeld() && F.currentStage()?.W === PAGE[0]);
    } catch (e) {
      bad.push(`${what}: threw ${String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")}`);
    }
  }
  for (const [what, args] of [
    ["no layers", { layers: [], width: 640, height: 360 }],
    ["an odd size", { layers: [E("A01")], width: 641, height: 360 }],
    ["a size over 4096", { layers: [E("A01")], width: 8192, height: 4608 }],
  ]) {
    let said = "";
    try {
      await F.offline({ footage: standIn("16:9", 1920, 1080, 30), frames: 10, under: false, footageAt: async () => pic(64, 36), ...args });
    } catch (e) {
      said = e.message;
    }
    check(`a file of ${what} refused with a sentence ("${said}"), the stage left as it was`, sentence(said) && !F.stageHeld() && F.currentStage()?.W === PAGE[0]);
  }
  check(`one WebGL context in all (${glMade.length})`, glMade.length === 1);
  fileRows.push([`a file's frames on the WebGL stand-in: ${n} checks (the stage made again at each file's size and given back, ${cases.length} stacks, a stop during a seek, refusals)`, bad]);
}
const fileTime = ((Date.now() - t4) / 1000).toFixed(1);

// ---------------------------------------------------------------------------------- the table
console.log(`dry run: ${rows.length} engine entries, ${frames} frames planned in ${((Date.now() - t0) / 1000).toFixed(1)} s (frames 0 to ${FRAMES}, scales ${SCALES.map((s) => s.toFixed(3)).join(" and ")})`);
console.log(`catalogue: ${ids.length} engine + ${REEL_EFFECTS ? REEL_EFFECTS.length : "?"} reel = ${every.length}${catalogue.length ? "" : ", ok"}`);
for (const c of catalogue) console.log(`  FAIL ${c}`);
for (const [id, r] of rows) console.log(`${id}  ${r}`);
for (const r of filmRows) console.log(`  as the film: ${r}`);
const reelBad = reelRows.filter(([, f]) => f.length);
if (REEL_EFFECTS) console.log(`reel side (descriptions only): ${reelRows.length - reelBad.length} of ${reelRows.length} ok`);
for (const [id, f] of reelBad) console.log(`${id}  ${f.join("; ")}`);
console.log(
  `one-layer regression: ${regression.settings} settings, ${regression.plans} plans compared number for number with the effects before stacks, ${regression.differed} differed (${((Date.now() - t1) / 1000 - Number(stackTime)).toFixed(1)} s)${ONLY ? "; with --only, not every entry of before is reached" : unreached.length ? `; FAIL never compared: ${unreached.join(", ")}` : `; every entry of before reached (${legacyAll.length}, the old E01 once a kind)`}`,
);
for (const d of regression.first) console.log(`  FAIL ${d}`);
for (const [what, bad] of stackRows) {
  console.log(`${what}: ${bad.length ? `${bad.length} FAILED` : "ok"}`);
  for (const b of bad.slice(0, 10)) console.log(`  FAIL ${b}`);
  if (bad.length > 10) console.log(`  and ${bad.length - 10} more`);
}
console.log(`stacks: ${stackTime} s`);
for (const [what, bad] of uploadRows) {
  console.log(`${what}: ${bad.length ? `${bad.length} FAILED` : "ok"}`);
  for (const b of bad.slice(0, 10)) console.log(`  FAIL ${b}`);
  if (bad.length > 10) console.log(`  and ${bad.length - 10} more`);
}
console.log(`uploads: ${uploadPlans} plans, ${uploadTime} s`);
for (const [what, bad] of fileRows) {
  console.log(`${what}: ${bad.length ? `${bad.length} FAILED` : "ok"} (${fileTime} s)`);
  for (const b of bad.slice(0, 10)) console.log(`  FAIL ${b}`);
  if (bad.length > 10) console.log(`  and ${bad.length - 10} more`);
}
const failed = catalogue.length + rows.filter(([, r]) => !r.startsWith("ok")).length + reelBad.length + (regression.differed ? 1 : 0) + (unreached.length ? 1 : 0) + stackRows.filter(([, b]) => b.length).length + uploadRows.filter(([, b]) => b.length).length + fileRows.filter(([, b]) => b.length).length;
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);

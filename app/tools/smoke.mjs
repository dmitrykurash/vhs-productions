// The editor's page, mounted and driven in a DOM emulation (happy-dom), with no browser.
//
//   node app/tools/smoke.mjs [--no-build] [--only <parts>] [--ids A13,B01] [--share k/n] [--random <n>] [--verbose]
//
//   parts: catalogue css page list filter effects controls stacks clicks rules addresses random keys
//          focus quality status footage side words upload export phone reel drawn live (all of them
//          by default, in that order)
//   --share k/n: in the parts that go through every filter (effects, reel, drawn), only every n-th
//          filter of the catalogue from the k-th: n runs with k = 1 to n cover them all, each in a
//          process that holds less (the whole of "effects" in one process comes near 3 GB)
//
// The site is built afresh (app/build.mjs, unless --no-build) and its page, app/dist/index.html,
// is opened as a browser would open it: the page's own module script, the bundle in app/dist/assets/,
// is fetched and run, and the footage and pictures it asks for are served from app/dist/ (a
// "virtual server" of happy-dom: nothing is listened on). Then the page is driven as the owner
// drives it, by its list of filters, its layers (the stack of applied filters), its controls, keys,
// drags and addresses, a video of the visitor's and the export, and checked against the catalogue and
// the rules of a stack as app/src/types.ts and app/src/stack.ts state them (restated here, not
// imported from the page). The window is 1440 x 900 (a laptop), but in the part "phone" (390 x 844,
// a finger).
//
// Nothing is drawn: an emulation has no layout, no canvas and no WebGL. What it lacks is stubbed:
//   - frames (requestAnimationFrame at 60 a second); a size for every element (960 x 540, so the
//     Player lays its composition out), except the picture and the layers panel, which have boxes
//     of their own (so that a drag can leave them), and the layers' rows, which lie one under another
//     (35 px apart) so that a drop can be aimed between two of them; the clipboard; localStorage;
//   - drags: a DataTransfer of this file's making, in the browser's modes (written in dragstart, only
//     its types readable while over a target, read in drop);
//   - media elements: a <video> "loads" when given a src that is a file in app/dist/ or an object
//     URL (blob:) of the page's (and fails with a media error when it is not), then has a frame
//     (readyState 4, 1920 x 1080, 10.04 s), plays on a clock, and seeks in 4 ms; nothing is decoded;
//     a part can have a file come in by shares first (media.trickle: its length known, then what is
//     buffered growing, a progress event for each), and a clip's frames each take a while to come
//     (media.frameDelay);
//   - the export module: the page's lazy chunk for it is answered with a stand-in of this file's
//     making (its three functions call window.__exportStub, which each part sets), so that the
//     visitor's video and the export can be driven without WebCodecs; the real chunk is checked as a
//     file (it is there, it is loaded only by import(), it has the three functions);
//   - canvas: a 2D context that draws nothing but counts drawImage calls (from which canvas, and
//     whether a WebGL canvas was copied in the task that drew it); no WebGL in most parts, so the
//     engine view says it could not be started, which is expected there and must be shown. In the
//     parts "drawn" and "live" WebGL 2 is a recording stand-in that draws nothing
//     (app/tools/gl-stand-in.mjs), so that the engine view's own loop, its sources and the assembly
//     of every frame run as on the page, and the reel side copies the engine's live picture; the
//     stand-in checks every call;
//   - statuses from the views are also fed to the shell from outside, through the hook React offers
//     developer tools, to see how it merges them.
// Every class the page's markup takes (seen by a MutationObserver through all the parts) is looked
// up in the built stylesheet, which is read for lines, weights and slants it must not have.
//
// It fails (exit 1, a table of what failed) on any uncaught exception, unhandled rejection,
// console.error or React error in the page, and on any check below not holding.
import { execFileSync } from "node:child_process";
import * as esbuild from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { Browser } from "happy-dom";
import { notReady, staleMedia } from "../media.mjs";
import { makeGL } from "./gl-stand-in.mjs";

const DEMO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(DEMO, "dist");
const HOST = "https://editor.test/";
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? null : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true;
};
const ONLY = typeof opt("only") === "string" ? new Set(opt("only").split(",")) : null;
/** Only these effects in the parts that go through every effect (for working on the check). */
const IDS_ONLY = typeof opt("ids") === "string" ? new Set(opt("ids").split(",")) : null;
const VERBOSE = Boolean(opt("verbose"));
/**
 * On a machine busy with other work the page answers late: every wait for it (not the times that are
 * measured, like a video running on) is longer by this much. SMOKE_SLOW=<n> sets it; otherwise it is
 * the load per core when that is over 1, at most 6.
 */
const SLOW = Math.max(1, Number(process.env.SMOKE_SLOW) || Math.min(6, os.loadavg()[0] / os.cpus().length));
const partTimes = [];
let partName = null, partStart = 0;
const part = (name) => {
  const now = Date.now();
  if (partName) partTimes.push([partName, now - partStart]);
  partName = null;
  if (name === "(end)" || (ONLY && !ONLY.has(name))) return false;
  partName = name;
  partStart = now;
  return true;
};
const t0 = Date.now();

// ------------------------------------------------------------------------------- the build
{
  const stale = staleMedia();
  if (stale.length) {
    console.log(`FAIL ${notReady(stale)}`);
    process.exit(1);
  }
}
if (!opt("no-build")) execFileSync(process.execPath, [path.join(DEMO, "build.mjs")], { stdio: "inherit" });
const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const script = /<script type="module" src="([^"]+)"><\/script>/.exec(html)?.[1];
if (!script || !fs.existsSync(path.join(DIST, script))) {
  console.log(`FAIL the page names no script, or one that is not there (${script})`);
  process.exit(1);
}
// the chunks the page's script loads itself: with import() (when needed), and with import ... from (at once)
const mainJs = fs.readFileSync(path.join(DIST, script), "utf8");
const assetOf = (name) => path.posix.join(path.posix.dirname(script), name);
const lazyChunks = [...new Set([...mainJs.matchAll(/\bimport\(\s*"\.\/([^"]+\.js)"\s*\)/g)].map((m) => assetOf(m[1])))];
const staticChunks = [...new Set([...mainJs.matchAll(/\bfrom\s*"\.\/([^"]+\.js)"/g)].map((m) => assetOf(m[1])))];
/** The export module's chunk: the lazy one that exports the three functions (types.ts, ExportModule). */
const EXPORT_CHUNK = lazyChunks.find((c) => {
  const f = path.join(DIST, c);
  if (!fs.existsSync(f)) return false;
  const list = /export\s*\{([^}]*)\}\s*;?\s*$/.exec(fs.readFileSync(f, "utf8").trim())?.[1] ?? "";
  return ["canExport", "probe", "exportVideo"].every((n) => new RegExp(`\\b${n}\\b`).test(list));
});
/**
 * The stand-in served for it: the three functions ask window.__exportStub, which a part sets (and
 * prepare() sets to one that reads a video and makes no file). The real module needs WebCodecs.
 */
const EXPORT_STUB = `const x = () => window.__exportStub;
export const canExport = () => x().can();
export const probe = (file) => x().probe(file);
export const exportVideo = (job, sides) => x().run(job, sides);
`;
/** What the stand-in's probe says of a video, unless a part says otherwise. */
const PROBED = { width: 1080, height: 1920, duration: 24, fps: 30, audio: true };

// ----------------------------------------------------------- what the page should show (from the source)
const entry = `
export { ENGINE_EFFECTS, stackOf, engineEffect } from "./src/engine/effects";
export { idleOf } from "./src/engine/idle";
export { EFFECTS as REEL_EFFECTS } from "./src/reel/meta";
export { FOOTAGE, footageById } from "./src/footage";
export { GROUPS } from "./src/types";
export { FACES as CASSETTE_FACES, TONES as CASSETTE_TONES, smallest as cassetteSmallest } from "./src/shell/cassette-shapes";
export { HOME } from "./src/stack";
`;
const bundled = await esbuild.build({
  stdin: { contents: entry, resolveDir: DEMO, loader: "ts", sourcefile: "smoke-entry.ts" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  write: false,
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".png": "empty", ".jpg": "empty", ".css": "empty", ".mp4": "empty" },
});
const mod = { exports: {} };
new Function("module", "exports", "require", bundled.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const { ENGINE_EFFECTS, REEL_EFFECTS, FOOTAGE, footageById, GROUPS, stackOf, engineEffect, idleOf, CASSETTE_FACES, CASSETTE_TONES, cassetteSmallest, HOME } = mod.exports;
const ORDER = GROUPS.map((g) => g[0]);
const num = (id) => Number(id.slice(1));
const EFFECTS = [...ENGINE_EFFECTS, ...REEL_EFFECTS].sort((a, b) => ORDER.indexOf(a.id[0]) - ORDER.indexOf(b.id[0]) || num(a.id) - num(b.id));
const BY_ID = new Map(EFFECTS.map((e) => [e.id, e]));
// (the ids and their number are the catalogue's: none is typed here, filters come and go)
const IDS = EFFECTS.map((e) => e.id);
const N = IDS.length;
/** A filter that draws its own picture (no footage), and so can only come first. */
const OWN = EFFECTS.find((e) => !e.footageKinds.length)?.id;
const defaults = (e) => Object.fromEntries(e.params.map((p) => [p.key, p.value]));
const SHARE = (() => {
  const s = opt("share");
  if (s == null) return null;
  const m = typeof s === "string" ? /^(\d+)\/(\d+)$/.exec(s) : null;
  const [k, n] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (!(n >= 1 && k >= 1 && k <= n)) throw new Error(`--share takes k/n with 1 <= k <= n, not "${s}"`);
  return { k, n };
})();
const pick = (e) => (!IDS_ONLY || IDS_ONLY.has(e.id)) && (!SHARE || IDS.indexOf(e.id) % SHARE.n === SHARE.k - 1);

// The stacks of the engine check, app/tools/engine-smoke.ts (read from its source: it runs on import)
const STACKS = (() => {
  const src = fs.readFileSync(path.join(DEMO, "tools/engine-smoke.ts"), "utf8");
  const m = /const STACKS[^=]*=\s*(\[[\s\S]*?\n\]);/.exec(src);
  try {
    return m ? new Function(`return ${m[1]}`)() : null;
  } catch {
    return null;
  }
})();

// ------------------------------------------------- the rules of the values and of a stack, restated
// (types.ts and stack.ts say them in words; written again here so that the page is checked against
// them, not against itself)
const decimalsOf = (x) => {
  if (!Number.isFinite(x)) return 0;
  for (let d = 0; d < 6; d++) {
    const k = Math.abs(x) * 10 ** d;
    if (Math.abs(k - Math.round(k)) < 1e-6 * Math.max(1, k)) return d;
  }
  return 6;
};
const stepOf = (p) => (typeof p.step === "number" && p.step > 0 ? p.step : Math.max(1e-6, (p.max - p.min) / 100));
const dec = (p) => Math.max(decimalsOf(stepOf(p)), decimalsOf(p.min), decimalsOf(p.max));
/** Inside the range, on its steps from the minimum (half way: up), or at the maximum. */
const snap = (p, v) => {
  const c = Math.min(p.max, Math.max(p.min, v));
  if (c >= p.max) return Number(p.max.toFixed(dec(p)));
  const on = p.min + Math.round((c - p.min) / stepOf(p) + 1e-9) * stepOf(p);
  return Number(Math.min(p.max, on).toFixed(dec(p)));
};
const addrValue = (p, v) => (p.type === "range" ? String(Number(snap(p, Number(v)).toFixed(dec(p)))) : p.type === "toggle" ? (v ? "1" : "0") : String(v));
const showValue = (p, v) => (p.type === "range" ? Number(v).toFixed(dec(p)) : p.type === "toggle" ? (v ? "on" : "off") : (p.options.find((o) => o.value === v)?.label ?? String(v)));
const differs = (p, v) => (p.type === "range" ? Math.abs(Number(v) - p.value) >= stepOf(p) / 2 : v !== p.value);
const differsFrom = (p, v, w) => (p.type === "range" ? Math.abs(Number(v) - Number(w)) >= stepOf(p) / 2 : v !== w);
/** A setting of the first screen (stack.ts, HOME): its own where it gives one (the portable set's Closer, 0), else the default. */
const homeValue = (id, p) => HOME.params?.[id]?.[p.key] ?? p.value;
/**
 * The first screen (stack.ts, HOME): what the bare address opens and is the address of. `params` as
 * addressOf takes them: a setting not given is at its default.
 */
const isHomeScreen = (ids, params, selected, footage) =>
  ids.join("+") === HOME.ids.join("+") && selected === HOME.selected && footage === HOME.footage && ids.every((id) => BY_ID.get(id).params.every((p) => !differsFrom(p, params[id]?.[p.key] ?? p.value, homeValue(id, p))));
/** Whether layers given to a view hold the first screen's settings. */
const atHome = (layers) => (layers ?? []).every((l) => l.effect.params.every((p) => !differsFrom(p, l.params[p.key], homeValue(l.effect.id, p))));
const isFirst = (e) => e.renderer === "reel" && e.first === true;
/** The site's own footage (the visitor's video is checked in the part "upload"). */
const KINDS = ["reel", "clip"];
/** The effects that read the footage: the shader effects if any, else the film filters. */
const readersOf = (ids) => {
  const es = ids.map((id) => BY_ID.get(id));
  const sh = es.filter((e) => e.renderer === "engine");
  return sh.length ? sh : es;
};
/** The kinds of footage a stack offers; null: no choice. */
const kindsOf = (ids) => {
  const rs = readersOf(ids);
  if (!rs.length) return KINDS.filter((k) => FOOTAGE.some((f) => f.kind === k));
  if (!rs[0].footageKinds.length) return null;
  const ks = KINDS.filter((k) => rs.every((r) => r.footageKinds.includes(k)));
  return ks.length ? ks : null;
};
const defaultFootage = (ids) => {
  const ks = kindsOf(ids);
  for (const r of readersOf(ids)) {
    const f = footageById(r.footage);
    if (f && (!ks || ks.includes(f.kind))) return f.id;
  }
  return (ks ? FOOTAGE.find((f) => ks.includes(f.kind)) : undefined)?.id ?? FOOTAGE[0].id;
};
const choicesOf = (ids) => {
  const ks = kindsOf(ids);
  return ks ? FOOTAGE.filter((f) => ks.includes(f.kind)).map((f) => f.id) : [];
};
/**
 * The footage stays when the filters change (main.tsx, land; stack.ts, standInWhy): a stack is shown on
 * the footage the visitor has (`want`: the tile clicked, their video, or what the first screen showed)
 * where it can use it, else on its own default, and the line under the layers says why.
 */
const fitOf = (ids, want) => {
  if (want === "upload") {
    const rs = readersOf(ids);
    return !rs.length || rs.every((r) => r.footageKinds.length) ? "upload" : defaultFootage(ids);
  }
  const ks = kindsOf(ids);
  const f = want ? footageById(want) : null;
  return ks && f && ks.includes(f.kind) ? f.id : defaultFootage(ids);
};
const standInSays = (ids, want) => {
  if (!want || fitOf(ids, want) === want) return "";
  const yours = want === "upload" ? "your video" : "the footage you chose";
  const back = `${yours[0].toUpperCase()}${yours.slice(1)} comes back`;
  const rs = readersOf(ids);
  if (!rs[0].footageKinds.length) return `${rs[0].id} ${rs[0].name} draws its own picture. ${back} with the next filter that takes footage.`;
  const kind = want === "upload" ? null : footageById(want).kind;
  const r = rs.find((x) => (kind ? !x.footageKinds.includes(kind) : !x.footageKinds.length));
  return `${r.id} ${r.name} cannot be shown on ${yours}. ${back} when the filters can use it.`;
};
const keeps = (ids) => {
  if (new Set(ids).size !== ids.length || ids.some((id) => !BY_ID.has(id))) return false;
  const es = ids.map((id) => BY_ID.get(id));
  const firstReel = es.findIndex((e) => e.renderer === "reel");
  if (firstReel >= 0 && es.slice(firstReel).some((e) => e.renderer === "engine")) return false;
  return es.every((e, i) => !isFirst(e) || (i === 0 && !es.some((x) => x.renderer === "engine")));
};
const enc = encodeURIComponent;
/** The address of a screen, as the site writes it (stack.ts, writeAddress, in its own words). */
const addressOf = (ids, params = {}, selected = ids.at(-1) ?? null, footage = defaultFootage(ids)) => {
  // the first screen (stack.ts, HOME), untouched: the bare address
  if (isHomeScreen(ids, params, selected, footage)) return "";
  const parts = [];
  for (const id of ids) {
    const e = BY_ID.get(id);
    for (const p of e.params) {
      const v = params[id]?.[p.key];
      if (v === undefined || !differs(p, v)) continue;
      const key = ids.length === 1 && !["footage", "sel"].includes(p.key) && !p.key.includes(".") ? p.key : `${id}.${p.key}`;
      parts.push(`${enc(key)}=${enc(addrValue(p, v))}`);
    }
  }
  if (selected && selected !== ids.at(-1)) parts.push(`sel=${enc(selected)}`);
  if (kindsOf(ids) && footage !== defaultFootage(ids)) parts.push(`footage=${enc(footage)}`);
  return `#${ids.length ? ids.join("+") : "none"}${parts.length ? `?${parts.join("&")}` : ""}`;
};
const solo = (e, changed = {}, footage) => addressOf([e.id], { [e.id]: changed }, e.id, footage ?? defaultFootage([e.id]));
const matches = (e, q) => `${e.id} ${e.name} ${e.group} ${e.about}`.toLowerCase().includes(q.trim().toLowerCase());
const nameOf = (id) => `${id} ${BY_ID.get(id)?.name}`;
const subjectOf = (id) => (BY_ID.get(id).footageKinds.length ? "draws from the footage itself" : "draws its own picture");
/** Ids as words: "A13", "A13 and E01", "A13, A14 and E01". */
const listOf = (ids) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);
const engineIn = (ids, but) => ids.filter((x) => x !== but && BY_ID.get(x)?.renderer === "engine");
const reelIn = (ids, but) => ids.filter((x) => x !== but && BY_ID.get(x)?.renderer === "reel");
/**
 * The quiet line's words for each reason (stack.ts, explain): the visitor reads "filters", never the
 * two kinds the rules are made of; a reason that turns on them names the filters of the stack it
 * lands in (`ids`, the stack after the repair).
 */
const SAYS = {
  afterShaders: (id, ids) => {
    const b = engineIn(ids, id);
    return `${listOf(b)} ${b.length > 1 ? "have" : "has"} to come first: ${id} was placed after ${b.length > 1 ? "them" : "it"}.`;
  },
  beforeFilters: (id, ids) => `${id} has to come before ${listOf(reelIn(ids, id))}: it was placed there.`,
  afterFirst: (id, first) => `${nameOf(first)} ${subjectOf(first)}, so it comes first: ${id} was placed after it.`,
  toStart: (id) => `${nameOf(id)} ${subjectOf(id)}, so it can only come first: it was placed at the start.`,
  firstRefused: (id) => `${nameOf(id)} ${subjectOf(id)}, so it cannot follow other filters. Clear the layers first.`,
  shaderRefused: (id, first) => `${nameOf(first)} ${subjectOf(first)}, so nothing can come before it: ${id} cannot be added. Clear the layers first.`,
  unknown: (id) => `There is no filter ${id}: it was left out.`,
  applied: (id) => `${nameOf(id)} is applied already: dropping it selects it.`,
};
/** What the line says the first time a click adds rather than shows (main.tsx, CLICK_ADDS). */
const CLICK_ADDS = 2;
const TOLD_CLICK = `Added to the layers With ${CLICK_ADDS} or more applied, a click on a filter adds it, as + does. Clear the layers to look through them one at a time.`;
/** A seeded random number generator (mulberry32), so that a failure can be had again. */
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ------------------------------------------------------------------------------ the results
const fails = [];
const counts = new Map();
let area = "load";
let step = "opening the page";
const fail = (what) => {
  fails.push([area, `${what}${step ? `  [${step}]` : ""}`]);
  if (VERBOSE) console.log(`  FAIL ${area}: ${what} [${step}]`);
};
const ok = (cond, what) => {
  counts.set(area, (counts.get(area) ?? 0) + 1);
  if (!cond) fail(what);
  return Boolean(cond);
};
/** Runs a part; an exception in the check itself (a control not there, say) is reported as a failure of it. */
const guard = async (fn) => {
  try {
    await fn();
  } catch (err) {
    fails.push([area, `the check stopped here: ${String(err?.stack ?? err).split("\n").slice(0, 3).join(" | ")}  [${step}]`]);
  }
};
const say = (v) => (v instanceof Error || v?.stack ? String(v.stack ?? v).split("\n").slice(0, 4).join(" | ") : typeof v === "object" ? JSON.stringify(v)?.slice(0, 400) : String(v));
const pageErrors = [];
const pageError = (kind, v) => {
  const text = `${kind}: ${say(v)}`.slice(0, 900);
  if (pageErrors.some((e) => e.text === text && e.step === step)) return;
  pageErrors.push({ text, step, area });
  fails.push([area, `${text}  [${step}]`]);
  if (VERBOSE) console.log(`  PAGE ${area}: ${text} [${step}]`);
};

// ------------------------------------------------------------------------- what is stubbed
const store = new Map();
const storage = {
  getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
  setItem: (k, v) => void store.set(String(k), String(v)),
  removeItem: (k) => void store.delete(String(k)),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
const missingMedia = [];
/** How the stubbed media behave, set by the parts that need it: load delay (ms), play() refused, loads that fail. */
const media = { delay: 10, refuse: false, fail: null, trickle: null, frameDelay: 0, frameN: 0 };
/** WebGL 2 in the page: none ("none"), or the recording stand-in ("stand-in"), with no float buffers or a slow card if asked. */
let webgl = "none";
const glAsk = { noFloat: false, slow: 0 };
const glProblems = [];
const glMade = [];
/** canvas -> its stand-in: a canvas has one context, as in a browser (the engine view asks for it a second time, for its fence and its float check). */
const glOf = new WeakMap();
const glCanvases = new WeakSet();
/** True from a WebGL draw call to the end of its task: a 2D copy of a WebGL canvas then gets the frame. */
let glTask = false;
let glTaskEnding = false;
const glDrew = () => {
  glTask = true;
  if (!glTaskEnding) {
    glTaskEnding = true;
    queueMicrotask(() => {
      glTask = false;
      glTaskEnding = false;
    });
  }
};
/** 2D drawImage calls: of a WebGL canvas (in the task that drew it, or not), and by target canvas. */
const draws2d = { fromGL: 0, fromGLInTask: 0, fromGLOutside: 0, sources: new WeakMap() };
const roots = new WeakMap(); // window -> React roots committed
/** Classes and tags the markup took: of the shell, and of the reel view's compositions (not the shell's to style). */
const seenClasses = new Map(); // class -> where first seen
const reelClasses = new Set();
const seenTags = new Set();

/** A file of the built site for a URL of the page, or null. */
const fileOf = (url) => {
  if (url.origin !== new URL(HOST).origin) return null;
  const f = path.join(DIST, decodeURIComponent(url.pathname));
  return f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
};

const PNG1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
/** A 2D context that draws nothing, and counts what is copied into it. */
const context2d = (canvas) =>
  new Proxy(
    { canvas },
    {
      get: (t, k) => {
        if (k in t) return t[k];
        if (k === "drawImage")
          return (src) => {
            canvas.__draws = (canvas.__draws ?? 0) + 1;
            if (src && typeof src === "object") {
              const by = draws2d.sources.get(canvas) ?? new Set();
              by.add(src);
              draws2d.sources.set(canvas, by);
            }
            if (glCanvases.has(src)) {
              draws2d.fromGL++;
              if (glTask) draws2d.fromGLInTask++;
              else draws2d.fromGLOutside++;
            }
          };
        if (k === "createImageData" || k === "getImageData") return (a, b) => (typeof a === "object" ? { width: a.width, height: a.height, data: new Uint8ClampedArray(a.width * a.height * 4) } : { width: a, height: b, data: new Uint8ClampedArray(Math.max(0, a * b * 4)) });
        if (k === "measureText") return () => ({ width: 0 });
        return () => undefined;
      },
    },
  );

const installMedia = (w) => {
  const M = w.HTMLMediaElement.prototype, V = w.HTMLVideoElement.prototype;
  const S = new WeakMap();
  const s = (el) => {
    let x = S.get(el);
    if (!x) S.set(el, (x = { ready: 0, base: 0, since: 0, seeking: false, err: null, dur: NaN, gen: 0, seekGen: 0, ended: false, endTimer: 0 }));
    return x;
  };
  const fire = (el, type) => el.dispatchEvent(new w.Event(type));
  const now = () => w.performance.now();
  const time = (el) => {
    const x = s(el);
    return !el.paused && x.ready >= 3 ? Math.min(x.dur || Infinity, x.base + ((now() - x.since) / 1000) * (el.playbackRate || 1)) : x.base;
  };
  const define = (proto, name, get, set) => Object.defineProperty(proto, name, { configurable: true, enumerable: true, get, set });
  define(M, "readyState", function () {
    return s(this).ready;
  });
  define(M, "duration", function () {
    return s(this).dur;
  });
  define(M, "seeking", function () {
    return s(this).seeking;
  });
  define(M, "error", function () {
    return s(this).err;
  });
  define(M, "ended", function () {
    return s(this).ended;
  });
  // a playing video reaches the end of its file, stops there and says so
  const schedule = (el) => {
    const x = s(el);
    w.clearTimeout(x.endTimer);
    if (el.paused || x.ready < 3 || !Number.isFinite(x.dur)) return;
    const left = Math.max(0, (x.dur - time(el)) / (el.playbackRate || 1));
    x.endTimer = w.setTimeout(() => {
      if (el.paused) return;
      x.base = x.dur;
      x.ended = true;
      pause.call(el);
      fire(el, "ended");
    }, left * 1000 + 1);
  };
  define(V, "videoWidth", function () {
    return s(this).ready >= 1 ? 1920 : 0;
  });
  define(V, "videoHeight", function () {
    return s(this).ready >= 1 ? 1080 : 0;
  });
  define(
    M,
    "currentTime",
    function () {
      return time(this);
    },
    function (v) {
      const x = s(this);
      x.base = Math.max(0, Math.min(Number.isFinite(x.dur) ? x.dur : Infinity, Number(v) || 0));
      x.since = now();
      x.ended = false;
      if (x.ready < 1) return;
      x.seeking = true;
      const gen = ++x.seekGen;
      fire(this, "seeking");
      w.setTimeout(() => {
        if (x.seekGen !== gen) return;
        x.seeking = false;
        x.since = now();
        // (a file still coming in, media.trickle, has no frame until it has all come)
        if (x.full) x.ready = 4;
        fire(this, "seeked");
        fire(this, "timeupdate");
        schedule(this);
      }, 4);
    },
  );
  // what has come of the file: one range from its start (all of it once loaded)
  define(M, "buffered", function () {
    const got = s(this).buf;
    return { length: got > 0 ? 1 : 0, start: () => 0, end: () => got };
  });
  const begin = (el) => {
    const x = s(el);
    x.gen++;
    w.clearTimeout(x.endTimer);
    Object.assign(x, { ready: 0, err: null, dur: NaN, base: 0, seeking: false, ended: false, full: false, buf: 0 });
    const raw = el.getAttribute("src");
    if (!raw) return;
    if (!raw.startsWith("blob:")) logFetch(w, raw, true);
    const gen = x.gen;
    // media.trickle: the shares of the file that come in turn, media.delay apart, before it has a frame
    const trickle = media.trickle ? [...media.trickle] : null;
    w.setTimeout(() => {
      if (x.gen !== gen) return;
      let url = null;
      try {
        url = new URL(raw, w.document.baseURI);
      } catch {}
      const failing = media.fail?.(raw);
      // (an object URL of the page's: the visitor's video)
      const blob = url?.protocol === "blob:";
      if (!url || (!blob && !fileOf(url)) || failing) {
        x.err = { code: 4, message: "MEDIA_ELEMENT_ERROR: Format error" };
        if (!failing) missingMedia.push(raw);
        fire(el, "error");
        return;
      }
      x.dur = 10.04;
      x.since = now();
      const done = () => {
        x.full = true;
        x.buf = x.dur;
        x.ready = 4;
        x.since = now();
        for (const t of trickle ? ["loadeddata", "canplay", "canplaythrough"] : ["loadstart", "durationchange", "loadedmetadata", "loadeddata", "canplay", "canplaythrough"]) fire(el, t);
        schedule(el);
      };
      if (!trickle) return done();
      x.ready = 1;
      for (const t of ["loadstart", "durationchange", "loadedmetadata"]) fire(el, t);
      const next = () => {
        if (x.gen !== gen) return;
        if (!trickle.length) return done();
        x.buf = trickle.shift() * x.dur;
        fire(el, "progress");
        w.setTimeout(next, media.delay);
      };
      w.setTimeout(next, media.delay);
    }, media.delay);
  };
  define(
    M,
    "src",
    function () {
      const a = this.getAttribute("src");
      return a ? new w.URL(a, w.document.baseURI).href : "";
    },
    function (v) {
      this.setAttribute("src", v);
    },
  );
  const play = M.play, pause = M.pause;
  M.play = function () {
    if (media.refuse) return Promise.reject(new w.DOMException("play() is not allowed without a gesture", "NotAllowedError"));
    const x = s(this);
    if (x.ended) {
      x.base = 0;
      x.ended = false;
    }
    x.base = time(this);
    x.since = now();
    const r = play.call(this);
    schedule(this);
    return r;
  };
  M.pause = function () {
    const x = s(this);
    x.base = time(this);
    w.clearTimeout(x.endTimer);
    return pause.call(this);
  };
  M.load = function () {
    begin(this);
  };
  const setAttr = w.Element.prototype.setAttribute, removeAttr = w.Element.prototype.removeAttribute;
  w.Element.prototype.setAttribute = function (n, v) {
    setAttr.call(this, n, v);
    if (String(n).toLowerCase() === "src" && this instanceof w.HTMLMediaElement) begin(this);
  };
  w.Element.prototype.removeAttribute = function (n) {
    removeAttr.call(this, n);
    if (String(n).toLowerCase() === "src" && this instanceof w.HTMLMediaElement) begin(this);
  };
};

/** Every class and tag the markup takes, from the moment the page starts (old values too: a class set and taken off in one task is seen). */
const watchMarkup = (w) => {
  const where = () => `${area}: ${step}`.slice(0, 120);
  const note = (el, cls) => {
    if (!cls) return;
    let reel = false;
    try {
      reel = Boolean(el.closest?.(".stage-picture > div:not([class])"));
    } catch {}
    for (const c of String(cls).split(/\s+/)) {
      if (!c) continue;
      if (reel) reelClasses.add(c);
      else if (!seenClasses.has(c)) seenClasses.set(c, where());
    }
  };
  const element = (el) => {
    if (el?.nodeType !== 1) return;
    const inReel = (() => {
      try {
        return Boolean(el.closest?.(".stage-picture > div:not([class])"));
      } catch {
        return false;
      }
    })();
    if (!inReel) seenTags.add(el.localName);
    note(el, el.getAttribute("class"));
    for (const d of el.querySelectorAll?.("*") ?? []) {
      if (!inReel && !d.closest?.(".stage-picture > div:not([class])")) seenTags.add(d.localName);
      if (d.hasAttribute("class")) note(d, d.getAttribute("class"));
    }
  };
  const mo = new w.MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") {
        note(r.target, r.oldValue);
        note(r.target, r.target.getAttribute?.("class"));
      } else for (const n of r.addedNodes) element(n);
    }
  });
  const start = () => {
    mo.observe(w.document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ["class"] });
    if (w.document.documentElement) element(w.document.documentElement);
  };
  start();
};

/** The window the next page opens in: a laptop's, or (the part "phone") a phone's, with a finger. */
const LAPTOP = { width: 1440, height: 900, touch: false };
const PHONE = { width: 390, height: 844, touch: true };
let device = LAPTOP;
/** Every revokeObjectURL the page made, in order; every load of the export module's chunk, by window. */
const revoked = [];
const requested = [];
/**
 * While `on`: every file the page asks for, in order: its path, whether it is a video (the stand-in's
 * media ask for none: their src is noted as they take it), and how many frames the engine had drawn
 * then. (No window is kept: a closed page is let go.)
 */
const fetchLog = { on: false, items: [] };
/** A number for each window (a closed page's may still finish what it started): the log tells them apart. */
const windowIds = new WeakMap();
let windowCount = 0;
const windowId = (w) => {
  if (!windowIds.has(w)) windowIds.set(w, ++windowCount);
  return windowIds.get(w);
};
const logFetch = (w, href, video = false) => {
  if (!fetchLog.on) return;
  try {
    fetchLog.items.push({ win: windowId(w), path: decodeURIComponent(new URL(href, w.document.baseURI).pathname), video, draws: w.__engine?.draws ?? 0 });
  } catch {}
};
/** Lines for the report that are not failures of the shell (another builder's to act on). */
const notes = [];
const prepare = (w) => {
  if (device.touch) Object.defineProperty(w.navigator, "maxTouchPoints", { configurable: true, get: () => 5 });
  w.__exportStub = {
    can: () => ({ ok: true }),
    probe: async () => ({ ...PROBED }),
    run: async () => {
      throw new Error("No file is made in this part.");
    },
  };
  {
    const revoke = w.URL.revokeObjectURL?.bind(w.URL);
    w.URL.revokeObjectURL = (u) => {
      revoked.push(String(u));
      return revoke?.(u);
    };
  }
  w.addEventListener("error", (ev) => pageError("uncaught", ev.error ?? ev.message));
  w.addEventListener("unhandledrejection", (ev) => pageError("unhandled rejection", ev.reason));
  Object.defineProperty(w, "localStorage", { configurable: true, value: storage });
  w.alert = (m) => pageError("alert", m);
  w.confirm = (m) => {
    pageError("confirm", m);
    return false;
  };
  // history.replaceState and pushState change the address without a hashchange event (HTML spec);
  // happy-dom sends one: it is stopped here, before the page's own listener
  const quiet = new Set();
  for (const name of ["replaceState", "pushState"]) {
    const orig = w.history[name].bind(w.history);
    w.history[name] = (state, unused, url) => {
      if (url !== undefined && url !== null) {
        const next = new w.URL(String(url), w.location.href);
        if (next.hash !== w.location.hash) quiet.add(next.href);
      }
      return orig(state, unused, url);
    };
  }
  w.addEventListener("hashchange", (ev) => {
    if (quiet.delete(ev.newURL)) ev.stopImmediatePropagation();
  });
  // the page writes its address 150 ms after the last change (main.tsx): those writes are counted
  // while they wait, so that a link is not followed with one still to come (it would be written over
  // the link before the page reads it) and an address is read once it has been written
  const setT = w.setTimeout.bind(w), clearT = w.clearTimeout.bind(w);
  const writes = new Set();
  w.setTimeout = (fn, ms, ...args) => {
    if (ms !== 150 || typeof fn !== "function") return setT(fn, ms, ...args);
    const id = setT((...a) => {
      writes.delete(id);
      fn(...a);
    }, ms, ...args);
    writes.add(id);
    return id;
  };
  w.clearTimeout = (id) => {
    writes.delete(id);
    return clearT(id);
  };
  w.__smokeWrites = writes;
  w.requestAnimationFrame = (cb) => w.setTimeout(() => cb(w.performance.now()), 16);
  w.cancelAnimationFrame = (id) => w.clearTimeout(id);
  const box = (left, top, width, height) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
  const rect = box(0, 0, 960, 540);
  // a layout: the picture, and apart from it the layers panel with its rows one under another, 35 px
  // apart (so that a drop can be aimed between two of them, and a drag can leave either box)
  w.Element.prototype.getBoundingClientRect = function () {
    if (this.matches?.("[data-stage]")) return box(...STAGE_BOX);
    if (this.matches?.("[data-stack]")) return box(...LAYERS_BOX);
    // the frame in the cell: filling, the cell's box; fitted, a smaller one (as in a cell of another
    // shape than the picture's), so that fit and fill have sizes to change between
    if (this.matches?.("[data-frame]")) return this.closest("[data-stage]")?.getAttribute("data-view") === "fit" ? box(STAGE_BOX[0] + 60, STAGE_BOX[1] + 34, STAGE_BOX[2] - 120, STAGE_BOX[3] - 68) : box(...STAGE_BOX);
    // the footage tiles in rows of TILE_ROW, in one grid (so that up and down have rows to go to)
    const tile = this.closest?.("[data-footage-option]");
    if (tile) {
      const { left, top } = tileAt(tile);
      return box(left, top, TILE_BOX[0], TILE_BOX[1]);
    }
    const layer = this.closest?.(".layer");
    if (layer) {
      const i = [...w.document.querySelectorAll(".layer")].indexOf(layer);
      return box(LAYERS_BOX[0] + 10, LAYERS_BOX[1] + 40 + 35 * i, 240, 30);
    }
    return rect;
  };
  w.Element.prototype.getClientRects = function () {
    return [this.getBoundingClientRect()];
  };
  installMedia(w);
  watchMarkup(w);
  const committed = new Set();
  roots.set(w, committed);
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDisabled: false,
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberRoot: (_id, root) => void committed.add(root),
    onCommitFiberUnmount: () => undefined,
    onPostCommitFiberRoot: () => undefined,
    onScheduleFiberRoot: () => undefined,
    checkDCE: () => undefined,
  };
};

const browser = new Browser({
  settings: {
    enableJavaScriptEvaluation: true,
    suppressInsecureJavaScriptEnvironmentWarning: true,
    enableImageFileLoading: true,
    enableCSSFileLoading: true,
    viewport: { width: LAPTOP.width, height: LAPTOP.height },
    fetch: {
      virtualServers: [{ url: HOST, directory: DIST }],
      interceptor: {
        beforeAsyncRequest: async ({ request, window: w }) => {
          if (w) logFetch(w, request.url);
          // media.frameDelay: each of a clip's frames takes that many ms to come (the page asks for them a
          // few at a time: a load of a clip that lasts); media.frameN counts them
          if (media.frameDelay > 0 && /\/machina\/clips\/[^/]+\/\d+\.jpg$/.test(new URL(request.url).pathname)) {
            media.frameN++;
            await new Promise((r) => setTimeout(r, media.frameDelay));
            return;
          }
          if (!EXPORT_CHUNK || new URL(request.url).pathname !== `/${EXPORT_CHUNK}`) return;
          requested.push({ window: w, step });
          return new w.Response(EXPORT_STUB, { headers: { "Content-Type": "text/javascript" } });
        },
      },
    },
    canvasAdapter: {
      getContext: (caller, type) => {
        if (type === "2d") return context2d(caller.canvas);
        if (type === "webgl2" && webgl === "stand-in") {
          // asked again, the same one
          const had = glOf.get(caller.canvas);
          if (had) return had.gl;
          const w = caller.window;
          const made = makeGL({ canvas: caller.canvas, isElement: (x, name) => x instanceof w[name], onProblem: (text) => glProblems.push({ text, step, area }), ...glAsk });
          for (const name of ["drawArrays", "drawArraysInstanced", "drawElements", "clear"]) {
            const f = made.gl[name];
            if (typeof f === "function")
              made.gl[name] = (...a) => {
                glDrew();
                return f.apply(made.gl, a);
              };
          }
          glCanvases.add(caller.canvas);
          glMade.push(made);
          glOf.set(caller.canvas, made);
          return made.gl;
        }
        return null;
      },
      toDataURL: () => PNG1,
      toBlob: (_c, cb) => cb(null),
    },
    navigation: { beforeContentCallback: prepare },
  },
});
const context = browser.defaultContext;
let page = null;
const win = () => page.mainFrame.window;
const doc = () => win().document;
const $ = (s, r) => (r ?? doc()).querySelector(s);
const $$ = (s, r) => [...(r ?? doc()).querySelectorAll(s)];
const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (ms = 12) => sleep(ms * SLOW);
/** Wait until fn() holds, at most ms; true if it did (nothing is reported). */
const until = async (fn, ms) => {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms * SLOW) return false;
    await sleep(10);
  }
  await settle(5);
  return true;
};
/**
 * A check of a state the page reaches by work of its own after an event (a render the browser does
 * not do at once: drag and pointer moves, a view's report, a promise; an effect; a timer of the
 * shell's): waited for, at most ms, never a fixed time; a failure says what it waited for and how long.
 */
const soon = async (fn, what, ms = 3000) => ok(await until(fn, ms), `${what} (waited ${Math.round(ms * SLOW)} ms)`);
const waitFor = async (fn, what, ms = 3000) => {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > ms * SLOW) {
      fail(`timed out (${Math.round(ms * SLOW)} ms) waiting for ${what}`);
      return null;
    }
    await sleep(10);
  }
};

/** Open the page afresh at an address (a new page: what a reload does; localStorage is kept). */
const open = async (address) => {
  const o0 = Date.now();
  if (page) await page.close();
  // a page that asked for many files (F06 lays its wheel picture 499 times) leaves file reads queued
  // in node after it is closed, and the next page's script would wait behind them: wait until a small
  // read comes back at once
  for (let t = Date.now(); Date.now() - t < 60000 * SLOW; ) {
    const r0 = Date.now();
    await fs.promises.stat(path.join(DIST, "index.html"));
    if (Date.now() - r0 < 15) break;
    await sleep(50);
  }
  const o1 = Date.now();
  page = context.newPage();
  page.setViewport({ width: device.width, height: device.height });
  page.virtualConsolePrinter.addEventListener("print", () => {
    for (const e of page.virtualConsolePrinter.read()) {
      const line = e.message.map(say).join(" ");
      if (e.type === "error") pageError("console.error", line);
      else if (VERBOSE && (e.type === "warn" || e.type === "log" || e.type === "info")) console.log(`  [console ${e.type}] ${line.slice(0, 300)}`);
    }
  });
  await page.goto(new URL(address, HOST).href);
  // the heaviest wait: the page's 1.6 MB script is fetched and run afresh each time
  const o2 = Date.now();
  await waitFor(() => $("[data-row]") || $(".list-none"), "the list to mount", 20000);
  if (process.env.SMOKE_DEBUG_OPEN) console.log(`  open ${address}: close and drain ${o1 - o0} ms, goto ${o2 - o1} ms, mount ${Date.now() - o2} ms`);
  await settle(30);
};

// -------------------------------------------------------------------------- reading the page
const hash = () => win().location.hash;
const rowOf = (id) => $(`[data-row="${id}"]`);
/** The whole row or layer an element with data-row or data-layer belongs to (its main button may be one part of it). */
const boxOf = (el) => el?.closest?.(".row, .layer") ?? el;
const marked = (el, attr) => Boolean(el && (el.hasAttribute(attr) || boxOf(el).hasAttribute(attr)));
const rows = () => $$("[data-row]").map((r) => r.getAttribute("data-row"));
/** The stand-in layout's boxes (left, top, width, height): the picture (16:9) and the layers panel. */
const STAGE_BOX = [0, 0, 960, 540];
const LAYERS_BOX = [1000, 600, 260, 400];
/** The footage tiles: one grid, TILE_ROW to a row, each TILE_BOX (width, height), rows 50 px apart, the head above them. */
const TILE_ROW = 4;
const TILE_BOX = [70, 40];
const tileAt = (tile) => {
  const list = [...(tile.closest("[data-footage]")?.querySelectorAll("[data-footage-option]") ?? [])];
  const i = list.indexOf(tile);
  if (i < 0) return { left: 0, top: 0 };
  return { left: 700 + (i % TILE_ROW) * 75, top: 1020 + Math.floor(i / TILE_ROW) * 50 };
};
const layerIds = () => $$("[data-layer]").map((p) => p.getAttribute("data-layer"));
const layerOf = (id) => $(`[data-layer="${id}"]`);
const selectedLayer = () => $$("[data-layer]").find((p) => marked(p, "data-selected"))?.getAttribute("data-layer") ?? null;
const idleLayers = () => $$("[data-layer]").filter((p) => marked(p, "data-idle")).map((p) => p.getAttribute("data-layer"));
const message = () => text($("[data-stack-message]"));
const controlsOf = () => $("[data-controls]")?.getAttribute("data-controls") ?? null;
const ctl = (key) => $(`[data-controls] [data-param="${key}"]`);
const footageEl = () => $("[data-footage]");
/** The footage tiles offered, in order; one of them. */
const tiles = () => $$("[data-footage-option]").map((t) => t.getAttribute("data-footage-option"));
const tileOf = (id) => $(`[data-footage-option="${id}"]`);
const footageNow = () => footageEl()?.getAttribute("data-footage") ?? null;
/** The footage the visitor has, which the picture is on wherever the stack can use it ("" before any). */
const chosenNow = () => $("[data-chosen]")?.getAttribute("data-chosen") ?? null;
const playState = () => $("[data-play]")?.getAttribute("data-play") ?? null;
const errorShown = () => text($("[data-error]"));
const noticeShown = () => text($("[data-notice]"));
const statusShown = () => text($("[data-status]"));
/** Whether a view of the picture says it is loading (stage.tsx: data-loading on the cell; the chip does not say it, the loader does). */
const loadingNow = () => Boolean($("[data-stage]")?.hasAttribute("data-loading"));
const hint = () => text($(".stack-hint"));
const NO_WEBGL2 = "This browser has no WebGL 2, which these filters need. Try a recent version of Chrome, Edge, Firefox or Safari.";
/** What a control shows: a range's value, a dropdown's choice (as its option's value), a switch's state. */
const valueOf = (p, el = ctl(p.key)) => {
  if (!el) return undefined;
  if (p.type === "range") return Number(el.getAttribute("aria-valuenow"));
  if (p.type === "toggle") return el.getAttribute("aria-checked") === "true";
  const shown = text($(".bar-value", el));
  return p.options.find((o) => o.label === shown)?.value ?? `(label "${shown}")`;
};
const same = (p, a, b) => (p.type === "range" ? Math.abs(Number(a) - Number(b)) < stepOf(p) / 2 + 1e-9 : a === b);
/** The props each view of the stage was last given (React's developer-tools hook), or null. */
const views = () => {
  const out = { engine: null, reel: null, footage: null };
  for (const root of roots.get(win()) ?? []) {
    const stack = [root.current];
    while (stack.length) {
      const f = stack.pop();
      if (!f) continue;
      const p = f.memoizedProps;
      if (p && typeof p.onStatus === "function" && typeof f.type === "function") {
        if (Array.isArray(p.layers)) {
          if ("hidden" in p) out.engine = p;
          else if ("under" in p) out.reel = p;
        } else if (p.footage && !("layers" in p)) out.footage = p;
      }
      stack.push(f.child, f.sibling);
    }
  }
  return out;
};
const player = () => win().__reelPlayer;
const inPlayer = () => {
  const pl = player();
  const root = pl?.getContainerNode?.();
  return root && $(".stage")?.contains(root) ? root : null;
};

// --------------------------------------------------------------------------- driving the page
/** When the page was last acted on: it writes its address 150 ms after the last change. */
let lastTouch = 0;
const touch = () => void (lastTouch = Date.now());
const setValue = async (el, v, type = "input") => {
  if (!ok(el, `no control to set to ${JSON.stringify(v)}`)) return;
  const w = win();
  const proto = el.tagName === "TEXTAREA" ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, String(v));
  touch();
  el.dispatchEvent(new w.Event(type, { bubbles: true }));
  await settle();
};
const key = async (k, target, mods = {}) => {
  const w = win();
  const ev = new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods });
  touch();
  (target ?? doc().activeElement ?? doc().body).dispatchEvent(ev);
  await settle();
  return ev;
};
const pointer = (el, type, x, extra = {}) => touch() ?? el.dispatchEvent(new (win().PointerEvent)(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: x, clientY: 10, ...extra }));
const click = async (el, what = "the control") => {
  if (!ok(el, `no ${what} to click`)) return false;
  touch();
  el.click();
  await settle();
  return true;
};
/**
 * A press of the mouse, as a browser makes it: pointerdown (which the page hears first, at the
 * document), the focus to what can take it under the pointer (a button, a field, anything with a
 * tabindex), pointerup, then a click with a count of one (a click made by a key has none: detail 0).
 */
const mouse = async (el, what = "the control") => {
  if (!ok(el, `no ${what} to press`)) return false;
  const w = win();
  touch();
  const at = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 5, clientY: 5, detail: 1 };
  el.dispatchEvent(new w.PointerEvent("pointerdown", at));
  const focusable = el.closest?.('button, input, [tabindex]:not([tabindex="-2"])');
  if (focusable && doc().activeElement !== focusable && el.isConnected) focusable.focus();
  el.dispatchEvent(new w.PointerEvent("pointerup", { ...at, buttons: 0 }));
  if (el.isConnected) el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, clientX: 5, clientY: 5 }));
  await settle();
  return true;
};
/** Keyboard focus, as Tab gives it: a key goes down (Tab, at what has the focus), then the focus moves. */
const tabTo = async (el) => {
  const w = win();
  (doc().activeElement ?? doc().body).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  el.focus();
  await settle();
};
/** Space, down and up, at what has the focus (or `target`): whether the page took each (preventDefault). */
const space = async (target, mods = {}) => {
  const w = win();
  const at = target ?? doc().activeElement ?? doc().body;
  touch();
  const down = new w.KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true, ...mods });
  at.dispatchEvent(down);
  const up = new w.KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
  (doc().activeElement ?? doc().body).dispatchEvent(up);
  await settle();
  return { down: down.defaultPrevented, up: up.defaultPrevented };
};
const clickRow = (id) => click(rowOf(id), `row ${id}`);
/** Footage chosen as a visitor chooses it: a click on its tile. */
const pickFootage = (id) => mouse(tileOf(id), `the footage tile ${id}`);
/** The tiles that can be chosen (the others are dimmed: aria-disabled). */
const usableTiles = () => $$("[data-footage-option]").filter((t) => t.getAttribute("aria-disabled") !== "true").map((t) => t.getAttribute("data-footage-option"));
/**
 * The footage block (the right column, above the settings): every piece of footage the page has, in
 * one grid with no groups and no names (pictures only, each tile named for a screen reader), the ones
 * the stack cannot be shown on dimmed in their place (choicesOf gives the others), the footage on
 * screen chosen and the only tile in the Tab order; with none to choose, the tiles all dimmed and the
 * reason said. Upload is the first cell while the visitor has no video here.
 */
const checkPicker = (ids, what = "") => {
  const want = choicesOf(ids);
  const el = footageEl();
  if (!ok(el, `${what}no footage block for ${ids.join("+") || "the empty stack"}`)) return;
  const group = $("[role=radiogroup]", el);
  const named = group && doc().getElementById(group.getAttribute("aria-labelledby") ?? "");
  ok(group && text(named) === "Footage" && !$("[data-option], select", el), `${what}the footage tiles are not a radio group named Footage, or a dropdown is among them`);
  const site = FOOTAGE.map((f) => f.id);
  const all = tiles().filter((id) => id !== "upload");
  ok(all.join(",") === site.join(","), `${what}the tiles are ${all.join(",")}; expected every piece of footage, ${site.join(",")}`);
  ok(usableTiles().filter((id) => id !== "upload").join(",") === want.join(","), `${what}the tiles that can be chosen are ${usableTiles().join(",")}; expected ${want.join(",")}`);
  ok($$(".footage-tiles", el).length === 1 && !$$(".footage-group, .footage-group-title, h3", el).length, `${what}the footage is not in one grid without groups or headings`);
  const now = footageNow();
  const idsOf = (sel) => $$(sel, el).map((t) => t.getAttribute("data-footage-option"));
  const chosen = idsOf(".footage-tile.is-current"), checked = idsOf('[data-footage-option][aria-checked="true"]'), tabbable = idsOf('[data-footage-option][tabindex="0"]');
  if (want.length) ok(chosen.join() === now && checked.join() === now && tabbable.join() === now, `${what}on ${now}: chosen ${chosen.join(",")}, checked ${checked.join(",")}, in the Tab order ${tabbable.join(",")}`);
  else ok(!chosen.length && !checked.length && !tabbable.length, `${what}nothing can be chosen, yet chosen ${chosen.join(",")}, checked ${checked.join(",")}, in the Tab order ${tabbable.join(",")}`);
  const why = text($("[data-footage-why]", el));
  const wantWhy = want.length ? "" : readersOf(ids)[0] && !readersOf(ids)[0].footageKinds.length ? "This filter draws its own picture." : "No footage suits these filters together.";
  ok(why === wantWhy, `${what}the footage block says "${why}", not "${wantWhy}"`);
  ok(text($(".footage-label", el)) === "Footage", `${what}the footage block is headed "${text($(".footage-label", el))}", not "Footage"`);
  const bad = site.filter((id) => {
    const t = tileOf(id);
    const off = !want.includes(id);
    return !t || t.localName !== "button" || t.getAttribute("role") !== "radio" || t.getAttribute("aria-label") !== footageById(id).label || (off ? t.getAttribute("aria-disabled") !== "true" : t.hasAttribute("title")) || $(".footage-id", t) || text(t) !== "";
  });
  ok(!bad.length, `${what}tiles that are not a radio button named (aria-label) for the footage's label, with no caption (and no title unless dimmed): ${bad.join(",")}`);
  const hasUpload = tiles().includes("upload");
  ok(Boolean($("[data-upload-tile]", el)) === !hasUpload && (hasUpload || $(".footage-tiles", el).firstElementChild?.matches("[data-upload-tile]")), `${what}Upload is ${$("[data-upload-tile]", el) ? "" : "not "}a cell, with ${hasUpload ? "" : "no "}video of the visitor's (it is the first cell while there is none)`);
};
const addRow = (id) => click($(`[data-add="${id}"]`), `"+" on row ${id}`);
const pause = async () => {
  if (playState() === "playing") await click($("[data-play]"), "Pause");
};
/** The loader's wait and fade, ms, as stage.tsx has them. */
const LOADER_MS = (() => {
  const src = fs.readFileSync(path.join(DEMO, "src/shell/stage.tsx"), "utf8");
  return { delay: Number(/export const LOADER_DELAY = (\d+)/.exec(src)?.[1]), fade: Number(/export const LOADER_FADE = (\d+)/.exec(src)?.[1]) };
})();
/**
 * Every state the picture's loader goes through from now on, as a MutationObserver on the picture
 * hears it: when (the page's clock), its phase (data-loader: on, leaving; null when there is none),
 * the share it tells (aria-valuenow) and whether its share is unknown. `shares` the shares told in
 * order, `shownAt` when it first showed.
 */
const watchLoader = () => {
  const seen = [];
  const look = () => {
    const l = $("[data-loader]");
    const s = { t: win().performance.now(), phase: l?.getAttribute("data-loader") ?? null, now: l?.getAttribute("aria-valuenow") ?? null, unknown: Boolean(l?.classList.contains("is-unknown")) };
    const last = seen.at(-1);
    if (!last || last.phase !== s.phase || last.now !== s.now || last.unknown !== s.unknown) seen.push(s);
  };
  const mo = new (win().MutationObserver)(look);
  mo.observe($("[data-stage]"), { subtree: true, childList: true, attributes: true, attributeFilter: ["data-loader", "aria-valuenow", "class"] });
  look();
  return {
    seen,
    stop: () => mo.disconnect(),
    shares: () => seen.map((s) => s.now).filter((v) => v !== null).map(Number),
    shownAt: () => seen.find((s) => s.phase)?.t,
    says: () => seen.map((s) => `${s.phase ?? "none"}${s.now !== null ? ` ${s.now}` : s.phase && s.unknown ? " ?" : ""}`).join(", "),
  };
};
/** Whether the shares told never go back. */
const rising = (shares) => shares.every((v, i) => i === 0 || v >= shares[i - 1]);

/** Follow an address while the page is open (as a link pasted into the address bar). */
const follow = async (h) => {
  // the same address as the one shown sends no hashchange: a write of the page may still be on its way (150 ms)
  await until(() => !writing(), 1000);
  if (hash() === h) return;
  touch();
  win().location.hash = h;
  await settle(20);
};
/** The address of a stack with the footage the page is on (what a stack is shown on is checked on its own). */
const here = (ids, params = {}, selected = ids.at(-1) ?? null) => addressOf(ids, params, selected, footageNow() ?? defaultFootage(ids));
/** Wait for the page to show a stack. */
const showing = (ids, selected) => until(() => layerIds().join("+") === ids.join("+") && (selected === undefined || selectedLayer() === selected), 1500);
/** Wait for the address the page writes (150 ms after the last change): until it is `want`, or (if it already is) long enough to see it is not rewritten. */
const writing = () => (win().__smokeWrites?.size ?? 0) > 0;
const addressSettles = async (want) => {
  await sleep(Math.max(0, lastTouch + 25 * SLOW - Date.now()));
  await until(() => !writing() && hash() === want, 1200);
  return hash();
};
const expectAddress = async (want, what = "") => {
  const got = await addressSettles(want);
  return ok(got === want, `${what ? `${what}: ` : ""}the address is ${got}, not ${want}`);
};
/** Open a dropdown (its wrapper) by a click on its bar; its options' values. */
const openDropdown = async (wrapper) => {
  const b = wrapper && $("button", wrapper);
  if (!ok(b, "no dropdown bar to open")) return [];
  if (b.getAttribute("aria-expanded") !== "true") {
    b.click();
    await settle();
  }
  return $$("[data-option]", wrapper).map((o) => o.getAttribute("data-option"));
};
const choose = async (wrapper, value) => {
  await openDropdown(wrapper);
  const o = wrapper && $(`[data-option="${value}"]`, wrapper);
  if (!ok(o, `the dropdown has no option ${value}`)) return;
  touch();
  o.click();
  await settle();
};

// drags: a DataTransfer of our own making, in the modes of the HTML spec (written in dragstart, only
// its types readable while over a target, read in drop)
const makeDT = () => {
  const data = new Map();
  const dt = {
    mode: "write",
    effectAllowed: "uninitialized",
    dropEffect: "none",
    files: [],
    items: [],
    get types() {
      return [...data.keys()];
    },
    setData(t, v) {
      if (dt.mode === "write") data.set(String(t).toLowerCase(), String(v));
    },
    getData(t) {
      return dt.mode === "read" || dt.mode === "write" ? (data.get(String(t).toLowerCase()) ?? "") : "";
    },
    clearData(t) {
      if (dt.mode === "write") t ? data.delete(String(t).toLowerCase()) : data.clear();
    },
    setDragImage() {},
  };
  return dt;
};
const dragEvent = (type, dt, x = 0, y = 0) => {
  const w = win();
  const ev = new w.DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  // (happy-dom's DragEvent keeps neither its DataTransfer nor where the pointer is)
  for (const [k, v] of [["dataTransfer", dt], ["clientX", x], ["clientY", y], ["pageX", x], ["pageY", y]]) Object.defineProperty(ev, k, { value: v, configurable: true });
  return ev;
};
/** Where to hold a drag over the layers panel so that it asks for place k among the rows other than `moving`. */
const placeXY = (k, moving = null) => {
  const others = $$("[data-layer]")
    .filter((p) => p.getAttribute("data-layer") !== moving)
    .map((p) => p.getBoundingClientRect());
  const x = LAYERS_BOX[0] + 20;
  if (!others.length || k <= 0) return [x, (others[0]?.top ?? LAYERS_BOX[1] + 40) - 2];
  const r = others[Math.min(k, others.length) - 1];
  return [x, r.top + r.height / 2 + 5];
};
/** A drag from `source` (a row or a layer), held over `target` at (x, y); then dropped, or let go elsewhere. */
const drag = async (source, target, at) => {
  const [x, y] = at ?? inside(target);
  const dt = makeDT();
  // (the element dragged is the row's or the layer's draggable container)
  source = source.closest?.('[draggable="true"]') ?? source;
  const layers = () => $("[data-stack]");
  const onPicture = Boolean(target.matches?.("[data-stage]"));
  const row = Boolean(source.matches?.(".row"));
  source.dispatchEvent(dragEvent("dragstart", dt));
  dt.mode = "protected";
  // the shell is told of the drag in the task after dragstart (layers.tsx, useDragStart), and marks the
  // layers armed when it has been: waited for, not slept for
  await waitFor(() => layers()?.classList.contains("is-armed"), `the shell to be told of the drag from ${source.className} (the layers marked armed)`);
  target.dispatchEvent(dragEvent("dragenter", dt, x, y));
  const overEv = dragEvent("dragover", dt, x, y);
  target.dispatchEvent(overEv);
  // held: drawn at the render after the dragover (the browser does not draw a drag's moves at once):
  // over what took it, and, for a row over the picture, on the layers where it lands
  if (overEv.defaultPrevented) await waitFor(() => target.classList.contains("is-over") && (!onPicture || !row || layers()?.classList.contains("is-over")), onPicture ? "the picture and the layers to show the row held over the picture" : "the layers to show the drag held over them");
  // the drag over: nothing armed or held any more (the next checks read the page after it)
  const ended = (how) => waitFor(() => !layers()?.classList.contains("is-armed") && !layers()?.classList.contains("is-over") && !target.classList.contains("is-over"), `the page to show the drag ended (${how}): the layers not armed, nothing held over`);
  return {
    dt,
    accepted: overEv.defaultPrevented,
    drop: async () => {
      dt.mode = "read";
      touch();
      const ev = dragEvent("drop", dt, x, y);
      target.dispatchEvent(ev);
      dt.mode = "protected";
      source.isConnected && source.dispatchEvent(dragEvent("dragend", dt));
      await ended("dropped");
      return ev.defaultPrevented;
    },
    away: async () => {
      target.dispatchEvent(dragEvent("dragleave", dt, x, y));
      source.dispatchEvent(dragEvent("dragend", dt));
      await ended("let go elsewhere");
    },
  };
};
/** A point inside an element's box (the stand-in layout's), a little in from its top left corner. */
const inside = (el) => {
  const r = el.getBoundingClientRect();
  return [r.left + 5, r.top + 10];
};
/**
 * Where the bar's marker stands: how many layers (not the one moved) come before it; null if there is
 * none. It is drawn by the layer it lands before (has-marker-before), after the last one
 * (has-marker-after), or by the hint on an empty bar; there is never more than one.
 */
const markerAt = () => {
  const still = $$("[data-stack] .layer").filter((el) => !el.classList.contains("is-moving"));
  const marks = $$("[data-stack] .has-marker-before, [data-stack] .has-marker-after");
  if (!marks.length) return null;
  if (marks.length > 1) return `${marks.length} markers`;
  const m = marks[0];
  if (m.matches(".stack-hint")) return still.length ? "the hint's, with layers" : 0;
  const i = still.indexOf(m);
  if (i < 0) return "on the layer moved";
  return m.classList.contains("has-marker-after") ? (i === still.length - 1 ? i + 1 : "after a layer not the last") : i;
};

/** The view of the right side is mounted (and only it), with these layers. */
const checkViews = (ids) => {
  const v = views();
  const eng = ids.filter((id) => BY_ID.get(id).renderer === "engine"), reel = ids.filter((id) => BY_ID.get(id).renderer === "reel");
  const host = $(".stage .engine-host");
  ok(Boolean(v.engine) === eng.length > 0 && Boolean(host) === eng.length > 0, `the engine view is ${v.engine ? "" : "not "}mounted (engine layers: ${eng.join(",") || "none"})`);
  ok(Boolean(v.reel) === reel.length > 0 && Boolean(inPlayer()) === reel.length > 0, `the reel view is ${v.reel ? "" : "not "}mounted, a Player is ${inPlayer() ? "" : "not "}in the stage (reel layers: ${reel.join(",") || "none"})`);
  ok(Boolean(v.footage) === !ids.length && Boolean($(".stage .untreated")) === !ids.length, `the plain footage is ${v.footage ? "" : "not "}shown (stack: ${ids.join(",") || "empty"})`);
  if (v.engine) ok(v.engine.layers.map((l) => l.effect.id).join(",") === eng.join(","), `the engine view was given ${v.engine.layers.map((l) => l.effect.id).join(",")}, not ${eng.join(",")}`);
  if (v.reel) ok(v.reel.layers.map((l) => l.effect.id).join(",") === reel.join(","), `the reel view was given ${v.reel.layers.map((l) => l.effect.id).join(",")}, not ${reel.join(",")}`);
  if (v.engine) ok(v.engine.hidden === reel.length > 0, `the engine view's hidden is ${v.engine.hidden} with ${reel.length} reel layers`);
  if (eng.length && webgl === "none") ok(errorShown() === NO_WEBGL2, `with no WebGL the stage says "${errorShown()}", not "${NO_WEBGL2}"`);
  if (!eng.length && webgl === "none") ok(!errorShown(), `error shown: ${errorShown()}`);
  return v;
};
/** The controls show these settings of the selected effect. */
const checkControls = (e, settings, what = "") => {
  ok(controlsOf() === e.id, `${what}the controls are ${controlsOf()}'s, not ${e.id}'s`);
  const n = $$("[data-controls] [data-param]").length;
  ok(n === e.params.length, `${what}${n} controls for ${e.params.length} parameters`);
  if (!e.params.length) ok(text($(".settings-none")) === "Nothing to set", `${what}no "Nothing to set" for a filter with no parameters`);
  for (const p of e.params) {
    const el = ctl(p.key);
    if (!ok(el, `${what}no control for ${p.key}`)) continue;
    ok(el.getAttribute("data-kind") === p.type, `${what}${p.key} is a ${el.getAttribute("data-kind")}, not a ${p.type}`);
    ok(text($(".bar-label", el)) === p.label, `${what}${p.key} is labelled "${text($(".bar-label", el))}", not "${p.label}"`);
    const want = settings[p.key] ?? p.value;
    ok(same(p, valueOf(p, el), want), `${what}${p.key} shows ${valueOf(p, el)}, not ${want}`);
    if (p.type === "range") ok(text($("[data-value]", el)) === showValue(p, want), `${what}${p.key}'s value reads "${text($("[data-value]", el))}", not "${showValue(p, want)}"`);
  }
};

// ================================================================== static: the catalogue
area = "catalogue";
step = "";
if (part("catalogue")) {
  // (how many there are is the catalogue's: filters come and go, so no number is typed here)
  const ids = EFFECTS.map((e) => e.id);
  ok(ids.length > 0 && ids.every((id) => /^[A-Z]\d{2}$/.test(id) && ORDER.includes(id[0])), `ids that are not a group's letter and two digits: ${ids.filter((id) => !/^[A-Z]\d{2}$/.test(id) || !ORDER.includes(id[0])).join(" ")}`);
  ok(new Set(ids).size === ids.length, "two filters have one id");
  ok(ENGINE_EFFECTS.length > 0 && REEL_EFFECTS.length > 0, `${ENGINE_EFFECTS.length} engine and ${REEL_EFFECTS.length} reel filters`);
  const firsts = EFFECTS.filter((e) => e.first).map((e) => e.id);
  ok(firsts.length > 0 && firsts.includes("F05") && OWN && firsts.includes(OWN), `first is set on ${firsts.join(",") || "nothing"}: the checks below need F05 and ${OWN ?? "a filter with a subject of its own"} among them`);
  ok(ENGINE_EFFECTS.every((e) => !e.first), "an engine filter is marked first");
  for (const e of EFFECTS) {
    ok(footageById(e.footage), `${e.id}: its footage ${e.footage} is not footage the page has`);
    if (e.footageKinds.length) ok(e.footageKinds.includes(footageById(e.footage)?.kind), `${e.id}: its footage ${e.footage} is not of a kind it takes (${e.footageKinds.join(",")})`);
    for (const p of e.params) {
      if (p.type === "select") ok(p.options.some((o) => o.value === p.value), `${e.id} ${p.key}: its default ${p.value} is not one of its options`);
      if (p.type !== "range") continue;
      // the default is on the steps: a double click puts back snap(default), and the address of an effect at its defaults says nothing
      ok(snap(p, p.value) === p.value, `${e.id} ${p.key}: default ${p.value} is not on its steps (${p.min} + k x ${stepOf(p)}): it is shown as ${snap(p, p.value)}`);
      ok(p.min < p.max, `${e.id} ${p.key}: min ${p.min} is not below max ${p.max}`);
    }
  }
  ok(Array.isArray(STACKS) && STACKS.length >= 30, `the stacks of app/tools/engine-smoke.ts could not be read (${STACKS?.length})`);
  // full frame first: a choice between the whole tube and the full frame starts at the full frame, the
  // monitor's screen fills the frame, and the set switched on is the frame's shape
  for (const e of EFFECTS)
    for (const p of e.params)
      if (p.type === "select" && p.options.some((o) => o.value === "whole") && p.options.some((o) => o.value === "fill")) ok(p.value === "fill", `${e.id} ${p.key}: it starts at ${p.value}, not the full frame`);
  const screen = BY_ID.get("B06")?.params.find((p) => p.key === "screen"), set = BY_ID.get("E08")?.params.find((p) => p.key === "aspect");
  ok(screen?.value === 1 && screen.max === 1, `B06's Screen size starts at ${screen?.value}, not 1 (the frame filled)`);
  ok(set?.value === "frame", `E08's Set starts at ${set?.value}, not the monitor in the frame's shape`);
}

// ==================================================== static: the stylesheet and the page's head
area = "css";
step = "";
const cssFile = /<link rel="stylesheet" href="([^"]+)">/.exec(html)?.[1];
const css = cssFile && fs.existsSync(path.join(DIST, cssFile)) ? fs.readFileSync(path.join(DIST, cssFile), "utf8") : "";
const cssRules = (() => {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const re = /([^{}]*)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(s)); ) {
    const decls = m[2]
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(":");
        return [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()];
      });
    out.push({ sel: m[1].trim(), decls });
  }
  return out;
})();
const cssClasses = new Set(cssRules.flatMap((r) => (r.sel.startsWith("@") ? [] : [...r.sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]))));
if (part("css")) {
  ok(css.length > 0, `the page names no stylesheet, or one that is not there (${cssFile})`);
  const LINE = /^(border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(width|style))?|border-image(-source|-width)?|outline(-(width|style))?|box-shadow|text-decoration(-line|-style)?|text-underline-position|column-rule(-(width|style))?)$/;
  const none = (v) =>
    v
      .replace(/!important/, "")
      .trim()
      .split(/\s+/)
      .every((t) => /^(none|0|0px|hidden|transparent)$/i.test(t));
  const lines = [], weights = [], slants = [], families = [];
  for (const r of cssRules) {
    for (const [prop, v] of r.decls) {
      const where = `${r.sel.replace(/\s+/g, " ").slice(0, 60)} { ${prop}: ${v} }`;
      if (LINE.test(prop) && !none(v)) lines.push(where);
      if (prop === "font-weight" && !/^(400|normal)$/i.test(v)) weights.push(where);
      if (prop === "font-style" && !/^normal$/i.test(v)) slants.push(where);
      if (prop === "font" && /\b(bold|bolder|lighter|italic|oblique|[1-35-9]00)\b/i.test(v)) weights.push(where);
      if (prop === "font-family" && !/^var\(--(font|sans)\)$/.test(v) && !/^"DM Mono"/.test(v)) families.push(where);
      if (prop === "--font") ok(/^"DM Mono"/.test(v), `--font is ${v}: DM Mono is not first`);
      if (prop === "--sans") ok(/^"DM Sans"/.test(v), `--sans is ${v}: DM Sans is not first`);
    }
  }
  ok(!lines.length, `declarations that draw a line: ${lines.join("; ")}`);
  ok(!weights.length, `font weights other than 400: ${weights.join("; ")}`);
  ok(!slants.length, `slanted type: ${slants.join("; ")}`);
  ok(!families.length, `typefaces other than DM Mono and DM Sans: ${families.join("; ")}`);
  // everything in DM Mono is in capitals (made by CSS); DM Sans, in its own case, is for the
  // long texts and nothing else
  const SANS = [".about-text", ".about-note", ".stack-message", ".stage-notice", ".stage-error", ".list-none", ".footage-note", ".footage-why", ".export-text", ".export-file", ".drop-text"];
  const selectorsOf = (r) => r.sel.split(",").map((x) => x.trim());
  const isSans = (sel) => SANS.some((c) => sel === c || sel.startsWith(`${c} `) || sel.startsWith(`${c}:`) || sel.startsWith(`${c}.`) || sel.startsWith(`${c}>`));
  ok(cssRules.some((r) => selectorsOf(r).includes("body") && r.decls.some(([p, v]) => p === "text-transform" && v === "uppercase")), "the body is not in capitals (text-transform: uppercase)");
  const undo = cssRules.filter((r) => r.decls.some(([p, v]) => p === "text-transform" && !/^(uppercase|inherit)$/.test(v)) && !selectorsOf(r).every(isSans));
  ok(!undo.length, `rules that take the capitals off what is in DM Mono: ${undo.map((r) => `${r.sel.slice(0, 80)} { ${r.decls.filter(([p]) => p === "text-transform").map(([p, v]) => `${p}: ${v}`).join("; ")} }`).join(" | ")}`);
  const sansRules = cssRules.filter((r) => r.decls.some(([p, v]) => (p === "font-family" || p === "font") && /var\(--sans\)|DM Sans/.test(v)));
  const sansSelectors = sansRules.flatMap(selectorsOf);
  const wrongSans = sansSelectors.filter((x) => !isSans(x) && x !== ":root");
  ok(!wrongSans.length, `DM Sans set on what should be in DM Mono: ${wrongSans.join(", ")}`);
  for (const c of SANS) {
    const own = cssRules.filter((r) => selectorsOf(r).includes(c));
    const fam = own.flatMap((r) => r.decls).filter(([p]) => p === "font-family").at(-1)?.[1];
    const tt = own.flatMap((r) => r.decls).filter(([p]) => p === "text-transform").at(-1)?.[1];
    ok(fam === "var(--sans)" && tt === "none", `${c} (a long text) is ${fam ?? "not set"}, text-transform ${tt ?? "not set"}: not DM Sans in its own case`);
  }
  ok(cssRules.some((r) => /(^|,)\s*body\s*(,|$)/.test(r.sel) && r.decls.some(([p, v]) => p === "font-family" && v === "var(--font)")), "the body's typeface is not var(--font)");
  // the head: the typeface declared and preloaded, and its file in the build
  const ff = /@font-face\s*\{([^}]*)\}/.exec(html)?.[1] ?? "";
  ok(/font-family:\s*"DM Mono"/.test(ff) && /src:\s*url\("fonts\/dm-mono-latin-400-normal\.woff2"\)\s*format\("woff2"\)/.test(ff), `index.html declares no @font-face for DM Mono from fonts/dm-mono-latin-400-normal.woff2: ${ff || "(none)"}`);
  ok(/font-weight:\s*400/.test(ff) && /font-style:\s*normal/.test(ff), `the @font-face is not weight 400, style normal: ${ff}`);
  ok(/<link rel="preload" as="font" type="font\/woff2" crossorigin href="fonts\/dm-mono-latin-400-normal\.woff2">/.test(html), "index.html does not preload fonts/dm-mono-latin-400-normal.woff2 (as a font, crossorigin)");
  const faces = [...html.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const dm = faces.find((f) => /font-family:\s*"DM Sans"/.test(f)) ?? "";
  ok(/src:\s*url\("fonts\/dm-sans-latin-400-normal\.woff2"\)\s*format\("woff2"\)/.test(dm) && /font-weight:\s*400/.test(dm) && /font-style:\s*normal/.test(dm), `index.html declares no @font-face for DM Sans from fonts/dm-sans-latin-400-normal.woff2, weight 400, normal: ${dm || "(none)"}`);
  ok(faces.length === 2, `index.html declares ${faces.length} font faces, not 2`);
  ok(/<link rel="preload" as="font" type="font\/woff2" crossorigin href="fonts\/dm-sans-latin-400-normal\.woff2">/.test(html), "index.html does not preload fonts/dm-sans-latin-400-normal.woff2 (as a font, crossorigin)");
  const woff2 = path.join(DIST, "fonts/dm-sans-latin-400-normal.woff2");
  const magic = fs.existsSync(woff2) ? fs.readFileSync(woff2).subarray(0, 4).toString("latin1") : "";
  ok(magic === "wOF2", `the DM Sans file is ${magic ? `not WOFF2 (it starts ${JSON.stringify(magic)})` : "not in the build"}`);
  // a thumbnail for every footage the page can show, in the build
  const thumbs = FOOTAGE.map((f) => `thumbs/${f.id}.jpg`);
  const badThumbs = thumbs.filter((t) => {
    const f = path.join(DIST, t);
    return !fs.existsSync(f) || fs.readFileSync(f).subarray(0, 3).toString("hex") !== "ffd8ff";
  });
  ok(thumbs.length === 25 && !badThumbs.length, `${thumbs.length} footage, ${badThumbs.length} thumbnails missing or not JPEG: ${badThumbs.join(", ")}`);
  const extra = fs.existsSync(path.join(DIST, "thumbs")) ? fs.readdirSync(path.join(DIST, "thumbs")).filter((n) => !thumbs.includes(`thumbs/${n}`)) : [];
  ok(!extra.length, `files in the build's thumbs/ that no footage asks for: ${extra.join(", ")}`);
  // the first paint (the inline style) agrees with the stylesheet, which comes after it and has the last word
  ok(html.indexOf("<style>") >= 0 && html.indexOf("<style>") < html.indexOf('<link rel="stylesheet"'), "index.html's inline style comes after the stylesheet: it wins over it");
  const rootVars = Object.fromEntries((cssRules.find((r) => r.sel === ":root")?.decls ?? []).filter(([k]) => k.startsWith("--")));
  const inline = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  const first = /html,body\{background:([^;]+);color:([^;]+);/.exec(inline);
  ok(first && rootVars["--ground"] && first[1] === rootVars["--ground"] && first[2] === rootVars["--text"], `the first paint is ${first?.[1]} on ${first?.[2]}; the stylesheet's ground and text are ${rootVars["--ground"]} and ${rootVars["--text"]}`);
  ok(/body\{font-family:"DM Mono"/.test(inline), "the first paint's typeface is not DM Mono");
  // the layout: the top bar on the bare ground; the centre is the picture's cell, which cuts what
  // overflows it; the frame in it has the picture's shape, centred, covering the cell in fill and
  // inside it in fit; the layers as tall as their rows up to 40 % of the column, then they scroll;
  // the slot under the rows never shrinks (its words are never cut short); the picture's buttons are
  // 36 px squares
  // (the first declaration of each: the laptop's; a phone's and a finger's come after it, in their media queries)
  const declsOf = (sel) => cssRules.filter((r) => r.sel.split(",").map((x) => x.trim()).includes(sel)).flatMap((r) => r.decls);
  const base = (sel, prop) => declsOf(sel).find(([p]) => p === prop)?.[1]?.replace(/,\s*/g, ", ");
  ok(base(".top", "background") === "transparent" && !base(".top", "background-color"), `the top bar has a fill of its own: background ${base(".top", "background")}`);
  ok(base(".stage", "overflow") === "hidden" && base(".stage", "container-type") === "size" && /^(0|0px)$/.test(base(".stage", "min-height") ?? ""), `.stage does not cut what overflows it, is not a size container, or has a least height: overflow ${base(".stage", "overflow")}, container-type ${base(".stage", "container-type")}, min-height ${base(".stage", "min-height")}`);
  ok(!/^(auto|scroll)$/.test(base(".centre", "overflow-y") ?? base(".centre", "overflow") ?? ""), `.centre scrolls (overflow-y ${base(".centre", "overflow-y")}): it holds only the picture`);
  ok(base(".stage-frame", "position") === "absolute" && base(".stage-frame", "left") === "50%" && base(".stage-frame", "top") === "50%" && base(".stage-frame", "transform") === "translate(-50%, -50%)" && /^var\(--aspect\b/.test(base(".stage-frame", "aspect-ratio") ?? ""), `.stage-frame is not centred both ways in the picture's shape: ${JSON.stringify(declsOf(".stage-frame"))}`);
  const cover = base(".stage.is-fill .stage-frame", "width") ?? "", fits = base(".stage.is-fit .stage-frame", "width") ?? "";
  ok(/^max\(100cqw,\s*calc\(100cqh\s*\*\s*var\(--aspect\b/.test(cover), `in fill the frame is not as small as covers the cell (width ${cover || "unset"})`);
  ok(/^min\(100cqw,\s*calc\(100cqh\s*\*\s*var\(--aspect\b/.test(fits), `in fit the frame is not as large as fits the cell (width ${fits || "unset"})`);
  ok(base(".panel-layers", "max-height") === "40%" && /^(auto|scroll)$/.test(base(".layers-rows", "overflow-y") ?? "") && base(".panel-list", "flex") === "1 1 0", `the layers are not at most 40 % of the column with their rows scrolling, the library taking the rest: max-height ${base(".panel-layers", "max-height")}, rows overflow-y ${base(".layers-rows", "overflow-y")}, library flex ${base(".panel-list", "flex")}`);
  const hintFlex = base(".stack-hint", "flex") ?? "";
  const shrink = base(".stack-hint", "flex-shrink") ?? (/^\S+\s+(\S+)/.exec(hintFlex)?.[1] ?? (hintFlex === "none" ? "0" : "1"));
  ok(shrink === "0", `.stack-hint shrinks (flex: ${hintFlex || "unset"}, flex-shrink ${base(".stack-hint", "flex-shrink") ?? "unset"}): its words can be cut short`);
  ok(base(".stage-button", "width") === "36px" && base(".stage-button", "height") === "36px" && base(".stage-button", "border-radius") === "var(--r-small)", `the picture's buttons are not 36 px squares, radius 8: ${JSON.stringify(declsOf(".stage-button"))}`);
  // the mark: a cassette, six faces of a box in its proportions (187 x 103 x 25 mm) placed in 3D from
  // its middle, turning about its upright axis once in 12 s, tilted 24 degrees forward (at rest, at
  // both ends of the turn and in the still pose), each face's
  // back hidden; still, three-quarters on, for reduced motion; gone before the name on a very narrow
  // phone; at most 26 px tall, and the top bar's height what it was (56 px, 48 on a phone)
  step = "the cassette";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    const raw = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const h = Number(/^(\d+(?:\.\d+)?)px$/.exec(C(".cassette", "--cass-h"))?.[1]);
    ok(h > 0 && h <= 26, `the cassette is ${C(".cassette", "--cass-h") || "of no height"}, not at most 26 px tall`);
    ok(C(".cassette", "--cass-w") === "calc(var(--cass-h)*187/103)" && C(".cassette", "--cass-d") === "calc(var(--cass-h)*25/103)", `the cassette's width and depth are ${C(".cassette", "--cass-w")} and ${C(".cassette", "--cass-d")}, not 187 and 25 to its 103`);
    ok(C(".cassette", "width") === "var(--cass-w)" && C(".cassette", "height") === "var(--cass-h)" && /^\d+px$/.test(C(".cassette", "perspective")) && C(".cassette", "pointer-events") === "none", `the cassette's holder: ${JSON.stringify(declsOf(".cassette"))}`);
    ok(C(".cassette-body", "transform-style") === "preserve-3d" && C(".cassette-body", "animation") === "cassette-turn12slinearinfinite", `the cassette's body: transform-style ${C(".cassette-body", "transform-style")}, animation ${C(".cassette-body", "animation")}`);
    ok(/^rotateX\(-24deg\)rotateY\(0(deg)?\)$/.test(C(".cassette-body", "transform")), `the cassette's body at rest is ${C(".cassette-body", "transform") || "not turned"}, not rotateX(-24deg) rotateY(0): not the turn's first pose`);
    ok(/@keyframes\s*cassette-turn\s*\{\s*(from|0%)\s*\{\s*transform:\s*rotateX\(-24deg\)\s*rotateY\(0(deg)?\)\s*;?\s*\}\s*(to|100%)\s*\{\s*transform:\s*rotateX\(-24deg\)\s*rotateY\(360deg\)\s*;?\s*\}/.test(raw), "no @keyframes cassette-turn from rotateX(-24deg) rotateY(0) to rotateX(-24deg) rotateY(360deg)");
    ok(C(".cassette-face", "backface-visibility") === "hidden" && C(".cassette-face", "position") === "absolute", `a face's back is not hidden, or a face is not placed: ${JSON.stringify(declsOf(".cassette-face"))}`);
    const half = (v) => `translateZ(calc(var(--cass-${v})/2))`;
    for (const [face, w, hh, at, turn] of [
      ["front", "w", "h", "", half("d")],
      ["back", "w", "h", "", `rotateY(180deg)${half("d")}`],
      ["left", "d", "h", "left", `rotateY(-90deg)${half("w")}`],
      ["right", "d", "h", "left", `rotateY(90deg)${half("w")}`],
      ["top", "w", "d", "top", `rotateX(90deg)${half("h")}`],
      ["bottom", "w", "d", "top", `rotateX(-90deg)${half("h")}`],
    ]) {
      const sel = `.cassette-${face}`;
      const placed = at === "left" ? C(sel, "left") === "calc((var(--cass-w)-var(--cass-d))/2)" : at === "top" ? C(sel, "top") === "calc((var(--cass-h)-var(--cass-d))/2)" : C(sel, "left") === "0" && C(sel, "top") === "0";
      ok(C(sel, "width") === `var(--cass-${w})` && C(sel, "height") === `var(--cass-${hh})` && C(sel, "transform") === turn && placed, `the ${face} face: ${C(sel, "width")} x ${C(sel, "height")}, ${C(sel, "transform")}, at ${C(sel, "left")} ${C(sel, "top")}`);
    }
    ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^@]*?\.cassette-body\s*\{\s*animation:\s*none\s*;\s*transform:\s*rotateX\(-24deg\)\s*rotateY\(-35deg\)/.test(raw), "with reduced motion the cassette does not stand still three-quarters on");
    ok(/@media\s*\(max-width:\s*339px\)\s*\{\s*\.cassette\s*\{\s*display:\s*none/.test(raw), "on a phone narrower than 340 px the cassette does not go");
    const filled = ["front", "back", "left", "right", "top", "bottom"].filter((f) => base(`.cassette-${f}`, "background") || base(`.cassette-${f}`, "background-color"));
    ok(!filled.length, `faces of the cassette filled by the stylesheet, not drawn: ${filled.join(", ")}`);
    ok(rootVars["--top"] === "56px" && /@media\s*\(max-width:\s*680px\)\s*\{\s*:root\s*\{\s*--top:\s*48px/.test(raw) && C(".top", "padding") === "00014px" && [undefined, "var(--top)"].includes(base(".top", "height")) && !base(".top", "min-height") && !base(".brand", "height") && !base(".brand", "padding"), `the top bar's height changed: --top ${rootVars["--top"]}, padding ${base(".top", "padding")}, height ${base(".top", "height")}`);
  }
  // the picture's loader (stage.tsx, Loader): in the middle of the cell, above the picture and under
  // the buttons, chips and what a view says, taking no pointer; a ring of 44 px (36 on a phone) with a
  // stroke of 2 px, the track a dim grey, the arc the text's colour from the top, round at its ends;
  // fading in and out; a quarter turning while the share is not known, standing and breathing with
  // reduced motion (no turn)
  step = "the loader";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    const raw = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const z = (sel) => Number(base(sel, "z-index"));
    ok(C(".stage-loader", "position") === "absolute" && C(".stage-loader", "left") === "50%" && C(".stage-loader", "top") === "50%" && C(".stage-loader", "transform") === "translate(-50%,-50%)" && C(".stage-loader", "pointer-events") === "none", `the loader is not in the middle of the cell, taking no pointer: ${JSON.stringify(declsOf(".stage-loader"))}`);
    ok(z(".stage-loader") > 0 && [".stage-play", ".stage-corner", ".stage-error", ".stage-notice", ".stage-drop"].every((s) => z(".stage-loader") < z(s)), `the loader's z-index ${z(".stage-loader")} is not above the picture and under the buttons (${z(".stage-play")}), the chips (${z(".stage-corner")}) and what a view says (${z(".stage-error")})`);
    ok(C(".loader-ring", "width") === "44px" && C(".loader-ring", "height") === "44px" && C(".loader-ring", "transform") === "rotate(-90deg)", `the ring is not 44 px, its arc starting at the top: ${JSON.stringify(declsOf(".loader-ring"))}`);
    ok(C(".loader-track", "fill") === "none" && C(".loader-track", "stroke-width") === "2" && C(".loader-track", "stroke") === "var(--fill-strong)" && C(".loader-arc", "stroke") === "var(--text)" && C(".loader-arc", "stroke-linecap") === "round", `the ring's track and arc: ${JSON.stringify([...declsOf(".loader-track"), ...declsOf(".loader-arc")])}`);
    ok(/@media\s*\(max-width:\s*680px\)\s*\{[^@]*?\.loader-ring\s*\{\s*width:\s*36px;\s*height:\s*36px/.test(raw) && /@media\s*\(max-width:\s*680px\)\s*\{[^@]*?\.loader-track,\s*\.loader-arc\s*\{\s*stroke-width:\s*2\.44\s*;?\s*\}/.test(raw), "on a phone the ring is not 36 px with its stroke still 2 px (2.44 of its drawing)");
    ok(/^opacity(0)?\.15sease$/.test(C(".stage-loader", "transition")) && /^stage-loader-in(0)?\.15sease$/.test(C(".stage-loader", "animation")) && C(".stage-loader.is-leaving", "opacity") === "0" && /@keyframes\s*stage-loader-in\s*\{\s*(from|0%)\s*\{\s*opacity:\s*0\s*;?\s*\}\s*\}/.test(raw), `the loader does not fade in and out over 150 ms: ${JSON.stringify([...declsOf(".stage-loader"), ...declsOf(".stage-loader.is-leaving")])}`);
    ok(C(".stage-loader.is-unknown .loader-ring", "animation") === "loader-turn1slinearinfinite" && /@keyframes\s*loader-turn\s*\{\s*(from|0%)\s*\{\s*transform:\s*rotate\(-90deg\)\s*;?\s*\}\s*(to|100%)\s*\{\s*transform:\s*rotate\(270deg\)\s*;?\s*\}\s*\}/.test(raw), `a share not known does not turn once a second from the top: ${C(".stage-loader.is-unknown .loader-ring", "animation")}`);
    ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^@]*?\.stage-loader\.is-unknown\s+\.loader-ring\s*\{\s*animation:\s*loader-breathe\s/.test(raw) && /@keyframes\s*loader-breathe\s*\{\s*(from|0%)\s*\{\s*opacity:\s*1\s*;?\s*\}\s*(to|100%)\s*\{\s*opacity:\s*0?\.35\s*;?\s*\}\s*\}/.test(raw), "with reduced motion a share not known still turns, or does something other than breathe in opacity");
  }
  // the credit: a third cell at the foot of the left column, one line as tall as a panel's head, the
  // library giving up the room; the name a link with a fill under the pointer; on a phone the foot of the page
  step = "the credit";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    const raw = css.replace(/\/\*[\s\S]*?\*\//g, "");
    ok(C(".panel-credit", "flex") === "none" && C(".panel-credit", "height") === "calc(var(--h)+10px)" && C(".panel-credit", "white-space") === "nowrap" && C(".panel-credit", "flex-direction") === "row" && C(".panel-list", "flex").startsWith("11"), `the credit is not one line that keeps its place: ${JSON.stringify(declsOf(".panel-credit"))}`);
    ok(C(".panel-credit", "font-size") === C(".list-title", "font-size") && C(".panel-credit", "letter-spacing") === C(".list-title", "letter-spacing"), `the credit is set at ${C(".panel-credit", "font-size")}, the panels' heads at ${C(".list-title", "font-size")}`);
    ok(C(".credit-by", "color") === "var(--dim)" && C(".credit-link", "color") === "var(--text)", `the credit's colours: ${C(".credit-by", "color")} and ${C(".credit-link", "color")}`);
    ok(/^var\(--fill-hover\)$/.test(C(".credit-link:hover", "background")) && /^var\(--fill-focus\)$/.test(C(".credit-link:focus-visible", "background")) && /^var\(--fill-press\)$/.test(C(".credit-link:active", "background")), "the credit's link has no hover, press or focus fill");
    ok(/@media\s*\(max-width:\s*680px\)\s*\{[^@]*?\.panel-credit\s*\{\s*order:\s*5\s*;\s*margin-top:\s*auto/.test(raw), "on a phone the credit is not put at the foot of the page");
  }
  // the settings head: two rows, the id and the name on one line, never wrapped (an ellipsis and the
  // whole name in its title for one that would not fit), then the arrows and Remove at the right
  step = "the settings head";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    ok(C(".settings-head", "flex-direction") === "column" && C(".settings-head", "gap") === "var(--gap)" && C(".settings-head", "padding") === "005px" && !base(".settings-head", "min-height"), `the settings head is not two rows a step apart: ${JSON.stringify(declsOf(".settings-head"))}`);
    ok(C(".settings-title", "white-space") === "nowrap" && C(".settings-title", "padding") === "04px" && C(".settings-name", "white-space") === "nowrap" && C(".settings-name", "overflow") === "hidden" && C(".settings-name", "text-overflow") === "ellipsis" && C(".settings-name", "min-width") === "0" && !base(".settings-name", "overflow-wrap"), `the name can wrap, or is not cut with an ellipsis: ${JSON.stringify([...declsOf(".settings-title"), ...declsOf(".settings-name")])}`);
    ok(C(".settings-actions", "display") === "flex" && C(".settings-remove", "margin-left") === "auto" && C(".icon-button", "height") === "28px" && C(".text-button", "height") === "28px", `the second row: actions ${JSON.stringify(declsOf(".settings-actions"))}, Remove ${JSON.stringify(declsOf(".settings-remove"))}`);
    // every id and name, as DM Mono draws them (its advance widths, read from the file; the
    // id at 10 px, the name at 12 px in capitals, the body's tracking of 0.33 px after each
    // character, 8 px between), against the room at the narrowest column: 276 px on a laptop less
    // the panel's padding (10 + 10), the title's (4 + 4) and a scrollbar (8); a phone of 320 px less
    // the page's padding (5 + 5) and the same
    // (read from the package's WOFF, the same face and subset as the WOFF2 the page is sent: a WOFF's
    // tables are only deflated, so they can be read here; they are laid end to end, `at` their starts)
    const woff = fs.readFileSync(path.join(DEMO, "../node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff"));
    const tables = [], at = {};
    let end = 0;
    for (let i = 0; i < woff.readUInt16BE(12); i++) {
      const e = 44 + 20 * i, off = woff.readUInt32BE(e + 4), comp = woff.readUInt32BE(e + 8), orig = woff.readUInt32BE(e + 12);
      const raw = woff.subarray(off, off + comp);
      const data = comp < orig ? zlib.inflateSync(raw) : raw;
      at[woff.toString("latin1", e, e + 4)] = end;
      tables.push(data);
      end += data.length;
    }
    const ttf = Buffer.concat(tables);
    const u16 = (o) => ttf.readUInt16BE(o), u32 = (o) => ttf.readUInt32BE(o), i16 = (o) => ttf.readInt16BE(o);
    const upm = u16(at.head + 18), hm = u16(at.hhea + 34);
    let cmap = 0;
    for (let i = 0; i < u16(at.cmap + 2); i++) {
      const r = at.cmap + 4 + 8 * i, o = at.cmap + u32(r + 4);
      if (u16(o) === 4 && (u16(r) === 0 || (u16(r) === 3 && u16(r + 2) === 1))) cmap = o;
    }
    const glyph = (c) => {
      const seg = u16(cmap + 6) / 2, ends = cmap + 14, starts = ends + 2 * seg + 2, deltas = starts + 2 * seg, ranges = deltas + 2 * seg;
      for (let s = 0; s < seg; s++) {
        if (u16(ends + 2 * s) < c) continue;
        const st = u16(starts + 2 * s);
        if (st > c) return 0;
        const ro = u16(ranges + 2 * s), d = i16(deltas + 2 * s);
        if (!ro) return (c + d) & 0xffff;
        const g = u16(ranges + 2 * s + ro + 2 * (c - st));
        return g ? (g + d) & 0xffff : 0;
      }
      return 0;
    };
    const wide = (t, px) => [...t.toUpperCase()].reduce((w, ch) => w + (u16(at.hmtx + 4 * Math.min(glyph(ch.codePointAt(0)), hm - 1)) / upm) * px + 0.03 * 11, 0);
    if (ok(cmap && upm > 0 && EFFECTS.every((e) => [...e.name.toUpperCase()].every((ch) => glyph(ch.codePointAt(0)))), "the font's widths could not be read, or a name has a character the face does not have")) {
      const heads = EFFECTS.map((e) => ({ id: e.id, w: wide(e.id, 10) + 8 + wide(e.name, 12) })).sort((a, b) => b.w - a.w);
      const LAPTOP_ROOM = 276 - 20 - 8 - 8, PHONE_ROOM = 320 - 10 - 20 - 8;
      const cut = (room) => heads.filter((h) => h.w > room).map((h) => `${h.id} (${h.w.toFixed(0)} px)`);
      notes.push(`the settings head: the widest is ${heads[0].id} at ${heads[0].w.toFixed(1)} px; room ${LAPTOP_ROOM} px on a laptop, ${PHONE_ROOM} on a phone of 320: ${cut(LAPTOP_ROOM).length || cut(PHONE_ROOM).length ? `cut with an ellipsis: laptop ${cut(LAPTOP_ROOM).join(", ") || "none"}, phone ${cut(PHONE_ROOM).join(", ") || "none"}` : "every name fits on its line"}`);
    }
  }
  // the two buttons on the picture: they answer the pointer, dip when pressed, and a change of state
  // turns one drawing into the next; 160 to 220 ms, easing out, transforms and opacity only; still
  // (the state changing at once) with reduced motion
  step = "the picture's buttons in motion";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    const raw = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // (the stylesheet is read as built: numbers lose their leading zero, quotes and spaces go where they can)
    const motion = /^(\d*\.?\d+)(m?s)cubic-bezier\(0?\.2,0?\.8,0?\.2,1\)$/.exec((rootVars["--motion"] ?? "").replace(/\s+/g, ""));
    const ms = motion ? Number(motion[1]) * (motion[2] === "s" ? 1000 : 1) : NaN;
    ok(motion && ms >= 160 && ms <= 220, `--motion is "${rootVars["--motion"]}", not 160 to 220 ms on cubic-bezier(0.2, 0.8, 0.2, 1)`);
    const props = (v) => (v ?? "").split(",").map((t) => t.trim().split(/\s+/)[0]);
    ok(props(base(".stage-button", "transition")).join() === "background-color,transform" && /transformvar\(--motion\)/.test(C(".stage-button", "transition")) && /^scale\(0?\.92\)$/.test(C(".stage-button:active", "transform")), `pressed, the button does not dip and spring back: transition ${base(".stage-button", "transition")}, :active ${base(".stage-button:active", "transform")}`);
    ok(props(base(".play-glyph", "transition")).join() === "transform,opacity" && props(base(".fit-arrow", "transition")).join() === "transform,opacity" && C(".play-glyph", "transform-box") === "fill-box" && C(".play-glyph", "transform-origin") === "center", `the icons move by more than transforms and opacity, or not about their middles: ${JSON.stringify(declsOf(".play-glyph"))}`);
    ok(C("[data-play=playing] .play-triangle", "opacity") === "0" && C("[data-play=paused] .play-bars", "opacity") === "0" && /^rotate\(/.test(C("[data-play=playing] .play-triangle", "transform")) && /^rotate\(/.test(C("[data-play=paused] .play-bars", "transform")), "Play and Pause do not turn one into the other (the one not shown, turned and faded)");
    ok(C(".fit-arrow", "transform") === "translate(calc(var(--dx)*var(--nudge)),calc(var(--dy)*var(--nudge)))rotate(var(--turn))" && C("[data-fit=fill]", "--turn") === "180deg" && C("[data-fit]", "--turn") === "0deg" && C("[data-fit]", "--nudge") === "0px", `the arrows do not turn from out to in: ${C(".fit-arrow", "transform")}, in fill --turn ${C("[data-fit=fill]", "--turn")}`);
    ok(/@media\s*\(hover:\s*hover\)\s*\{[^@]*?\[data-play="?paused"?\]:hover\s+\.play-triangle\s*\{\s*transform:\s*translateX?\(1\.5px\)[^@]*?\[data-fit="?fit"?\]:hover\s*\{\s*--nudge:\s*1\.5px[^@]*?\[data-fit="?fill"?\]:hover\s*\{\s*--nudge:\s*-1\.5px/.test(raw), "under a pointer the icons do not answer (the triangle forward, the arrows apart in fit and together in fill)");
    const still = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([^@]*)/.exec(raw)?.[1] ?? "";
    ok(/transition:\s*none\s*!important/.test(still) && /\.stage-button:active\s*\{\s*transform:\s*none/.test(still) && /\[data-fit\]:hover\s*\{\s*--nudge:\s*0px/.test(still) && /\[data-play\]:hover\s+\.play-glyph\s*\{\s*transform:\s*none/.test(still), "with reduced motion the buttons still move (a dip, a nudge), or their changes are not at once");
  }
  // fit and fill changing: the frame's transform eased over 350 ms from its middle, only while the
  // class is on (stage.tsx sets it for a press, and takes it off at the end, on a resize, never else)
  step = "fit and fill changing";
  {
    const C = (sel, prop) => (base(sel, prop) ?? "").replace(/\s+/g, "");
    ok(!base(".stage-frame", "transition") && /^transform0?\.35scubic-bezier\(0?\.65,0,0?\.35,1\)$/.test(C(".stage-frame.is-changing", "transition")), `the frame's size change is not eased only while it changes: .stage-frame transition ${base(".stage-frame", "transition") ?? "none"}, .is-changing ${base(".stage-frame.is-changing", "transition")}`);
  }
  const mono = path.join(DIST, "fonts/dm-mono-latin-400-normal.woff2");
  const head = fs.existsSync(mono) ? fs.readFileSync(mono).subarray(0, 4).toString("latin1") : "";
  ok(head === "wOF2", `the DM Mono file is ${head ? `not WOFF2 (it starts ${JSON.stringify(head)})` : "not in the build"}`);
}

// ================================================================== the page, no WebGL
// ================================================== static: the page's head, its script and its chunks
area = "page";
step = "";
if (part("page")) {
  const meta = (attr, name) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html)?.[1];
  const unescape = (v) => v?.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  // the number in it is counted from the catalogue, as the page counts it
  const DESCRIPTION = `${N} retro video filters that run in your browser: VHS tape, CRT tubes, signal faults, lens and glitch looks. Add your own video, stack filters, export the file.`;
  ok(unescape(meta("name", "description")) === DESCRIPTION, `the description is "${unescape(meta("name", "description"))}", not "${DESCRIPTION}"`);
  ok(unescape(meta("property", "og:description")) === DESCRIPTION && meta("property", "og:title") === /<title>([^<]*)<\/title>/.exec(html)?.[1] && meta("property", "og:title"), `og:title "${meta("property", "og:title")}", og:description "${unescape(meta("property", "og:description"))}"`);
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
  ok(title === "VHS Productions" && meta("property", "og:title") === title && meta("name", "twitter:title") === title, `the title is "${title}", og:title "${meta("property", "og:title")}", twitter:title "${meta("name", "twitter:title")}", not all "VHS Productions"`);
  ok(meta("name", "twitter:card") === "summary_large_image", `twitter:card is "${meta("name", "twitter:card")}", not summary_large_image`);
  ok(!/noindex|nofollow/i.test(html) && !/name="robots"/i.test(html), "index.html still keeps the page from search engines (robots, noindex or nofollow)");
  // the page as a shared link shows it: its address, its name, its picture (app/og.jpg at /og.jpg, in the build at the site's root,
  // a JPEG of 1200 x 630 under 300 KB) and the picture's words
  {
    const SITE = "https://www.vhs.productions/";
    const link = /<link rel="canonical" href="([^"]*)">/.exec(html)?.[1];
    ok(link === SITE && meta("property", "og:url") === SITE, `the canonical address is "${link}", og:url "${meta("property", "og:url")}", not both ${SITE}`);
    ok(meta("property", "og:type") === "website" && meta("property", "og:site_name") === "VHS Productions", `og:type "${meta("property", "og:type")}", og:site_name "${meta("property", "og:site_name")}"`);
    const card = { image: meta("property", "og:image"), width: meta("property", "og:image:width"), height: meta("property", "og:image:height"), type: meta("property", "og:image:type"), alt: unescape(meta("property", "og:image:alt")) };
    ok(card.image === `${SITE}og.jpg` && card.width === "1200" && card.height === "630" && card.type === "image/jpeg" && card.alt?.length > 20, `og:image ${JSON.stringify(card)}`);
    ok(meta("name", "twitter:image") === card.image && unescape(meta("name", "twitter:image:alt")) === card.alt, `twitter:image "${meta("name", "twitter:image")}", twitter:image:alt "${unescape(meta("name", "twitter:image:alt"))}": not og:image's`);
    const jpg = fs.existsSync(path.join(DIST, "og.jpg")) ? fs.readFileSync(path.join(DIST, "og.jpg")) : null;
    // its size from its frame header (SOF0 to SOF15, not the DHT, JPG and DAC markers)
    let size = null;
    for (let i = 2; jpg && i + 9 < jpg.length && jpg[i] === 0xff; i += 2 + jpg.readUInt16BE(i + 2)) {
      const m = jpg[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        size = [jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)];
        break;
      }
    }
    ok(jpg && jpg.subarray(0, 3).toString("hex") === "ffd8ff" && size?.[0] === 1200 && size?.[1] === 630 && jpg.length < 300 * 1024, `og.jpg in the build: ${jpg ? `${size ? size.join(" x ") : "no frame header"}, ${jpg.length} bytes` : "missing"}, not a JPEG of 1200 x 630 under 300 KB`);
  }
  // the icon: named in the head (the SVG, a PNG of 32 for browsers without SVG icons, the phone's
  // 180), in the build at the site's root, each what its name says (magic bytes, size, an opaque
  // PNG for the phone), and what app/icons.mjs draws now from the cassette's shapes
  step = "the icon";
  {
    const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon)"[^>]*>/g)].map((m) => m[0]);
    ok(
      links.join("\n") === ['<link rel="icon" type="image/svg+xml" href="/favicon.svg">', '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">', '<link rel="apple-touch-icon" href="/apple-touch-icon.png">'].join("\n"),
      `the head's icons: ${links.join(" ") || "none"}`,
    );
    const ground = /:root\s*\{[^}]*--ground:\s*(#[0-9a-f]{6})/i.exec(fs.readFileSync(path.join(DEMO, "src/style.css"), "utf8"))?.[1];
    ok(meta("name", "theme-color") === ground, `the theme colour is ${meta("name", "theme-color")}, not the ground ${ground}`);
    const file = (n) => (fs.existsSync(path.join(DIST, n)) ? fs.readFileSync(path.join(DIST, n)) : null);
    const svg = file("favicon.svg")?.toString("utf8") ?? "";
    ok(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+(?:\.\d+)?) \1">/.test(svg) && svg.trimEnd().endsWith("</svg>") && !/<(script|image|foreignObject)|href="(?!#)|url\((?!#)/.test(svg), `favicon.svg is not a square SVG of shapes alone: ${svg.slice(0, 120) || "missing"}`);
    const png = (n, px, opaque) => {
      const b = file(n);
      const sig = b && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const w = sig && b.readUInt32BE(16), h = sig && b.readUInt32BE(20), type = sig && b[25];
      ok(sig && b.toString("latin1", 12, 16) === "IHDR" && w === px && h === px && b[24] === 8 && type === (opaque ? 2 : 6), `${n}: ${b ? (sig ? `${w} x ${h}, colour type ${type}` : "not a PNG") : "missing"}, not ${px} x ${px} ${opaque ? "opaque (RGB)" : "with alpha (RGBA)"}`);
    };
    png("favicon-32.png", 32, false);
    png("apple-touch-icon.png", 180, true);
    const { staleIcons } = await import("../icons.mjs");
    const stale = staleIcons();
    ok(!stale.length, `app/icons/ is not what app/icons.mjs draws from the cassette's shapes now: ${stale.join(", ")} (node app/icons.mjs)`);
    step = "";
  }
  const deploy = fs.readFileSync(path.join(DEMO, "deploy.mjs"), "utf8");
  ok(!/["']X-Robots-Tag["']\s*:|noindex/i.test(deploy), "app/deploy.mjs still sends X-Robots-Tag: noindex");
  // the files whose names do not say what they hold (the grain tiles, JPEGs under .png names): the
  // host's config (hostConfig in app/files.mjs, which app/deploy.mjs writes as config.json) sends them
  // as image/jpeg, by a rule naming exactly them with the cache header of the files beside them and by
  // the API's override of their type; and every picture in the build begins as what it is sent as
  step = "the files' types";
  {
    const { hostConfig, SERVED_AS } = await import("../files.mjs");
    const GRAIN = [1, 2, 3, 4].map((n) => `reel/tex/grain-${n}.png`);
    const served = Object.entries(SERVED_AS).sort();
    ok(served.length === 4 && served.every(([f, t], i) => f === GRAIN[i] && t === "image/jpeg"), `the files sent with a type of their own: ${JSON.stringify(served)}, not the four grain tiles as image/jpeg`);
    const config = hostConfig();
    const routes = config.routes ?? [];
    // a route's src as Vercel reads it: the whole path
    const re = (src) => new RegExp(src.startsWith("^") ? src : `^${src}$`);
    const typed = routes.filter((r) => r.headers?.["Content-Type"]);
    const rule = typed[0];
    const near = ["/reel/tex/grain-5.png", "/reel/tex/grain-10.png", "/reel/tex/grain-1.png.map", "/x/reel/tex/grain-1.png", "/reel/tex/grain-1xpng", "/reel/img/wheel.png", "/textures/scratch.jpg", "/og.jpg", "/favicon-32.png"];
    ok(
      typed.length === 1 && rule.headers["Content-Type"] === "image/jpeg" && rule.continue === true && routes.indexOf(rule) < routes.findIndex((r) => r.handle === "filesystem") && GRAIN.every((f) => re(rule.src).test(`/${f}`)) && !near.some((p) => re(rule.src).test(p)),
      `config.json's rules with a Content-Type: ${JSON.stringify(typed)}; not one, image/jpeg, before the files are served, for exactly the four grain tiles`,
    );
    const cacheBeside = (p) => routes.filter((r) => r.src && !r.headers?.["Content-Type"] && re(r.src).test(p)).map((r) => r.headers?.["Cache-Control"]).at(-1);
    ok(rule && GRAIN.every((f) => rule.headers["Cache-Control"] === cacheBeside(`/${f}`)) && cacheBeside("/reel/tex/grain-1.png") === "public, max-age=2592000", `the grain tiles' cache header in their rule: ${rule?.headers?.["Cache-Control"]}; the files beside them: ${cacheBeside("/reel/tex/grain-1.png")}`);
    const over = Object.entries(config.overrides ?? {}).sort();
    ok(over.length === 4 && over.every(([f, o], i) => f === GRAIN[i] && o.contentType === "image/jpeg" && !o.path), `config.json's overrides: ${JSON.stringify(over)}, not the four grain tiles' type as image/jpeg`);
    const head = (f) => {
      const fd = fs.openSync(f, "r"), b = Buffer.alloc(8);
      fs.readSync(fd, b, 0, 8, 0);
      fs.closeSync(fd);
      return b;
    };
    const jpegHead = (f) => head(path.join(DIST, f)).subarray(0, 3).toString("hex") === "ffd8ff";
    ok(GRAIN.every((f) => fs.existsSync(path.join(DIST, f)) && jpegHead(f)), `the grain tiles in the build: ${GRAIN.map((f) => `${f} ${fs.existsSync(path.join(DIST, f)) ? head(path.join(DIST, f)).subarray(0, 3).toString("hex") : "missing"}`).join(", ")}; not each beginning ff d8 ff`);
    const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
    const pictures = files(DIST).filter((f) => /\.(png|jpg)$/.test(f)).map((f) => path.relative(DIST, f).split(path.sep).join("/"));
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const wrong = pictures.filter((f) => ((SERVED_AS[f] ?? (f.endsWith(".png") ? "image/png" : "image/jpeg")) === "image/jpeg" ? !jpegHead(f) : !head(path.join(DIST, f)).equals(PNG)));
    ok(pictures.length > 100 && !wrong.length, `of the build's ${pictures.length} pictures, these do not begin as what they are sent as: ${wrong.slice(0, 6).join(", ")}`);
    step = "";
  }
  // a phone starts at Fast: index.html's first script, before the page's, puts Fast's query in the address
  const inline = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
  ok(inline && html.indexOf(inline) < html.indexOf('<script type="module"') && /w=640&k=0\.25/.test(inline) && /max-width: 680px/.test(inline) && /vhs-quality/.test(inline), "index.html has no first script that starts a phone at Fast (w=640&k=0.25) unless a quality was chosen");
  // the chunks: every file the script loads is in the build, the export module only by import()
  step = "the chunks";
  const missing = [...lazyChunks, ...staticChunks].filter((c) => !fs.existsSync(path.join(DIST, c)));
  ok(!missing.length, `the page's script loads chunks that are not in the build: ${missing.join(", ")}`);
  ok(EXPORT_CHUNK, `no chunk loaded by import() holds the export module (canExport, probe, exportVideo): import() of ${lazyChunks.join(", ") || "nothing"}`);
  ok(EXPORT_CHUNK && !staticChunks.includes(EXPORT_CHUNK), `the export module (${EXPORT_CHUNK}) is loaded with the page, not when it is needed`);
  const assets = fs.readdirSync(path.join(DIST, path.posix.dirname(script))).map((n) => assetOf(n));
  const strays = assets.filter((a) => a.endsWith(".js") && a !== script && !lazyChunks.includes(a) && !staticChunks.includes(a) && !lazyChunks.some((c) => new RegExp(`"\\./${path.posix.basename(a).replace(/[.]/g, "\\.")}"`).test(fs.readFileSync(path.join(DIST, c), "utf8"))));
  ok(!strays.length, `scripts in the build that nothing loads: ${strays.join(", ")}`);
  const allowed = /^assets\/[a-z][a-z0-9_-]*-[A-Z0-9]{8}\.(js|css)$/;
  ok(assets.every((a) => allowed.test(a)), `files in assets/ that app/deploy.mjs would refuse: ${assets.filter((a) => !allowed.test(a)).join(", ")}`);
}

area = "load";
step = "opening the page with no address: the first screen";
await open("/");
{
  const ids = [...HOME.ids];
  const v = views();
  ok(hash() === "" && !win().location.href.includes("#"), `with no address the page wrote the address ${win().location.href}`);
  ok(layerIds().join("+") === ids.join("+") && selectedLayer() === HOME.selected && controlsOf() === HOME.selected, `with no address the page shows the stack ${layerIds().join("+")} (${selectedLayer()} selected, controls ${controlsOf()}), not ${ids.join("+")} (${HOME.selected})`);
  ok(footageNow() === HOME.footage && chosenNow() === HOME.footage, `with no address the page is on ${footageNow()} (the visitor's footage ${chosenNow()}), not ${HOME.footage}`);
  ok(v.engine?.layers.map((l) => l.effect.id).join("+") === ids.filter((id) => BY_ID.get(id).renderer === "engine").join("+") && v.reel?.layers.map((l) => l.effect.id).join("+") === ids.filter((id) => BY_ID.get(id).renderer === "reel").join("+") && playState() === "playing", `with no address the views are given ${v.engine?.layers.map((l) => l.effect.id).join("+")} and ${v.reel?.layers.map((l) => l.effect.id).join("+")}, ${playState()}`);
  ok(!message(), `with no address the line at the foot of the layers says "${message()}"`);
  // its settings: the portable set's Closer at 0 (the filter's own default is 0.6), every other at its default
  const e03 = v.engine?.layers.find((l) => l.effect.id === "E03");
  ok(JSON.stringify(HOME.params) === '{"E03":{"closer":0}}' && e03?.params.closer === 0 && BY_ID.get("E03").params.find((p) => p.key === "closer")?.value === 0.6 && atHome(v.engine?.layers) && atHome(v.reel?.layers), `with no address the views are given ${[...(v.engine?.layers ?? []), ...(v.reel?.layers ?? [])].map((l) => `${l.effect.id} ${JSON.stringify(l.params)}`).join(", ")}: not E03 at Closer 0 and the rest at their defaults`);
}
// the parts start from one filter alone
step = "opening the page on one filter";
await open("/#A13");
ok(hash() === "#A13" && layerIds().join() === "A13" && controlsOf() === "A13" && $("[data-about]")?.getAttribute("data-about") === "A13", `#A13 shows ${hash()}: the stack ${layerIds().join("+")}, controls ${controlsOf()}`);

// ------------------------------------------------------------------------------- the list
if (part("list"))
  await guard(async () => {
    area = "list";
    step = "";
    const sections = $$(".list .group");
    ok(sections.length === 6, `${sections.length} groups, not 6`);
    sections.forEach((s, i) => {
      const [letter, title] = GROUPS[i] ?? [];
      ok(text($(".group-letter", s)) === letter && text($(".group-name", s)) === title, `group ${i + 1} is "${text($(".group-title", s))}", not "${letter} ${title}"`);
      const ids = $$("[data-row]", s).map((r) => r.getAttribute("data-row"));
      ok(ids.length && ids.every((id) => id[0] === letter), `group ${letter} holds ${ids.filter((id) => id[0] !== letter).join(", ") || "nothing"}`);
    });
    ok(rows().length === N, `${rows().length} rows, not ${N}`);
    ok(rows().join(" ") === IDS.join(" "), `the rows are not the catalogue's, by group and number: ${rows().join(" ")}`);
    ok(text($(".panel-list .list-label")) === "Filters" && text($("[data-count]")) === String(N), `the list is headed "${text($(".panel-list .list-label"))} ${text($("[data-count]"))}", not "Filters ${N}"`);
    ok($("[data-filter]")?.getAttribute("placeholder") === "Search", `the search field says "${$("[data-filter]")?.getAttribute("placeholder")}", not "Search"`);
    for (const r of $$("[data-row]")) {
      const e = BY_ID.get(r.getAttribute("data-row"));
      if (!e) continue;
      ok(text($(".row-id", r)) === e.id && text($(".row-name", r)) === e.name, `row ${e.id} reads "${text($(".row-id", r))} ${text($(".row-name", r))}", not "${e.id} ${e.name}"`);
      ok($(`[data-add="${e.id}"]`, boxOf(r)), `row ${e.id} has no "+"`);
    }
    // what is gone from the first site, and the buttons there are
    step = "the page's controls";
    ok(!$$("select").length, `${$$("select").length} <select> elements in the page`);
    ok(!$$("textarea").length, "a text area (the notes field) is in the page");
    const btn = $$("button");
    const gone = btn.filter((b) => /copy|compare|note/i.test(text(b)) || /copy|compare|note/i.test(b.getAttribute("title") ?? "") || /copy|compare|note/i.test(b.getAttribute("aria-label") ?? ""));
    ok(!gone.length, `buttons of the first site are still there: ${gone.map((b) => text(b) || b.getAttribute("title")).join(", ")}`);
    ok(!$(".notes, .flash, [data-note], [data-copy], [data-compare]"), "an element of the notes, the copy buttons or Compare is still there");
    const words = $$("button.bar-button").map(text);
    ok(words.join(",") === "Upload,Export", `the buttons with words are ${words.join(",")}, not Upload, Export`);
    ok($("[data-upload]")?.getAttribute("aria-label") === "Upload a video" && $("[data-upload-tile]")?.getAttribute("aria-label") === "Upload a video" && text($("[data-upload-tile]")) === "Upload", `Upload in the top bar is named "${$("[data-upload]")?.getAttribute("aria-label")}", the first cell reads "${text($("[data-upload-tile]"))}" (named "${$("[data-upload-tile]")?.getAttribute("aria-label")}")`);
    // Reset and Clear in the head of the layers; on the picture, Play/Pause and fit/fill: icons, no words
    const head = $("[data-stack] .layers-head");
    ok(head && text($("[data-reset]", head)) === "Reset" && text($("[data-clear]", head)) === "Clear" && $("[data-reset]").localName === "button" && $("[data-clear]").localName === "button", "Reset and Clear are not buttons in the head of the layers");
    ok(text($(".list-label", head)) === "Layers" && text($("[data-layers-count]", head)) === "1", `the layers are headed "${text($(".list-label", head))} ${text($("[data-layers-count]", head))}", not "Layers 1"`);
    for (const sel of ["[data-play]", "[data-fit]"]) {
      const b = $(sel);
      ok(b?.localName === "button" && b.matches(".stage-button") && b.closest("[data-stage]") && !b.closest("[data-frame]") && text(b) === "" && $("svg", b) && b.getAttribute("aria-label"), `${sel} is not an icon button on the picture's cell (outside its frame), named by aria-label: ${b?.outerHTML?.slice(0, 160)}`);
    }
    ok(!$(".transport, .dock, [data-transport]"), "the transport or the bar under the picture is still there");
    // the mark before the name: a box of six faces, hidden from assistive tech, nothing in it to focus
    // or press; each face drawn from its shapes (cassette-shapes.ts: one element a shape, in order, its
    // role and fill); the fills by role: the shell dark, the edges lighter and the faces turned away
    // darker, the windows and holes the ground, the hubs the interface's light grey, the label the
    // stylesheet's cream, no other colour; two windows on the front, one in each half; the label on
    // the top edge, nearly its length; no shape under 1 px at the mark's size
    step = "the cassette";
    {
      const brand = $("[data-top] .brand");
      const cas = $("[data-cassette]");
      ok(brand && brand.firstElementChild === cas && cas?.nextElementSibling?.matches(".wordmark") && text($(".wordmark")) === "VHS.PRODUCTIONS", `the cassette is not just before the wordmark in the top bar: ${brand?.outerHTML?.slice(0, 120)}`);
      ok(cas?.getAttribute("aria-hidden") === "true" && !$("a, button, input, [tabindex], [role]", cas) && $$("svg", cas).every((s) => s.getAttribute("focusable") === "false"), "the cassette is not hidden from assistive tech, or holds something to focus");
      const faces = $$(".cassette-body > .cassette-face", cas).map((f) => [...f.classList].find((c) => c !== "cassette-face"));
      ok(faces.sort().join(",") === "cassette-back,cassette-bottom,cassette-front,cassette-left,cassette-right,cassette-top", `the cassette's faces are ${faces.join(",")}`);
      const root = Object.fromEntries(cssRules.find((r) => r.sel === ":root")?.decls ?? []);
      const fillOf = (el) => /(?:^|;)\s*fill:\s*([^;]+?)\s*(?:;|$)/.exec(el.getAttribute("style") ?? "")?.[1]?.toLowerCase();
      // the markup is the shapes, face by face
      const unlike = [];
      for (const [name, face] of Object.entries(CASSETTE_FACES)) {
        const svg = $(`.cassette-${name} > svg`, cas);
        const els = svg ? [...svg.children] : [];
        const bad = !svg ? "no drawing" : svg.getAttribute("viewBox") !== `0 0 ${face.w} ${face.h}` ? `viewBox ${svg.getAttribute("viewBox")}` : els.length !== face.shapes.length ? `${els.length} elements for ${face.shapes.length} shapes` : els.map((el, i) => (el.getAttribute("data-role") !== face.shapes[i].role || fillOf(el) !== CASSETTE_TONES[face.shapes[i].tone].toLowerCase() ? `${i}: ${el.getAttribute("data-role")} ${fillOf(el)}` : "")).filter(Boolean).join(", ");
        if (bad) unlike.push(`${name} (${bad})`);
      }
      ok(!unlike.length, `faces of the cassette not drawn from their shapes: ${unlike.join("; ")}`);
      // the fills by role
      const fills = new Map();
      for (const el of $$("[data-role]", cas)) fills.set(el.getAttribute("data-role"), [...(fills.get(el.getAttribute("data-role")) ?? []), fillOf(el)]);
      const one = (role) => ((f) => (f.length && f.every((v) => v === f[0]) ? f[0] : undefined))(fills.get(role) ?? []);
      const isGrey = (v) => /^#([0-9a-f]{2})\1\1$/.test(v ?? "");
      const lvl = (v) => (isGrey(v) ? parseInt(v.slice(1, 3), 16) : NaN);
      const shell = one("shell"), ground = root["--ground"]?.toLowerCase();
      const LIGHTS = ["--light", "--light-hover", "--light-press", "--light-focus"].map((k) => root[k]?.toLowerCase());
      const wrong = [];
      const want = (role, test, why) => {
        if (!test(one(role))) wrong.push(`${role} ${(fills.get(role) ?? ["none"]).join("/")} (${why})`);
      };
      want("shell", (v) => lvl(v) >= 0x2b && lvl(v) <= 0x34, "a dark grey, #2b2b2b to #343434");
      for (const r of ["window", "panel-hole", "spindle-hole", "seam"]) want(r, (v) => v === ground, "the ground");
      for (const r of ["hub", "tooth", "spindle-hub"]) want(r, (v) => LIGHTS.includes(v) && v === one("hub"), "the interface's light grey, one for all hubs");
      want("panel", (v) => lvl(v) !== lvl(shell) && Math.abs(lvl(v) - lvl(shell)) <= 16, "a tone off the shell");
      for (const r of ["spine", "door-line", "screw"]) want(r, (v) => lvl(v) > lvl(shell), "lighter than the shell");
      for (const r of ["end", "door"]) want(r, (v) => lvl(v) < lvl(shell) && lvl(v) > lvl(ground), "darker than the shell");
      want("tape", (v) => lvl(v) > lvl(ground) && lvl(v) < lvl(shell), "between the window and the shell");
      want("print", (v) => lvl(v) <= lvl(shell), "dark");
      want("label", (v) => v === "var(--cass-label)", "the stylesheet's --cass-label");
      const odd = [...fills.values()].flat().filter((v) => !isGrey(v) && v !== "var(--cass-label)");
      ok(!wrong.length && !odd.length, `the cassette's fills: ${[...wrong, ...odd.map((v) => `${v} is not a grey`)].join("; ")}`);
      const cream = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(root["--cass-label"] ?? "");
      ok(cream && cream.slice(1).every((c) => parseInt(c, 16) >= 0xc0), `the label's --cass-label is ${root["--cass-label"]}, not a light colour of the :root`);
      // two windows on the front, one in each half, a hub in each and the tape round the left one; the label on the top edge only
      const front = $(".cassette-front", cas), top = $(".cassette-top", cas);
      const xs = $$('[data-role="window"]', front).map((el) => Number(/^M\s*([\d.]+)/.exec(el.getAttribute("d") ?? "")?.[1] ?? el.getAttribute("x")));
      ok(xs.length === 2 && xs.filter((x) => x < 93.5).length === 1 && $$('[data-role="hub"]', front).length === 2 && $$('[data-role="tape"]', front).length === 1 && $$('[data-role="panel"]', front).length === 1 && $$('[data-role="panel-hole"]', front).length === 1 && $$('[data-role="door-line"]', front).length === 1, `the front: windows at ${xs.join(", ")}, ${$$('[data-role="hub"]', front).length} hubs, ${$$('[data-role="tape"]', front).length} tape, ${$$('[data-role="panel"]', front).length} panel`);
      const label = $('[data-role="label"]', top);
      ok(label && $$('[data-role="label"]', cas).length === 1 && Number(label.getAttribute("width")) >= 0.9 * 187 && [2, 3].includes($$('[data-role="print"]', top).length), `the spine's label: ${label ? `${label.getAttribute("width")} mm long on the top edge` : "not on the top edge"}, ${$$('[data-role="print"]', top).length} marks for the print, ${$$('[data-role="label"]', cas).length} labels in all`);
      ok($$('[data-role="spindle-hole"]', $(".cassette-back", cas)).length === 2 && $$('[data-role="screw"]', $(".cassette-back", cas)).length >= 4, "the back has not its two spindle holes and its screws");
      // the floor: at the mark's height, no shape shows under 1 px
      const ch = cssRules.flatMap((r) => (r.sel === ".cassette" ? r.decls : [])).find(([p]) => p === "--cass-h")?.[1];
      const S = Number(/^(\d+(?:\.\d+)?)px$/.exec(ch ?? "")?.[1]) / 103;
      const thin = Object.entries(CASSETTE_FACES).flatMap(([name, face]) => face.shapes.filter((s) => !(cassetteSmallest(s) * S >= 1)).map((s) => `${name} ${s.role} ${(cassetteSmallest(s) * S).toFixed(2)} px`));
      ok(S > 0 && !thin.length, `parts of the cassette's drawings under 1 px at ${ch}: ${thin.join(", ")}`);
    }
    // the credit: the last cell of the left column, under the library: "Created by @dmitrykurash", the
    // name a link to the X account that opens apart, reachable by keyboard
    step = "the credit";
    {
      const left = $("[data-left]");
      const cr = $("[data-credit]");
      ok(cr && left?.lastElementChild === cr && cr.matches(".panel.panel-credit") && cr.previousElementSibling?.matches(".panel-list"), `the credit is not the last cell of the left column, under the library: ${[...(left?.children ?? [])].map((c) => c.className).join(" | ")}`);
      ok(text(cr).toUpperCase() === "CREATED BY @DMITRYKURASH" && text($(".credit-by", cr)).toUpperCase() === "CREATED BY", `the credit reads "${text(cr)}"`);
      const links = $$("a", cr);
      const a = links[0];
      ok(links.length === 1 && a.getAttribute("href") === "https://x.com/dmitrykurash" && a.getAttribute("target") === "_blank" && a.getAttribute("rel") === "noopener noreferrer", `the credit's link: ${a?.outerHTML?.slice(0, 200)}`);
      ok(a?.matches(".credit-link") && text(a).toUpperCase() === "@DMITRYKURASH" && a.getAttribute("aria-label") === "Dmitry Kurash on X" && !a.hasAttribute("tabindex") && !a.closest("[inert]"), "the credit's link is not the name, labelled for a screen reader and reachable by keyboard");
    }
    const odd = btn.filter((b) => !b.matches(".dropdown-bar, .switch, .row-add, .layer-remove, .bar-button, .stage-button, .footage-tile, .footage-upload, .footage-fold, .footage-remove, .icon-button, .text-button, .export-close, .tab"));
    ok(!odd.length, `buttons of no known kind: ${odd.map((b) => b.outerHTML.slice(0, 80)).join("; ")}`);
    // no button inside a button: a row's "+" and a layer's "x" stand beside its main part, in its container
    step = "buttons inside buttons";
    const pressable = "button, [role=button], [role=switch], [role=option], a[href]";
    const nested = $$(pressable).filter((el) => el.parentElement?.closest(pressable));
    ok(!nested.length, `${nested.length} buttons inside buttons: ${nested.slice(0, 3).map((el) => el.outerHTML.slice(0, 90)).join("; ")}`);
    for (const r of $$("[data-row]").slice(0, 3)) {
      const id = r.getAttribute("data-row"), plus = $(`[data-add="${id}"]`);
      ok(r.getAttribute("role") === "button" && r.getAttribute("tabindex") === "0" && plus?.localName === "button" && plus.parentElement === r.parentElement && r.parentElement.matches('.row[draggable="true"]'), `row ${id}: its main part and its "+" are not siblings in a draggable .row`);
    }
    ok($("[data-quality]")?.matches(".dropdown") && !$("[data-quality] select"), "Quality is not one of the page's own dropdowns");
    // the "+" of a row adds to the stack; the "+" key on a focused row too
    step = '"+" on row B01, then the + key on row C02';
    await addRow("B01");
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "B01", `after "+" on B01 the stack is ${layerIds().join("+")}, ${selectedLayer()} selected`);
    ok(marked(rowOf("B01"), "data-applied") && boxOf(rowOf("B01")).classList.contains("is-applied") && marked(rowOf("A13"), "data-applied"), "the applied rows are not marked");
    ok(boxOf(rowOf("B01")).classList.contains("is-selected") && !boxOf(rowOf("A13")).classList.contains("is-selected"), "the selected row is not marked, or another is");
    ok(!marked(rowOf("C02"), "data-applied"), "a row not applied is marked");
    rowOf("C02").focus();
    await key("+", rowOf("C02"));
    ok(layerIds().join("+") === "A13+B01+C02" && selectedLayer() === "C02", `the + key on row C02 made the stack ${layerIds().join("+")}`);
    await expectAddress("#A13+B01+C02");
    for (const r of $$("[data-layer]")) {
      const id = r.getAttribute("data-layer"), x = $(`[data-remove="${id}"]`);
      ok(r.getAttribute("role") === "button" && r.getAttribute("tabindex") === "0" && x?.localName === "button" && x.parentElement === r.parentElement && r.parentElement.matches('.layer[draggable="true"]'), `layer ${id}: its main part and its "x" are not siblings in a draggable .layer`);
    }
    step = "Enter on the row of an applied filter";
    await key("Enter", rowOf("A13"));
    ok(layerIds().join("+") === "A13+B01+C02" && selectedLayer() === "A13", `Enter on row A13 (applied) made the stack ${layerIds().join("+")} with ${selectedLayer()} selected, not A13+B01+C02 with A13`);
    step = "Enter on a row not applied, with three layers: it is added";
    await key("Enter", rowOf("C06"));
    ok(layerIds().join("+") === "A13+B01+C02+C06" && selectedLayer() === "C06", `Enter on row C06 made the stack ${layerIds().join("+")}, not A13+B01+C02+C06`);
    step = "Clear, then Enter on a row not applied: it is shown alone";
    await click($("[data-clear]"), "Clear");
    await key("Enter", rowOf("D01"));
    ok(layerIds().join("+") === "D01", `Enter on row D01 made the stack ${layerIds().join("+")}, not D01 alone`);
    ok(!marked(rowOf("B01"), "data-applied") && !marked(rowOf("A13"), "data-applied"), "rows of filters taken off are still marked applied");
    rowOf("C02").blur();
  });

// -------------------------------------------------------------------------------- filter
if (part("filter"))
  await guard(async () => {
    area = "filter";
    await follow("#A13");
    const box = $("[data-filter]");
    for (const q of ["dither", "tape", "D0", "chromatic", "zzz"]) {
      step = `searching for "${q}"`;
      await setValue(box, q);
      const want = EFFECTS.filter((e) => matches(e, q)).map((e) => e.id);
      ok(rows().join(",") === want.join(","), `the list shows ${rows().join(",")}; expected ${want.join(",")}`);
      ok(text($("[data-count]")) === `${want.length} of ${N}`, `the count says "${text($("[data-count]"))}", not "${want.length} of ${N}"`);
      const groups = $$(".list .group").map((g) => text($(".group-letter", g)));
      ok(groups.join("") === [...new Set(want.map((id) => id[0]))].join(""), `the groups shown are ${groups.join("")}`);
      if (!want.length) ok(text($(".list-none")) === "Nothing matches.", "no 'Nothing matches.'");
      ok(want.length < N, `"${q}" did not narrow the list`);
      ok(layerIds().join() === "A13", `searching changed the stack to ${layerIds().join("+")}`);
    }
    // what a visitor cannot read is not searched: the film a filter was made for
    for (const e of EFFECTS.filter((x) => x.film).slice(0, 1)) {
      step = `searching for the film ${e.film}`;
      await setValue(box, e.film);
      const want = EFFECTS.filter((x) => matches(x, e.film)).map((x) => x.id);
      ok(rows().join(",") === want.join(","), `"${e.film}" finds ${rows().join(",")}; by what a visitor reads, ${want.join(",") || "nothing"}`);
    }
    step = "Escape in the search field";
    box.focus();
    await key("Escape", box);
    ok(box.value === "" && rows().length === N && text($("[data-count]")) === String(N), `Escape: the field holds "${box.value}", ${rows().length} rows, "${text($("[data-count]"))}"`);
    box.blur();
  });

// ------------------------------------------- every effect alone: its row, its controls, its address
if (part("effects"))
  await guard(async () => {
    area = "effects";
    step = "pausing";
    await open("/#A01");
    // paused: a playing Player draws its composition sixty times a second, which in an emulation is
    // all the machine does (playing is checked in the parts that draw)
    await pause();
    let prev = "A01";
    for (const e of EFFECTS) {
      if (!pick(e)) continue;
      area = `effect ${e.id}`;
      const started = Date.now();
      // ---- by a click on its row
      step = `a click on row ${e.id} (from ${prev})`;
      const had = chosenNow();
      await clickRow(e.id);
      await showing([e.id], e.id);
      ok(layerIds().join("+") === e.id, `the stack is ${layerIds().join("+")}, not ${e.id} alone`);
      ok(selectedLayer() === e.id, `the selected layer is ${selectedLayer()}`);
      ok(boxOf(rowOf(e.id))?.classList.contains("is-selected") && marked(rowOf(e.id), "data-applied"), "its row is not marked selected and applied");
      const appliedRows = $$("[data-row]").filter((r) => marked(r, "data-applied")).length;
      ok(appliedRows === 1, `${appliedRows} rows are marked applied`);
      ok($("[data-about]")?.getAttribute("data-about") === e.id && text($(".settings-name")) === e.name && $(".settings-name")?.getAttribute("title") === e.name && text($(".settings-id")) === e.id, `the settings are headed "${text($(".settings-title"))}", the description is of ${$("[data-about]")?.getAttribute("data-about")}`);
      ok(text($(".about-text")) === e.about.replace(/\s+/g, " ").trim(), `the description reads "${text($(".about-text")).slice(0, 80)}"`);
      ok(text($(".about-note")) === (e.note ?? "").replace(/\s+/g, " ").trim(), `the note under the description is "${text($(".about-note"))}"`);
      ok(hint() === "Drop more filters to apply", `the layers' hint says "${hint()}"`);
      checkControls(e, {});
      checkViews([e.id]);
      // the footage it offers; shown on the footage the visitor had, if it can use it, else on its own, saying why
      const choices = choicesOf([e.id]);
      const on = fitOf([e.id], had);
      ok(footageNow() === on && chosenNow() === (had || (choices.length ? on : "")), `the footage is ${footageNow()}, not ${on}; the visitor's is ${chosenNow()}, not ${had} as before`);
      const why = standInSays([e.id], had);
      if (why) ok(message() === why, `on its own footage the line says "${message()}", not "${why}"`);
      else ok(!/comes back/.test(message()), `on the visitor's footage the line still says "${message()}"`);
      checkPicker([e.id]);
      await expectAddress(solo(e, {}, on));
      // (the rest from its own footage, as a link to it opens)
      if (choices.length && footageNow() !== e.footage) await pickFootage(e.footage);

      // ---- every range: keys, the pointer, a double click
      for (const p of e.params.filter((x) => x.type === "range")) {
        const el = () => ctl(p.key);
        if (!el()) continue;
        step = `${e.id} ${p.key}: keys`;
        el().focus();
        await key("End");
        ok(valueOf(p) === p.max && text($("[data-value]", el())) === showValue(p, p.max), `End: ${p.key} shows ${valueOf(p)} ("${text($("[data-value]", el()))}"), not ${p.max}`);
        await key("Home");
        ok(valueOf(p) === p.min, `Home: ${p.key} shows ${valueOf(p)}, not ${p.min}`);
        let v = snap(p, p.min + stepOf(p));
        await key("ArrowRight");
        ok(valueOf(p) === v, `ArrowRight from the minimum: ${valueOf(p)}, not ${v}`);
        v = snap(p, v + 10 * stepOf(p));
        await key("ArrowUp", undefined, { shiftKey: true });
        ok(valueOf(p) === v, `Shift+ArrowUp: ${valueOf(p)}, not ${v}`);
        v = snap(p, v - stepOf(p));
        await key("ArrowLeft");
        ok(valueOf(p) === v, `ArrowLeft: ${valueOf(p)}, not ${v}`);
        ok(controlsOf() === e.id && layerIds().join() === e.id, "an arrow on the slider went to the list");
        step = `${e.id} ${p.key}: the pointer`;
        // the bar is 960 wide (stubbed): its track runs from 7.5 to 952.5 px
        const xOf = (f) => 7.5 + f * 945;
        pointer(el(), "pointerdown", xOf(0.5));
        await settle();
        const mid = snap(p, p.min + 0.5 * (p.max - p.min));
        ok(valueOf(p) === mid, `a press half way along: ${valueOf(p)}, not ${mid}`);
        ok(el().classList.contains("is-dragging") && doc().documentElement.classList.contains("is-sliding"), "pressed, the slider is not marked as dragged");
        pointer(el(), "pointermove", xOf(1.2));
        await settle();
        ok(valueOf(p) === p.max, `dragged past the right end: ${valueOf(p)}, not ${p.max}`);
        pointer(el(), "pointermove", -40);
        await settle();
        ok(valueOf(p) === p.min, `dragged past the left end: ${valueOf(p)}, not ${p.min}`);
        pointer(el(), "pointermove", xOf(0.3) + 0.37);
        await settle();
        const at = snap(p, p.min + ((xOf(0.3) + 0.37 - 7.5) / 945) * (p.max - p.min));
        ok(valueOf(p) === at, `dragged to 30%: ${valueOf(p)}, not ${at} (on the steps)`);
        pointer(el(), "pointerup", xOf(0.3));
        await settle();
        ok(!el().classList.contains("is-dragging") && !doc().documentElement.classList.contains("is-sliding"), "let go, the slider is still marked as dragged");
        ok(!$(".slider-input", el()), "a press and drag that began on the bar opened the value for typing");
        step = `${e.id} ${p.key}: a double click`;
        el().dispatchEvent(new (win().MouseEvent)("dblclick", { bubbles: true }));
        await settle();
        ok(valueOf(p) === p.value, `a double click put back ${valueOf(p)}, not the default ${p.value}`);
        el().blur();
      }

      // ---- every dropdown: by the pointer, by keys, Escape, a press elsewhere
      for (const p of e.params.filter((x) => x.type === "select")) {
        const el = () => ctl(p.key);
        if (!el()) continue;
        step = `${e.id} ${p.key}: open`;
        ok(!$("select", el()), `${p.key} is a <select>`);
        const offered = await openDropdown(el());
        ok(offered.join(",") === p.options.map((o) => o.value).join(","), `${p.key} offers ${offered.join(",")}, not ${p.options.map((o) => o.value).join(",")}`);
        ok(el().classList.contains("is-open") && $("button", el()).getAttribute("aria-expanded") === "true", "open, it is not marked open");
        ok($(`[data-option="${p.value}"]`, el())?.getAttribute("aria-selected") === "true", "the current option is not marked");
        ok(doc().activeElement === $('[role="listbox"]', el()), "open, the keys do not go to its list");
        $$("[data-option]", el()).forEach((o, i) => ok(text(o) === p.options[i]?.label, `option ${i + 1} reads "${text(o)}", not "${p.options[i]?.label}"`));
        for (const o of p.options) {
          step = `${e.id} ${p.key}: a click on ${o.value}`;
          await choose(el(), o.value);
          ok(valueOf(p) === o.value, `chose ${o.value}: it shows ${valueOf(p)}`);
          ok(!$("[data-option]", el()), "choosing did not close it");
        }
        await choose(el(), p.value);
        step = `${e.id} ${p.key}: keys`;
        $("button", el()).focus();
        await key("ArrowDown");
        ok($("[data-option]", el()), "ArrowDown on the bar did not open it");
        const i0 = p.options.findIndex((o) => o.value === p.value);
        await key("ArrowDown");
        const want = p.options[Math.min(p.options.length - 1, i0 + 1)].value;
        ok($(".dropdown-option.is-active", el())?.getAttribute("data-option") === want, `ArrowDown in the list made ${$(".dropdown-option.is-active", el())?.getAttribute("data-option")} active, not ${want}`);
        await key("Enter");
        ok(valueOf(p) === want && !$("[data-option]", el()), `Enter chose ${valueOf(p)}, not ${want}, or left it open`);
        ok(doc().activeElement === $("button", el()), "after choosing, the focus is not back on its bar");
        await key("ArrowDown");
        await key("Home");
        ok($(".dropdown-option.is-active", el())?.getAttribute("data-option") === p.options[0].value, "Home did not go to the first option");
        await key("Escape");
        ok(!$("[data-option]", el()) && valueOf(p) === want, `Escape: the list is ${$("[data-option]", el()) ? "open" : "closed"} and it shows ${valueOf(p)}`);
        step = `${e.id} ${p.key}: a click elsewhere`;
        await openDropdown(el());
        await mouse($("[data-about]") ?? doc().body, "the description");
        ok(!$("[data-option]", el()), "a click elsewhere did not close it");
        await choose(el(), p.value);
        $("button", el())?.blur();
      }

      // ---- every switch
      for (const p of e.params.filter((x) => x.type === "toggle")) {
        step = `${e.id} ${p.key}: switched`;
        await click(ctl(p.key), `switch ${p.key}`);
        ok(valueOf(p) === !p.value && ctl(p.key)?.classList.contains("is-on") === !p.value, `switched, it shows ${valueOf(p)}`);
        await click(ctl(p.key), `switch ${p.key}`);
        ok(valueOf(p) === p.value, `switched back, it shows ${valueOf(p)}`);
      }

      // ---- all set away from their defaults: the address; then Reset
      if (e.params.length) {
        step = `${e.id}: every parameter away from its default`;
        const changed = {};
        for (const p of e.params) {
          const el = ctl(p.key);
          if (!el) continue;
          if (p.type === "range") {
            el.focus();
            await key(p.value === p.max ? "Home" : "End");
            changed[p.key] = p.value === p.max ? p.min : p.max;
            el.blur();
          } else if (p.type === "select") {
            const o = p.options.find((x) => x.value !== p.value);
            if (o) {
              await choose(el, o.value);
              changed[p.key] = o.value;
            }
          } else {
            await click(el);
            changed[p.key] = !p.value;
          }
        }
        await expectAddress(solo(e, changed));
        step = `${e.id}: Reset`;
        await click($("[data-reset]"), "Reset");
        ok(playState() === "playing", `after Reset the picture is ${playState()}, not playing`);
        ok(layerIds().join() === e.id, `after Reset the stack is ${layerIds().join("+")}`);
        checkControls(e, {}, "after Reset ");
        await expectAddress(`#${e.id}`, "after Reset");
        await pause();
      }
      // ---- other footage: one of each kind it takes
      if (choices.length) {
        for (const kind of e.footageKinds) {
          const other = FOOTAGE.find((x) => x.kind === kind && x.id !== e.footage);
          step = `${e.id}: footage ${other.id}`;
          await pickFootage(other.id);
          ok(footageNow() === other.id, `the footage is ${footageNow()}, not ${other.id}`);
          // (the address of footage chosen: for the first effect of each side here; every stack's in "random")
          if (e === EFFECTS.find((x) => x.renderer === e.renderer && pick(x))) await expectAddress(solo(e, {}, other.id));
        }
        await pickFootage(e.footage);
      }
      // ---- by address, from another effect
      step = `#${e.id} followed from #${prev}`;
      await follow(`#${prev}`);
      await showing([prev]);
      await follow(`#${e.id}`);
      await showing([e.id], e.id);
      ok(layerIds().join() === e.id && selectedLayer() === e.id, `#${e.id} shows the stack ${layerIds().join("+")}`);
      checkControls(e, {}, "by address: ");
      checkViews([e.id]);
      if (choices.length) ok(footageNow() === e.footage, `by address the footage is ${footageNow()}, not ${e.footage}`);
      // ---- every range by address: at its ends, a step in from each, and between two steps
      const ranges = e.params.filter((p) => p.type === "range");
      if (ranges.length) {
        const sets = [
          ["at their minimum", (p) => [p.min, p.min]],
          ["at their maximum", (p) => [p.max, p.max]],
          ["a step in from either end", (p, i) => (i % 2 ? [snap(p, p.max - stepOf(p)), snap(p, p.max - stepOf(p))] : [snap(p, p.min + stepOf(p)), snap(p, p.min + stepOf(p))])],
          ["between two steps", (p) => [Number((p.min + 1.4 * stepOf(p)).toFixed(dec(p) + 2)), snap(p, p.min + 1.4 * stepOf(p))]],
          ["beyond their ends", (p, i) => (i % 2 ? [p.max + 10 * stepOf(p), p.max] : [p.min - 10 * stepOf(p), p.min])],
        ];
        for (const [label, at] of sets) {
          step = `#${e.id} with its ranges ${label}`;
          const asked = {}, want = {};
          ranges.forEach((p, i) => ([asked[p.key], want[p.key]] = at(p, i)));
          const h = `#${e.id}?${ranges.map((p) => `${p.key}=${asked[p.key]}`).join("&")}`;
          await follow(h);
          await until(() => ranges.every((p) => valueOf(p) === want[p.key]), 1500);
          for (const p of ranges) ok(valueOf(p) === want[p.key] && text($("[data-value]", ctl(p.key))) === showValue(p, want[p.key]), `${p.key}=${asked[p.key]}: it shows ${valueOf(p)}, not ${want[p.key]}`);
          await expectAddress(solo(e, want), h);
        }
      }
      prev = e.id;
      if (VERBOSE) {
        globalThis.gc?.();
        console.log(`${e.id} done in ${Date.now() - started} ms, heap ${(process.memoryUsage().heapUsed / 1048576).toFixed(0)} MB`);
      }
    }
  });

// ---------------------------------------- the controls in depth: typing a value, dropdowns by letter
if (part("controls"))
  await guard(async () => {
    area = "controls";
    await open("/#A01");
    await pause();
    // a range whose minimum is between 0 and 1: what is typed a key at a time is kept as typed ("0" of
    // "0.7" is below the minimum and must not be turned into it), a number inside the range is handed
    // on as it is typed, Enter or leaving the field takes it clamped and on the steps
    const typable = EFFECTS.flatMap((e) => e.params.filter((p) => p.type === "range" && p.min > 0 && p.min < 1 && Math.min(p.max, 1) > p.min + 2 * stepOf(p)).map((p) => [e, p]));
    if (!ok(typable.length, "no range with a minimum between 0 and 1 to type into")) return;
    const [e, p] = typable[0];
    const target = snap(p, (p.min + Math.min(p.max, 1)) / 2);
    const typed = `${target}${dec(p) < 6 ? "3" : ""}`;
    const el = () => ctl(p.key);
    const input = () => $(".slider-input", el());
    step = `${e.id}: a click on ${p.key}'s value`;
    await clickRow(e.id);
    await showing([e.id]);
    const before = valueOf(p);
    pointer($("[data-value]", el()), "pointerdown", 900);
    pointer($("[data-value]", el()), "pointerup", 900);
    await settle();
    ok(input() && doc().activeElement === input(), "a click on the value did not open it for typing (with the focus)");
    ok(valueOf(p) === before, `a click on the value changed it to ${valueOf(p)}`);
    ok(input()?.value === showValue(p, before), `the field opens with "${input()?.value}", not "${showValue(p, before)}"`);
    ok(el().classList.contains("is-typing"), "typing, the slider is not marked");
    for (let i = 1; i <= typed.length; i++) {
      const sofar = typed.slice(0, i);
      step = `typing "${typed}" into ${e.id} ${p.key} (min ${p.min}, step ${stepOf(p)}): "${sofar}"`;
      const was = valueOf(p);
      await setValue(input(), sofar);
      ok(input()?.value === sofar, `the field shows "${input()?.value}"`);
      const n = Number(sofar);
      const inside = sofar.trim() !== "" && Number.isFinite(n) && n >= p.min && n <= p.max;
      // (handed on as typed; the page holds it on the steps)
      if (inside) ok(valueOf(p) === snap(p, n), `"${sofar}" (inside the range) was not handed on: it shows ${valueOf(p)}, not ${snap(p, n)}`);
      else ok(valueOf(p) === was, `"${sofar}" (outside ${p.min} to ${p.max}) was handed on: it shows ${valueOf(p)}`);
    }
    await key("Enter", input());
    ok(!input() && valueOf(p) === snap(p, Number(typed)), `Enter took ${valueOf(p)}, not ${snap(p, Number(typed))} (or the field is still open)`);
    ok(doc().activeElement === el(), "after Enter the focus is not on the slider");
    await expectAddress(solo(e, { [p.key]: snap(p, Number(typed)) }));
    step = `${e.id} ${p.key}: 99999 and Enter`;
    await key("Enter", el());
    ok(input(), "Enter on the slider did not open its value for typing");
    await setValue(input(), "99999");
    ok(input()?.value === "99999" && valueOf(p) === snap(p, Number(typed)), `99999 typed: the field shows "${input()?.value}" and the value ${valueOf(p)}`);
    await key("Enter", input());
    ok(valueOf(p) === p.max, `99999 and Enter: ${valueOf(p)}, not ${p.max}`);
    step = `${e.id} ${p.key}: emptied and left`;
    await key("Enter", el());
    await setValue(input(), "");
    input()?.blur();
    await settle();
    ok(!input() && valueOf(p) === p.max, `emptied and left: ${valueOf(p)}, not ${p.max} as before`);
    step = `${e.id} ${p.key}: a number typed, then Escape`;
    await key("Enter", el());
    await setValue(input(), String(snap(p, p.min + stepOf(p))));
    ok(valueOf(p) === snap(p, p.min + stepOf(p)), "a number inside the range was not handed on");
    await key("Escape", input());
    ok(!input() && valueOf(p) === p.max, `Escape: ${valueOf(p)}, not ${p.max} from before typing`);
    step = `${e.id} ${p.key}: letters`;
    await key("Enter", el());
    await setValue(input(), "abc");
    await key("Enter", input());
    ok(valueOf(p) === p.max, `"abc" and Enter: ${valueOf(p)}`);
    step = `${e.id} ${p.key}: a drag that starts on the value sets it, and does not open it`;
    pointer($("[data-value]", el()), "pointerdown", 900);
    pointer($("[data-value]", el()), "pointermove", 0);
    pointer($("[data-value]", el()), "pointerup", 0);
    await settle();
    ok(!input() && valueOf(p) === p.min, `a drag from the value to the left end: ${valueOf(p)} (field ${input() ? "open" : "closed"})`);
    // a range with a negative minimum: "-" alone is not a number
    const neg = EFFECTS.flatMap((x) => x.params.filter((q) => q.type === "range" && q.min < 0).map((q) => [x, q]))[0];
    if (neg) {
      const [e2, q] = neg;
      step = `${e2.id} ${q.key}: typing "-1"`;
      await clickRow(e2.id);
      await showing([e2.id]);
      await key("Enter", ctl(q.key));
      const was = valueOf(q);
      await setValue($(".slider-input", ctl(q.key)), "-");
      ok(valueOf(q) === was, `"-" was handed on: ${valueOf(q)}`);
      await setValue($(".slider-input", ctl(q.key)), "-1");
      ok(valueOf(q) === -1 || q.min > -1, `"-1" was not handed on: ${valueOf(q)}`);
      await key("Enter", $(".slider-input", ctl(q.key)));
      ok(valueOf(q) === snap(q, -1), `"-1" and Enter: ${valueOf(q)}`);
    }
    // PageUp and PageDown, ten steps
    step = "PageUp, PageDown";
    const e3 = BY_ID.get("A13"), q3 = e3.params.find((x) => x.key === "track");
    await clickRow("A13");
    await showing(["A13"]);
    ctl("track").focus();
    await key("Home");
    await key("PageUp");
    ok(valueOf(q3) === snap(q3, q3.min + 10 * stepOf(q3)), `PageUp: ${valueOf(q3)}`);
    await key("PageDown");
    ok(valueOf(q3) === q3.min, `PageDown: ${valueOf(q3)}`);
    // the footage picker: tiles in one grid, chosen by a click, or from the keys
    step = "the footage picker: its tiles and pictures";
    ctl("track").blur();
    await showing(["A13"]);
    checkPicker(["A13"]);
    // every tile's picture is the build's thumbs/<id>.jpg, and it comes (it is served)
    await until(() => $$("[data-footage-option]").every((t) => t.classList.contains("has-picture")), 3000);
    const noPicture = $$("[data-footage-option]").filter((t) => !t.classList.contains("has-picture") || $("img", t)?.getAttribute("src") !== `thumbs/${t.getAttribute("data-footage-option")}.jpg`);
    ok(!noPicture.length, `tiles without their picture thumbs/<id>.jpg: ${noPicture.map((t) => t.getAttribute("data-footage-option")).join(", ")}`);
    const all = tiles();
    const reelTiles = all.filter((id) => footageById(id).kind === "reel"), clipTiles = all.filter((id) => footageById(id).kind === "clip");
    step = "the footage picker: a click on a tile";
    {
      const to = clipTiles[2];
      await pickFootage(to);
      ok(footageNow() === to && views().engine?.footage?.id === to, `a click on the tile ${to}: the footage is ${footageNow()}, the engine is given ${views().engine?.footage?.id}`);
      checkPicker(["A13"], "after the click: ");
      await until(() => !writing() && hash().includes(`footage=${to}`), 1200);
      ok(hash().includes(`footage=${to}`), `the address is ${hash()}, without footage=${to}`);
      step = "the footage picker: a click on the chosen tile";
      await pickFootage(to);
      ok(footageNow() === to, `a second click on ${to}: ${footageNow()}`);
    }
    step = "the footage picker: the arrows, Home and End move the focus, not the choice";
    {
      const from = footageNow();
      await tabTo(tileOf(from));
      const at = all.indexOf(from);
      const focused = () => doc().activeElement?.getAttribute?.("data-footage-option") ?? doc().activeElement?.className;
      let ev = await key("ArrowRight");
      ok(focused() === all[at + 1] && ev.defaultPrevented, `ArrowRight from ${from}: the focus on ${focused()}, not ${all[at + 1]}`);
      await key("ArrowLeft");
      await key("ArrowLeft");
      ok(focused() === all[at - 1], `ArrowLeft twice: the focus on ${focused()}, not ${all[at - 1]}`);
      await key("Home");
      ok(focused() === all[0], `Home: the focus on ${focused()}, not ${all[0]}`);
      await key("ArrowLeft");
      ok(focused() === all[0], `ArrowLeft on the first: the focus on ${focused()}`);
      await key("End");
      ok(focused() === all.at(-1), `End: the focus on ${focused()}, not ${all.at(-1)}`);
      await key("ArrowRight");
      ok(focused() === all.at(-1), `ArrowRight on the last: the focus on ${focused()}`);
      ok(footageNow() === from && layerIds().join() === "A13", `the arrows chose ${footageNow()} or moved the list (${layerIds().join("+")})`);
      // up and down: the nearest tile of the row below or above, in the one grid (4 to a row here:
      // the 19 reel shots and the 6 clips in rows of 4, 4, 4, 4, 4, 4, 1)
      if (ok(reelTiles.length === 19 && clipTiles.length === 6 && all.length === 25, `${reelTiles.length} reel shots and ${clipTiles.length} clips: the rows below are not these`)) {
        for (const [start, k, want, why] of [
          [all[1], "ArrowDown", all[5], "the row below, the same column"],
          [all[5], "ArrowUp", all[1], "the row above, the same column"],
          [all[18], "ArrowDown", all[22], "from the last reel shot down to a clip: one grid"],
          [all[22], "ArrowUp", all[18], "and back up"],
          [all[23], "ArrowDown", all[24], "a shorter row below: the nearest across"],
          [all[24], "ArrowUp", all[20], "the row above"],
          [all[24], "ArrowDown", all[24], "nothing below the last row"],
        ]) {
          tileOf(start).focus();
          ev = await key(k);
          ok(focused() === want && ev.defaultPrevented, `${k} from ${start} (${why}): the focus on ${focused()}, not ${want}`);
        }
      }
      ok(footageNow() === from && layerIds().join() === "A13", `up and down chose ${footageNow()} or moved the list (${layerIds().join("+")})`);
    }
    step = "the footage picker: Enter on a tile chooses it";
    {
      const t = reelTiles[3];
      await tabTo(tileOf(t));
      const ev = await key("Enter");
      ok(!ev.defaultPrevented && footageNow() !== t, `Enter on ${t}: ${ev.defaultPrevented ? "taken by the page (the browser would not press the tile)" : `the footage is already ${footageNow()}`}`);
      // (the browser presses the focused button: a click with no count)
      tileOf(t).dispatchEvent(new (win().MouseEvent)("click", { bubbles: true, cancelable: true, detail: 0 }));
      await settle();
      ok(footageNow() === t && doc().activeElement === tileOf(t) && tileOf(t).getAttribute("tabindex") === "0", `Enter's press on ${t}: the footage is ${footageNow()}, the focus on ${doc().activeElement?.getAttribute?.("data-footage-option")}`);
    }
    step = "the footage picker: Space on a tile with keyboard focus chooses it; pressed with the mouse, plays and pauses";
    {
      const t = reelTiles[4];
      await key("ArrowRight");
      ok(doc().activeElement === tileOf(t), `ArrowRight: the focus on ${doc().activeElement?.getAttribute?.("data-footage-option")}, not ${t}`);
      const play = playState();
      let r = await space();
      ok(!r.down && !r.up && playState() === play, `Space on ${t} with keyboard focus: keydown ${r.down ? "taken" : "left"}, keyup ${r.up ? "taken" : "left"}, ${play} -> ${playState()}`);
      // (the browser presses it at the keyup)
      tileOf(t).dispatchEvent(new (win().MouseEvent)("click", { bubbles: true, cancelable: true, detail: 0 }));
      await settle();
      ok(footageNow() === t, `Space's press on ${t}: the footage is ${footageNow()}`);
      const u = reelTiles[6];
      await pickFootage(u);
      r = await space();
      ok(footageNow() === u && playState() !== play && r.down && r.up, `Space after a click on ${u}: the footage ${footageNow()}, ${play} -> ${playState()}, keydown ${r.down ? "" : "not "}taken, keyup ${r.up ? "" : "not "}taken`);
      await pause();
    }
    step = "the footage picker: a picture that cannot be had";
    {
      const t = all[0];
      const img = $("img", tileOf(t));
      if (ok(img, `the tile ${t} has no picture to fail`)) {
        img.dispatchEvent(new (win().Event)("error"));
        await settle();
        ok(!$("img", tileOf(t)) && !tileOf(t).classList.contains("has-picture") && !$(".footage-id", tileOf(t)) && text(tileOf(t)) === "", `after its picture failed the tile ${t} is not a plain filled block: ${tileOf(t)?.outerHTML?.slice(0, 160)}`);
        await pickFootage(t);
        ok(footageNow() === t, `a click on the tile without a picture: ${footageNow()}`);
      }
      doc().activeElement?.blur?.();
    }
    step = "the footage picker: none for an effect with a subject of its own";
    for (const id of EFFECTS.filter((x) => !x.footageKinds.length).map((x) => x.id)) {
      await follow(`#${id}`);
      await showing([id]);
      checkPicker([id], `${id}: `);
    }

  });

// --------------------------------------------------------------------- stacks: the bar and its layers
if (part("stacks"))
  await guard(async () => {
    area = "stacks";
    await open("/#none");
    await pause();
    const bar = () => $("[data-stack]");
    const stage = () => $("[data-stage]");
    step = "the empty bar";
    ok(!layerIds().length && hint() === "Drop filters to apply", `empty: ${layerIds().length} layers, the hint says "${hint()}"`);
    ok($("[data-clear]")?.disabled, "empty, Clear is not disabled");
    ok(!controlsOf() && !$("[data-about]"), "empty, controls or a description of a filter are shown");
    ok(text($(".settings-empty .settings-title")) === "No filters: the footage as it is", `empty, the settings say "${text($(".settings-empty"))}"`);
    checkViews([]);
    // a row dragged onto the bar, and onto the picture
    step = "row A13 dragged onto the empty bar";
    let d = await drag(rowOf("A13"), bar(), placeXY(0));
    ok(d.accepted, "the bar did not take the drag (dragover not accepted)");
    ok(bar().classList.contains("is-armed") && bar().classList.contains("is-over"), "held over the bar, it is not marked as taking it");
    ok(markerAt() === 0, `held over the empty bar the marker is at ${markerAt()}`);
    ok((await d.drop()) && layerIds().join() === "A13" && selectedLayer() === "A13", `dropped: the stack is ${layerIds().join("+")}`);
    ok(!bar().classList.contains("is-armed") && !bar().classList.contains("is-over") && markerAt() === null, `after the drop the bar is still marked (marker ${markerAt()})`);
    ok(hint() === "Drop more filters to apply" && !$("[data-clear]").disabled, `with a layer the hint says "${hint()}", Clear disabled: ${$("[data-clear]").disabled}`);
    step = "row B01 dragged onto the picture";
    d = await drag(rowOf("B01"), stage());
    ok(d.accepted, "the picture did not take the drag");
    ok(text($(".stage-drop")) === "Drop to apply" && stage().classList.contains("is-over"), `held over the picture it says "${text($(".stage-drop"))}"`);
    ok(bar().classList.contains("is-over") && markerAt() === 1, `held over the picture, the bar's marker is at ${markerAt()}, not at the end`);
    ok((await d.drop()) && layerIds().join("+") === "A13+B01" && selectedLayer() === "B01", `dropped on the picture: the stack is ${layerIds().join("+")}`);
    ok(!$(".stage-drop") && !stage().classList.contains("is-over"), "after the drop the picture still says Drop to apply");
    step = "row C02 dragged onto the bar between... at the end, then let go outside";
    d = await drag(rowOf("C02"), bar(), placeXY(2));
    ok(markerAt() === 2, `the marker is at ${markerAt()}, not 2`);
    await d.away();
    ok(layerIds().join("+") === "A13+B01" && markerAt() === null && !bar().classList.contains("is-armed") && !bar().classList.contains("is-over"), `a drag let go outside: the stack is ${layerIds().join("+")} and the bar is still marked`);
    step = "row C02 dropped between A13 and B01 (put after the shader effects... it is a film filter: allowed)";
    d = await drag(rowOf("C02"), bar(), placeXY(1));
    ok(markerAt() === 1, `the marker is at ${markerAt()}, not 1`);
    await d.drop();
    ok(layerIds().join("+") === "A13+C02+B01", `the stack is ${layerIds().join("+")}, not A13+C02+B01`);
    await expectAddress(here(["A13", "C02", "B01"], {}, "C02"));
    step = "a drop of something that is not an effect";
    {
      const dt = makeDT();
      dt.setData("text/plain", "hello");
      dt.mode = "protected";
      bar().dispatchEvent(dragEvent("dragenter", dt, ...inside(bar())));
      const ev = dragEvent("dragover", dt, ...inside(bar()));
      bar().dispatchEvent(ev);
      dt.mode = "read";
      bar().dispatchEvent(dragEvent("drop", dt, ...inside(bar())));
      await settle();
      ok(!ev.defaultPrevented && layerIds().join("+") === "A13+C02+B01", `a drag of plain text was taken (${layerIds().join("+")})`);
    }
    // "over": shown while a drag is held over the bar or the picture, gone once it is not
    {
      const order = layerIds().join("+");
      const isOver = (el) => el.classList.contains("is-over");
      const fire = async (el, type, dt, x, y) => {
        el.dispatchEvent(dragEvent(type, dt, x, y));
        await settle();
      };
      const below = (box) => [box[0] + 5, box[1] + box[3] + 4];
      // the bar
      // (a change is waited for, as the page draws it at its next render; what must stay is read after
      // the event's own handlers have run: they are where it could be cleared)
      step = "the bar's over state: a dragleave with the pointer still inside its box (onto a layer)";
      d = await drag(rowOf("C06"), bar(), placeXY(1));
      ok(isOver(bar()) && markerAt() === 1, `held over the bar: ${isOver(bar()) ? "" : "not "}over, the marker at ${markerAt()}`);
      await fire(bar(), "dragleave", d.dt, ...placeXY(1));
      ok(isOver(bar()) && markerAt() === 1, `a dragleave inside the bar's box cleared it (marker ${markerAt()})`);
      step = "the bar's over state: a dragleave with the pointer outside its box";
      await fire(bar(), "dragleave", d.dt, ...below(LAYERS_BOX));
      await soon(() => !isOver(bar()) && markerAt() === null, `a dragleave outside the bar's box to clear it (still ${isOver(bar()) ? "over" : "not over"}, marker ${markerAt()})`);
      step = "the bar's over state: a dragover somewhere else (the list)";
      await fire(bar(), "dragover", d.dt, ...placeXY(1));
      await soon(() => isOver(bar()) && markerAt() === 1, "back over the bar, it to be over again");
      await fire($(".list"), "dragover", d.dt, 100, 100);
      await soon(() => !isOver(bar()) && markerAt() === null, "a dragover on the list to clear the bar");
      step = "the bar's over state: a drop somewhere else (the list)";
      await fire(bar(), "dragover", d.dt, ...placeXY(1));
      await soon(() => isOver(bar()), "back over the bar, it to be over again");
      d.dt.mode = "read";
      await fire($(".list"), "drop", d.dt, 100, 100);
      d.dt.mode = "protected";
      await soon(() => !isOver(bar()) && markerAt() === null, "a drop on the list to clear the bar");
      await fire(rowOf("C06").closest(".row"), "dragend", d.dt, 0, 0);
      await soon(() => !bar().classList.contains("is-armed"), "the drag's end to disarm the bar");
      step = "the bar's over state: the drag ends (the document's dragend)";
      // (a new drag: the last one ended with its drop)
      d = await drag(rowOf("C06"), bar(), placeXY(1));
      ok(isOver(bar()), "held over the bar it is not over");
      await fire(rowOf("C06").closest(".row"), "dragend", d.dt, 0, 0);
      await soon(() => !isOver(bar()) && !bar().classList.contains("is-armed") && markerAt() === null, "dragend to clear and disarm the bar");
      // the picture
      step = "the picture's over state: a dragleave inside its box";
      d = await drag(rowOf("C06"), stage());
      ok(isOver(stage()) && $(".stage-drop") && isOver(bar()), `held over the picture: ${isOver(stage()) ? "" : "not "}over, the bar ${isOver(bar()) ? "" : "not "}over`);
      await fire(stage(), "dragleave", d.dt, ...inside(stage()));
      ok(isOver(stage()) && $(".stage-drop") && isOver(bar()), "a dragleave inside the picture's box cleared it");
      step = "the picture's over state: a dragleave outside its box";
      await fire(stage(), "dragleave", d.dt, ...below(STAGE_BOX));
      await soon(() => !isOver(stage()) && !$(".stage-drop") && !isOver(bar()), "a dragleave outside the picture's box to clear the picture and the bar");
      step = "the picture's over state: a dragover somewhere else (the list)";
      await fire(stage(), "dragover", d.dt, ...inside(stage()));
      await soon(() => isOver(stage()) && $(".stage-drop") && isOver(bar()), "back over the picture, it and the bar to be over again");
      await fire($(".list"), "dragover", d.dt, 100, 100);
      await soon(() => !isOver(stage()) && !$(".stage-drop") && !isOver(bar()), "a dragover on the list to clear the picture and the bar");
      step = "the picture's over state: the drag ends";
      await fire(stage(), "dragover", d.dt, ...inside(stage()));
      await soon(() => isOver(stage()) && isOver(bar()), "back over the picture, it and the bar to be over again");
      await fire(rowOf("C06").closest(".row"), "dragend", d.dt, 0, 0);
      await soon(() => !isOver(stage()) && !$(".stage-drop") && !isOver(bar()) && !bar().classList.contains("is-armed"), "dragend to clear the picture and disarm the bar");
      ok(layerIds().join("+") === order, `none of it changed the stack: ${layerIds().join("+")}, not ${order}`);
    }
    // the layers: selecting, moving by a drag and by Alt+arrows, taking out by x and by Delete
    step = "a click on layer A13";
    await click(layerOf("A13"), "layer A13");
    ok(selectedLayer() === "A13" && controlsOf() === "A13" && $("[data-about]")?.getAttribute("data-about") === "A13", `selected ${selectedLayer()}, controls ${controlsOf()}`);
    ok(boxOf(layerOf("A13")).classList.contains("is-selected") && !boxOf(layerOf("B01")).classList.contains("is-selected"), "the selected layer is not marked, or another is");
    await expectAddress(here(["A13", "C02", "B01"], {}, "A13"));
    step = "layer B01 dragged to between A13 and C02";
    d = await drag(layerOf("B01"), bar(), placeXY(1, "B01"));
    ok(boxOf(layerOf("B01")).classList.contains("is-moving"), "the layer moved is not marked");
    ok(markerAt() === 1, `the marker is at ${markerAt()}, not 1`);
    await d.drop();
    ok(layerIds().join("+") === "A13+B01+C02" && selectedLayer() === "B01", `the stack is ${layerIds().join("+")} (${selectedLayer()} selected), not A13+B01+C02 (B01)`);
    step = "Alt+ArrowDown and Alt+ArrowUp on layer B01";
    layerOf("B01").focus();
    await key("ArrowDown", layerOf("B01"), { altKey: true });
    ok(layerIds().join("+") === "A13+C02+B01", `Alt+ArrowDown: ${layerIds().join("+")}`);
    await key("ArrowDown", layerOf("B01"), { altKey: true });
    ok(layerIds().join("+") === "A13+C02+B01", `Alt+ArrowDown at the end: ${layerIds().join("+")}`);
    await key("ArrowUp", layerOf("B01"), { altKey: true });
    await key("ArrowUp", layerOf("B01"), { altKey: true });
    ok(layerIds().join("+") === "A13+C02+B01" || layerIds().join("+") === "A13+B01+C02", `Alt+ArrowUp twice: ${layerIds().join("+")}`);
    ok(layerIds()[0] === "A13", "a film filter was moved before a shader effect by the keys");
    step = "ArrowUp and ArrowDown move the focus along the layers";
    layerOf("A13").focus();
    await key("ArrowDown", layerOf("A13"));
    ok(doc().activeElement === $$("[data-layer]")[1], "ArrowDown on the first layer did not move the focus to the second");
    // (left and right do as up and down, as they did on the bar the layers were before)
    await key("ArrowLeft", doc().activeElement);
    ok(doc().activeElement === layerOf("A13"), "ArrowLeft on the second layer did not move the focus back to the first");
    await key("ArrowRight", layerOf("A13"));
    step = "Space on a layer with keyboard focus selects it; on one pressed with the mouse, plays and pauses";
    {
      const second = $$("[data-layer]")[1].getAttribute("data-layer");
      const sp = await space();
      ok(selectedLayer() === second && playState() === "paused" && sp.down, `Space on layer ${second}, reached by ArrowDown: ${selectedLayer()} selected, ${playState()}`);
      await mouse(layerOf("A13"), "layer A13");
      ok(selectedLayer() === "A13" && doc().activeElement === layerOf("A13"), `a press on layer A13: ${selectedLayer()} selected, the focus on ${doc().activeElement?.className}`);
      let r = await space();
      ok(playState() === "playing" && selectedLayer() === "A13" && r.down && r.up, `Space on the layer pressed with the mouse: ${playState()}, ${selectedLayer()} selected, keydown ${r.down ? "" : "not "}taken, keyup ${r.up ? "" : "not "}taken`);
      r = await space();
      ok(playState() === "paused", `Space on that layer again: ${playState()}`);
    }
    step = "Delete on layer C02";
    const order = layerIds();
    layerOf("C02").focus();
    await click(layerOf("C02"));
    await key("Delete", layerOf("C02"));
    const left = order.filter((x) => x !== "C02");
    ok(layerIds().join("+") === left.join("+"), `Delete: the stack is ${layerIds().join("+")}, not ${left.join("+")}`);
    const now = selectedLayer();
    ok(now && doc().activeElement === layerOf(now), `after Delete the focus is on ${doc().activeElement?.getAttribute?.("data-layer") ?? doc().activeElement?.className}, not the layer now selected (${now})`);
    step = "Backspace on the last layer but one";
    await key("Backspace", doc().activeElement);
    ok(layerIds().length === 1, `Backspace: the stack is ${layerIds().join("+")}`);
    step = "x on the last layer";
    await click($(`[data-remove="${layerIds()[0]}"]`), "the x of the last layer");
    ok(!layerIds().length && hint() === "Drop filters to apply", `x on the last layer: ${layerIds().join("+")}, the hint "${hint()}"`);
    await expectAddress(here([]));
    checkViews([]);
    step = "Clear";
    await follow("#A13+B01+C02");
    await showing(["A13", "B01", "C02"]);
    await click($("[data-clear]"), "Clear");
    ok(!layerIds().length && $("[data-clear]").disabled, `Clear: ${layerIds().join("+")}`);
    await expectAddress(here([]));
    ok(!$$("[data-row]").some((r) => marked(r, "data-applied")), "after Clear rows are still marked applied");

    // the selected layer and its controls; settings remembered when an effect leaves and returns
    step = "settings kept when an effect is taken off and put back";
    await follow("#A13+B01?A13.track=0.6&B01.dot=30&sel=A13");
    await showing(["A13", "B01"], "A13");
    const A13 = BY_ID.get("A13"), B01 = BY_ID.get("B01");
    checkControls(A13, { track: 0.6 });
    await click(layerOf("B01"));
    checkControls(B01, { dot: 30 });
    await click($('[data-remove="A13"]'));
    ok(layerIds().join() === "B01" && selectedLayer() === "B01", `A13 taken off: ${layerIds().join("+")}`);
    await addRow("A13");
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13", `A13 put back: ${layerIds().join("+")}, ${selectedLayer()} selected`);
    checkControls(A13, { track: 0.6 }, "put back: ");
    await expectAddress(here(["A13", "B01"], { A13: { track: 0.6 }, B01: { dot: 30 } }, "A13"));
    step = "a click on the row of an applied effect selects its layer: the stack stays";
    await click(layerOf("B01"));
    await clickRow("A13");
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13" && controlsOf() === "A13", `a click on row A13 (applied, B01 selected): ${layerIds().join("+")}, ${selectedLayer()} selected`);
    ok(boxOf(rowOf("A13")).classList.contains("is-selected") && !boxOf(rowOf("B01")).classList.contains("is-selected"), "the row selected is not marked, or another is");
    await expectAddress(here(["A13", "B01"], { A13: { track: 0.6 }, B01: { dot: 30 } }, "A13"));
    await key("Enter", rowOf("B01"));
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "B01", `Enter on row B01 (applied): ${layerIds().join("+")}, ${selectedLayer()} selected`);
    step = "with two layers, a click on a row not applied adds it";
    await clickRow("C02");
    ok(layerIds().join("+") === "A13+B01+C02" && selectedLayer() === "C02", `a click on row C02 over A13+B01: ${layerIds().join("+")}`);
    step = "with one layer, a click on a row not applied shows that filter alone; back to A13, with its settings";
    await click($('[data-remove="C02"]'));
    await click($('[data-remove="B01"]'));
    await clickRow("C02");
    ok(layerIds().join() === "C02", `a click on row C02 over A13 alone: ${layerIds().join("+")}`);
    await clickRow("A13");
    ok(layerIds().join() === "A13", `a click on row A13: ${layerIds().join("+")}`);
    checkControls(A13, { track: 0.6 });
    step = "Reset: every applied effect back to its defaults, playing again, the stack kept";
    await follow("#A13+B01?A13.track=0.6&B01.dot=30&sel=A13");
    await showing(["A13", "B01"], "A13");
    await pause();
    await click($("[data-reset]"), "Reset");
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13", `after Reset the stack is ${layerIds().join("+")} (${selectedLayer()})`);
    ok(playState() === "playing", `after Reset: ${playState()}`);
    checkControls(A13, {}, "after Reset: ");
    await expectAddress(here(["A13", "B01"], {}, "A13"), "after Reset");
    await click(layerOf("B01"));
    checkControls(B01, {}, "after Reset: ");
    await pause();

    // idle layers: two transitions, two tubes
    for (const [ids, idle] of [
      [["D01", "D02"], ["D01"]],
      [["E02", "E03"], ["E02"]],
      [["A13", "E01", "E05", "B01"], null],
    ]) {
      step = `the idle layers of ${ids.join("+")}`;
      await follow(`#${ids.join("+")}`);
      await showing(ids);
      const eng = ids.filter((id) => BY_ID.get(id).renderer === "engine");
      const want = idle ?? idleOf(eng.map((id) => ({ effect: BY_ID.get(id), params: defaults(BY_ID.get(id)) })));
      if (idle) ok(JSON.stringify(idleOf(eng.map((id) => ({ effect: BY_ID.get(id), params: defaults(BY_ID.get(id)) })))) === JSON.stringify(idle), `the engine's idle() names ${idleOf(eng.map((id) => ({ effect: BY_ID.get(id), params: defaults(BY_ID.get(id)) })))}, not ${idle}`);
      await until(() => idleLayers().join() === want.join(), 1000);
      ok(idleLayers().join() === want.join(), `the dimmed layers are ${idleLayers().join(",") || "none"}, not ${want.join(",") || "none"}`);
      for (const id of want) ok(boxOf(layerOf(id))?.classList.contains("is-idle") && /does nothing at the moment/.test(layerOf(id)?.getAttribute("title") ?? boxOf(layerOf(id))?.getAttribute("title") ?? ""), `${id} is not dimmed with its reason`);
    }
    step = "an idle transition put last is no longer idle";
    await follow("#D01+D02");
    await showing(["D01", "D02"]);
    layerOf("D01").focus();
    await key("ArrowDown", layerOf("D01"), { altKey: true });
    ok(layerIds().join("+") === "D02+D01" && idleLayers().join() === "D02", `moved: ${layerIds().join("+")}, dimmed ${idleLayers().join(",")}`);
    // the page is told of a drag in the task after dragstart (layers.tsx, useDragStart). On a busy page
    // the browser can hand over the drop and the dragend before that task: the two cases, with that
    // task held back here (the page's 0 ms timers held, and released only after the drag)
    {
      const w = win();
      const realSet = w.setTimeout, realClear = w.clearTimeout;
      const held = new Map();
      let scheduled = 0, id = 1e9;
      const hold = () => {
        w.setTimeout = (fn, ms, ...a) => {
          if (ms) return realSet.call(w, fn, ms, ...a);
          scheduled++;
          held.set(++id, () => fn(...a));
          return id;
        };
        w.clearTimeout = (t) => (held.has(t) ? held.delete(t) : realClear.call(w, t));
      };
      const release = () => {
        w.setTimeout = realSet;
        w.clearTimeout = realClear;
        const fns = [...held.values()];
        held.clear();
        for (const f of fns) f();
      };
      step = "a drag that ends before the page is told of it leaves nothing armed";
      await follow("#A13");
      await showing(["A13"]);
      const armed = () => bar().classList.contains("is-armed");
      const row = rowOf("C06").closest(".row");
      hold();
      try {
        const dt = makeDT();
        row.dispatchEvent(dragEvent("dragstart", dt));
        dt.mode = "protected";
        row.dispatchEvent(dragEvent("dragend", dt));
      } finally {
        release();
      }
      ok(scheduled >= 1, "the row's dragstart did not put off telling the page (no 0 ms timer)");
      // (a wrong "armed" would come at the next render: given its chance, then read)
      await until(armed, 300);
      ok(!armed(), "the page was told of a drag after the drag had ended, and stays armed");
      step = "a layer dropped before the page is told of its drag lands where it was dropped";
      const filters = EFFECTS.filter((e) => e.renderer === "reel" && !isFirst(e)).slice(0, 3).map((e) => e.id);
      const engine = EFFECTS.find((e) => e.renderer === "engine").id;
      const ids = [engine, ...filters];
      await follow(`#${ids.join("+")}`);
      await showing(ids);
      // the first of the film filters, dragged down to between the second and the third
      const moved = filters[0];
      const want = [engine, filters[1], moved, filters[2]];
      const [px, py] = placeXY(2, moved);
      scheduled = 0;
      hold();
      try {
        const dt = makeDT();
        const src = layerOf(moved).closest(".layer");
        src.dispatchEvent(dragEvent("dragstart", dt));
        dt.mode = "read";
        touch();
        bar().dispatchEvent(dragEvent("drop", dt, px, py));
        dt.mode = "protected";
        src.dispatchEvent(dragEvent("dragend", dt));
      } finally {
        release();
      }
      ok(scheduled >= 1 && keeps(want), `the case is not the one meant (${scheduled} timers put off, ${want.join("+")} ${keeps(want) ? "keeps" : "breaks"} the rules)`);
      await soon(() => layerIds().join("+") === want.join("+"), `the layer dropped before the page was told of the drag to land where it was dropped: ${want.join("+")} (it is ${layerIds().join("+")})`);
      await until(armed, 300);
      ok(!armed(), "after that drop the page stays armed");
    }
  });

// ------------------------------------------------- the click rule: a click shows, or (two layers on) adds
if (part("clicks"))
  await guard(async () => {
    area = "clicks";
    await open("/#none");
    await pause();
    step = "no layer: a click on a row shows that filter";
    await clickRow("A13");
    ok(layerIds().join() === "A13" && selectedLayer() === "A13", `a click on row A13 with nothing applied: ${layerIds().join("+")}`);
    step = "one layer: a click on another row shows it in its place";
    await clickRow("A14");
    ok(layerIds().join() === "A14" && !message(), `a click on row A14 over A13: ${layerIds().join("+")}, the line says "${message()}"`);
    step = '"+" always adds';
    await addRow("B01");
    ok(layerIds().join("+") === "A14+B01" && !message(), `"+" on B01 over A14: ${layerIds().join("+")}, the line says "${message()}"`);
    step = "two layers: a click on a row adds it, as + does, and the line says so";
    await clickRow("C02");
    ok(layerIds().join("+") === "A14+B01+C02" && selectedLayer() === "C02", `a click on row C02 over A14+B01: ${layerIds().join("+")} (${selectedLayer()} selected)`);
    ok(message() === TOLD_CLICK, `the first click that adds says "${message()}", not "${TOLD_CLICK}"`);
    await expectAddress("#A14+B01+C02");
    step = "told once: a later click that adds leaves the line alone";
    await follow("#A14+B01+Z99");
    await showing(["A14", "B01"]);
    ok(message() === SAYS.unknown("Z99"), `the link says "${message()}"`);
    await clickRow("C06");
    ok(layerIds().join("+") === "A14+B01+C06" && message() === SAYS.unknown("Z99"), `a second click that adds: ${layerIds().join("+")}, the line says "${message()}"`);
    step = "a click on an applied row selects it";
    await clickRow("A14");
    ok(layerIds().join("+") === "A14+B01+C06" && selectedLayer() === "A14", `a click on row A14 (applied): ${layerIds().join("+")} (${selectedLayer()} selected)`);
    step = "a click a rule refuses: said, nothing added";
    await clickRow("F05");
    ok(layerIds().join("+") === "A14+B01+C06" && message() === SAYS.firstRefused("F05"), `a click on row F05 over three layers: ${layerIds().join("+")}, "${message()}"`);
    step = "the arrows with two layers or more move the focus only";
    rowOf("A14").focus();
    await key("ArrowDown", rowOf("A14"));
    await soon(() => layerIds().join("+") === "A14+B01+C06" && doc().activeElement === rowOf("A15"), `ArrowDown on row A14: ${layerIds().join("+")}, the focus on ${doc().activeElement?.getAttribute?.("data-row")}`);
    doc().activeElement?.blur?.();
    step = "Clear: a click shows again";
    await click($("[data-clear]"), "Clear");
    await clickRow("C02");
    ok(layerIds().join() === "C02", `after Clear a click on row C02: ${layerIds().join("+")}`);
  });

// ---------------------------------------------------------- stacks: every rule, with what it says
if (part("rules"))
  await guard(async () => {
    area = "rules";
    await open("/#A13+B01");
    await pause();
    const bar = () => $("[data-stack]");
    step = "a duplicate only selects (a fresh page: nothing said yet)";
    ok(!message(), `a fresh page says "${message()}"`);
    await addRow("A13");
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13", `"+" on A13 again: ${layerIds().join("+")}, ${selectedLayer()} selected`);
    ok(!message(), `"+" on an applied effect says "${message()}"`);
    let d = await drag(rowOf("B01"), bar(), placeXY(0));
    ok(message() === SAYS.applied("B01") && markerAt() === null, `held over the bar, a row applied already says "${message()}" (marker ${markerAt()})`);
    await d.drop();
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "B01", `dropped again: ${layerIds().join("+")}, ${selectedLayer()} selected`);
    // a film filter asked for before the shader effects, and a shader effect after the film filters
    const cases = [
      { from: "#B01", what: "row A13 dropped after B01", ids: ["B01"], drag: "A13", at: 1, want: ["A13", "B01"], says: SAYS.beforeFilters("A13", ["A13", "B01"]) },
      { from: "#A13", what: "row B01 dropped before A13", ids: ["A13"], drag: "B01", at: 0, want: ["A13", "B01"], says: SAYS.afterShaders("B01", ["A13", "B01"]) },
      { from: "#B01", what: "row F05 (first) dropped after B01", ids: ["B01"], drag: "F05", at: 1, want: ["F05", "B01"], says: SAYS.toStart("F05") },
      { from: "#A13", what: "row F05 (first) with a shader effect in the stack", ids: ["A13"], drag: "F05", at: 1, want: ["A13"], says: SAYS.firstRefused("F05"), refused: true },
      { from: "#F05", what: `row ${OWN} (first) after F05 (first)`, ids: ["F05"], drag: OWN, at: 1, want: ["F05"], says: SAYS.firstRefused(OWN), refused: true },
      { from: "#F05", what: "row A13 (a shader effect) on a stack led by F05", ids: ["F05"], drag: "A13", at: 0, want: ["F05"], says: SAYS.shaderRefused("A13", "F05"), refused: true },
      { from: `#${OWN}`, what: `row B01 dropped before ${OWN}`, ids: [OWN], drag: "B01", at: 0, want: [OWN, "B01"], says: SAYS.afterFirst("B01", OWN) },
    ];
    for (const c of cases) {
      step = `${c.from}: ${c.what}`;
      await follow(c.from);
      await showing(c.ids);
      d = await drag(rowOf(c.drag), bar(), placeXY(c.at));
      ok(message() === c.says, `held over the bar it says "${message()}", not "${c.says}"`);
      if (c.refused) ok(bar().classList.contains("is-refusing") && markerAt() === null, `a refused drop: the bar is ${bar().classList.contains("is-refusing") ? "" : "not "}marked refusing, the marker at ${markerAt()}`);
      else ok(markerAt() === c.want.indexOf(c.drag), `the marker is at ${markerAt()}, not where it lands (${c.want.indexOf(c.drag)})`);
      await d.drop();
      ok(layerIds().join("+") === c.want.join("+"), `dropped: the stack is ${layerIds().join("+")}, not ${c.want.join("+")}`);
      ok(message() === c.says, `dropped, the line under the bar says "${message()}", not "${c.says}"`);
      ok(keeps(layerIds()), `the stack ${layerIds().join("+")} breaks the rules`);
      await expectAddress(here(c.want, {}, c.refused ? c.ids.at(-1) : c.drag), "the address");
    }
    // "+" puts an effect at the end: the cases where the end breaks a rule
    for (const c of cases.filter((x) => x.from === "#B01" && !x.refused)) {
      step = `${c.from}: "+" on ${c.drag}`;
      await follow(c.from);
      await showing(c.ids);
      await addRow(c.drag);
      ok(layerIds().join("+") === c.want.join("+") && message() === c.says, `"+": ${layerIds().join("+")}, "${message()}"`);
    }
    step = '"+" on F05 with A13 applied: refused';
    await follow("#A13");
    await showing(["A13"]);
    await addRow("F05");
    ok(layerIds().join() === "A13" && message() === SAYS.firstRefused("F05"), `"+" on F05: ${layerIds().join("+")}, "${message()}"`);
    // layers moved where the rules do not let them go
    const moves = [
      { from: "#F05+B01", what: "layer B01 dragged before F05", ids: ["F05", "B01"], layer: "B01", at: 0, says: SAYS.afterFirst("B01", "F05") },
      { from: "#F05+B01+C02", what: "layer F05 dragged to the end", ids: ["F05", "B01", "C02"], layer: "F05", at: 2, says: SAYS.toStart("F05") },
      { from: "#A13+B01", what: "layer A13 dragged after B01", ids: ["A13", "B01"], layer: "A13", at: 1, says: SAYS.beforeFilters("A13", ["A13", "B01"]) },
      { from: "#A13+A01+B01", what: "layer B01 dragged to the start", ids: ["A13", "A01", "B01"], layer: "B01", at: 0, says: SAYS.afterShaders("B01", ["A13", "A01", "B01"]) },
    ];
    for (const c of moves) {
      step = `${c.from}: ${c.what}`;
      await follow(c.from);
      await showing(c.ids);
      d = await drag(layerOf(c.layer), bar(), placeXY(c.at, c.layer));
      ok(message() === c.says, `held over the bar it says "${message()}", not "${c.says}"`);
      await d.drop();
      ok(layerIds().join("+") === c.ids.join("+") && selectedLayer() === c.layer, `dropped: ${layerIds().join("+")} (${selectedLayer()} selected), not ${c.ids.join("+")} (${c.layer})`);
      ok(message() === c.says, `dropped, it says "${message()}"`);
    }
    step = "Alt+ArrowUp on a film filter after a shader effect";
    await follow("#A13+B01");
    await showing(["A13", "B01"]);
    layerOf("B01").focus();
    await key("ArrowUp", layerOf("B01"), { altKey: true });
    ok(layerIds().join("+") === "A13+B01" && message() === SAYS.afterShaders("B01", ["A13", "B01"]), `Alt+ArrowUp: ${layerIds().join("+")}, "${message()}"`);
    step = "the message goes after a while";
    ok(await until(() => !message(), 7000), `the message is still there after 7 s: "${message()}"`);

    // the footage of a stack: what it offers, and the switch when the one shown is no longer allowed
    area = "footage";
    step = "A13 on m-hand, then B01 added, then A13 taken off";
    await follow("#A13?footage=m-hand");
    await showing(["A13"]);
    ok(footageNow() === "m-hand", `A13 on m-hand shows ${footageNow()}`);
    await addRow("B01");
    ok(layerIds().join("+") === "A13+B01" && footageNow() === "m-hand", `with B01 over A13 (the engine reads the footage) the footage is ${footageNow()}`);
    checkPicker(["A13", "B01"]);
    await expectAddress("#A13+B01?footage=m-hand");
    await click($('[data-remove="A13"]'));
    ok(layerIds().join() === "B01" && footageNow() === defaultFootage(["B01"]) && footageNow() === fitOf(["B01"], "m-hand"), `A13 taken off, B01 alone (reel only) is on ${footageNow()}, not ${defaultFootage(["B01"])}`);
    ok(chosenNow() === "m-hand" && message() === standInSays(["B01"], "m-hand"), `B01 on its own footage: the visitor's is ${chosenNow()}, the line says "${message()}", not "${standInSays(["B01"], "m-hand")}"`);
    checkPicker(["B01"]);
    await expectAddress("#B01");
    step = "a stack that can use the visitor's footage again: back on it by itself";
    await addRow("A13");
    ok(layerIds().join("+") === "A13+B01" && footageNow() === "m-hand" && message() === SAYS.beforeFilters("A13", ["A13", "B01"]), `A13 put back: ${layerIds().join("+")} on ${footageNow()}, "${message()}"`);
    await expectAddress("#A13+B01?sel=A13&footage=m-hand");
    step = `${OWN} (a subject of its own): no footage can be chosen`;
    await follow(`#${OWN}`);
    await showing([OWN]);
    checkPicker([OWN]);
    ok(!usableTiles().length, `${OWN} offers footage: ${usableTiles().join(",")}`);
    ok(chosenNow() === "m-hand", `a link to ${OWN}, with a picture of its own, lost the visitor's footage: ${chosenNow()}`);
    step = `from ${OWN} to a filter that takes footage: on the visitor's again`;
    await clickRow("A13");
    ok(layerIds().join() === "A13" && footageNow() === "m-hand" && !/comes back/.test(message()), `A13 after ${OWN}: on ${footageNow()}, "${message()}"`);
    step = "the empty stack offers all";
    await follow("#none?footage=m-face");
    await until(() => !layerIds().length, 1000);
    ok(footageNow() === "m-face" && tiles().length === FOOTAGE.length, `empty: on ${footageNow()}, offering ${tiles().length}`);
    checkPicker([]);
    step = "a stack whose footage is chosen keeps it while it allows it";
    await addRow("B12");
    ok(footageNow() === "m-face", `B12 added to the empty stack on m-face: ${footageNow()}`);
    await addRow("C02");
    ok(footageNow() === "m-face", `C02 over B12: ${footageNow()}`);
    await click($('[data-remove="B12"]'));
    ok(footageNow() === fitOf(["C02"], "m-face") && chosenNow() === "m-face", `B12 taken off, C02 alone: ${footageNow()}, not ${fitOf(["C02"], "m-face")} (the visitor's: ${chosenNow()})`);
    if (standInSays(["C02"], "m-face")) ok(message() === standInSays(["C02"], "m-face"), `C02 on its own footage: the line says "${message()}"`);
    await addRow("B12");
    ok(footageNow() === fitOf(layerIds(), "m-face") && footageNow() === "m-face", `B12 back (${layerIds().join("+")}): ${footageNow()}, not m-face`);
  });

// ---------------------------------------------------------------------------- addresses
if (part("addresses"))
  await guard(async () => {
    area = "addresses";
    const visit = async (address, want, check) => {
      step = `opening ${address}`;
      await open(`/${address}`);
      ok(hash() === want, `the address became ${hash()}, not ${want}`);
      await check?.();
    };
    const A13 = BY_ID.get("A13");
    // the first site's links
    await visit("#A13?track=0.6&footage=chase", "#A13?track=0.6", () => {
      ok(layerIds().join() === "A13", `shows ${layerIds().join("+")}`);
      checkControls(A13, { track: 0.6 });
      ok(footageNow() === "chase", `footage shows ${footageNow()}`);
    });
    await visit("#A13?track=0.6&footage=m-hand", "#A13?track=0.6&footage=m-hand", () => ok(footageNow() === "m-hand", `footage shows ${footageNow()}`));
    await visit("#Z99", "#A13", () => ok(layerIds().join() === "A13" && message() === "The address names no filter this page has: A13 is shown.", `an unknown id shows ${layerIds().join("+")}, says "${message()}"`));
    await visit("#", "", () => ok(layerIds().join("+") === HOME.ids.join("+") && !message() && !win().location.href.endsWith("#"), `"#" shows ${layerIds().join("+")}, says "${message()}", at ${win().location.href}`));
    await visit("#none", "#none", () => {
      ok(!layerIds().length && $(".stage .untreated"), "#none does not show the plain footage with no layers");
      checkViews([]);
    });
    await visit("#A13?track=%E0%A4%A", "#A13", () => ok(layerIds().join() === "A13", `a malformed address shows ${layerIds().join("+")}`));
    await visit("#B01+A13", "#A13+B01", () => ok(message() === SAYS.beforeFilters("A13", ["A13", "B01"]), `#B01+A13 says "${message()}"`));
    await visit("#A13?footage=upload", "#A13", () => ok(layerIds().join() === "A13" && message() === "Your video is not kept after a reload Add it again with Upload, or drop it on the page.", `an address with the visitor's video says "${message()}"`));
    // ------------------------------------------------ the first screen (stack.ts, HOME)
    {
      const ids = [...HOME.ids];
      const onHome = (what) => {
        ok(layerIds().join("+") === ids.join("+"), `${what}: the layers are ${layerIds().join("+") || "none"}, not ${ids.join("+")}`);
        ok(selectedLayer() === HOME.selected && controlsOf() === HOME.selected, `${what}: ${selectedLayer()} selected (controls ${controlsOf()}), not ${HOME.selected}`);
        ok(footageNow() === HOME.footage && chosenNow() === HOME.footage, `${what}: on ${footageNow()} (the visitor's footage ${chosenNow()}), not ${HOME.footage}`);
        const v = views();
        const given = [...(v.engine?.layers ?? []), ...(v.reel?.layers ?? [])];
        ok(given.map((l) => l.effect.id).join("+") === ids.join("+") && atHome(given) && given.find((l) => l.effect.id === "E03")?.params.closer === 0, `${what}: the views are given ${given.map((l) => `${l.effect.id} ${JSON.stringify(l.params)}`).join(", ")}, not the first screen's settings (E03's Closer 0, the rest at their defaults)`);
      };
      step = "the bare address: the first screen";
      await open("/");
      onHome("the bare address");
      checkControls(BY_ID.get(HOME.selected), {}, "the first screen: ");
      ok(!message(), `the first screen says "${message()}" under the layers`);
      ok((await addressSettles("")) === "" && !win().location.href.includes("#"), `the first screen wrote its address: ${win().location.href}`);
      ok(playState() === "playing", `the first screen is ${playState()}`);
      step = "the first screen changed and put back: its address, then the bare one again";
      await click(layerOf("A13"), "layer A13");
      await expectAddress(addressOf(ids, HOME.params, "A13", HOME.footage), "another layer selected");
      // the portable set's settings, as its panel shows them: Closer 0.00, the rest at their defaults
      await click(layerOf("E03"), "layer E03");
      checkControls(BY_ID.get("E03"), HOME.params.E03, "the first screen's E03: ");
      ok(text($("[data-value]", ctl("closer"))) === "0.00", `the first screen's E03 shows Closer "${text($("[data-value]", ctl("closer")))}", not "0.00"`);
      await expectAddress(addressOf(ids, HOME.params, "E03", HOME.footage), "E03 selected");
      await click(layerOf(HOME.selected), `layer ${HOME.selected}`);
      await expectAddress("", "the selection put back");
      ok(!win().location.href.includes("#"), `put back, the address is ${win().location.href}`);
      step = "the first screen followed from another link";
      await follow("#A13");
      await showing(["A13"]);
      await follow("#");
      await showing(ids, HOME.selected);
      onHome('"#" followed');
      await expectAddress("", '"#" followed');
      // Reset from it: the same screen, every setting the first screen's again (E03's Closer 0, not
      // its default), playing from the start; the address bare. From its layers at the filters'
      // defaults too (E03 at 0.6, as an address of before writes them): the first screen
      step = "Reset from the first screen";
      const d04 = BY_ID.get(HOME.selected).params.find((p) => p.type === "range" && p.key !== "slow") ?? BY_ID.get(HOME.selected).params[0];
      const closer = BY_ID.get("E03").params.find((p) => p.key === "closer");
      for (const [what, moved] of [
        ["a setting moved", { ...HOME.params, [HOME.selected]: { [d04.key]: snap(d04, d04.value - 2 * stepOf(d04)) } }],
        ["E03 at its own default and a setting moved", { [HOME.selected]: { [d04.key]: snap(d04, d04.value - 2 * stepOf(d04)) } }],
      ]) {
        step = `Reset from the first screen with ${what}`;
        await follow(addressOf(ids, moved, HOME.selected, HOME.footage));
        await until(() => views().engine?.layers.some((l) => l.effect.id === HOME.selected && differs(d04, l.params[d04.key])), 1000);
        ok(views().engine?.layers.find((l) => l.effect.id === "E03")?.params.closer === (moved.E03?.closer ?? closer.value), `${what}: E03's Closer is ${views().engine?.layers.find((l) => l.effect.id === "E03")?.params.closer} before Reset`);
        await pause();
        await click($("[data-reset]"), "Reset");
        onHome(`after Reset (${what})`);
        ok(playState() === "playing", `after Reset the picture is ${playState()}`);
        await expectAddress("", `after Reset (${what})`);
      }
      // Clear from it: no layers, the eye kept as the visitor's footage
      step = "Clear from the first screen";
      await click($("[data-clear]"), "Clear");
      ok(!layerIds().length && footageNow() === HOME.footage && chosenNow() === HOME.footage, `after Clear: layers ${layerIds().join("+") || "none"}, on ${footageNow()} (the visitor's footage ${chosenNow()})`);
      await expectAddress(addressOf([], {}, null, HOME.footage), "after Clear");
      // the links of before open as they did: on the footage they name, or their stack's own (never the eye unless named)
      step = "old links";
      const OLD = [
        ["one filter, no footage", "#A13", ["A13"], "A13", defaultFootage(["A13"]), "#A13", ""],
        ["one filter and its footage", "#A13?footage=m-hand", ["A13"], "A13", "m-hand", "#A13?footage=m-hand", ""],
        ["a stack with a setting and a selection", "#A13+B01?A13.track=0.6&sel=A13", ["A13", "B01"], "A13", defaultFootage(["A13", "B01"]), "#A13+B01?A13.track=0.6&sel=A13", ""],
        ["the empty stack", "#none", [], null, defaultFootage([]), "#none", ""],
        ["a name of nothing", "#Z99", ["A13"], "A13", defaultFootage(["A13"]), "#A13", "The address names no filter this page has: A13 is shown."],
        ["the first screen's stack, no footage", `#${ids.join("+")}?sel=${HOME.selected}`, ids, HOME.selected, defaultFootage(ids), `#${ids.join("+")}?sel=${HOME.selected}`, ""],
      ];
      for (const [what, address, want, sel, foot, after, says] of OLD) {
        step = `old links: ${what} (${address})`;
        await open(`/${address}`);
        ok(layerIds().join("+") === want.join("+") && selectedLayer() === sel, `${address} shows ${layerIds().join("+") || "nothing"} (${selectedLayer()} selected), not ${want.join("+") || "nothing"} (${sel})`);
        ok(footageNow() === foot && (foot !== HOME.footage || address.includes(HOME.footage)), `${address} is on ${footageNow()}, not ${foot}`);
        ok(chosenNow() === (kindsOf(want) ? foot : null), `${address}: the visitor's footage is ${chosenNow()}`);
        ok(message() === says, `${address} says "${message()}", not "${says}"`);
        await expectAddress(after, address);
      }
      // (the links below are followed from the page the visits above left)
      await open("/#A13?footage=upload");
    }
    // the rest followed while the page is open (hashchange)
    step = "links followed while the page is open";
    const links = [
      ["#a13?track=0.6", "#A13?track=0.6"],
      ["#A13?bogus=1&track=0.6", "#A13?track=0.6"],
      ["#A13?track=7", "#A13?track=1"],
      ["#A13?track=-3", "#A13?track=0"],
      ["#A13?track=abc", "#A13"],
      ["#A13?view=whole", "#A13?view=whole"],
      ["#A13?view=fill", "#A13"],
      ["#A13?view=sideways", "#A13"],
      ["#A13?view=WHOLE", "#A13?view=whole"],
      ["#A05?fields=off", "#A05?fields=0"],
      ["#A05?fields=true", "#A05"],
      ["#A05?fields=maybe", "#A05"],
      ["#B05?footage=m-hand", "#B05"],
      ["#A13?footage=nope", "#A13"],
      ["#A13+B01?A13.track=0.6&B01.dot=30&sel=A13", "#A13+B01?A13.track=0.6&B01.dot=30&sel=A13"],
      ["#A13+B01?track=0.6", "#A13+B01?A13.track=0.6"],
      ["#A13+B01?sel=B01", "#A13+B01"],
      ["#A13+B01?sel=C02", "#A13+B01"],
      ["#A13+B01?sel=a13", "#A13+B01?sel=A13"],
      ["#A13+B01?footage=m-hand", "#A13+B01?footage=m-hand"],
      ["#A13+B01?B01.track=0.6", "#A13+B01"],
      ["#A13+B01?C02.ca=10", "#A13+B01"],
      ["#A13+B01?A13.dot=30&dot=31", "#A13+B01?B01.dot=31"],
      ["#a13+b01", "#A13+B01"],
      ["#A13,B01", "#A13+B01"],
      ["#A13%2BB01", "#A13+B01"],
      ["#A13 B01", "#A13+B01"],
      ["#A13%3Ftrack%3D0.6", "#A13?track=0.6"],
      ["#A13+A13", "#A13", ""],
      ["#A13+Z99", "#A13", SAYS.unknown("Z99")],
      ["#A13+F05", "#A13", SAYS.firstRefused("F05")],
      ["#B01+F05", "#F05+B01", SAYS.toStart("F05")],
      ["#F05+A13", "#F05", SAYS.shaderRefused("A13", "F05")],
      [`#F05+${OWN}`, "#F05", SAYS.firstRefused(OWN)],
      ["#C02+A13+B01+A01", "#A13+A01+C02+B01", `${SAYS.beforeFilters("A13", ["A13", "A01", "C02", "B01"])} ${SAYS.beforeFilters("A01", ["A13", "A01", "C02", "B01"])}`],
      ["#none?footage=m-hand", "#none?footage=m-hand"],
      ["#NONE", "#none"],
      ["#A13%E0%A4%A+B01", "#B01"],
      [`#${OWN}?footage=m-hand`, `#${OWN}`],
    ];
    await open("/#A01");
    await pause();
    for (const [h, want, says] of links) {
      step = `following ${h}`;
      await follow(h);
      await until(() => hash() !== h || h === want, 1500);
      const got = await addressSettles(want);
      ok(got === want, `the address became ${got}, not ${want}`);
      const ids = want.replace(/^#/, "").split("?")[0];
      ok(layerIds().join("+") === (ids === "none" ? "" : ids), `it shows ${layerIds().join("+") || "nothing"}`);
      // (a repair says why; a link that needs none leaves the line as it was)
      if (says) ok(message() === says, `it says "${message()}", not "${says}"`);
    }
    step = "a link that names nothing, followed while open, leaves what is on screen";
    await follow("#A13+B01?B01.dot=30");
    await showing(["A13", "B01"]);
    await follow("#Z99");
    const got = await addressSettles("#A13+B01?B01.dot=30");
    ok(got === "#A13+B01?B01.dot=30" && layerIds().join("+") === "A13+B01", `#Z99 followed: the address is ${got}, the stack ${layerIds().join("+")}`);
    step = "a link to what is on screen, written another way";
    await follow("#a13+b01?b01.dot=30");
    ok((await addressSettles("#A13+B01?B01.dot=30")) === "#A13+B01?B01.dot=30", `the address is ${hash()}`);
  });

// ---------------------------------------------------- random stacks, through the address and back
if (part("random"))
  await guard(async () => {
    area = "random";
    const rnd = seeded(20261204);
    const int = (n) => Math.floor(rnd() * n);
    const shuffle = (a) => {
      const b = [...a];
      for (let i = b.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [b[i], b[j]] = [b[j], b[i]];
      }
      return b;
    };
    const engine = EFFECTS.filter((e) => e.renderer === "engine").map((e) => e.id);
    const filters = EFFECTS.filter((e) => e.renderer === "reel" && !isFirst(e)).map((e) => e.id);
    const firsts = EFFECTS.filter(isFirst).map((e) => e.id);
    const valueAt = (p) => {
      if (p.type === "toggle") return rnd() < 0.5;
      if (p.type === "select") return p.options[int(p.options.length)].value;
      const n = Math.floor((p.max - p.min) / stepOf(p) + 1e-9);
      const r = rnd();
      return r < 0.1 ? p.min : r < 0.2 ? p.max : snap(p, p.min + int(n + 1) * stepOf(p));
    };
    await open("/#A01");
    await pause();
    const COUNT = Number(opt("random")) || 300;
    let n = 0;
    for (let k = 0; k < COUNT; k++) {
      const size = 1 + int(5);
      let ids;
      if (rnd() < 0.15) ids = [firsts[int(firsts.length)], ...shuffle(filters).slice(0, size - 1)];
      else {
        const ne = int(size + 1);
        ids = [...shuffle(engine).slice(0, ne), ...shuffle(filters).slice(0, size - ne)];
      }
      if (!keeps(ids)) {
        fail(`made a stack that breaks the rules: ${ids.join("+")}`);
        continue;
      }
      const params = {};
      for (const id of ids) for (const p of BY_ID.get(id).params) if (rnd() < 0.5) (params[id] ??= {})[p.key] = valueAt(p);
      const selected = ids[int(ids.length)];
      const choices = choicesOf(ids);
      const footage = choices.length && rnd() < 0.5 ? choices[int(choices.length)] : defaultFootage(ids);
      const h = addressOf(ids, params, selected, footage);
      step = `${k + 1}: ${h}`;
      await follow(h);
      await until(() => layerIds().join("+") === ids.join("+") && selectedLayer() === selected && controlsOf() === selected, 1500);
      ok(layerIds().join("+") === ids.join("+") && selectedLayer() === selected, `it shows ${layerIds().join("+")} (${selectedLayer()} selected)`);
      const e = BY_ID.get(selected);
      checkControls(e, params[selected] ?? {});
      if (choices.length) ok(footageNow() === footage, `the footage is ${footageNow()}, not ${footage}`);
      checkPicker(ids, "");
      ok((await addressSettles(h)) === h, `written back as ${hash()}`);
      n++;
    }
    counts.set("random", counts.get("random") ?? 0);
    if (VERBOSE) console.log(`random: ${n} stacks followed`);
  });

// ---------------------------------------------------------------------------------- keys
if (part("keys"))
  await guard(async () => {
    area = "keys";
    await open("/#A01");
    const body = () => doc().body;
    step = "ArrowDown on the page";
    await key("ArrowDown", body());
    ok(layerIds().join() === "A02", `ArrowDown went to ${layerIds().join("+")}`);
    step = "ArrowUp on the page";
    await key("ArrowUp", body());
    ok(layerIds().join() === "A01", `ArrowUp went to ${layerIds().join("+")}`);
    step = "ArrowUp on the first";
    await key("ArrowUp", body());
    ok(layerIds().join() === "A01", `ArrowUp on the first went to ${layerIds().join("+")}`);
    step = "ArrowDown on the last";
    await clickRow("F06");
    await key("ArrowDown", body());
    ok(layerIds().join() === "F06", `ArrowDown on the last went to ${layerIds().join("+")}`);
    step = "ArrowDown with Ctrl, with Alt";
    await clickRow("A01");
    await key("ArrowDown", body(), { ctrlKey: true });
    await key("ArrowDown", body(), { altKey: true });
    ok(layerIds().join() === "A01", `Ctrl/Alt+ArrowDown went to ${layerIds().join("+")}`);
    step = "ArrowDown from two layers: the focus to the row after the selected one, the layers kept";
    await follow("#A13+B01?sel=A13");
    await showing(["A13", "B01"], "A13");
    await key("ArrowDown", body());
    await soon(() => layerIds().join("+") === "A13+B01" && doc().activeElement === rowOf("A14"), `ArrowDown from A13+B01 (A13 selected): ${layerIds().join("+")}, the focus on ${doc().activeElement?.getAttribute?.("data-row") ?? doc().activeElement?.localName}`);
    rowOf("A14")?.blur();
    step = "ArrowDown from one layer: the filter after it, alone";
    await follow("#A13");
    await showing(["A13"]);
    await key("ArrowDown", body());
    ok(layerIds().join() === "A14", `ArrowDown from A13 went to ${layerIds().join("+")}`);
    step = "ArrowDown from the empty stack";
    await follow("#none");
    await until(() => !layerIds().length, 1000);
    await key("ArrowDown", body());
    ok(layerIds().join() === "A01", `ArrowDown on the empty stack went to ${layerIds().join("+")}`);
    step = "ArrowDown on a focused row moves the focus with it";
    rowOf("A01").focus();
    await key("ArrowDown", rowOf("A01"));
    await soon(() => layerIds().join() === "A02" && doc().activeElement === rowOf("A02"), `ArrowDown on row A01: ${layerIds().join("+")}, focus on ${doc().activeElement?.getAttribute?.("data-row")}`);
    rowOf("A02").blur();
    step = "ArrowDown from a focused row starts from that row, not from the selected effect";
    await tabTo(rowOf("C05"));
    await key("ArrowDown", rowOf("C05"));
    await soon(() => layerIds().join() === "C06" && doc().activeElement === rowOf("C06"), `ArrowDown on row C05 with A02 selected: ${layerIds().join("+")}, focus on ${doc().activeElement?.getAttribute?.("data-row")}`);
    step = "ArrowDown from a row's \"+\" (pressed with the mouse) starts from that row; with two layers it only moves the focus";
    await mouse($('[data-add="B03"]'), 'the "+" of row B03');
    ok(layerIds().join("+") === "C06+B03", `"+" on B03 (pressed with the mouse): ${layerIds().join("+")}`);
    await key("ArrowDown", doc().activeElement);
    await soon(() => layerIds().join("+") === "C06+B03" && doc().activeElement === rowOf("B04"), `ArrowDown on the "+" of row B03: ${layerIds().join("+")}, the focus on ${doc().activeElement?.getAttribute?.("data-row") ?? doc().activeElement?.localName}, not row B04`);
    doc().activeElement?.blur?.();
    step = "ArrowDown with the focus on a layer, or on Pause: the list does not move";
    await follow("#A13+B01?sel=A13");
    await showing(["A13", "B01"], "A13");
    await tabTo(layerOf("B01"));
    await key("ArrowDown", layerOf("B01"));
    await key("ArrowUp", layerOf("B01"));
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13", `ArrowDown and ArrowUp on layer B01: ${layerIds().join("+")}, ${selectedLayer()} selected`);
    await tabTo($("[data-play]"));
    await key("ArrowDown", $("[data-play]"));
    ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "A13", `ArrowDown on Pause: ${layerIds().join("+")}, ${selectedLayer()} selected`);
    doc().activeElement?.blur?.();
    step = "ArrowDown on a slider moves the slider";
    await follow("#A13");
    await showing(["A13"]);
    const track = BY_ID.get("A13").params.find((p) => p.key === "track");
    ctl("track").focus();
    await key("ArrowDown", ctl("track"));
    ok(layerIds().join() === "A13" && valueOf(track) === snap(track, track.value - stepOf(track)), `ArrowDown on the slider: ${layerIds().join("+")}, track ${valueOf(track)}`);
    ctl("track").blur();
    step = "ArrowDown in an open dropdown";
    await openDropdown(ctl("view"));
    await key("ArrowDown");
    ok(layerIds().join() === "A13" && $("[data-controls] [data-option]"), `ArrowDown in the open list: ${layerIds().join("+")}`);
    await key("Escape");
    step = "ArrowDown while typing in the filter";
    const filter = $("[data-filter]");
    filter.focus();
    await setValue(filter, "tape");
    await key("ArrowDown", filter);
    ok(layerIds().join() === "A13", `ArrowDown in the filter went to ${layerIds().join("+")}`);
    step = "ArrowDown through the filtered list";
    filter.blur();
    const visible = EFFECTS.filter((e) => matches(e, "tape")).map((e) => e.id);
    ok(doc().activeElement === body(), "the filter kept the focus");
    let at = visible.indexOf("A13");
    for (let i = 0; i < Math.min(4, visible.length - 1); i++) {
      await key("ArrowDown", body());
      const want = visible[Math.max(0, Math.min(visible.length - 1, at < 0 ? 0 : at + 1))];
      at = visible.indexOf(want);
      await until(() => layerIds().join() === want, 1000);
      ok(layerIds().join() === want, `ArrowDown in the list filtered by "tape" went to ${layerIds().join("+")}, not ${want}`);
    }
    step = "two ArrowDowns before the page has drawn the first";
    await clickRow(visible[0]);
    for (let k = 0; k < 2; k++) doc().body.dispatchEvent(new (win().KeyboardEvent)("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await until(() => layerIds().join() === visible[2], 1000);
    ok(layerIds().join() === visible[2], `two quick ArrowDowns from ${visible[0]} in the filtered list went to ${layerIds().join("+")}, not ${visible[2]}`);
    await setValue(filter, "");
    step = "space on the page";
    const paused = () => playState() === "paused" && statusShown().includes("paused");
    ok(playState() === "playing" && !statusShown().includes("paused"), "it does not start playing");
    await key(" ", body());
    ok(paused() && $("[data-play]")?.getAttribute("aria-label") === "Play", `space did not pause (status "${statusShown()}")`);
    await key(" ", body());
    ok(!paused() && $("[data-play]")?.getAttribute("aria-label") === "Pause", "space did not play again");
    step = "space while typing in the filter";
    filter.focus();
    await key(" ", filter);
    ok(!paused(), "space in the filter paused");
    filter.blur();
    // (Space with the focus on the page's controls: the part "focus")
    step = "space held down (the key repeats)";
    ok(!paused(), "not playing before");
    await key(" ", body());
    await key(" ", body(), { repeat: true });
    await key(" ", body(), { repeat: true });
    ok(paused(), "a held space played and paused again on its repeats");
    await key(" ", body());
    // the footage stays while the keys browse: from the first screen, through a filter that cannot use
    // it (on its own footage, saying why) and back to it by itself
    step = "the keys keep the footage, from the first screen on";
    {
      const order = $$("[data-row]").map((r) => r.getAttribute("data-row"));
      let pair = null;
      for (let i = 0; i + 1 < order.length && !pair; i++) {
        for (const f of choicesOf([order[i]])) {
          if (fitOf([order[i + 1]], f) !== f) {
            pair = [order[i], order[i + 1], f];
            break;
          }
        }
      }
      if (ok(pair, "no two filters side by side where the second cannot use footage the first can")) {
        const [x, y, f] = pair;
        await open(`/${addressOf([x], {}, x, f)}`);
        ok(layerIds().join() === x && footageNow() === f && chosenNow() === f, `the first screen ${addressOf([x], {}, x, f)}: ${layerIds().join("+")} on ${footageNow()}, the visitor's ${chosenNow()}`);
        await key("ArrowDown", body());
        ok(layerIds().join() === y && footageNow() === fitOf([y], f) && footageNow() !== f && chosenNow() === f, `ArrowDown to ${y}: ${layerIds().join("+")} on ${footageNow()} (the visitor's ${chosenNow()})`);
        ok(message() === standInSays([y], f), `${y} on its own footage: the line says "${message()}", not "${standInSays([y], f)}"`);
        await expectAddress(addressOf([y], {}, y, fitOf([y], f)));
        await key("ArrowUp", body());
        ok(layerIds().join() === x && footageNow() === f && chosenNow() === f && !message(), `ArrowUp back to ${x}: on ${footageNow()}, the line "${message()}"`);
        await expectAddress(addressOf([x], {}, x, f));
        // a few more on: each on the visitor's footage where it can be
        for (let i = 0; i < 4; i++) {
          await key("ArrowDown", body());
          const id = layerIds()[0];
          ok(footageNow() === fitOf([id], f) && chosenNow() === f, `ArrowDown to ${id}: on ${footageNow()}, not ${fitOf([id], f)} (the visitor's ${chosenNow()})`);
        }
      }
    }
  });

// ------------------------------------------------- focus: what a click, a key and Space do, by where the focus is
// (happy-dom matches :focus-visible on any focused element, so the page's keyboardFocus() here rests
// on its own record of how the focus came: a key or a press of the pointer, which these steps give it
// as a browser does, with mouse() and tabTo(). Once, :focus-visible is made false, as a browser has it
// when it does not show the focus.)
if (part("focus"))
  await guard(async () => {
    area = "focus";
    // an effect with a slider, a switch and a dropdown of its own, and footage to choose
    const e = EFFECTS.find((x) => ["range", "toggle", "select"].every((t) => x.params.some((p) => p.type === t)) && choicesOf([x.id]).length > 2);
    if (!ok(e, "no effect has a slider, a switch, a dropdown and footage")) return;
    const sw = e.params.find((p) => p.type === "toggle"), dd = e.params.find((p) => p.type === "select"), rg = e.params.find((p) => p.type === "range");
    await open(`/#${e.id}`);
    await pause();
    const bar = (w) => $("button.dropdown-bar", w);
    const listOf = (w) => $("[role=listbox]", w);
    // the dropdowns: the effect's own (dd), and Quality
    const mine = () => ctl(dd.key);
    const quality = () => $("[data-quality]");
    const openByMouse = async (w, what) => {
      await mouse(bar(w), `${what}'s bar`);
      return ok(listOf(w) && doc().activeElement === listOf(w), `${what} pressed: ${listOf(w) ? "open" : "not open"}, the focus on ${doc().activeElement?.className}`);
    };
    const openMine = () => openByMouse(mine(), `the dropdown ${dd.key}`);
    const nothingOpen = (what) => ok(!$$("[role=listbox]").length, `${what}: ${$$("[role=listbox]").length} dropdowns still open`);
    const onlyOpen = (w, what) => {
      const open = $$("[role=listbox]");
      return ok(open.length === 1 && w.contains(open[0]), `${open.length} dropdowns are open, not ${what} alone`);
    };

    // ---- a dropdown open, then a click elsewhere: it closes, and the click does its own work
    step = `the dropdown ${dd.key} open, a press elsewhere (the pointer still down) does not close it`;
    if (await openMine()) {
      // (closing at the press would move what is under the pointer before the click lands)
      const w = win();
      ctl(sw.key).dispatchEvent(new w.PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, button: 0, detail: 1 }));
      ctl(sw.key).focus();
      await settle();
      ok(listOf(mine()), "the dropdown closed at the press (pointerdown) or when it lost the focus, before the click");
      ctl(sw.key).dispatchEvent(new w.PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: 1, button: 0 }));
      ctl(sw.key).dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
      await settle();
      nothingOpen("after the click");
      await mouse(ctl(sw.key), `the switch ${sw.key}`);
    }
    step = `the dropdown ${dd.key} open, a click on the switch ${sw.key}`;
    if (await openMine()) {
      const was = valueOf(sw);
      await mouse(ctl(sw.key), `the switch ${sw.key}`);
      ok(valueOf(sw) === !was, `the switch was ${was}, after the click ${valueOf(sw)}`);
      nothingOpen("after the click on the switch");
    }
    step = `the dropdown ${dd.key} open, a click on Play`;
    if (await openMine()) {
      await mouse($("[data-play]"), "Play");
      ok(playState() === "playing", `a click on Play: ${playState()}`);
      nothingOpen("after the click on Play");
      await mouse($("[data-play]"), "Pause");
      ok(playState() === "paused", `a click on Pause: ${playState()}`);
    }
    step = `the dropdown ${dd.key} open, a click on Reset`;
    if (await openMine()) {
      await mouse($("[data-reset]"), "Reset");
      ok(playState() === "playing" && valueOf(sw) === sw.value, `a click on Reset: ${playState()}, the switch ${valueOf(sw)} (default ${sw.value})`);
      nothingOpen("after the click on Reset");
      await pause();
    }
    step = `the dropdown ${dd.key} open, a click on a footage tile`;
    if (await openMine()) {
      const to = tiles().find((id) => id !== footageNow());
      await mouse(tileOf(to), `the tile ${to}`);
      ok(footageNow() === to, `a click on the tile ${to}: the footage is ${footageNow()}`);
      nothingOpen("after the click on a tile");
    }
    step = `the dropdown ${dd.key} open, a click on Quality's bar`;
    if (await openMine()) {
      await mouse(bar(quality()), "Quality's bar");
      onlyOpen(quality(), "Quality");
      step = `Quality open, a click on the bar of ${dd.key}`;
      await mouse(bar(mine()), `the bar of ${dd.key}`);
      onlyOpen(mine(), dd.key);
      step = `${dd.key} open, a click on its own bar closes it`;
      await mouse(bar(mine()), `the bar of ${dd.key}`);
      nothingOpen(`a second click on the bar of ${dd.key}`);
    }

    // ---- Space plays and pauses unless the focus is in a text field or is keyboard focus on a control
    const spaceToggles = async (what) => {
      const before = playState();
      const r = await space();
      ok(playState() !== before && r.down && r.up, `Space ${what}: ${before} -> ${playState()}, keydown ${r.down ? "" : "not "}taken, keyup ${r.up ? "" : "not "}taken`);
    };
    step = `Space after dragging the slider ${rg.key}`;
    {
      const el = ctl(rg.key);
      pointer(el, "pointerdown", 100);
      pointer(el, "pointermove", 400);
      pointer(el, "pointerup", 400);
      await settle();
      ok(doc().activeElement === el, `after the drag the focus is on ${doc().activeElement?.className}, not the slider`);
      const v = valueOf(rg);
      await spaceToggles("after dragging a slider");
      ok(valueOf(rg) === v, `Space moved the slider: ${v} -> ${valueOf(rg)}`);
    }
    step = `Space after choosing an option of ${dd.key} with the mouse`;
    if (await openMine()) {
      const to = dd.options.find((o) => o.value !== valueOf(dd)).value;
      await mouse($(`[data-option="${to}"]`, mine()), `option ${to}`);
      ok(valueOf(dd) === to, `the option chosen with the mouse is ${valueOf(dd)}, not ${to}`);
      ok(doc().activeElement !== bar(mine()), "a choice made with the mouse gave the focus back to the dropdown's bar");
      await spaceToggles("after a choice made with the mouse");
      nothingOpen("Space after the choice");
    }
    step = "Space after a click on a footage tile";
    {
      const to = tiles().find((id) => id !== footageNow());
      await mouse(tileOf(to), `the tile ${to}`);
      ok(footageNow() === to && doc().activeElement === tileOf(to), `a click on the tile ${to}: the footage is ${footageNow()}, the focus on ${doc().activeElement?.className}`);
      await spaceToggles("after a click on a footage tile");
      ok(footageNow() === to, `Space chose other footage: ${footageNow()}`);
    }
    step = "Space after a click on Reset";
    await mouse($("[data-reset]"), "Reset");
    ok(playState() === "playing", `Reset: ${playState()}`);
    await spaceToggles("after a click on Reset");
    step = `Space after a click on the switch ${sw.key}`;
    {
      await mouse(ctl(sw.key), `the switch ${sw.key}`);
      const v = valueOf(sw);
      await spaceToggles("after a click on a switch");
      ok(valueOf(sw) === v, `Space turned the switch: ${v} -> ${valueOf(sw)}`);
    }
    step = `Space after Tab to the switch ${sw.key}, then a click on it`;
    {
      // (a press of the pointer ends keyboard focus, on the control already focused too)
      await tabTo(ctl(sw.key));
      await mouse(ctl(sw.key), `the switch ${sw.key}`);
      await spaceToggles("after Tab to a switch and a click on it");
    }
    step = "Space after a click on a row's \"+\"";
    {
      const other = EFFECTS.find((x) => x.renderer === "reel" && keeps([e.id, x.id]));
      await mouse($(`[data-add="${other.id}"]`), `the "+" of ${other.id}`);
      const stack = layerIds().join("+");
      ok(stack === `${e.id}+${other.id}`, `"+" on ${other.id}: ${stack}`);
      await spaceToggles('after a click on a row\'s "+"');
      ok(layerIds().join("+") === stack, `Space changed the stack: ${layerIds().join("+")}`);
      await mouse($(`[data-remove="${other.id}"]`), `the "x" of ${other.id}`);
      await spaceToggles('after a click on a layer\'s "x"');
    }
    step = "Space after a click on a row";
    await mouse(rowOf("B02"), "row B02");
    ok(layerIds().join() === "B02", `a click on row B02: ${layerIds().join("+")}`);
    await spaceToggles("after a click on a row");
    await follow(`#${e.id}`);
    await showing([e.id]);
    // with keyboard focus, a control keeps its own meaning (the browser's: a button is pressed by its keyup, not seen here)
    const keeps2 = async (el, what) => {
      await tabTo(el);
      const before = playState();
      const r = await space();
      ok(playState() === before && !r.up, `Space on ${what} with keyboard focus: ${before} -> ${playState()}, keyup ${r.up ? "taken" : "left"}`);
      return r;
    };
    step = "Space with keyboard focus on a switch, on Pause, on the slider, on a footage tile, on a layer, on a row";
    {
      const v = valueOf(sw);
      let r = await keeps2(ctl(sw.key), "a switch");
      ok(!r.down && valueOf(sw) === v, `Space on a switch with keyboard focus: keydown ${r.down ? "taken" : "left"}, the switch ${v} -> ${valueOf(sw)}`);
      r = await keeps2($("[data-play]"), "Play");
      ok(!r.down, "Space on Play with keyboard focus was taken from the button");
      r = await keeps2(ctl(rg.key), "the slider");
      ok(r.down, "Space on the slider with keyboard focus was not taken (the page would scroll)");
      const f = footageNow();
      r = await keeps2(tileOf(f), "the chosen footage tile");
      ok(!r.down && footageNow() === f, `Space on a tile with keyboard focus: keydown ${r.down ? "taken" : "left"} (the browser presses the tile)`);
      await keeps2(layerOf(e.id), "the layer");
      await keeps2(rowOf("B02"), "row B02");
      ok(layerIds().join() === "B02", `Space on row B02 with keyboard focus did not show it: ${layerIds().join("+")}`);
      await follow(`#${e.id}`);
      await showing([e.id]);
    }
    step = "Space with the focus from a key, where the browser does not show it (:focus-visible false)";
    {
      const proto = win().Element.prototype;
      const matches = proto.matches;
      proto.matches = function (sel) {
        return sel === ":focus-visible" ? false : matches.call(this, sel);
      };
      try {
        await tabTo(ctl(sw.key));
        await spaceToggles("with focus from a key the browser does not show");
      } finally {
        proto.matches = matches;
      }
    }
    step = "Space in the filter";
    {
      const before = playState();
      await mouse($("[data-filter]"), "the filter");
      const r = await space();
      ok(playState() === before && !r.down, `Space in the filter: ${before} -> ${playState()}, keydown ${r.down ? "taken" : "left"}`);
      doc().activeElement?.blur?.();
    }

    // ---- a dropdown used from the keyboard: the focus back on its bar; with the mouse: not
    /** Keys in the open list that make `value` the active option: Home, then down to it. */
    const keysTo = async (value) => {
      await key("Home");
      for (let i = 0; i < dd.options.findIndex((o) => o.value === value); i++) await key("ArrowDown");
    };
    step = `the dropdown ${dd.key} opened and used by keys`;
    await tabTo(bar(mine()));
    await key("ArrowDown", bar(mine()));
    ok(listOf(mine()) && doc().activeElement === listOf(mine()), `ArrowDown on the bar: ${listOf(mine()) ? "open" : "not open"}, the focus on ${doc().activeElement?.className}`);
    {
      const was = valueOf(dd), to = dd.options.find((o) => o.value !== was).value;
      await keysTo(to);
      await key("Enter");
      ok(valueOf(dd) === to && !listOf(mine()) && doc().activeElement === bar(mine()), `Enter in the list: ${was} -> ${valueOf(dd)} (not ${to}), ${listOf(mine()) ? "open" : "closed"}, the focus on ${doc().activeElement?.className}`);
    }
    step = `the dropdown ${dd.key} opened by keys, closed by Escape`;
    await key("ArrowDown", bar(mine()));
    await key("Escape");
    ok(!listOf(mine()) && doc().activeElement === bar(mine()), `Escape: ${listOf(mine()) ? "open" : "closed"}, the focus on ${doc().activeElement?.className}`);
    step = `the dropdown ${dd.key} opened by Enter (a click with no count), a choice by Space`;
    {
      const b = bar(mine());
      b.dispatchEvent(new (win().MouseEvent)("click", { bubbles: true, cancelable: true, detail: 0 }));
      await settle();
      ok(listOf(mine()) && doc().activeElement === listOf(mine()), "a click made by a key did not open the list with the focus in it");
      const was = valueOf(dd), to = dd.options.find((o) => o.value !== was).value, play = playState();
      await keysTo(to);
      await key(" ");
      ok(valueOf(dd) === to && doc().activeElement === bar(mine()) && playState() === play, `Space in the list: ${was} -> ${valueOf(dd)} (not ${to}), the focus on ${doc().activeElement?.className}, ${play} -> ${playState()}`);
    }
    step = `the dropdown ${dd.key} opened with the mouse, closed by Escape`;
    if (await openMine()) {
      await key("Escape");
      ok(!listOf(mine()), "Escape did not close it");
    }
    doc().activeElement?.blur?.();

    // ---- the slider's number field: Enter and Escape give the focus back to the slider; leaving it does not
    const field = () => $(".slider-input", ctl(rg.key));
    const typeIn = async (v) => {
      await tabTo(ctl(rg.key));
      await key("Enter", ctl(rg.key));
      if (!ok(field() && doc().activeElement === field(), `Enter on the slider: the field is ${field() ? "open" : "not open"}, the focus on ${doc().activeElement?.className}`)) return false;
      await setValue(field(), v);
      return true;
    };
    const target = (k) => snap(rg, rg.min + k * (rg.max - rg.min));
    step = "the slider's field: Enter";
    if (await typeIn(target(0.25))) {
      await key("Enter", field());
      ok(!field() && valueOf(rg) === target(0.25) && doc().activeElement === ctl(rg.key), `Enter: ${valueOf(rg)}, the field ${field() ? "open" : "closed"}, the focus on ${doc().activeElement?.className}`);
    }
    step = "the slider's field: Escape";
    if (await typeIn(target(0.75))) {
      await key("Escape", field());
      ok(!field() && valueOf(rg) === target(0.25) && doc().activeElement === ctl(rg.key), `Escape: ${valueOf(rg)} (not ${target(0.25)}), the field ${field() ? "open" : "closed"}, the focus on ${doc().activeElement?.className}`);
    }
    step = "the slider's field: left by a click elsewhere (blur)";
    if (await typeIn(target(0.5))) {
      field().blur();
      await settle();
      ok(!field() && valueOf(rg) === target(0.5) && doc().activeElement !== ctl(rg.key), `blur: ${valueOf(rg)}, the field ${field() ? "open" : "closed"}, the focus pulled back to the slider: ${doc().activeElement === ctl(rg.key)}`);
    }
    step = "the slider's field: left by Tab";
    if (await typeIn(target(1))) {
      const next = ctl(sw.key);
      await key("Tab", field());
      // (the browser moves the focus on: the next control)
      next.focus();
      await settle();
      ok(!field() && valueOf(rg) === target(1) && doc().activeElement === next, `Tab: ${valueOf(rg)}, the field ${field() ? "open" : "closed"}, the focus on ${doc().activeElement?.className} (not the next control)`);
    }
    doc().activeElement?.blur?.();
  });

// ------------------------------------------------------------------------------- quality
if (part("quality"))
  await guard(async () => {
    area = "quality";
    // the qualities the page may offer and the query each writes into the address (the sides read it
    // on every render or frame: types.ts, ViewProps); Standard is the page with no query
    const QUALITY = { fast: { w: "640", k: "0.25" }, light: { w: "960", k: "0.375" }, standard: {}, sharp: { w: "1920", k: "1" } };
    const LABEL = { fast: "Fast · 640 × 360", light: "Light · 960 × 540", standard: "Standard · 1280 × 720", sharp: "Sharp · 1920 × 1080" };
    const queryOf = (href) => Object.fromEntries(new URL(href).searchParams);
    const sameQuery = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    const q = () => $("[data-quality]");
    step = "Quality with no query";
    await open("/#A13+B01?A13.track=0.6");
    ok(q()?.getAttribute("data-quality") === "standard", `with no query Quality is ${q()?.getAttribute("data-quality")}`);
    const offered = await openDropdown(q());
    const known = offered.filter((v) => v in QUALITY);
    ok(offered.join(",") === Object.keys(QUALITY).join(","), `Quality offers ${offered.join(",")}, not ${Object.keys(QUALITY).join(",")}`);
    for (const v of known) ok(text($(`[data-quality] [data-option="${v}"]`)) === LABEL[v], `the option ${v} reads "${text($(`[data-quality] [data-option="${v}"]`))}", not "${LABEL[v]}"`);
    await key("Escape");
    // in the top bar, before Upload and Export
    const top = $("[data-top]");
    const order = top ? [...top.querySelectorAll("[data-quality], [data-upload], [data-export-open]")].map((el) => (el.matches("[data-quality]") ? "quality" : el.matches("[data-upload]") ? "upload" : "export")) : [];
    ok(order.join(",") === "quality,upload,export", `the top bar holds ${order.join(", ") || "none of them"}, not Quality, Upload, Export in that order`);
    ok($("[data-play]")?.closest("[data-stage]") && $("[data-reset]")?.closest("[data-stack]"), "Play/Pause is not on the picture, or Reset not in the layers");
    // each one, and back to Standard: the address changes in place, nothing reloads, the views are
    // drawn again with the same layers, the stack and its settings kept
    for (const v of [...known.filter((x) => x !== "standard"), "standard"]) {
      step = `Quality: ${v}`;
      const before = win();
      const was = views();
      const ids = (x) => x?.layers?.map((l) => `${l.effect.id}:${JSON.stringify(l.params)}`).join(",");
      await choose(q(), v);
      await settle(10);
      ok(win() === before, `choosing ${v} loaded the page again`);
      const got = queryOf(win().location.href);
      const search = Object.keys(QUALITY[v]).length ? `?${new URLSearchParams(QUALITY[v])}` : "";
      ok(sameQuery(got, QUALITY[v]) && win().location.search === search && win().location.hash === "#A13+B01?A13.track=0.6", `${v}: the address is ${win().location.href}: the query is not ${search || "none"} or the hash is not kept`);
      ok(q()?.getAttribute("data-quality") === v, `then Quality is ${q()?.getAttribute("data-quality")}, not ${v}`);
      ok(win().sessionStorage.getItem("vhs-quality") === v, `the choice is not noted for the tab (vhs-quality is ${win().sessionStorage.getItem("vhs-quality")})`);
      const now = views();
      ok(now.engine && now.reel && now.engine !== was.engine && now.reel !== was.reel, `the views were not drawn again (engine props ${now.engine === was.engine ? "the same object" : "new"}, reel props ${now.reel === was.reel ? "the same object" : "new"})`);
      ok(ids(now.engine) === ids(was.engine) && ids(now.reel) === ids(was.reel), `the views were given other layers: ${ids(now.engine)} / ${ids(now.reel)}, not ${ids(was.engine)} / ${ids(was.reel)}`);
      ok(layerIds().join("+") === "A13+B01" && selectedLayer() === "B01", `then the stack is ${layerIds().join("+")} (${selectedLayer()} selected)`);
    }
    step = "Quality with a query of its own";
    await open("/?k=0.75#A13");
    ok(q()?.getAttribute("data-quality") === "custom", `with ?k=0.75 Quality is ${q()?.getAttribute("data-quality")}`);
    await openDropdown(q());
    const custom = $('[data-quality] [data-option="custom"]');
    ok(custom && text(custom) === "Custom (k=0.75)" && custom.getAttribute("aria-disabled") === "true", `with ?k=0.75 the custom choice is ${custom?.outerHTML?.slice(0, 120)}`);
    await key("Escape");
    step = "a quality chosen with other keys in the query: they stay, in their order, its own after them";
    await open("/?x=1&k=0.75&y=a%20b#A13");
    {
      const before = win();
      await choose(q(), "fast");
      ok(win() === before && win().location.search === "?x=1&y=a%20b&w=640&k=0.25" && win().location.hash === "#A13", `Fast from ?x=1&k=0.75&y=a%20b: ${win() === before ? "" : "a reload, "}${win().location.search}${win().location.hash}`);
      ok(q()?.getAttribute("data-quality") === "fast", `then Quality is ${q()?.getAttribute("data-quality")}`);
      await choose(q(), "standard");
      ok(win() === before && win().location.search === "?x=1&y=a%20b" && win().location.hash === "#A13", `Standard then: ${win() === before ? "" : "a reload, "}${win().location.search}${win().location.hash}`);
    }
    step = "an old Fast address, with s=0.5: custom, and Fast chosen from it drops s";
    await open("/?w=640&k=0.25&s=0.5#A13");
    ok(q()?.getAttribute("data-quality") === "custom", `with ?w=640&k=0.25&s=0.5 Quality is ${q()?.getAttribute("data-quality")}, not custom`);
    {
      const before = win();
      await choose(q(), "fast");
      ok(win() === before && win().location.search === "?w=640&k=0.25" && win().location.hash === "#A13", `Fast from ?w=640&k=0.25&s=0.5: ${win() === before ? "" : "a reload, "}${win().location.search}${win().location.hash}`);
      ok(q()?.getAttribute("data-quality") === "fast", `then Quality is ${q()?.getAttribute("data-quality")}`);
    }
    for (const query of ["w=640", "s=0.5", "w=960&k=0.375&s=0.75", "k=1&k=1&w=1920", "w=1920&k=1&s=1", "w=640&k=0.25&k=0.25", "k=&w=1920"]) {
      step = `a partial, doubled or unknown set: ?${query}`;
      await open(`/?${query}#A13`);
      ok(q()?.getAttribute("data-quality") === "custom", `with ?${query} Quality is ${q()?.getAttribute("data-quality")}, not custom`);
    }
    for (const [v, query] of Object.entries(QUALITY)) {
      if (!known.includes(v) || v === "standard") continue;
      step = `Quality read from the query of ${v}, in another order`;
      await open(`/?${new URLSearchParams(Object.entries(query).reverse())}#A13`);
      ok(q()?.getAttribute("data-quality") === v, `with ?${new URLSearchParams(Object.entries(query).reverse())} Quality is ${q()?.getAttribute("data-quality")}, not ${v}`);
    }
  });

// ---------------------------------------------------------------- the status of the two views
if (part("status"))
  await guard(async () => {
    area = "status";
    step = "A13+B01 with no WebGL";
    await open("/#A13+B01");
    await pause();
    await until(() => errorShown() === NO_WEBGL2, 1500);
    ok(errorShown() === NO_WEBGL2, `with no WebGL the stage says "${errorShown()}"`);
    const v = views();
    if (ok(v.engine && v.reel, "the two views' onStatus could not be reached through React's developer-tools hook")) {
      // (a view's report is drawn at a render of its own: the checks after it wait for it)
      const tell = async (side, s) => {
        side.onStatus(s);
      };
      step = "the engine's error taken back";
      await tell(v.engine, {});
      await soon(() => !errorShown() && !noticeShown(), `error "${errorShown()}", notice "${noticeShown()}"`);
      step = "an error from the reel view";
      await tell(v.reel, { error: "R broke" });
      await soon(() => errorShown() === "R broke", `the stage says "${errorShown()}"`);
      step = "an error from each: the engine's";
      await tell(v.engine, { error: "E broke" });
      await soon(() => errorShown() === "E broke", `the stage says "${errorShown()}"`);
      step = "loading from either";
      await tell(v.engine, { loading: true });
      await tell(v.reel, {});
      await soon(() => loadingNow() && !errorShown() && !/loading/.test(statusShown()), `the engine loading: the stage ${loadingNow() ? "loading" : "not loading"}, the chip "${statusShown()}"`);
      await tell(v.engine, {});
      await tell(v.reel, { loading: true });
      await soon(() => loadingNow() && !/loading/.test(statusShown()), `the reel loading: the stage ${loadingNow() ? "loading" : "not loading"}, the chip "${statusShown()}"`);
      // the chip says nothing of a load (the loader does): playing, it has nothing to say and is not
      // drawn; paused, it says only that. The corner is held at the right, Fit/Fill last in it, so
      // that the button does not move when the chip comes and goes
      step = "the chip during a load";
      for (let k = 0; k < 2; k++) {
        ok(playState() === "playing" ? !$("[data-status]") : statusShown() === "paused", `loading and ${playState()}, the chip ${$("[data-status]") ? `says "${statusShown()}"` : "is not drawn"}`);
        await click($("[data-play]"));
      }
      const corner = (prop) => cssRules.filter((r) => r.sel.split(",").map((x) => x.trim()).includes(".stage-corner")).flatMap((r) => r.decls).find(([q]) => q === prop)?.[1];
      ok(corner("right") === "10px" && !corner("left") && $(".stage-corner")?.lastElementChild?.matches("[data-fit]"), `the corner is not held at the right with Fit/Fill last in it (right ${corner("right")}, left ${corner("left")}, last ${$(".stage-corner")?.lastElementChild?.outerHTML?.slice(0, 60)})`);

      // the loader, from what the views say: in the middle of the picture once a load has lasted its
      // wait, the least share told by a view that loads, never back within one load, gone when it ends
      const loader = () => $("[data-loader]");
      const valueNow = () => loader()?.getAttribute("aria-valuenow") ?? null;
      const RING = 2 * Math.PI * 21;
      step = "the loader: nothing loading, none";
      await tell(v.reel, {});
      await soon(() => !loader(), `with nothing loading the loader is still there (${loader()?.getAttribute("data-loader")})`);
      step = "the loader: only once a load has lasted its wait, its share not known";
      {
        const w = watchLoader();
        const from = win().performance.now();
        await tell(v.engine, { loading: true });
        await soon(() => loader()?.getAttribute("data-loader") === "on", `the engine loading: no loader (${w.says()})`);
        ok(w.shownAt() - from >= LOADER_MS.delay, `the loader showed ${Math.round(w.shownAt() - from)} ms after the load began, not after ${LOADER_MS.delay}`);
        const l = loader();
        ok(l?.getAttribute("role") === "progressbar" && l.getAttribute("aria-label") === "Loading the footage" && l.getAttribute("aria-valuemin") === "0" && l.getAttribute("aria-valuemax") === "100" && !l.hasAttribute("aria-valuenow") && l.classList.contains("stage-loader") && l.classList.contains("is-unknown"), `the loader: ${l?.outerHTML.slice(0, 220)}`);
        ok($("svg", l)?.getAttribute("aria-hidden") === "true" && $$("circle", l).length === 2 && $(".loader-arc", l) && $(".loader-track", l), "the loader's ring is not a track and an arc, hidden from screen readers");
        // above the picture and under the buttons and chips: in the cell, after the frame, before Play
        const kids = [...$("[data-stage]").children];
        ok(l?.parentElement === $("[data-stage]") && kids.indexOf(l) > kids.indexOf($(".stage-frame")) && kids.indexOf(l) < kids.indexOf($("[data-play]")), `the loader is not in the cell between the frame and the buttons: ${kids.map((k) => k.className).join(" | ")}`);
        step = "the loader: a share told, the arc that much of the ring";
        await tell(v.engine, { loading: true, progress: 0.4 });
        await soon(() => valueNow() === "40" && !loader()?.classList.contains("is-unknown"), `the engine at 0.4: the loader says ${valueNow()}`);
        const dash = (share) => `${(share * RING).toFixed(2)} ${RING.toFixed(2)}`;
        ok((loader() && $(".loader-arc", loader())?.style.strokeDasharray.replace(/px/g, "").replace(/,\s*/g, " ")) === dash(0.4), `at 0.4 the arc's dash is ${$(".loader-arc", loader())?.style.strokeDasharray}, not ${dash(0.4)}`);
        step = "the loader: a smaller share in the same load is not shown";
        await tell(v.engine, { loading: true, progress: 0.2 });
        await settle(40);
        ok(valueNow() === "40", `the engine went from 0.4 to 0.2: the loader says ${valueNow()}`);
        await tell(v.engine, { loading: true, progress: 0.7 });
        await soon(() => valueNow() === "70", `the engine at 0.7: the loader says ${valueNow()}`);
        step = "the loader: two views loading, the lesser share, still never back";
        await tell(v.reel, { loading: true, progress: 0.5 });
        await settle(40);
        ok(valueNow() === "70", `the reel at 0.5 beside the engine's 0.7: the loader says ${valueNow()}`);
        await tell(v.reel, { loading: true, progress: 0.9 });
        await tell(v.engine, { loading: true, progress: 0.95 });
        await soon(() => valueNow() === "90", `the engine at 0.95 and the reel at 0.9: the loader says ${valueNow()}`);
        step = "the loader: no share told any more, the best told stays";
        await tell(v.engine, { loading: true });
        await tell(v.reel, { loading: true });
        await settle(40);
        ok(valueNow() === "90" && !loader()?.classList.contains("is-unknown"), `no share told: the loader says ${valueNow()}${loader()?.classList.contains("is-unknown") ? ", unknown" : ""}`);
        step = "the loader: the load over, it fades out and goes";
        await tell(v.engine, {});
        await tell(v.reel, {});
        await soon(() => !loader(), `the load over, the loader is still there (${w.says()})`);
        const leaving = w.seen.findIndex((s) => s.phase === "leaving");
        const gone = w.seen.findIndex((s, i) => i > leaving && !s.phase);
        ok(leaving > 0 && gone > leaving && w.seen[gone].t - w.seen[leaving].t >= LOADER_MS.fade - 1, `the loader did not fade out over ${LOADER_MS.fade} ms: ${w.says()}`);
        ok(rising(w.shares()), `the shares the loader told went back: ${w.shares().join(", ")}`);
        w.stop();
      }
      step = "the loader: a new load starts with no share";
      await tell(v.engine, { loading: true });
      await soon(() => loader()?.getAttribute("data-loader") === "on" && loader().classList.contains("is-unknown") && valueNow() === null, `a new load: the loader says ${valueNow()}${loader()?.classList.contains("is-unknown") ? ", unknown" : ""}`);
      await tell(v.engine, {});
      await soon(() => !loader(), "the loader is still there after the load");
      step = "the loader: a load shorter than its wait shows nothing";
      {
        const w = watchLoader();
        const from = win().performance.now();
        await tell(v.engine, { loading: true });
        await sleep(30);
        await tell(v.engine, {});
        const lasted = win().performance.now() - from;
        await sleep(LOADER_MS.delay * 2 * SLOW);
        // (a machine so busy that the load outlasted the wait may show it)
        if (lasted < LOADER_MS.delay - 20) ok(!w.seen.some((s) => s.phase), `a load of ${Math.round(lasted)} ms showed the loader: ${w.says()}`);
        w.stop();
      }
      step = "the loader: none over a failure";
      await tell(v.engine, { loading: true, error: "E broke" });
      await sleep(LOADER_MS.delay * 2 * SLOW);
      ok(!loader() && errorShown() === "E broke", `loading with an error: the loader ${loader() ? "shows" : "does not show"}, the stage says "${errorShown()}"`);
      await tell(v.engine, {});
      step = "the lower frame rate";
      await click($("[data-play]"));
      await tell(v.engine, { fps: 30 });
      await tell(v.reel, { fps: 12.4 });
      await soon(() => /(^|\s)12 fps/.test(statusShown()) && !loadingNow(), `30 and 12.4 fps: "${statusShown()}"`);
      await tell(v.reel, { fps: 60 });
      await soon(() => /(^|\s)30 fps/.test(statusShown()), `30 and 60 fps: "${statusShown()}"`);
      step = "the time a frame takes: the engine's when both say it";
      await tell(v.engine, { fps: 30, ms: 8.24 });
      await tell(v.reel, { fps: 60, ms: 20 });
      // (one small chip: its parts joined by " · ")
      const msChip = () => statusShown().split(" · ").find((t) => /ms a frame/.test(t)) ?? null;
      await soon(() => msChip() === "8.2 ms a frame" && $("[data-status]")?.getAttribute("title") === "The frame rate, and the time from starting a frame to the graphics card having finished it", `engine 8.24 ms, reel 20 ms: "${msChip()}" (title "${$("[data-status]")?.getAttribute("title")}")`);
      const chips = statusShown().split(" · ");
      ok(chips.indexOf("8.2 ms a frame") === chips.indexOf("30 fps") + 1, `the chip reads ${chips.join(" | ")}: the frame time does not follow the frame rate`);
      await tell(v.engine, { fps: 30, ms: 12.6 });
      await soon(() => msChip() === "13 ms a frame", `engine 12.6 ms: "${msChip()}"`);
      await tell(v.engine, { fps: 30 });
      await soon(() => msChip() === "20 ms a frame", `only the reel says 20 ms: "${msChip()}"`);
      await tell(v.reel, { fps: 60 });
      await soon(() => !msChip(), `neither says a time: "${msChip()}"`);
      await tell(v.engine, { fps: 30, ms: 9.96 });
      await soon(() => msChip() === "10.0 ms a frame" || msChip() === "10 ms a frame", `engine 9.96 ms: "${msChip()}"`);
      step = "no frame rate while paused";
      await pause();
      ok(!/fps|ms a frame/.test(statusShown()) && statusShown().includes("paused"), `paused with 30 and 60 fps and a frame time reported: "${statusShown()}"`);
      await click($("[data-play]"), "Play");
      ok(/(^|\s)30 fps/.test(statusShown()) && !statusShown().includes("paused"), `playing again: "${statusShown()}"`);
      step = "a note";
      await tell(v.reel, { error: "note: shown on its own footage instead" });
      await soon(() => noticeShown() === "shown on its own footage instead" && !errorShown(), `notice "${noticeShown()}", error "${errorShown()}"`);
      await tell(v.reel, { error: "NOTE:also quiet" });
      await soon(() => noticeShown() === "also quiet" && !errorShown(), `"NOTE:also quiet": notice "${noticeShown()}", error "${errorShown()}"`);
      step = "an error and a note: the error";
      await tell(v.engine, { error: "Something broke" });
      await soon(() => errorShown() === "Something broke" && !noticeShown(), `error "${errorShown()}", notice "${noticeShown()}"`);
      await pause();
      ok(statusShown().includes("paused"), `paused, the status says "${statusShown()}"`);
      step = "a view taken off: what it said goes with it";
      await click($('[data-remove="A13"]'));
      ok(!errorShown() && noticeShown() === "also quiet", `A13 taken off: error "${errorShown()}", notice "${noticeShown()}"`);
      step = "Reset clears what the views said";
      await click($("[data-reset]"));
      await soon(() => !noticeShown() && !errorShown(), `after Reset: notice "${noticeShown()}", error "${errorShown()}"`);
    }
    step = "the plain footage fails to load";
    media.fail = (src) => src.includes("ring.mp4");
    // the failure comes 100 ms on, as a file's would over the network: one that comes before the
    // view's first effect has run is overwritten by its "loading" (stage.tsx, Untreated), a race
    // only a stub this quick meets
    media.delay = 100;
    await follow("#none?footage=dig");
    await until(() => errorShown() === "This footage could not be loaded.", 3000);
    ok(errorShown() === "This footage could not be loaded.", `the plain footage dig failed to load: the stage says "${errorShown()}" (stack ${layerIds().join("+") || "empty"}, video ${$(".stage .untreated")?.getAttribute("src")}, error ${$(".stage .untreated")?.error?.code})`);
    media.fail = null;
    media.delay = 10;
    await follow("#none?footage=look");
    await until(() => !errorShown(), 1500);
    ok(!errorShown(), `another footage chosen, the stage still says "${errorShown()}"`);
    // the loader over the plain footage: a tile chosen, its video's length known, then what has come
    // of the stretch it plays growing (front: 2.2 to 4.6 s of road.mp4's 10.04; 25, 35, 42 % of the
    // file are 12, 54 and 83 % of the stretch), then its first frame
    step = "the loader: a tile chosen, its video coming in by shares";
    {
      await until(() => !$("[data-loader]"), 1000);
      const w = watchLoader();
      media.trickle = [0.25, 0.35, 0.42];
      media.delay = 90;
      const from = win().performance.now();
      await pickFootage("front");
      await soon(() => footageNow() === "front" && $("[data-loader]"), `front chosen: no loader while its video comes (${w.says()})`);
      await soon(() => !loadingNow() && !$("[data-loader]"), `front's video come: the stage ${loadingNow() ? "still loading" : "not loading"}, the loader ${w.says()}`, 3000);
      media.trickle = null;
      media.delay = 10;
      ok(w.shownAt() - from >= LOADER_MS.delay, `the loader showed ${Math.round(w.shownAt() - from)} ms after the tile was chosen, not after ${LOADER_MS.delay}`);
      const shares = w.shares();
      ok(rising(shares) && shares.includes(54) && shares.at(-1) >= 54 && shares.every((s) => [0, 12, 54, 83].includes(s)), `the shares told were ${shares.join(", ") || "none"}: not rising through those of the stretch (0, 12, 54, 83) (${w.says()})`);
      w.stop();
    }
    // ------------------------------------------------ fill and fit, and what stands on the cell
    step = "fill at first: the frame in the picture's shape covers the cell; the button's arrows point to the centre";
    storage.removeItem("vhs-view");
    await open("/#A13");
    await pause();
    const st = () => $("[data-stage]");
    const fitB = () => $("[data-fit]");
    // (the four arrows are drawn pointing out; in fill the stylesheet turns each half round: the
    // button's data-fit says which, the css part checks the turn)
    const arrows = () => ($$(".fit-arrow", fitB()).length === 4 ? (fitB()?.getAttribute("data-fit") ?? "") : "");
    ok(st()?.getAttribute("data-view") === "fill" && st()?.classList.contains("is-fill") && fitB()?.getAttribute("aria-label") === "Fit the whole picture" && fitB()?.getAttribute("title") === "Fit the whole picture", `at first: ${st()?.getAttribute("data-view")}, the button "${fitB()?.getAttribute("aria-label")}" (title "${fitB()?.getAttribute("title")}")`);
    ok($("[data-frame] .stage-picture", st()) && $("[data-frame]", st())?.contains($(".engine-host")), "the views are not in the frame inside the cell");
    ok(st()?.getAttribute("data-aspect") === (16 / 9).toFixed(4), `the frame's shape is ${st()?.getAttribute("data-aspect")}, not 16:9`);
    const inward = arrows();
    step = "pressed: fit, the arrows outwards, the choice remembered and not written in the address";
    const was = { hash: hash(), search: win().location.search };
    await click(fitB(), "fit/fill");
    ok(st()?.getAttribute("data-view") === "fit" && st()?.classList.contains("is-fit") && fitB()?.getAttribute("aria-label") === "Fill the space" && fitB()?.getAttribute("title") === "Fill the space", `pressed: ${st()?.getAttribute("data-view")}, the button "${fitB()?.getAttribute("aria-label")}"`);
    ok(arrows() && inward && arrows() !== inward, "the button's arrows did not turn outwards");
    ok(storage.getItem("vhs-view") === "fit", `the choice is not remembered (vhs-view is ${storage.getItem("vhs-view")})`);
    await sleep(250);
    ok(hash() === was.hash && win().location.search === was.search, `the choice was written in the address: ${win().location.search}${hash()}, not ${was.search}${was.hash}`);
    await open("/#A13");
    ok(st()?.getAttribute("data-view") === "fit" && fitB()?.getAttribute("aria-label") === "Fill the space", `opened again the picture is ${st()?.getAttribute("data-view")}, not fit as chosen`);
    await click(fitB(), "fit/fill");
    ok(st()?.getAttribute("data-view") === "fill" && storage.getItem("vhs-view") === "fill" && arrows() === inward, `pressed again: ${st()?.getAttribute("data-view")}, remembered ${storage.getItem("vhs-view")}`);
    step = "fit and fill change smoothly: the frame drawn from the size it had to its new one, then left as it is";
    {
      const fr = () => $("[data-frame]", st());
      const changing = () => Boolean(fr()?.classList.contains("is-changing"));
      await open("/#A13");
      await pause();
      ok(!changing() && !fr()?.style.transform, `on first paint the frame is ${changing() ? "marked as changing" : "still"}, transform "${fr()?.style.transform}"`);
      // (the layout stand-in gives the frame of a fitted picture a smaller box than a filling one)
      const before = st()?.getAttribute("data-view");
      await click(fitB(), "fit/fill");
      ok(st()?.getAttribute("data-view") !== before && changing() && fr()?.style.transform === "" && fr()?.style.transition === "", `pressed: ${before} -> ${st()?.getAttribute("data-view")}, the frame ${changing() ? "changing" : "not marked as changing"}, inline transform "${fr()?.style.transform}", transition "${fr()?.style.transition}" (the stylesheet's end, under its transition)`);
      await soon(() => !changing(), "the change to end and its mark to come off (350 ms and a little)", 1500);
      step = "pressed again mid-change: it turns back from where it is";
      const from = st()?.getAttribute("data-view");
      await click(fitB(), "fit/fill");
      await click(fitB(), "fit/fill");
      ok(st()?.getAttribute("data-view") === from && changing(), `pressed twice from ${from}: ${st()?.getAttribute("data-view")}, ${changing() ? "changing" : "not changing"}`);
      await soon(() => !changing(), "the change back to end", 1500);
      step = "a resize: never a change of its own, and one under way ends at once";
      win().dispatchEvent(new (win().Event)("resize"));
      await settle();
      ok(!changing(), "a resize of the window set the frame changing");
      await click(fitB(), "fit/fill");
      ok(changing(), "pressed: the frame is not changing");
      win().dispatchEvent(new (win().Event)("resize"));
      await settle();
      ok(!changing() && !fr()?.style.transform, `a resize during the change left it ${changing() ? "changing" : "still"}, transform "${fr()?.style.transform}"`);
      step = "reduced motion: fit and fill at once";
      const real = win().matchMedia;
      win().matchMedia = (q) => (/prefers-reduced-motion:\s*reduce/.test(q) ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } : real.call(win(), q));
      try {
        const was = st()?.getAttribute("data-view");
        await click(fitB(), "fit/fill");
        ok(st()?.getAttribute("data-view") !== was && !changing() && !fr()?.style.transform, `with reduced motion: ${was} -> ${st()?.getAttribute("data-view")}, the frame ${changing() ? "changing" : "at once"}`);
      } finally {
        win().matchMedia = real;
      }
      await click(fitB(), "fit/fill");
      await soon(() => !changing(), "the last change to end", 1500);
    }
    step = "on the cell, not in the frame: Play/Pause at the bottom left, the status chip beside fit/fill, a note or an error";
    {
      // (paused: the chip says so, with nothing else to say while the engine has no WebGL)
      await pause();
      const corner = $(".stage-corner", st());
      ok($("[data-play]")?.parentElement === st() && corner?.parentElement === st() && corner.lastElementChild === fitB() && $("[data-status]", corner) && $("[data-status]").nextElementSibling === fitB(), `the picture's buttons are not on the cell where they belong: ${[...(st()?.children ?? [])].map((c) => c.className).join(" | ")}`);
      const v = views();
      v.engine?.onStatus({ error: "note: shown on its own footage" });
      await soon(() => $("[data-notice]")?.parentElement === st() && !$("[data-frame]")?.contains($("[data-notice]")), "a view's note is not a chip on the cell");
      v.engine?.onStatus({ error: "Broken" });
      await soon(() => $("[data-error]")?.parentElement === st() && $("[data-error]")?.localName === "pre", "a view's error is not a chip on the cell");
      v.engine?.onStatus({});
      await soon(() => !$("[data-error]") && !$("[data-notice]"), "a chip stays when the view has nothing to say");
    }
    step = "the buttons' drawings: Play and Pause both drawn, the button's state saying which shows; an arrow for each corner";
    {
      const pb = () => $("[data-play]");
      const glyphs = () => $$("path", pb()).map((p) => p.getAttribute("class")).join(", ");
      ok(glyphs() === "play-glyph play-triangle, play-glyph play-bars" && pb()?.getAttribute("data-play") === "paused", `Play/Pause, paused: ${glyphs()} (${pb()?.getAttribute("data-play")})`);
      await click(pb(), "Play");
      ok(glyphs() === "play-glyph play-triangle, play-glyph play-bars" && pb()?.getAttribute("data-play") === "playing", `played: ${glyphs()} (${pb()?.getAttribute("data-play")}): not the same two drawings, the other shown`);
      await pause();
      const corners = $$(".fit-arrow", fitB()).map((a) => {
        const s = a.getAttribute("style") ?? "";
        return `${/--dx:\s*(-?\d)/.exec(s)?.[1]},${/--dy:\s*(-?\d)/.exec(s)?.[1]}`;
      });
      ok(corners.join(" ") === "-1,-1 1,-1 -1,1 1,1", `the arrows' corners are ${corners.join(" ") || "none"}, not one arrow for each corner`);
    }
  });

// ------------------------------------------------------------------------- the plain footage
if (part("footage"))
  await guard(async () => {
    area = "plain footage";
    step = "#none: the default footage as it is";
    await open("/#none");
    const v = () => $(".stage .untreated");
    const f0 = footageById(defaultFootage([]));
    ok(v()?.localName === "video" && v().getAttribute("src") === `reel/clips/${f0.clip}.mp4` && v().muted !== false, `the empty stack shows ${v()?.outerHTML?.slice(0, 120)}`);
    step = "a shot that ends its clip (headon), past its end";
    await follow("#none?footage=headon");
    const headon = footageById("headon");
    await waitFor(() => v()?.readyState >= 2, "the footage to load");
    if (v()) {
      v().currentTime = headon.t1 - 0.19;
      await sleep(700);
      ok(!v().paused && !v().ended, `0.7 s later the footage has stopped (paused ${v().paused}, ended ${v().ended}, at ${v().currentTime.toFixed(2)} s)`);
      ok(v().currentTime >= headon.t0 && v().currentTime < headon.t1 - 0.1, `0.7 s later the footage is at ${v().currentTime.toFixed(2)} s, outside its stretch (${(headon.t0 + 0.05).toFixed(2)} to ${(headon.t1 - 0.1).toFixed(2)} s)`);
    }
    step = "Pause and Play";
    await click($("[data-play]"));
    await soon(() => v()?.paused, "paused, the footage plays on");
    await click($("[data-play]"));
    await soon(() => v() && !v().paused, "played again, the footage is still paused");
    step = "a clip of the vector film: its frames at its rate";
    await follow("#none?footage=m-hand");
    await until(() => v()?.localName === "img", 1000);
    const src0 = v()?.getAttribute("src");
    ok(/^machina\/clips\/hand\/\d{3}\.jpg$/.test(src0 ?? ""), `the clip is shown as ${v()?.outerHTML?.slice(0, 120)}`);
    await soon(() => v()?.getAttribute("src") !== src0, "playing, the clip's frame to change");
    await click($("[data-play]"));
    const held = v()?.getAttribute("src");
    await sleep(300);
    ok(v()?.getAttribute("src") === held, "paused, the clip's frame still changes");
    await click($("[data-play]"));
    step = "Clear from a stack: the footage the stack was on";
    await follow("#A13?footage=chase");
    await showing(["A13"]);
    await click($("[data-clear]"));
    ok(v()?.localName === "video" && v().getAttribute("src") === `reel/clips/${footageById("chase").clip}.mp4` && footageNow() === "chase", `after Clear: ${v()?.outerHTML?.slice(0, 100)}, footage ${footageNow()}`);
    checkViews([]);
  });

// ---------------------------------------------------------- the right column: the footage, then the settings
if (part("side"))
  await guard(async () => {
    area = "side";
    await open("/#A13");
    await pause();
    const side = $(".panel-side");
    step = "the footage above the settings, in the right column";
    const f = footageEl(), c = $("[data-controls]");
    ok(side?.localName === "aside" && f && c && side.contains(f) && side.contains(c) && Boolean(f.compareDocumentPosition(c) & 4), "the footage block is not above the settings in the right column");
    ok($(".side-footage")?.contains(f) && $(".side-settings")?.contains(c) && !$(".centre [data-footage], .panel-list [data-footage]"), "the footage and the settings are not each in their part of the right column");
    ok(text($(".footage-note", f)) === "Your video never leaves this device: nothing is uploaded anywhere.", `the privacy line reads "${text($(".footage-note", f))}"`);
    const about = $("[data-about]", c);
    ok(about && [...c.querySelectorAll("[data-param]")].every((p) => Boolean(p.compareDocumentPosition(about) & 4)), "the description is not under the controls");
    checkPicker(["A13"]);
    step = "Upload, the first cell and the top bar's button, open the file picker";
    const input = $("[data-upload-input]");
    let asked = 0;
    input?.addEventListener("click", () => asked++);
    await click($("[data-upload-tile]"), "the Upload cell");
    await click($("[data-upload]"), "Upload in the top bar");
    ok(input?.getAttribute("type") === "file" && /video\/\*/.test(input.getAttribute("accept") ?? "") && asked === 2, `the file picker was asked for ${asked} times (input ${input?.outerHTML?.slice(0, 120)})`);
    step = "folded to one row, and open again";
    const fold = () => $("[data-footage-fold]");
    ok(fold()?.getAttribute("data-footage-fold") === "open" && text(fold()) === "Fewer" && fold().getAttribute("aria-expanded") === "true", `on a window 900 high the footage is ${fold()?.getAttribute("data-footage-fold")}, its toggle "${text(fold())}"`);
    const last = FOOTAGE.at(-1).id;
    await pickFootage(last);
    await click(fold(), "the fold");
    const cells = () => [...($(".footage-tiles")?.children ?? [])].filter((x) => !x.classList.contains("is-hidden"));
    ok(cells().length === 4 && cells()[0].matches("[data-upload-tile]") && cells().some((x) => x.getAttribute("data-footage-option") === last), `folded: ${cells().length} cells shown (${cells().map((x) => x.getAttribute("data-footage-option") ?? "upload").join(",")}), not Upload, the chosen ${last} and two more`);
    ok(text(fold()) === `All ${FOOTAGE.length + 1}` && fold().getAttribute("aria-expanded") === "false", `folded, the toggle says "${text(fold())}"`);
    ok(cells().filter((x) => x.matches("[data-footage-option]")).every((x) => x.getAttribute("tabindex") === "0" || x.getAttribute("aria-checked") !== "true") && $$(".footage-tile.is-hidden").every((x) => x.getAttribute("tabindex") === "-1"), "a hidden tile can be reached by Tab");
    await click(fold(), "the fold");
    ok(cells().length === FOOTAGE.length + 1, `open again: ${cells().length} cells shown`);
    step = "the settings: earlier, later, Remove";
    await follow("#A13+A14+B01?sel=A14");
    await showing(["A13", "A14", "B01"], "A14");
    // the head in two rows: the id and the name on one line, then the arrows at the left and Remove at the right
    {
      const head = $(".settings-head");
      const [row1, row2] = [...(head?.children ?? [])];
      const order = [...(row2?.children ?? [])].map((b) => (b.matches("[data-nudge]") ? `nudge${b.getAttribute("data-nudge")}` : b.matches("[data-settings-remove]") ? "remove" : b.className));
      ok(head?.children.length === 2 && row1?.matches("h2.settings-title") && row2?.matches(".settings-actions"), `the settings head is not the title over the buttons: ${[...(head?.children ?? [])].map((x) => x.className).join(" | ")}`);
      ok([...(row1?.children ?? [])].map((x) => x.className).join() === "settings-id,settings-name" && text($(".settings-id", row1)) === "A14" && $(".settings-name", row1)?.getAttribute("title") === BY_ID.get("A14").name, `the head's first row: ${row1?.innerHTML?.slice(0, 160)}`);
      ok(order.join() === "nudge-1,nudge1,remove" && $("[data-settings-remove]", row2)?.classList.contains("settings-remove"), `the head's second row is ${order.join(", ")}, not the two arrows then Remove (at the right)`);
    }
    await click($('[data-nudge="-1"]'), "Earlier");
    ok(layerIds().join("+") === "A14+A13+B01" && selectedLayer() === "A14", `Earlier on A14: ${layerIds().join("+")}`);
    ok($('[data-nudge="-1"]')?.disabled && !$('[data-nudge="1"]')?.disabled, "the first layer's Earlier is not disabled, or its Later is");
    await click($('[data-nudge="1"]'), "Later");
    await click($('[data-nudge="1"]'), "Later");
    ok(layerIds().join("+") === "A13+A14+B01" && message() === SAYS.beforeFilters("A14", ["A13", "A14", "B01"]), `Later twice on A14: ${layerIds().join("+")}, "${message()}"`);
    await click($("[data-settings-remove]"), "Remove");
    ok(layerIds().join("+") === "A13+B01", `Remove on A14: ${layerIds().join("+")}`);
  });

// ------------------------------------------------------------------- the words a visitor reads
if (part("words"))
  await guard(async () => {
    area = "words";
    // what the shell itself says: its text, titles, labels and placeholders, without the catalogue's
    // own words (names, descriptions, notes, settings) and what a side says on the picture
    // longest first, so a name inside a description does not break the description's removal
    const names = EFFECTS.flatMap((e) => [e.about, e.note, e.name])
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const shellWords = () => {
      const root = $("#root").cloneNode(true);
      for (const el of root.querySelectorAll(".stage-picture, [data-error], [data-notice], .about, [data-controls] [data-param]")) el.remove();
      const attrs = [...root.querySelectorAll("[title], [aria-label], [placeholder]")].flatMap((el) => ["title", "aria-label", "placeholder"].map((a) => el.getAttribute(a)).filter(Boolean));
      let all = [text(root), ...attrs].join(" | ");
      for (const n of names) all = all.split(n).join("");
      return all;
    };
    const BANNED = /\b(effects?|shaders?|reel|machina|vector film|film filters?|browser filters?)\b/i;
    const look = (what) => {
      const w = shellWords();
      const m = BANNED.exec(w);
      ok(!m, `${what}: the shell says "${m?.[0]}": ...${m ? w.slice(Math.max(0, m.index - 60), m.index + 60) : ""}...`);
    };
    step = "the first screen";
    await open("/");
    await pause();
    look("the first screen");
    step = "no layers";
    await click($("[data-clear]"), "Clear");
    look("no layers");
    step = "idle layers";
    await follow("#D01+D02");
    await showing(["D01", "D02"]);
    await until(() => idleLayers().length > 0, 1000);
    look("an idle layer");
    step = "the export panel";
    await click($("[data-export-open]"), "Export");
    await until(() => $("[data-export]"), 1000);
    look("the export panel");
    await click($("[data-export-close]"), "the export's close");
    step = "a file held over the page";
    {
      const dt = { types: ["Files"], files: [], items: [], dropEffect: "none", effectAllowed: "all", getData: () => "", setData() {}, clearData() {}, setDragImage() {} };
      doc().body.dispatchEvent(dragEvent("dragenter", dt, 100, 100));
      // (drawn at the render after the dragenter, which the browser does not do at once)
      await soon(() => $("[data-drop-overlay]"), "a file held over the page to show the overlay");
      look("a file held over the page");
      win().dispatchEvent(dragEvent("dragend", dt, 0, 0));
      await soon(() => !$("[data-drop-overlay]"), "the overlay to go when the drag ends");
    }
    // the catalogue's own words, for the sides' builders (not the shell's to change)
    const said = EFFECTS.filter((e) => BANNED.test([e.name, e.about, e.note ?? "", ...e.params.flatMap((p) => [p.label, p.hint ?? "", ...(p.options ?? []).map((o) => o.label)])].join(" "))).map((e) => e.id);
    if (said.length) notes.push(`the catalogue's own words name "effect", "shader" or a film in ${said.length} filters (their builders' to change): ${said.join(", ")}`);
  });

// ------------------------------------------------------------------- the visitor's video
/** A file held over the page and dropped on it; whether the page showed it was taking it. */
const dropFiles = async (files) => {
  const dt = { types: ["Files"], files, items: [], dropEffect: "none", effectAllowed: "all", getData: () => "", setData() {}, clearData() {}, setDragImage() {} };
  doc().body.dispatchEvent(dragEvent("dragenter", dt, 100, 100));
  const over = dragEvent("dragover", dt, 100, 100);
  doc().body.dispatchEvent(over);
  // (the overlay is drawn at the render after the dragenter: waited for)
  const shown = (await until(() => $("[data-drop-overlay]"), 3000)) && over.defaultPrevented;
  touch();
  doc().body.dispatchEvent(dragEvent("drop", dt, 100, 100));
  await settle(20);
  return shown;
};
const videoFile = (name = "my clip.mp4", type = "video/mp4") => new (win().File)([new Uint8Array(64)], name, { type });
/** The visitor's video as the page holds it (the footage given to the views and the plain picture). */
const uploadNow = () => views().footage?.footage ?? views().engine?.footage ?? views().reel?.footage ?? null;
if (part("upload"))
  await guard(async () => {
    area = "upload";
    await open("/#none");
    await pause();
    const probed = [];
    win().__exportStub.probe = async (file) => {
      probed.push(file);
      return { ...PROBED };
    };
    step = "a file that is not a video";
    await dropFiles([new (win().File)(["hello"], "notes.txt", { type: "text/plain" })]);
    await soon(() => message() === "That is not a video file Try an MP4, MOV or WebM." && !tiles().includes("upload"), `a text file dropped: "${message()}", tiles ${tiles().slice(0, 2).join(",")}`);
    step = "a video dropped on the page";
    const took = await dropFiles([videoFile()]);
    ok(took, "a file held over the page was not taken (no overlay, or dragover not accepted)");
    await until(() => tiles()[0] === "upload", 2000);
    ok(probed.length === 1 && probed[0]?.name === "my clip.mp4", `the export module's probe was given ${probed.map((f) => f?.name).join(", ") || "nothing"}`);
    ok(tiles()[0] === "upload" && footageNow() === "upload" && !$("[data-upload-tile]") && $("[data-upload-remove]"), `after the drop: tiles ${tiles().slice(0, 2).join(",")}, footage ${footageNow()}, Upload cell ${$("[data-upload-tile]") ? "still there" : "gone"}`);
    ok(message() === "Your video · 1080 × 1920 · 0:24 · with sound", `the line says "${message()}"`);
    const u = uploadNow();
    ok(u && u.id === "upload" && u.kind === "upload" && u.clip === "" && u.fps === 30 && Math.abs(u.aspect - 1080 / 1920) < 1e-9 && u.label === "Your video", `the footage given to the picture is ${JSON.stringify(u && { ...u, upload: undefined })}`);
    ok(u?.upload && u.upload.file === probed[0] && /^blob:/.test(u.upload.url) && u.upload.width === 1080 && u.upload.height === 1920 && u.upload.duration === 24 && u.upload.audio === true, `its upload is ${JSON.stringify(u?.upload && { ...u.upload, file: u.upload.file?.name })}`);
    ok($(".stage .untreated")?.getAttribute("src") === u?.upload?.url, `the plain picture plays ${$(".stage .untreated")?.getAttribute("src")}, not the video's URL`);
    ok($("[data-stage]")?.getAttribute("data-aspect") === (1080 / 1920).toFixed(4), `with no layers the picture is ${$("[data-stage]")?.getAttribute("data-aspect")} wide for 1, not the video's own shape`);
    ok(tileOf("upload")?.getAttribute("aria-label") === "Your video" && $("video", tileOf("upload"))?.getAttribute("src") === `${u?.upload?.url}#t=0.1`, "the video's tile is not named Your video, or does not show it");
    step = "a filter that reads the footage takes the video";
    await addRow("A13");
    ok(layerIds().join() === "A13" && footageNow() === "upload" && views().engine?.footage?.id === "upload", `"+" on A13: ${layerIds().join("+")}, the footage ${footageNow()}, the engine given ${views().engine?.footage?.id}`);
    ok(usableTiles()[0] === "upload", `with A13 the video's tile cannot be chosen: ${usableTiles().slice(0, 2).join(",")}`);
    await expectAddress("#A13?footage=upload");
    step = `${OWN} (a subject of its own) does not take it`;
    await clickRow(OWN);
    ok(layerIds().join() === OWN && !usableTiles().includes("upload"), `${OWN}: the video's tile ${usableTiles().includes("upload") ? "can" : "cannot"} be chosen`);
    ok(footageNow() === defaultFootage([OWN]) && chosenNow() === "upload" && message() === standInSays([OWN], "upload"), `${OWN}: on ${footageNow()}, the visitor's ${chosenNow()}, the line "${message()}", not "${standInSays([OWN], "upload")}"`);
    step = "back to a filter that reads the footage: on the video again";
    await clickRow("A13");
    ok(layerIds().join() === "A13" && footageNow() === "upload" && !message(), `A13 again: on ${footageNow()}, the line "${message()}"`);
    step = "the site's footage chosen, then the video again";
    await pickFootage("chase");
    ok(footageNow() === "chase", `a click on chase: ${footageNow()}`);
    await pickFootage("upload");
    ok(footageNow() === "upload", `a click on the video's tile: ${footageNow()}`);
    step = "another video replaces it; the first one's URL is let go of";
    const first = uploadNow()?.upload?.url;
    win().__exportStub.probe = async (file) => {
      probed.push(file);
      return { width: 1920, height: 800, duration: 150, fps: 25, audio: false };
    };
    const files = [videoFile("long.mov", "video/quicktime"), videoFile("other.mp4")];
    await dropFiles(files);
    await until(() => uploadNow()?.upload?.url && uploadNow().upload.url !== first, 2000);
    ok(probed.at(-1)?.name === "long.mov" && uploadNow()?.upload?.duration === 150 && uploadNow()?.fps === 25, `two files dropped: the page took ${probed.at(-1)?.name}`);
    ok(message() === "Your video was replaced · 1920 × 800 · 2:30 · no sound One video at a time: the first was taken. Longer than 2 min: an export takes up to 2 min of it.", `the line says "${message()}"`);
    ok(revoked.includes(first), `the first video's URL ${first} was not revoked`);
    ok(tiles().filter((id) => id === "upload").length === 1, `${tiles().filter((id) => id === "upload").length} tiles of the visitor's video`);
    step = "the file picker";
    win().__exportStub.probe = async (file) => {
      probed.push(file);
      return { ...PROBED };
    };
    {
      const input = $("[data-upload-input]");
      const picked = videoFile("picked.webm", "video/webm");
      Object.defineProperty(input, "files", { configurable: true, get: () => [picked] });
      input.dispatchEvent(new (win().Event)("change", { bubbles: true }));
      await until(() => probed.at(-1)?.name === "picked.webm" && uploadNow()?.upload?.file?.name === "picked.webm", 2000);
      ok(uploadNow()?.upload?.file?.name === "picked.webm", `a file chosen in the picker: the page holds ${uploadNow()?.upload?.file?.name}`);
    }
    step = "the loader while a video is read: once the reading has lasted its wait, its share not known; gone when it is read";
    {
      await until(() => !$("[data-loader]"), 1000);
      const w = watchLoader();
      let release = null;
      win().__exportStub.probe = (file) =>
        new Promise((res) => {
          probed.push(file);
          release = () => res({ ...PROBED });
        });
      const from = win().performance.now();
      await dropFiles([videoFile("slow.mp4")]);
      await soon(() => $('[data-loader="on"]'), `no loader while the video is read (${w.says()})`);
      const l = $("[data-loader]");
      ok(l?.classList.contains("is-unknown") && !l.hasAttribute("aria-valuenow"), `while the video is read the loader tells a share: ${w.says()}`);
      ok(w.shownAt() - from >= LOADER_MS.delay, `the loader showed ${Math.round(w.shownAt() - from)} ms after the drop, not after ${LOADER_MS.delay}`);
      release?.();
      await soon(() => uploadNow()?.upload?.file?.name === "slow.mp4" && !$("[data-loader]"), `the video read: the page holds ${uploadNow()?.upload?.file?.name}, the loader ${w.says()}`);
      w.stop();
      win().__exportStub.probe = async (file) => {
        probed.push(file);
        return { ...PROBED };
      };
    }
    step = "a video the browser cannot read";
    const held = uploadNow()?.upload?.url;
    win().__exportStub.probe = async () => {
      throw new Error("This file is not a video this browser can read.");
    };
    await dropFiles([videoFile("broken.mp4")]);
    await soon(() => message() === "Cannot read this video This file is not a video this browser can read." && uploadNow()?.upload?.url === held, `a video the probe refused: "${message()}", the page holds ${uploadNow()?.upload?.file?.name}`);
    step = "the video removed: the site's footage again, its URL let go of";
    await click($("[data-upload-remove]"), "the × of the video's tile");
    ok(!tiles().includes("upload") && $("[data-upload-tile]") && footageNow() !== "upload" && message() === "Your video was removed", `removed: tiles ${tiles().slice(0, 2).join(",")}, footage ${footageNow()}, "${message()}"`);
    await soon(() => revoked.includes(held), "the removed video's URL was not revoked");
    ok(footageNow() === "chase" && chosenNow() === "chase", `the video removed, the picture is on ${footageNow()} (the visitor's ${chosenNow()}), not chase (the site's footage chosen last)`);
    await expectAddress(here(["A13"]));
  });

// ---------------------------------------------------------------------------------- the export
if (part("export"))
  await guard(async () => {
    area = "export";
    const loads = () => requested.filter((r) => r.window === win()).length;
    // (the picture in fill, as a first visit has it)
    storage.removeItem("vhs-view");
    await open("/#none");
    await pause();
    step = "the export module is not loaded with the page";
    ok(loads() === 0, `the export module was loaded ${loads()} times before anything asked for it`);
    win().__exportStub.probe = async () => ({ width: 1080, height: 1920, duration: 150, fps: 30, audio: true });
    await dropFiles([videoFile()]);
    await until(() => tiles()[0] === "upload", 2000);
    ok(loads() === 1, `a video dropped: the export module loaded ${loads()} times, not once`);
    step = "the panel in place of the right column";
    await click($("[data-export-open]"), "Export");
    await until(() => $("[data-export]"), 1000);
    const panel = () => $("[data-export]");
    ok(panel()?.getAttribute("data-export") === "setup" && $(".panel-side")?.contains(panel()) && !footageEl() && !$("[data-controls]"), "the export panel is not in place of the footage and the settings");
    ok($("[data-export-open]")?.getAttribute("aria-pressed") === "true" && $("[data-export-open]")?.classList.contains("is-primary"), "Export is not the light button, pressed while its panel is open");
    step = "the sizes: all four, from the quality's, in the picture's shape";
    const size = () => $("[data-export-size]");
    ok(size()?.getAttribute("data-export-size") === "1280", `the size starts at ${size()?.getAttribute("data-export-size")}, not Standard's 1280`);
    const offered = await openDropdown(size());
    ok(offered.join(",") === "640,960,1280,1920", `the sizes offered are ${offered.join(",")}`);
    const tall = (l) => `${2 * Math.round((l * (1080 / 1920)) / 2)} × ${l}`;
    for (const l of [640, 960, 1280, 1920]) ok(text($(`[data-export-size] [data-option="${l}"]`)) === tall(l), `the size ${l} reads "${text($(`[data-export-size] [data-option="${l}"]`))}", not "${tall(l)}"`);
    await key("Escape");
    step = "a video longer than the most a file holds";
    ok(text($(".export-limit")) === "At most 2 min in one file", `the limit reads "${text($(".export-limit"))}"`);
    ok($("[data-export-length]")?.getAttribute("data-export-length") === "3600" && text($("[data-export-length] .bar-value")) === "120.0 s · 3600 frames", `the length reads "${text($("[data-export-length]"))}"`);
    ok($("[data-export-stretch]") && text($("[data-export-stretch] .bar-value")) === "0:00.0 – 2:00.0", `the stretch reads "${text($("[data-export-stretch]"))}"`);
    ok($("[data-export-sound]")?.getAttribute("data-export-sound") === "on", "a video with sound has no Sound switch, or it is off");
    ok(text($("[data-export-layers] .export-layers-list")) === "None: the footage as it is", `the layers read "${text($("[data-export-layers]"))}"`);
    const credit = $("[data-export-credit]");
    ok(text(credit) === "Video encoding by Mediabunny (MPL-2.0)." && $("a", credit)?.getAttribute("href") === "https://github.com/Vanilagy/mediabunny", `the encoder's credit reads "${text(credit)}" (link ${$("a", credit)?.getAttribute("href")})`);
    ok(!$("[data-export-start]")?.disabled, "Render is disabled though the module can make a file");
    step = "fill cuts the tall video in the wide cell: the panel says the file holds the whole picture";
    const WHOLE = "The file holds the whole picture, not only the part in view.";
    ok($("[data-stage]")?.getAttribute("data-view") === "fill" && text($("[data-export-whole]")) === WHOLE, `in fill (${$("[data-stage]")?.getAttribute("data-view")}) the panel says "${text($("[data-export-whole]"))}", not "${WHOLE}"`);
    await click($("[data-fit]"), "fit/fill");
    ok($("[data-stage]")?.getAttribute("data-view") === "fit" && !$("[data-export-whole]"), `in fit the panel still says "${text($("[data-export-whole]"))}"`);
    await click($("[data-fit]"), "fit/fill");
    ok($("[data-stage]")?.getAttribute("data-view") === "fill" && $("[data-export-whole]"), "back in fill the panel does not say the file holds the whole picture");
    step = "Render: the views off the stage while the module draws";
    const runs = [];
    let settleRun = null;
    win().__exportStub.run = (job, sides) =>
      new Promise((res, rej) => {
        const v = views();
        runs.push({ job, sides, mounted: Boolean(v.engine || v.reel || v.footage || $(".stage .untreated") || $(".stage .engine-host")), shown: Boolean($(".stage [data-export-run]")) });
        settleRun = { res, rej };
        job.signal?.addEventListener("abort", () => rej(new (win().DOMException)("Aborted", "AbortError")));
      });
    await click($("[data-export-start]"), "Render");
    await until(() => runs.length === 1, 1500);
    ok(runs.length === 1 && !runs[0].mounted && runs[0].shown, `exportVideo was called ${runs.length} times; at the call the views were ${runs[0]?.mounted ? "still mounted" : "off"}, the progress ${runs[0]?.shown ? "shown" : "not shown"} in the picture's place`);
    const j = runs[0]?.job;
    ok(j && j.footage?.id === "upload" && j.width === 720 && j.height === 1280 && j.from === 0 && j.to === 120 && j.sound === true && j.engine?.length === 0 && j.reel?.length === 0 && typeof j.onProgress === "function" && j.signal, `the job is ${JSON.stringify(j && { footage: j.footage?.id, width: j.width, height: j.height, from: j.from, to: j.to, sound: j.sound })}`);
    ok(runs[0]?.sides && typeof runs[0].sides.engine?.View === "function" && typeof runs[0].sides.reel?.View === "function", "the sides given are not the page's two sides");
    ok(panel()?.getAttribute("data-export") === "running" && $(".left")?.hasAttribute("inert") && $(".left")?.contains($("[data-stack]")) && $(".left")?.contains($(".panel-list")) && !$("[data-play]") && !$("[data-fit]") && $("[data-upload]")?.disabled && $("[data-export-open]")?.disabled && $("[data-quality] button")?.disabled, "while the file is made the list, the layers, the picture's buttons, Upload, Export or Quality can still be used");
    ok(text($("[data-export-stage]")) === "Preparing…", `the progress says "${text($("[data-export-stage]"))}"`);
    ok(!$("[data-loader]"), "the picture's loader shows while a file is made");
    j?.onProgress({ stage: "rendering", frame: 900, frames: 3600 });
    await settle();
    ok(text($("[data-export-stage]")) === "Rendering · frame 900 of 3600" && $("[data-export-progress]")?.getAttribute("aria-valuenow") === "25", `rendering: "${text($("[data-export-stage]"))}", ${$("[data-export-progress]")?.getAttribute("aria-valuenow")}%`);
    step = "the file made: the views back, Download";
    settleRun?.res({ blob: new (win().Blob)([new Uint8Array(2048)], { type: "video/mp4" }), name: "your-video-vhs.mp4", mime: "video/mp4", width: 1080, height: 1920, frames: 3600, sound: true, note: "The stretch ran past the end of the video: it was cut at 2:00. A second sentence." });
    await until(() => panel()?.getAttribute("data-export") === "done", 1500);
    const dl = $("[data-export-download]");
    ok(panel()?.getAttribute("data-export") === "done" && dl?.localName === "a" && dl.getAttribute("download") === "your-video-vhs.mp4" && /^blob:/.test(dl.getAttribute("href") ?? ""), `done: ${dl?.outerHTML?.slice(0, 160)}`);
    ok(text($("[data-export-file]")) === "your-video-vhs.mp4" && text($("[data-export-facts]")) === "1080 × 1920 · 120.0 s · 2 KB · with sound", `the file reads "${text($("[data-export-file]"))}", "${text($("[data-export-facts]"))}"`);
    ok($$(".export .export-text").some((p) => text(p) === "The stretch ran past the end of the video: it was cut at 2:00. A second sentence."), "the module's note is not shown as it is");
    ok($(".stage .untreated") && !$(".stage [data-export-run]") && !$(".panel-list")?.hasAttribute("inert"), "after the file was made the picture is not back, or the page is still held");
    const href = dl?.getAttribute("href");
    step = "Back to editing: the file's URL let go of";
    await click($("[data-export-back]"), "Back to editing");
    ok(!panel() && footageEl() && revoked.includes(href), `back: the panel ${panel() ? "still open" : "closed"}, the footage ${footageEl() ? "back" : "not back"}, the file's URL ${revoked.includes(href) ? "" : "not "}revoked`);
    step = "a failure, in the module's words; Try again with the same sides";
    win().__exportStub.run = (job, sides) => {
      runs.push({ job, sides });
      return Promise.reject(new Error("The encoder stopped: this browser ran out of memory. Try a smaller size."));
    };
    await click($("[data-export-open]"), "Export");
    await click($("[data-export-start]"), "Render");
    await until(() => panel()?.getAttribute("data-export") === "error", 1500);
    ok(text($("[data-export-error]")) === "The encoder stopped: this browser ran out of memory. Try a smaller size." && $(".stage .untreated"), `the failure reads "${text($("[data-export-error]"))}", the picture ${$(".stage .untreated") ? "back" : "not back"}`);
    await click($("[data-export-retry]"), "Try again");
    await until(() => runs.length === 3, 1500);
    ok(runs.length === 3 && runs[2].sides === runs[0].sides && runs[2].job.width === runs[1].job.width && runs[2].job.to === runs[1].job.to, `Try again: ${runs.length - 2} more calls, ${runs[2]?.sides === runs[0]?.sides ? "the same" : "another"} record of sides`);
    step = "Cancel";
    win().__exportStub.run = (job) =>
      new Promise((res, rej) => {
        runs.push({ job });
        job.signal?.addEventListener("abort", () => rej(new (win().DOMException)("Aborted", "AbortError")));
      });
    await click($("[data-export-back]"), "Back to editing");
    await click($("[data-export-open]"), "Export");
    await click($("[data-export-start]"), "Render");
    await until(() => $("[data-export-cancel]"), 1500);
    await click($("[data-export-cancel]"), "Cancel");
    await until(() => panel()?.getAttribute("data-export") === "setup", 1500);
    ok(panel()?.getAttribute("data-export") === "setup" && message() === "Export cancelled" && $(".stage .untreated"), `cancelled: the panel ${panel()?.getAttribute("data-export")}, the line "${message()}", the picture ${$(".stage .untreated") ? "back" : "not back"}`);
    step = "a browser that cannot make a file";
    win().__exportStub.can = () => ({ ok: false, why: "This browser cannot make video files in a page: it has no WebCodecs video encoder." });
    await click($("[data-export-close]"), "the export's close");
    await click($("[data-export-open]"), "Export");
    await until(() => $("[data-export-why]"), 1000);
    ok($("[data-export-start]")?.disabled && text($("[data-export-why]")) === "This browser cannot make video files in a page: it has no WebCodecs video encoder.", `Render ${$("[data-export-start]")?.disabled ? "disabled" : "enabled"}, the reason "${text($("[data-export-why]"))}"`);
    await click($("[data-export-close]"), "the export's close");
    ok(!panel() && footageEl(), "the close button did not close the panel");
    step = "Export pressed first loads the module";
    await open("/#A13");
    ok(loads() === 0, "the export module was loaded with the page");
    await click($("[data-export-open]"), "Export");
    await until(() => loads() === 1, 1500);
    ok(loads() === 1, `Export pressed: the module loaded ${loads()} times`);
    const sizes = $$("[data-export-size] [data-option]");
    ok(!sizes.length, "the size list is open");
    await openDropdown($("[data-export-size]"));
    ok(text($('[data-export-size] [data-option="1280"]')) === "1280 × 720", `on the site's footage (16:9) the size 1280 reads "${text($('[data-export-size] [data-option="1280"]'))}"`);
    await key("Escape");
    ok(text($("[data-export-layers] .export-layers-list")) === `A13 ${BY_ID.get("A13").name}`, `the layers read "${text($("[data-export-layers] .export-layers-list"))}"`);
    ok(!$("[data-export-sound]") && !$(".export-limit"), "the site's footage (no sound, short) has a Sound switch or the limit");
  });

// -------------------------------------------------------------------------- a phone, with a finger
if (part("phone"))
  await guard(async () => {
    area = "phone";
    device = PHONE;
    try {
      step = "a phone starts at Fast";
      await open("/#A13");
      ok(win().location.search === "?w=640&k=0.25" && $("[data-quality]")?.getAttribute("data-quality") === "fast", `on a phone the page opened at ${win().location.search || "no query"}, Quality ${$("[data-quality]")?.getAttribute("data-quality")}`);
      ok($(".app")?.classList.contains("is-phone"), "the page does not know it is on a phone");
      step = "three tabs, Filters first";
      const tabs = $$("[data-tab-button]").map((b) => b.getAttribute("data-tab-button"));
      ok(tabs.join(",") === "footage,filters,settings" && $(".app")?.getAttribute("data-tab") === "filters" && $('[data-tab-button="filters"]')?.getAttribute("aria-selected") === "true", `the tabs are ${tabs.join(",")}, ${$(".app")?.getAttribute("data-tab")} shown`);
      ok(hint() === "Tap + to add more filters", `with a finger the layers say "${hint()}"`);
      step = "the mark on a phone: the cassette before the wordmark";
      ok($("[data-top] .brand")?.firstElementChild?.matches("[data-cassette]") && $("[data-cassette]")?.nextElementSibling?.matches(".wordmark"), "on a phone the cassette is not before the wordmark");
      step = "the credit at the foot of the page";
      ok($("[data-credit]")?.parentElement === $(".app") && !$(".left [data-credit]") && $("[data-credit] a")?.getAttribute("href") === "https://x.com/dmitrykurash", `on a phone the credit is not a cell of the page itself: ${$("[data-credit]")?.parentElement?.className}`);
      step = "the Filters tab: the layers, with Reset and Clear, above the filters";
      const left = $(".left");
      ok(left && left.firstElementChild?.matches("[data-stack]") && left.contains($(".panel-list")) && $("[data-reset]", left.firstElementChild) && $("[data-clear]", left.firstElementChild), "on a phone the layers (with Reset and Clear) are not above the filters");
      step = "the picture in its own shape, Play/Pause on it, no fit/fill";
      ok($("[data-stage]")?.getAttribute("data-view") === "fit" && !$("[data-fit]") && $("[data-play]")?.matches(".stage-button") && $("[data-play]")?.closest("[data-stage]"), `on a phone the picture is ${$("[data-stage]")?.getAttribute("data-view")}, fit/fill ${$("[data-fit]") ? "shown" : "not shown"}, Play/Pause ${$("[data-play] svg") ? "an icon" : "not an icon"} on it`);
      step = "the Footage tab: the footage and Quality";
      await click($('[data-tab-button="footage"]'), "the Footage tab");
      ok($(".app")?.getAttribute("data-tab") === "footage" && $(".side-footage [data-quality]") && !$("[data-top] [data-quality]"), `the Footage tab: ${$(".app")?.getAttribute("data-tab")}, Quality ${$(".side-footage [data-quality]") ? "with the footage" : $("[data-top] [data-quality]") ? "in the top bar" : "nowhere"}`);
      step = "a tap on a layer shows its settings";
      await click(layerOf("A13"), "layer A13");
      ok($(".app")?.getAttribute("data-tab") === "settings", `a tap on layer A13: the ${$(".app")?.getAttribute("data-tab")} tab`);
      step = "the export takes the place of the tabs";
      await click($("[data-export-open]"), "Export");
      ok($("[data-export]") && !$("[data-tabs]"), "with the export open the tabs are still there");
      await click($("[data-export-close]"), "the export's close");
      ok($("[data-tabs]"), "the tabs did not come back");
      step = "a quality in the address is left as it is";
      await open("/?w=960&k=0.375#A13");
      ok(win().location.search === "?w=960&k=0.375" && $("[data-quality]")?.getAttribute("data-quality") === "light", `a phone opened at Light: ${win().location.search}, Quality ${$("[data-quality]")?.getAttribute("data-quality")}`);
    } finally {
      device = LAPTOP;
    }
  });

// ------------------------------------------------------------------------- the reel side
const reelRows = [];
const tableOf = (root) => {
  const all = [...root.querySelectorAll("*")];
  const tag = (n) => all.filter((el) => el.localName === n).length;
  return {
    elements: all.length,
    svg: tag("svg"),
    filter: tag("filter"),
    fe: all.filter((el) => /^fe[A-Z]/.test(el.localName)).length,
    video: tag("video"),
    img: tag("img"),
    canvas: tag("canvas"),
    fallback: all.some((el) => el.style?.color === "#f66" || el.style?.color === "rgb(255, 102, 102)"),
  };
};
/** A reel stack (or a reel effect alone) at frames 0, 15 and 29 of its Player. */
let feImages = 0;
const reelFrames = async (ids, label) => {
  const pl = player();
  if (!ok(pl && inPlayer(), "no Player in the stage")) return;
  const row = { id: label, at: [] };
  const first = BY_ID.get(ids.find((id) => BY_ID.get(id).renderer === "reel"));
  const under = ids.some((id) => BY_ID.get(id).renderer === "engine");
  for (const f of [0, 15, 29]) {
    step = `${label} at frame ${f}`;
    pl.seekTo(f);
    await settle(40);
    ok(pl.getCurrentFrame() === f, `the Player is at frame ${pl.getCurrentFrame()}, not ${f}`);
    const c = tableOf(pl.getContainerNode());
    row.at.push(c);
    ok(!c.fallback, "the Player shows its error fallback");
    ok(c.svg + c.video + c.img + c.canvas > 0, `the composition drew nothing (${c.elements} elements, no svg, video, img or canvas)`);
    if (under) ok(c.video === 0 && (c.canvas > 0 || (first.id === "E08" && f === 0)), `over the engine's picture it has ${c.video} videos and ${c.canvas} canvases`);
    // E08 shows no picture in its first drawings (the beam is a spot, then a line); F01 draws from the clips' heat maps
    else if (first.footageKinds.length && f === 0 && !["E08", "F01"].includes(first.id)) ok(c.video > 0, "no video of the footage at frame 0");
    if (!under && first.id === "E08" && f === 29) ok(c.video > 0, "no video of the footage at frame 29, after the switch-on");
    // every feImage also has the old xlink:href, equal to its href (WebKit reads only that one)
    const unlinked = [...pl.getContainerNode().getElementsByTagName("feImage")].filter((el) => el.getAttribute("href") !== null && el.getAttributeNS("http://www.w3.org/1999/xlink", "href") !== el.getAttribute("href"));
    ok(!unlinked.length, `${unlinked.length} feImage without an xlink:href equal to its href`);
    feImages += pl.getContainerNode().getElementsByTagName("feImage").length;
  }
  reelRows.push(row);
};
if (part("reel"))
  await guard(async () => {
    area = "reel";
    await open("/#A01");
    await pause();
    for (const e of REEL_EFFECTS) {
      if (!pick(e)) continue;
      area = `reel ${e.id}`;
      step = `selecting ${e.id}`;
      const old = player();
      await clickRow(e.id);
      if (!(await waitFor(() => player() !== old && inPlayer(), "its Player"))) continue;
      await reelFrames([e.id], e.id);
      step = `${e.id}: loading`;
      await waitFor(() => !loadingNow(), "the view to stop saying loading", 2500);
      ok(!errorShown(), `error shown: ${errorShown()}`);
    }
    area = "reel stacks";
    const stacks = [
      ["B01", "C02"],
      ["C02", "C01"],
      ["C06", "B05", "C01"],
      ["B04", "C07", "C08"],
      ["E08", "B03"],
      ["F03", "C09"],
      ["C10", "B06"],
      ["F05", "B01"],
      ["F01", "C02"],
      ["F04", "C06"],
      [OWN, "C10"],
      ["F06", "C08", "B02"],
    ];
    for (const ids of stacks) {
      step = `#${ids.join("+")}`;
      const old = player();
      await follow(`#${ids.join("+")}`);
      await showing(ids);
      if (!(await waitFor(() => player() !== old && inPlayer(), "its Player"))) continue;
      checkViews(ids);
      await reelFrames(ids, ids.join("+"));
      await waitFor(() => !loadingNow(), "the view to stop saying loading", 2500);
      ok(!errorShown() && !noticeShown(), `the stage says "${errorShown() || noticeShown()}"`);
    }
    area = "reel";
    step = "B05 playing";
    // B05 alone (a click would add it to the three layers above)
    await click($("[data-clear]"), "Clear");
    await clickRow("B05");
    await showing(["B05"]);
    await waitFor(() => inPlayer() && !loadingNow(), "B05's view to stop saying loading", 2500);
    await click($("[data-play]"));
    const pl = player();
    await sleep(1300);
    ok(pl?.isPlaying() && pl.getCurrentFrame() > 5, `playing for 1.3 s the Player is at frame ${pl?.getCurrentFrame()} (playing: ${pl?.isPlaying()})`);
    ok(/\d+ fps/.test(statusShown()), `playing, the status says "${statusShown()}"`);
    await pause();
    ok(!pl?.isPlaying(), "paused, the Player plays on");
  });

// ------------------------------------------- what is drawn when a stack has both kinds (WebGL stand-in)
if (part("drawn"))
  await guard(async () => {
    webgl = "stand-in";
    area = "drawn";
    step = "A13+B01: the engine hidden, the reel side treating its picture";
    const made0 = glMade.length;
    await open("/#A13+B01");
    const host = () => $(".stage .engine-host");
    const canvas = () => $(".stage .engine-canvas");
    await waitFor(() => win().__engine?.draws > 3, "the engine to draw", 4000);
    ok(glMade.length === made0 + 1, `${glMade.length - made0} WebGL contexts made for the page, not 1`);
    ok(host() && host().style.visibility === "hidden", `with a film filter over it the engine's host is ${host() ? `visibility "${host().style.visibility}"` : "not there"}`);
    const v = views();
    ok(v.engine?.hidden === true, "the engine view is not given hidden");
    ok(v.reel?.under && v.reel.under.canvas === canvas(), "the reel view is not given the engine's picture (under.canvas is not the engine's canvas)");
    ok(typeof v.reel?.under?.subscribe === "function", "under has no subscribe");
    const box = inPlayer();
    ok(box, "no Player in the stage");
    if (box) {
      const t = tableOf(box);
      ok(t.video === 0, `the reel side made ${t.video} videos of the footage, though it treats the engine's picture`);
      ok(t.canvas > 0, "the reel side shows no canvas of the engine's picture");
    }
    step = "A13+B01: the engine's frames copied in the task that drew them";
    const g0 = draws2d.fromGL, d0 = win().__engine.draws;
    await sleep(600);
    const frames = win().__engine.draws - d0, copies = draws2d.fromGL - g0;
    ok(frames > 5, `the engine drew ${frames} frames in 0.6 s`);
    ok(copies >= frames - 1 && copies <= frames + 1, `${copies} copies of the engine's canvas for ${frames} frames drawn`);
    ok(draws2d.fromGLOutside === 0, `${draws2d.fromGLOutside} copies of the engine's canvas were made outside the task that drew it (the picture is gone by then)`);
    const shown = box ? [...box.querySelectorAll("canvas")].filter((c) => (c.__draws ?? 0) > 0) : [];
    ok(shown.length > 0, "no canvas in the Player has been drawn on");
    ok(
      shown.every((c) => [...(draws2d.sources.get(c) ?? [])].every((s) => !glCanvases.has(s))),
      "a canvas in the Player draws from the engine's canvas itself, not from the copy",
    );
    await waitFor(() => !loadingNow() && /\d+ fps/.test(statusShown()), "the stage to show a frame rate", 2500);
    ok(!errorShown(), `error shown: ${errorShown()}`);
    step = "A13+B01 paused: the engine stops, the copies too";
    await pause();
    await settle(20);
    const d1 = win().__engine.draws, g1 = draws2d.fromGL;
    await sleep(300);
    ok(win().__engine.draws === d1 && draws2d.fromGL === g1, `paused, the engine drew ${win().__engine.draws - d1} and was copied ${draws2d.fromGL - g1} times`);
    await click($("[data-play]"));
    step = "B01 taken off: the engine's canvas shown again, on the same WebGL context";
    await click($('[data-remove="B01"]'));
    await waitFor(() => host()?.style.visibility === "" && canvas()?.style.visibility === "", "the engine's canvas to be shown", 2000);
    ok(!inPlayer(), "the Player is still in the stage");
    ok(glMade.length === made0 + 1, `${glMade.length - made0} WebGL contexts, not 1`);
    const g2 = draws2d.fromGL;
    await sleep(300);
    ok(draws2d.fromGL === g2, `with no film filter the engine's canvas is still copied (${draws2d.fromGL - g2} times)`);
    step = "B01 put back, then C02 over it";
    await addRow("B01");
    await addRow("C02");
    await waitFor(() => host()?.style.visibility === "hidden" && inPlayer(), "the engine hidden under the film filters", 2000);
    ok(views().reel?.layers.map((l) => l.effect.id).join(",") === "B01,C02" && views().reel?.under?.canvas === canvas(), "B01+C02 over A13: the reel view is not given both, over the engine's picture");
    const g3 = draws2d.fromGL;
    await sleep(400);
    ok(draws2d.fromGL > g3 && draws2d.fromGLOutside === 0, `two film filters over the engine: ${draws2d.fromGL - g3} copies, ${draws2d.fromGLOutside} outside the drawing's task`);
    ok(glMade.length === made0 + 1, `${glMade.length - made0} WebGL contexts, not 1`);
    step = "reel stacks over the engine's picture";
    await pause();
    for (const ids of [
      ["A13", "B01"],
      ["A01", "D01", "C02"],
      ["B12", "C06", "C01"],
      ["E05", "E08"],
    ]) {
      const old = player();
      await follow(`#${ids.join("+")}`);
      await showing(ids);
      await waitFor(() => player() !== old && inPlayer(), "its Player");
      checkViews(ids);
      await reelFrames(ids, ids.join("+"));
    }
    step = "the empty stack after both";
    await click($("[data-clear]"));
    ok($(".stage .untreated") && !host() && !inPlayer(), "Clear did not leave the plain footage alone");
    step = "a reel effect alone: no engine, no copies";
    await clickRow("B01");
    const g4 = draws2d.fromGL;
    await sleep(300);
    ok(!host() && draws2d.fromGL === g4, `B01 alone: engine host ${host() ? "there" : "gone"}, ${draws2d.fromGL - g4} copies`);

    // the first visit (the bare address): what is asked for before the first picture and after it.
    // The eye's frames come one after another (media.frameDelay): its first alone, then the rest in
    // order a few at a time; the picture comes with the first, and plays what has come while the
    // rest come, the view saying it is loading; the glitch's other picture is asked for once the
    // picture is up; no other sample is asked for at all
    step = "the first visit: what is fetched, and when the picture comes";
    {
      fetchLog.items.length = 0;
      fetchLog.on = true;
      media.frameDelay = 60;
      media.frameN = 0;
      const eye = footageById(HOME.footage);
      const other = stackOf(HOME.ids.filter((id) => BY_ID.get(id).renderer === "engine").map((id) => ({ e: engineEffect(id), p: {} })), eye).uses.find((f) => f.id !== eye.id);
      const fileOf = (f) => (f.kind === "clip" ? `/machina/clips/${f.clip}/` : `/reel/clips/${f.clip}.mp4`);
      await open("/");
      await waitFor(() => win().__engine?.draws > 0, "the first screen's first picture", 4000);
      // (only this page's: one closed before it may still finish what it had started)
      const mine = () => fetchLog.items.filter((r) => r.win === windowId(win()));
      const eyeAsked = () => mine().filter((r) => r.path.startsWith(fileOf(eye)));
      const before = mine().filter((r) => r.draws === 0);
      const eyeBefore = eyeAsked().filter((r) => r.draws === 0).length;
      ok(eyeBefore >= 1 && eyeBefore < eye.count, `before the first picture ${eyeBefore} of the eye's ${eye.count} frames were asked for: the picture waited for ${eyeBefore === eye.count ? "all of them" : "none"}`);
      const frames = eyeAsked().map((r) => Number(/(\d+)\.jpg$/.exec(r.path)?.[1]));
      ok(frames.every((n, i) => n === i), `the eye's frames were asked for out of order: ${frames.slice(0, 12).join(",")}...`);
      const strays = before.filter((r) => /\/reel\/clips\/|\/reel-heat\/|\/reel\/img\/|\/places?\//.test(r.path) || (r.path.startsWith("/machina/clips/") && !r.path.startsWith(fileOf(eye))) || (EXPORT_CHUNK && r.path === `/${EXPORT_CHUNK}`));
      ok(!strays.length, `before the first picture the page asked for ${strays.map((r) => r.path).join(", ")}`);
      const d0 = win().__engine.draws;
      await sleep(300);
      ok(win().__engine.draws > d0 + 3 && win().__engine.status?.loading && eyeAsked().length < eye.count, `with the eye's frames still coming (${eyeAsked().length} of ${eye.count} asked for) the picture drew ${win().__engine.draws - d0} frames in 0.3 s, the view ${win().__engine.status?.loading ? "loading" : "not loading"}`);
      ok(other && mine().some((r) => r.path === fileOf(other)), `the glitch's other picture (${other ? fileOf(other) : "none"}) was not asked for with the picture up`);
      ok(!before.some((r) => other && r.path === fileOf(other)), `the glitch's other picture was asked for before the first picture`);
      await waitFor(() => eyeAsked().length === eye.count && !win().__engine.status?.loading, "the eye's frames all to come", 8000);
      ok(!win().__engine.status?.loading && win().__engine.status?.fps !== undefined, `with the eye's frames all come the view says ${JSON.stringify(win().__engine.status)}`);
      fetchLog.on = false;
      media.frameDelay = 0;
      // the list, with each file's size (as sent: compressed where the host compresses it, brotli)
      const sizes = new Map();
      const sent = (p) => {
        if (!sizes.has(p)) {
          const f = path.join(DIST, p === "/" ? "/index.html" : p);
          const raw = fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f) : null;
          sizes.set(p, raw ? (/\.(js|css|html|svg|ttf|json)$/.test(p) ? zlib.brotliCompressSync(raw).length : raw.length) : 0);
        }
        return sizes.get(p);
      };
      const kb = (n) => `${Math.round(n / 1024)} KB`;
      const html = sent("/index.html");
      const group = (rs) => {
        const out = [];
        for (const r of rs) {
          const name = r.path.replace(/\/\d{3}\.jpg$/, "/*.jpg").replace(/^\/thumbs\/[^/]+\.jpg$/, "/thumbs/*.jpg").replace(/grain-\d\.png$/, "grain-*.png");
          const g = out.find((x) => x.name === name) ?? (out.push({ name, n: 0, bytes: 0 }), out.at(-1));
          g.n++;
          g.bytes += sent(r.path);
        }
        return out.map((g) => `${g.name}${g.n > 1 ? ` (${g.n})` : ""} ${kb(g.bytes)}`);
      };
      const seen = new Set();
      const once = mine().filter((r) => r.path !== "/" && r.path !== "/index.html" && !seen.has(r.path) && seen.add(r.path));
      const others = fetchLog.items.filter((r) => r.win !== windowId(win()));
      if (others.length) notes.push(`the first visit: ${others.length} files asked for meanwhile by the page closed before it (${[...new Set(others.map((r) => r.path))].slice(0, 4).join(", ")})`);
      const pre = once.filter((r) => r.draws === 0), post = once.filter((r) => r.draws > 0);
      const total = (rs) => rs.reduce((n, r) => n + sent(r.path), 0);
      notes.push(`the first visit, in the order asked (sizes as sent, brotli where compressed; the fonts, asked by the page's preload, not seen here: ${kb(sent("/fonts/dm-mono-latin-400-normal.woff2") + sent("/fonts/dm-sans-latin-400-normal.woff2"))}): /index.html ${kb(html)}; before the first picture: ${group(pre).join(", ")} (${kb(html + total(pre))}); after it: ${group(post).join(", ")} (${kb(total(post))}); in all ${kb(html + total(once))} and the fonts`);
    }
    for (const g of glProblems) fails.push([g.area, `WebGL stand-in: ${g.text}  [${g.step}]`]);
    glProblems.length = 0;
    webgl = "none";
  });

// ---------------------------------------------- the engine view's live path, on a WebGL stand-in
const liveRows = [];
if (part("live"))
  await guard(async () => {
    webgl = "stand-in";
    /** Frames worth drawing: the first, the first of every other make-up (two shots, the warp, a room), one held late. */
    const framesOf = (b) => {
      const seen = new Map();
      for (let t = 0; t <= 240; t++) {
        const fr = b.frame(t);
        const sig = `${Boolean(fr.b)}|${Boolean(fr.warp)}|${Boolean(fr.a.look.room)}|${Boolean(fr.b?.look.room)}`;
        if (!seen.has(sig)) seen.set(sig, t);
      }
      return [...new Set([0, ...seen.values(), 200])].sort((x, y) => x - y);
    };
    area = "live";
    step = "opening the page with a WebGL stand-in";
    await open("/#A01");

    // switching between two engine effects: until the new one has drawn, the canvas is hidden and loading is said
    area = "live switch";
    step = "A01 drawn";
    await waitFor(() => win().__engine?.id === "A01" && win().__engine.draws > 0, "A01 to be drawn");
    step = "A01 playing: the status says the frame rate and the time a frame takes";
    await waitFor(() => /\d+ fps/.test(statusShown()) && /\d+ ms a frame/.test(statusShown()), "the status to say the frame rate and the time a frame takes", 3000);
    media.delay = 500;
    step = "switching to A02, whose footage (throttle) is not loaded yet";
    // (by its link, which opens on its own footage: a click on its row would keep A01's)
    const switching = watchLoader();
    const switchFrom = win().performance.now();
    await follow("#A02");
    await sleep(80);
    const cv = $(".engine-canvas");
    ok(cv?.style.visibility === "hidden", "while A02 loads the canvas is shown: A01's picture stands under A02's name");
    ok(loadingNow(), `while A02 loads the status says "${statusShown()}"`);
    // the loader while the video comes: the stand-in tells nothing of what has come (no length, no ranges), so its share is not known
    step = "switching to A02: the loader while its video comes";
    await waitFor(() => $('[data-loader="on"]'), "the loader while A02's video comes", 1500);
    ok($("[data-loader]")?.classList.contains("is-unknown") && !$("[data-loader]").hasAttribute("aria-valuenow"), `while A02's video comes, of which nothing can be told, the loader tells a share: ${switching.says()}`);
    await waitFor(() => win().__engine?.id === "A02", "A02 to be drawn", 3000);
    ok(cv?.style.visibility === "", "A02 has drawn and the canvas is still hidden");
    await waitFor(() => !$("[data-loader]"), "the loader to go once A02 is drawn", 1500);
    ok(switching.shownAt() - switchFrom >= LOADER_MS.delay, `the loader showed ${Math.round(switching.shownAt() - switchFrom)} ms after the switch, not after ${LOADER_MS.delay}`);
    switching.stop();
    media.delay = 10;

    // a clip whose frames come one by one: the share is the frames loaded of their count, never back;
    // then another filter on the same footage, loaded: no loader at all
    area = "live loader";
    {
      const fx = ENGINE_EFFECTS.filter((e) => e.id !== "E07" && e.footageKinds.includes("clip"));
      const clip = FOOTAGE.find((f) => f.kind === "clip" && f.id !== footageById(fx[0].footage)?.id);
      step = `${fx[0].id} on ${clip.id}, its ${clip.count} frames taking 30 ms each`;
      const w = watchLoader();
      media.frameN = 0;
      media.frameDelay = 30;
      const from = win().performance.now();
      await follow(`#${fx[0].id}?footage=${clip.id}`);
      await waitFor(() => win().__engine?.id === fx[0].id && footageNow() === clip.id && !$("[data-loader]") && !loadingNow(), `${clip.id}'s frames to come and the loader to go`, 8000);
      media.frameDelay = 0;
      const shares = w.shares();
      ok(w.shownAt() - from >= LOADER_MS.delay, `the loader showed ${Math.round(w.shownAt() - from)} ms after the clip was asked for, not after ${LOADER_MS.delay}`);
      ok(rising(shares) && new Set(shares).size >= 3 && shares.every((s) => s >= 0 && s <= 100), `the shares told while ${clip.count} frames came: ${shares.join(", ") || "none"} (${w.says()})`);
      ok(w.seen.some((s) => s.phase === "leaving"), `the loader did not fade out: ${w.says()}`);
      w.stop();
      step = `${fx[1].id} added on ${clip.id}, loaded: no loader`;
      const w2 = watchLoader();
      await addRow(fx[1].id);
      await waitFor(() => win().__engine?.id === `${fx[0].id},${fx[1].id}` && !loadingNow(), `${fx[0].id}+${fx[1].id} to be drawn`, 3000);
      await sleep(LOADER_MS.delay * 2 * SLOW);
      ok(!w2.seen.some((s) => s.phase), `a filter added on footage already loaded showed the loader: ${w2.says()}`);
      w2.stop();
    }

    // a browser that will not play the video without a gesture
    area = "live play refused";
    media.refuse = true;
    step = "A03 (footage engine), play() refused";
    await follow("#A03");
    await waitFor(() => noticeShown().includes("Click the picture to start it"), "the note that the video waits for a click", 4000);
    ok(!errorShown(), `error shown: ${errorShown()}`);
    media.refuse = false;
    step = "a press on the picture";
    // (on the picture itself, where a viewer presses: the engine's canvas)
    $(".stage .engine-canvas").dispatchEvent(new (win().PointerEvent)("pointerdown", { bubbles: true, pointerId: 1 }));
    await waitFor(() => !noticeShown(), "the note to go after a press on the stage", 3000);
    ok($$("video").some((x) => /metal\.mp4/.test(x.getAttribute("src") ?? "") && !x.paused), "after the press the video is not playing");

    // a video that failed is tried again when chosen again
    area = "live failed source";
    step = "C05 on dig, whose video fails to load";
    await clickRow("C05");
    media.fail = (src) => src.includes("ring.mp4");
    await pickFootage("dig");
    await waitFor(() => /Could not load the video/.test(errorShown()), "the video's error to be shown", 3000);
    media.fail = null;
    step = "C05 on far, then on dig again";
    await pickFootage("far");
    await waitFor(() => win().__engine?.id === "C05" && !errorShown() && !loadingNow(), "far to be drawn", 3000);
    await pickFootage("dig");
    await sleep(500);
    ok(!errorShown(), `dig chosen again: ${errorShown()}`);
    ok(!loadingNow(), "dig chosen again is still loading after 0.5 s");

    // every engine effect alone, on its own footage and on one of the other kind, at the frames worth drawing
    const drawAt = async (id, t) => {
      win().__engineAt = t;
      return waitFor(() => {
        const g = win().__engine;
        return g && g.id === id && g.t === t && !loadingNow() ? g : errorShown() ? "error" : null;
      }, `frame ${t} to be drawn`, 6000);
    };
    for (const e of ENGINE_EFFECTS) {
      if (!pick(e)) continue;
      area = `live ${e.id}`;
      const footages = [footageById(e.footage), ...e.footageKinds.filter((k) => k !== footageById(e.footage).kind).map((k) => FOOTAGE.find((x) => x.kind === k))];
      const row = { id: e.id, frames: [], gl: glProblems.length };
      for (const [n, f] of footages.entries()) {
        step = `${e.id} on ${f.id}`;
        if (n === 0) await clickRow(e.id);
        else await pickFootage(f.id);
        for (const t of framesOf(e.build({ p: defaults(e), f }))) {
          step = `${e.id} on ${f.id}, frame ${t}`;
          const drawn = await drawAt(e.id, t);
          ok(drawn && drawn !== "error", `frame ${t} was not drawn${errorShown() ? `: ${errorShown()}` : ""}`);
          row.frames.push(`${f.id}@${t}`);
        }
      }
      ok(!errorShown(), `error shown: ${errorShown()}`);
      row.gl = glProblems.length - row.gl;
      liveRows.push(row);
      if (VERBOSE) console.log(`live ${e.id}: ${row.frames.join(" ")}`);
    }
    // the engine check's stacks (app/tools/engine-smoke.ts), through the address, on a reel shot and a clip
    area = "live stacks";
    for (const s of STACKS ?? []) {
      const ids = s.map(([id]) => id);
      if (IDS_ONLY && !ids.some((id) => IDS_ONLY.has(id))) continue;
      const layers = s.map(([id, p]) => ({ e: engineEffect(id), p: { ...defaults(BY_ID.get(id)), ...p } }));
      const settings = s.flatMap(([id, p]) => Object.entries(p ?? {}).map(([k, v]) => `${id}.${k}=${typeof v === "boolean" ? (v ? 1 : 0) : v}`));
      const row = { id: ids.join("+"), frames: [], gl: glProblems.length };
      for (const fid of ["look", "m-hand"]) {
        const f = footageById(fid);
        if (!layers.every(({ e }) => e.footageKinds.includes(f.kind))) continue;
        step = `#${ids.join("+")} on ${fid}`;
        await follow(`#${ids.join("+")}?${[...settings, `footage=${fid}`].join("&")}`);
        await showing(ids);
        ok(footageNow() === fid, `the footage is ${footageNow()}, not ${fid}`);
        for (const t of framesOf(stackOf(layers, f))) {
          step = `#${ids.join("+")} on ${fid}, frame ${t}`;
          const drawn = await drawAt(ids.join(","), t);
          ok(drawn && drawn !== "error", `frame ${t} was not drawn${errorShown() ? `: ${errorShown()}` : ""}`);
          row.frames.push(`${fid}@${t}`);
        }
      }
      ok(!errorShown(), `error shown: ${errorShown()}`);
      row.gl = glProblems.length - row.gl;
      liveRows.push(row);
    }
    win().__engineAt = undefined;

    // a card that takes 150 ms over every frame: every frame is drawn, one after another, five or six a second
    if (!IDS_ONLY || IDS_ONLY.has("B14")) {
      area = "live slow card";
      glAsk.slow = 150;
      step = "B14 on a card that takes 150 ms a frame";
      await open("/#B14");
      await waitFor(() => win().__engine?.id === "B14" && win().__engine.draws > 0, "B14 to be drawn", 6000);
      const seen = [];
      const start = Date.now();
      while (Date.now() - start < 2000 * SLOW) {
        const t = win().__engine?.id === "B14" ? win().__engine.t : -1;
        if (t >= 0 && seen[seen.length - 1] !== t) seen.push(t);
        await sleep(5);
      }
      const gaps = seen.filter((t, i) => i > 0 && t !== seen[i - 1] + 1);
      ok(seen.length >= 4, `in ${(2 * SLOW).toFixed(1)} s on a slow card only ${seen.length} frames were drawn`);
      ok(!gaps.length, `on a slow card frames were skipped: ${seen.join(" ")}`);
      ok(seen.length <= Math.ceil((2000 * SLOW) / 150) + 2, `on a card that takes 150 ms a frame, ${seen.length} frames were drawn in ${(2 * SLOW).toFixed(1)} s`);
      const ms = Number(/(\d+) ms a frame/.exec(statusShown())?.[1]);
      ok(ms >= 140 && ms < 400, `on a card that takes 150 ms a frame, the status says "${statusShown()}"`);
      glAsk.slow = 0;
    }

    // a browser that cannot draw into float buffers: the instruments that need them say so and draw
    // nothing, alone or as the picture's source of a stack; the rest draw, a stack where a later
    // instrument takes B12's place too
    area = "live no float";
    glAsk.noFloat = true;
    const footOf = (ids) => footageById(defaultFootage(ids));
    const needs = (ids) => Boolean(stackOf(ids.map((id) => ({ e: engineEffect(id), p: defaults(BY_ID.get(id)) })), footOf(ids)).float);
    for (const ids of [["B12"], ["B14"], ["B12", "A01"], ["A04", "B14"], ["B14", "D08"]]) {
      if (IDS_ONLY && !ids.some((id) => IDS_ONLY.has(id))) continue;
      step = `#${ids.join("+")} with no float buffers`;
      ok(needs(ids), `#${ids.join("+")} is not marked as needing float buffers (stackOf(...).float)`);
      await open(`/#${ids.join("+")}`);
      await waitFor(() => /float buffers/.test(errorShown()), "the page to say it has no float buffers", 3000);
      ok(/float buffers/.test(errorShown()), `#${ids.join("+")} with no float buffers says "${errorShown()}"`);
      ok(!win().__engine?.draws, `#${ids.join("+")} was drawn with no float buffers`);
      step = `A01 after #${ids.join("+")}, with no float buffers`;
      await follow("#A01");
      await showing(["A01"]);
      await waitFor(() => win().__engine?.id === "A01" && win().__engine.draws > 0 && !errorShown(), "A01 to be drawn with no float buffers", 3000);
      ok(win().__engine?.id === "A01" && win().__engine.draws > 0 && !errorShown(), `A01 after #${ids.join("+")} with no float buffers: ${win().__engine?.id} drawn ${win().__engine?.draws} times, "${errorShown()}"`);
    }
    if (!IDS_ONLY || IDS_ONLY.has("B12") || IDS_ONLY.has("B13")) {
      step = "#B12+B13 with no float buffers: B13 takes B12's place";
      ok(!needs(["B12", "B13"]), "#B12+B13 is marked as needing float buffers");
      await open("/#B12+B13");
      await waitFor(() => win().__engine?.draws > 0, "B12+B13 to be drawn with no float buffers", 4000);
      ok(win().__engine?.draws > 0 && !errorShown(), `#B12+B13 with no float buffers: drawn ${win().__engine?.draws} times, "${errorShown()}"`);
    }
    glAsk.noFloat = false;
    step = "the page again, with float buffers";
    await open("/#A01");
    await waitFor(() => win().__engine?.id === "A01" && win().__engine.draws > 0, "A01 to be drawn with float buffers", 3000);

    // the WebGL context is lost
    area = "live context lost";
    step = "the WebGL context is lost on A01";
    await clickRow("A01");
    await waitFor(() => win().__engine?.id === "A01", "A01 to be drawn");
    $(".engine-canvas").dispatchEvent(new (win().Event)("webglcontextlost"));
    await waitFor(() => /picture was lost/.test(errorShown()), "the loss to be reported", 2000);
    const draws = win().__engine?.draws;
    await sleep(200);
    ok(win().__engine?.draws === draws, "it goes on drawing after the context was lost");
    step = "another engine effect after the loss";
    await clickRow("A02");
    await settle(30);
    ok(/picture was lost/.test(errorShown()), `another effect after the loss shows "${errorShown()}"`);
    step = "a reel effect and back after the loss";
    await clickRow("B05");
    await clickRow("A03");
    await settle(30);
    ok(/picture was lost/.test(errorShown()), `an engine effect chosen after a reel one, after the loss, shows "${errorShown()}"`);
    step = "both kinds after the loss";
    await addRow("B05");
    await settle(30);
    ok(layerIds().join("+") === "A03+B05" && /picture was lost/.test(errorShown()), `A03+B05 after the loss: ${layerIds().join("+")}, "${errorShown()}"`);
    ok(views().reel && !views().reel.under, "after the loss the reel view is still given the engine's picture");

    area = "live";
    for (const g of glProblems) fails.push([g.area, `WebGL stand-in: ${g.text}  [${g.step}]`]);
    webgl = "none";
  });

part("(end)");
await page?.close();
await browser.close();

// ------------------------------------------------------------- the markup against the stylesheet
area = "css";
step = "the classes the markup took through every part";
const unstyled = [...seenClasses.keys()].filter((c) => !cssClasses.has(c));
if ((!ONLY || ONLY.has("css")) && seenClasses.size) {
  ok(!unstyled.length, `classes in the markup that the stylesheet does not have: ${unstyled.map((c) => `${c} (first in ${seenClasses.get(c)})`).join("; ")}`);
  const banned = ["select", "textarea", "hr", "b", "strong", "i", "em", "u"].filter((t) => seenTags.has(t));
  ok(!banned.length, `the shell's markup has ${banned.map((t) => `<${t}>`).join(", ")}`);
}
const neverSeen = [...cssClasses].filter((c) => !seenClasses.has(c)).sort();

// ------------------------------------------------------------------------------- the report
if (missingMedia.length) fails.push(["media", `asked for media that is not in app/dist: ${[...new Set(missingMedia)].join(", ")}`]);
const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`smoke: the built page (${script}) in happy-dom, ${secs} s${SLOW > 1 ? ` (a busy machine: every wait for the page ${SLOW.toFixed(1)} times as long)` : ""}`);
console.log(`  time by part: ${partTimes.map(([n, ms]) => `${n} ${(ms / 1000).toFixed(0)} s`).join(", ")}`);
const byArea = new Map();
for (const [a] of fails) byArea.set(a, (byArea.get(a) ?? 0) + 1);
// "effect A13" and "live A13" count under effect and live; "live switch" is a line of its own
const groupOf = (a) => {
  const [g, ...rest] = a.split(" ");
  return rest.length && !BY_ID.has(rest.join(" ")) ? a : g;
};
const groups = [...new Set([...counts.keys(), ...fails.map(([a]) => a)].map(groupOf))];
for (const g of groups) {
  const keys = [...counts.keys()].filter((a) => groupOf(a) === g);
  const each = keys.filter((a) => BY_ID.has(a.split(" ").slice(1).join(" "))).length;
  const n = keys.reduce((s, k) => s + counts.get(k), 0), bad = fails.filter(([a]) => groupOf(a) === g).length;
  console.log(`  ${g.padEnd(20)} ${String(n).padStart(5)} checks${each ? ` over ${each} effects` : ""}${bad ? `, ${bad} failed` : ", ok"}`);
}
if ((!ONLY || ONLY.has("css")) && seenClasses.size) {
  console.log(`  the stylesheet: ${cssClasses.size} classes, ${seenClasses.size} taken by the markup${reelClasses.size ? ` (and ${reelClasses.size} inside the reel side's compositions, not the shell's to style)` : ""}`);
  if (neverSeen.length) console.log(`    in the stylesheet, never seen in the markup: ${neverSeen.join(" ")}`);
}
if (reelRows.length) {
  console.log("  the reel side's compositions (elements in the Player at frames 0, 15, 29: svg / filter / fe* / video / img / canvas):");
  for (const r of reelRows) console.log(`    ${r.id.padEnd(12)} ${r.at.map((c) => `${c.svg}/${c.filter}/${c.fe}/${c.video}/${c.img}/${c.canvas}`).join("   ")}`);
  console.log(`    (${feImages} feImage drawn in all, each with an xlink:href equal to its href)`);
}
if (liveRows.length) {
  const alone = liveRows.filter((r) => BY_ID.has(r.id)), stacked = liveRows.filter((r) => !BY_ID.has(r.id));
  console.log(
    `  the engine view's live path on the WebGL stand-in: ${alone.length} effects alone and ${stacked.length} stacks, ${liveRows.reduce((s, r) => s + r.frames.length, 0)} frames drawn, ${liveRows.reduce((s, r) => s + r.gl, 0)} problems in WebGL calls`,
  );
}
for (const n of notes) console.log(`  NOTE ${n}`);
if (fails.length) {
  console.log(`\n${fails.length} FAILED:`);
  const w = Math.min(16, Math.max(...fails.map(([a]) => a.length)));
  for (const [a, what] of fails) console.log(`  ${a.padEnd(w)}  ${what}`);
  process.exit(1);
}
console.log("all ok");
process.exit(0);

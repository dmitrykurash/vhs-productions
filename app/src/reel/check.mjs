// A check of the reel side's View in a DOM emulation (happy-dom), with no browser and nothing drawn:
// stacks of one to four of its effects, on footage, on a visitor's video of several shapes and over a
// stand-in for the engine's picture, mounted as the shell mounts them; what each makes and says is
// counted and checked. Then the frames of a file (`offline`): every effect on the same stand-ins, its
// SVG document read as text (well-formed XML, every filter it uses in it, nothing to fetch, the file's
// size, the same text for the same frame however it was reached) and the calls on the file's canvas.
//
//   node app/src/reel/check.mjs [--no-build] [--random <n>] [--verbose] [--part view|upload|offline]
//
// It runs in three parts, each in a process of its own one after the other (the DOM emulation's
// memory grows with every mount, and this machine is small): `view` (the View on the site's footage
// and over the engine's picture, and the random stacks), `upload` (the View on a visitor's video of
// four shapes) and `offline` (the frames of a file). `--part` runs one of them in this process.
//
// It builds app/dist-reel/ first (app/reel-harness.mjs, unless --no-build), bundles the reel side
// with its esbuild plugin into app/dist-reel/check.js, and opens it from there (a virtual server of
// happy-dom: nothing is listened on). Stubbed, as in app/tools/smoke.mjs: element sizes (960 x 540),
// animation frames, media elements (a <video> "loads" a file that is there, seeks in 4 ms, decodes
// nothing), and a 2D context that draws nothing but counts drawImage calls on its canvas (and the
// calls on it). A canvas's data URL is the 1 x 1 PNG, named after the last labelled picture drawn on
// it (a stand-in frame of the footage is labelled with its moment), so the documents are comparable.
// The offline route's two seams to the browser are stood in for (offlineHooks in ./offline.tsx): the
// test of Safari's taint, and the loading of the SVG document as an image.
//
// It fails (exit 1) on any uncaught exception, unhandled rejection, console.error or React error,
// and on any check not holding. It prints, for each stack, the elements, SVG filters, displacement
// passes, CSS filters, videos and canvases it made.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { Browser } from "happy-dom";
import { reelPlugin } from "./esbuild-plugin.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(HERE, "../..");
const DIST = path.join(DEMO, "dist-reel");
const HOST = "https://reel.test/";
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? null : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true;
};
const VERBOSE = Boolean(opt("verbose"));
const RANDOM = Number(opt("random") ?? 40);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PART = typeof opt("part") === "string" ? opt("part") : null;
const PARTS = ["view", "upload", "offline"];
const part = (name) => PART === name;
/** `--only B05,C02`: the upload and offline parts for these effects only (to look again at a few). */
const ONLY = typeof opt("only") === "string" ? opt("only").split(",") : null;

if (!opt("no-build")) execFileSync(process.execPath, [path.join(DEMO, "reel-harness.mjs")], { stdio: "inherit" });

// ------------------------------------------------------------------------------- the page
const entry = `
import "./media";
import React from "react";
import { createRoot } from "react-dom/client";
import { EFFECTS, View, keyOf, lengthOf, aspect, offline } from "./index";
import { offlineHooks } from "./offline";
import { FIRST, DRAW, tapeAt, TAPE } from "./draw";
window.__check = { React, createRoot, EFFECTS, View, FIRST: [...FIRST], DRAWN: Object.keys(DRAW), keyOf, lengthOf, aspect, offline, offlineHooks, tapeAt, TAPE };
`;
if (!opt("bundled")) await esbuild.build({
  stdin: { contents: entry, resolveDir: HERE, loader: "tsx", sourcefile: "check-entry.tsx" },
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"' },
  outfile: path.join(DIST, "check.js"),
  logLevel: "warning",
  plugins: [reelPlugin()],
});
fs.writeFileSync(path.join(DIST, "check.html"), `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="check.js"></script></body></html>\n`);

// every part in a process of its own, one after the other (built once, here)
if (!PART) {
  const pass = [];
  if (VERBOSE) pass.push("--verbose");
  if (opt("random") !== null) pass.push("--random", String(RANDOM));
  if (ONLY) pass.push("--only", ONLY.join(","));
  const failedParts = [];
  for (const p of PARTS) {
    console.log(`\n=== part ${p}`);
    try {
      execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--part", p, "--no-build", "--bundled", ...pass], { stdio: "inherit" });
    } catch (e) {
      failedParts.push(`${p} (${e.status ?? e.signal})`);
    }
  }
  console.log(failedParts.length ? `\nFAIL in part ${failedParts.join(", ")}` : "\nall checks hold, in every part");
  process.exit(failedParts.length ? 1 : 0);
}

// -------------------------------------------------------------------------- what is stubbed
const fails = [];
const fail = (what) => {
  fails.push(what);
  if (VERBOSE) console.log(`  FAIL ${what}`);
};
let doing = "opening the page";
const say = (v) => (v?.stack ? String(v.stack).split("\n").slice(0, 3).join(" | ") : typeof v === "object" ? JSON.stringify(v)?.slice(0, 300) : String(v));

const context2d = (canvas) =>
  new Proxy(
    { canvas },
    {
      get: (t, k) => {
        if (k in t) return t[k];
        if (k === "drawImage")
          return (src) => {
            canvas.__draws = (canvas.__draws ?? 0) + 1;
            (canvas.__calls ??= []).push("drawImage");
            if (src?.__label && src !== canvas) canvas.__label = src.__label;
          };
        if (k === "fillRect" || k === "putImageData" || k === "clearRect") return () => void (canvas.__calls ??= []).push(k);
        if (k === "createImageData" || k === "getImageData") return (a, b) => (typeof a === "object" ? { width: a.width, height: a.height, data: new Uint8ClampedArray(a.width * a.height * 4) } : { width: a, height: b, data: new Uint8ClampedArray(Math.max(0, a * b * 4)) });
        if (k === "measureText") return () => ({ width: 0 });
        return () => undefined;
      },
    },
  );

const installMedia = (w) => {
  const M = w.HTMLMediaElement.prototype;
  const S = new WeakMap();
  const s = (el) => {
    let x = S.get(el);
    if (!x) S.set(el, (x = { ready: 0, t: 0, seeking: false, err: null, gen: 0 }));
    return x;
  };
  const fire = (el, type) => el.dispatchEvent(new w.Event(type));
  const define = (name, get, set) => Object.defineProperty(M, name, { configurable: true, enumerable: true, get, set });
  define("readyState", function () {
    return s(this).ready;
  });
  define("seeking", function () {
    return s(this).seeking;
  });
  define("error", function () {
    return s(this).err;
  });
  define("duration", function () {
    return s(this).ready ? 10.04 : NaN;
  });
  define(
    "currentTime",
    function () {
      return s(this).t;
    },
    function (v) {
      const x = s(this);
      x.t = Number(v) || 0;
      if (x.ready < 1) return;
      x.seeking = true;
      const gen = ++x.gen;
      fire(this, "seeking");
      w.setTimeout(() => {
        if (x.gen !== gen) return;
        x.seeking = false;
        x.ready = 4;
        fire(this, "seeked");
      }, 4);
    },
  );
  const begin = (el) => {
    const x = s(el);
    x.gen++;
    Object.assign(x, { ready: 0, err: null, seeking: false });
    const raw = el.getAttribute("src");
    if (!raw) return;
    const gen = x.gen;
    w.setTimeout(() => {
      if (x.gen !== gen) return;
      const url = new URL(raw, w.document.baseURI);
      const file = path.join(DIST, decodeURIComponent(url.pathname));
      if (!file.startsWith(DIST) || !fs.existsSync(file)) {
        x.err = { code: 4, message: "MEDIA_ELEMENT_ERROR: Format error" };
        fire(el, "error");
        return;
      }
      x.ready = 4;
      for (const t of ["loadstart", "durationchange", "loadedmetadata", "loadeddata", "canplay", "canplaythrough"]) fire(el, t);
    }, 10);
  };
  define(
    "src",
    function () {
      const a = this.getAttribute("src");
      return a ? new w.URL(a, w.document.baseURI).href : "";
    },
    function (v) {
      this.setAttribute("src", v);
    },
  );
  M.play = function () {
    return Promise.resolve();
  };
  M.pause = function () {};
  M.load = function () {
    begin(this);
  };
  const setAttr = w.Element.prototype.setAttribute;
  w.Element.prototype.setAttribute = function (n, v) {
    setAttr.call(this, n, v);
    if (String(n).toLowerCase() === "src" && this instanceof w.HTMLMediaElement) begin(this);
  };
};

const prepare = (w) => {
  w.addEventListener("error", (ev) => fail(`uncaught: ${say(ev.error ?? ev.message)} [${doing}]`));
  w.addEventListener("unhandledrejection", (ev) => fail(`unhandled rejection: ${say(ev.reason)} [${doing}]`));
  // React's development build marks its work with console.timeStamp, which happy-dom does not have
  w.console.timeStamp = () => undefined;
  w.requestAnimationFrame = (cb) => w.setTimeout(() => cb(w.performance.now()), 16);
  w.cancelAnimationFrame = (id) => w.clearTimeout(id);
  const rect = { x: 0, y: 0, left: 0, top: 0, width: 960, height: 540, right: 960, bottom: 540, toJSON: () => ({}) };
  w.Element.prototype.getBoundingClientRect = () => rect;
  w.Element.prototype.getClientRects = () => [rect];
  installMedia(w);
  // a decoded image: its size, labelled after the file it came from
  w.createImageBitmap = async (blob) => ({ width: blob.size > 4e6 ? 4096 : 2048, height: blob.size > 4e6 ? 2731 : 2048, __label: `bitmap${blob.size}`, close() {} });
};

let maps = 0;
const browser = new Browser({
  settings: {
    enableJavaScriptEvaluation: true,
    suppressInsecureJavaScriptEnvironmentWarning: true,
    enableImageFileLoading: true,
    fetch: { virtualServers: [{ url: HOST, directory: DIST }] },
    // every picture made from a canvas gets its own address, so the lens's two maps (lens and scale curves) differ
    canvasAdapter: { getContext: (caller, type) => (type === "2d" ? context2d(caller.canvas) : null), toDataURL: ({ canvas }) => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==#${canvas?.__label ?? `map${++maps}`}`, toBlob: (_c, cb) => cb(null) },
    navigation: { beforeContentCallback: prepare },
  },
});
const page = browser.defaultContext.newPage();
page.virtualConsolePrinter.addEventListener("print", () => {
  for (const e of page.virtualConsolePrinter.read()) {
    const line = e.message.map(say).join(" ");
    if (e.type === "error") fail(`console.error: ${line.slice(0, 400)} [${doing}]`);
    else if (VERBOSE && e.type === "warn") console.log(`  [warn] ${line.slice(0, 200)}`);
  }
});
await page.goto(`${HOST}check.html`);
const w = page.mainFrame.window;
for (let t = Date.now(); !w.__check && Date.now() - t < 30000; ) await sleep(50);
if (!w.__check) {
  console.log("FAIL the check page did not start");
  process.exit(1);
}
const { React, createRoot, EFFECTS, View, FIRST, DRAWN } = w.__check;
const BY_ID = new Map(EFFECTS.map((e) => [e.id, e]));

// the engine's picture, stood in for: one object for the page (as the engine side gives it), drawn 30 times a second
const engineCanvas = w.document.createElement("canvas");
engineCanvas.width = 1280;
engineCanvas.height = 720;
const heard = new Set();
let engineDraws = 0;
w.setInterval(() => {
  engineDraws++;
  for (const f of heard) f();
}, 33);
const under = { canvas: engineCanvas, subscribe: (f) => (heard.add(f), () => heard.delete(f)) };

const FOOTAGE = {
  look: { id: "look", label: "look", kind: "reel", clip: "look", t0: 0, t1: 4.375, fps: 24, aspect: 16 / 9 },
  chase: { id: "chase", label: "chase", kind: "reel", clip: "road", t0: 4.625, t1: 7.167, fps: 24, aspect: 16 / 9 },
  hand: { id: "m-hand", label: "hand", kind: "clip", clip: "hand", count: 97, fps: 24, aspect: 752 / 560 },
};

// ------------------------------------------------------------------------------- one stack
const host = w.document.getElementById("root");
const mount = async (ids, { footage = FOOTAGE.look, withUnder = false, playing = true, params = {}, wait = 900 } = {}) => {
  doing = `${ids.join("+")}${withUnder ? " over the engine" : ""} on ${footage.id}`;
  const box = w.document.createElement("div");
  host.appendChild(box);
  const statuses = [];
  const layers = ids.map((id) => ({ effect: BY_ID.get(id) ?? { ...EFFECTS[0], id, name: id, first: false }, params: params[id] ?? {} }));
  const root = createRoot(box);
  const render = (ls) => root.render(React.createElement(View, { layers: ls, footage, playing, under: withUnder ? under : null, onStatus: (s) => statuses.push(s) }));
  render(layers);
  await sleep(wait);
  // until what it made settles (the lens adds its filter once its maps are decoded)
  const shape = () => [...box.querySelectorAll("*")].map((e) => e.localName).join();
  for (let t = Date.now(), before = shape(); Date.now() - t < 4000; ) {
    await sleep(250);
    const now = shape();
    if (now === before) break;
    before = now;
  }
  const all = [...box.querySelectorAll("*")];
  const tag = (n) => all.filter((e) => e.localName === n).length;
  const canvases = all.filter((e) => e.localName === "canvas");
  const draws0 = canvases.reduce((s, c) => s + (c.__draws ?? 0), 0), engine0 = engineDraws;
  await sleep(300);
  const draws1 = canvases.reduce((s, c) => s + (c.__draws ?? 0), 0), engine1 = engineDraws;
  const stats = {
    elements: all.length,
    filters: tag("filter"),
    displace: tag("feDisplacementMap"),
    primitives: all.filter((e) => e.localName.startsWith("fe")).length,
    cssFilters: all.filter((e) => e.style?.filter).length,
    blends: all.filter((e) => e.style?.mixBlendMode).length,
    videos: tag("video"),
    canvases: canvases.length,
    copiesPerDrawing: (draws1 - draws0) / Math.max(1, engine1 - engine0),
    imgs: tag("img"),
    plates: all.filter((e) => e.hasAttribute?.("data-reel-plate")).length,
  };
  return {
    stats,
    statuses,
    get last() {
      return statuses.at(-1);
    },
    render,
    unmount: () => (root.unmount(), box.remove()),
    box,
  };
};

const results = [];
const check = (cond, what) => {
  if (!cond) fail(`${what} [${doing}]`);
  return Boolean(cond);
};
const line = (r, ids, extra = "") => {
  const s = r.stats;
  const text = `${ids.join(" + ").padEnd(22)}${extra.padEnd(10)} elements ${String(s.elements).padStart(4)}  svg filters ${String(s.filters).padStart(2)} (${String(s.primitives).padStart(3)} primitives, ${String(s.displace).padStart(2)} displacement)  css filters ${String(s.cssFilters).padStart(3)}  blends ${String(s.blends).padStart(2)}  videos ${s.videos}  canvases ${s.canvases}  imgs ${s.imgs}${s.canvases ? `  copies/drawing ${s.copiesPerDrawing.toFixed(1)}` : ""}  status ${JSON.stringify(r.last ?? null)}`;
  results.push(text);
  console.log(text);
};

const ALL = EFFECTS.map((e) => e.id);
const OVER = ALL.filter((id) => !FIRST.includes(id));
check(ALL.every((id) => DRAWN.includes(id)), "every effect in the list has a drawing");
check(ALL.length === 20, `20 effects (there are ${ALL.length})`);
const IDS = "B01 B02 B03 B04 B05 B06 B17 C01 C02 C06 C07 C08 C09 C10 E08 F01 F03 F04 F05 F06";
check(ALL.join(" ") === IDS && DRAWN.join(" ") === IDS, `exactly the effects ${IDS} (${ALL.join(" ")}; drawn ${DRAWN.join(" ")})`);
check(ALL.includes("E08") && !ALL.includes("E04"), "E04 is now E08");

if (part("view")) {
console.log("\none effect, on its footage, and over the engine's picture");
for (const id of ALL) {
  const e = BY_ID.get(id);
  const r = await mount([id], { footage: FOOTAGE[e.footage] ?? { ...FOOTAGE.look, id: e.footage } });
  line(r, [id], "footage");
  check(!r.last?.error || r.last.error.startsWith("note:"), `no error (${r.last?.error})`);
  // F01 reads the clip's brightness from its heat data, not from the clip
  if (e.footageKinds.length && id !== "F01") check(r.stats.videos >= 1, "the clip is mounted");
  r.unmount();
  if (!FIRST.includes(id)) {
    const u = await mount([id], { withUnder: true });
    line(u, [id], "engine");
    check(u.stats.videos === 0, "no video over the engine's picture");
    check(u.stats.canvases >= 1, "a copy of the engine's picture");
    check(!u.last?.error, `no error or note over the engine's picture (${u.last?.error})`);
    u.unmount();
  }
}

console.log("\nstacks");
const STACKS = [
  [["B05", "C02"], false],
  [["B05", "C02"], true],
  [["B01", "C06", "C02"], false],
  [["B06", "C06", "C08"], true],
  [["F04", "C08", "C10"], false],
  [["F05", "C02"], false],
  [["F01", "C02"], false],
  [["F06", "C06", "C02"], false],
  [["F04", "B04"], false],
  [["E08", "C02"], true],
  [["C01", "C07", "F03"], true],
  [["C01", "C02"], false],
  [["B05", "C01", "C02"], false],
  [["C09", "B02", "C10", "C02"], true],
  [["B17", "C02"], false],
  [["B17", "B06"], false],
  [["C08", "B17", "C02"], true],
];
for (const [ids, withUnder] of STACKS) {
  const r = await mount(ids, { withUnder });
  line(r, ids, withUnder ? "engine" : "footage");
  check(!r.last?.error, `no error or note (${r.last?.error})`);
  if (withUnder) check(r.stats.videos === 0, "no video over the engine's picture");
  r.unmount();
}

console.log("\nhow the picture under an effect is drawn");
{
  const filterOf = (box) => [...box.querySelectorAll("div")].find((d) => d.querySelector(":scope > canvas"))?.style.filter ?? "";
  let r = await mount(["B05"], { withUnder: true });
  check(!/grayscale/.test(filterOf(r.box)), `VHS keeps the colour of the engine's picture (filter "${filterOf(r.box)}")`);
  const c = r.box.querySelector("canvas");
  check(c?.width === 1008 && c?.height === 567, `the copy is the plate at the drawing size, 1008 x 567 (it is ${c?.width} x ${c?.height})`);
  r.unmount();
  r = await mount(["B01"], { withUnder: true });
  check(/grayscale\(1\)/.test(filterOf(r.box)), `Dots greys it, as it greys the footage (filter "${filterOf(r.box)}")`);
  r.unmount();
  r = await mount(["B05", "C02"]);
  const plates = [...r.box.querySelectorAll("[data-reel-plate]")];
  check(plates.length === 1, `the effect under C02 shows its whole plate (${plates.length} pictures marked)`);
  const frameBox = plates[0]?.parentElement;
  check(frameBox?.style.left === "24px" && frameBox?.style.top === "13.5px" && frameBox?.style.width === "960px" && frameBox?.style.height === "540px", `B05 is laid on C02's frame, not enlarged (${frameBox?.getAttribute("style")})`);
  r.unmount();
  const { lengthOf, keyOf } = w.__check;
  check(lengthOf([{ id: "E08", p: { every: 3 } }, { id: "C02", p: {} }], "far", true) === 270, `over the engine with E08 every 3 s: 270 frames (${lengthOf([{ id: "E08", p: { every: 3 } }], "far", true)})`);
  check(lengthOf([{ id: "C02", p: {} }], "far", true) === 240, "over the engine: 240 frames");
  check(lengthOf([{ id: "F06", p: {} }, { id: "C02", p: {} }], "look", false) === 120, "F06 first: its own loop");
  check(lengthOf([{ id: "B05", p: {} }], "look", false, 219) === 219, "on an upload: its whole length");
  check(lengthOf([{ id: "B17", p: { every: 3 } }], "far", true) === 270, `over the engine with B17 every 3 s: 270 frames (${lengthOf([{ id: "B17", p: { every: 3 } }], "far", true)})`);
  // the worn tape at its defaults is E08's tape, frame for frame (as the director's cut wrote it)
  const { tapeAt, TAPE } = w.__check;
  const e08 = (t) => ({ glitch: t < 8 ? 1 : Math.max(0.1, 1 - (t - 8) * 0.1), roll: t >= 6 && t < 8 ? 0.34 : t >= 8 && t < 10 ? 0.12 : 0 });
  const off = [...Array(90).keys()].filter((t) => {
    const a = tapeAt(t, TAPE), b = e08(t);
    return a.mode !== "vhs" || Math.abs(a.glitch - b.glitch) > 1e-9 || Math.abs(a.roll - b.roll) > 1e-9;
  });
  check(!off.length, `B17 at its defaults is E08's tape on every frame of its loop (not on ${off.join(", ")})`);
  const slow = tapeAt(36, { ...TAPE, settle: 36 }), late = tapeAt(12, { ...TAPE, settle: 36 });
  check(Math.abs(slow.glitch - 0.1) < 1e-9 && late.glitch === 1 && late.roll === 0.34, `settling in 1.2 s doubles every time of it (${JSON.stringify([slow, late])})`);
  const BY = new Map(w.__check.EFFECTS.map((e) => [e.id, e]));
  check(/Worn tape filter, B17/.test(BY.get("E08").params.find((d) => d.key === "tape")?.hint ?? ""), "E08's switch names B17");
  check(keyOf(["B05", "C02"], "far", true) === keyOf(["B05", "C02"], "chase", true), "over the engine the shot is not in the key");
  check(keyOf(["B05", "C02"], "far", false) !== keyOf(["C02", "B05"], "far", false), "the order is in the key");
}

console.log("\nevery feImage has xlink:href beside href");
{
  const XLINK = "http://www.w3.org/1999/xlink";
  const images = (box) => [...box.querySelectorAll("*")].filter((e) => e.localName === "feImage");
  const linked = (box, what, least) => {
    const all = images(box);
    const bad = all.filter((e) => !e.getAttribute("href") || e.getAttributeNS(XLINK, "href") !== e.getAttribute("href"));
    check(all.length >= least && bad.length === 0, `${what}: ${all.length} feImage, ${bad.length} without an equal xlink:href (at least ${least} expected)`);
    if (VERBOSE) console.log(`  ${what}: ${all.length} feImage, all linked: ${bad.length === 0}`);
    return all.map((e) => e.getAttribute("href"));
  };
  const L = (id, params = {}) => ({ effect: BY_ID.get(id), params });
  let r = await mount(["C02"]);
  const before = linked(r.box, "C02 alone", 1);
  r.render([L("C02", { curve: "scale" })]);
  await sleep(1200);
  const after = linked(r.box, "C02 after its curve changed (a new map)", 1);
  check(after[0] && after[0] !== before[0], `the map changed with the curve (${before[0]?.slice(-6)} -> ${after[0]?.slice(-6)})`);
  r.render([L("C02", { ca: 0 })]);
  await sleep(600);
  check(images(r.box).length === 0, "no lens filter at ca 0");
  r.render([L("C02", { ca: 40 })]);
  await sleep(1200);
  linked(r.box, "C02 when the aberration comes back (its filter added again)", 1);
  r.unmount();
  r = await mount(["B06", "C06", "C02"]);
  linked(r.box, "B06 + C06 + C02 (the tube's map and the lens's)", 2);
  r.render([L("B06"), L("C06"), L("C02", { curve: "scale" })]);
  await sleep(1200);
  linked(r.box, "B06 + C06 + C02 after C02's curve changed", 2);
  r.unmount();
  r = await mount(["E08", "C02"], { withUnder: true });
  linked(r.box, "E08 + C02 over the engine", 1);
  r.unmount();
}

console.log("\nwhat a stack cannot do, said and drawn anyway");
{
  let r = await mount(["C02", "F04"]);
  line(r, ["C02", "F04"], "footage");
  check(r.last?.error?.startsWith("note: F04"), `a note that F04 is left out (${r.last?.error})`);
  r.unmount();
  r = await mount(["F01", "C02"], { withUnder: true });
  line(r, ["F01", "C02"], "engine");
  check(r.last?.error?.startsWith("note: F01"), `a note that F01 is left out over the engine (${r.last?.error})`);
  check(r.stats.videos === 0, "no video");
  r.unmount();
  r = await mount(["B05"], { footage: FOOTAGE.hand });
  line(r, ["B05"], "m-hand");
  check(r.last?.error?.startsWith("note: B05 VHS cannot use this sample video: another sample is shown in its place"), `a note about the footage (${r.last?.error})`);
  r.unmount();
  r = await mount(["B05"], { footage: FOOTAGE.hand, withUnder: true });
  line(r, ["B05"], "engine");
  check(!r.last?.error, `no footage note over the engine's picture (${r.last?.error})`);
  r.unmount();
  r = await mount(["Z99", "C02"]);
  line(r, ["Z99", "C02"], "footage");
  check(r.last?.error === "There is no filter Z99 here.", `an error for an unknown effect (${r.last?.error})`);
  r.unmount();
}

console.log("\nthe status is sent afresh when the stack changes");
{
  const r = await mount(["B05"], { footage: FOOTAGE.hand });
  const before = r.statuses.length;
  r.render([{ effect: BY_ID.get("B05"), params: {} }, { effect: BY_ID.get("C02"), params: {} }]);
  await sleep(700);
  check(r.statuses.length > before, "a status after the stack changed");
  check(r.last?.error?.includes("B05 VHS cannot use this sample video: another sample is shown in its place"), `still the footage note (${r.last?.error})`);
  r.render([{ effect: BY_ID.get("C02"), params: {} }]);
  await sleep(700);
  check(r.last?.error?.startsWith("note: C02"), `the note names the new first effect (${r.last?.error})`);
  r.unmount();
}

}

// ------------------------------------------------------------------------------- the visitor's video
/** A stand-in for the visitor's video: a file the page can "load" (the media stub plays any file that is there), of this shape. */
const uploadOf = (width, height, duration = 7.3) => ({
  id: "upload",
  label: "your video",
  kind: "upload",
  clip: "",
  fps: 30,
  aspect: width / height,
  upload: { file: null, url: `${HOST}reel/clips/look.mp4`, width, height, duration, audio: false },
});
const SHAPES = [
  ["16:9", 1920, 1080],
  ["9:16", 1080, 1920],
  ["1:1", 1080, 1080],
  ["4:3", 1440, 1080],
];
/** The plate (the frame and 2.5% each side) at the page's scale (0.5) for a picture of this shape, px. */
const plateFor = (w, h) => {
  const a = w / h;
  const [rw, rh] = a >= 1 ? [1920, 1920 / a] : [1920 * a, 1920];
  return [Math.round(rw * 1.05 * 0.5 * 1000) / 1000, Math.round(rh * 1.05 * 0.5 * 1000) / 1000];
};
const GREYED = new Set(["B01", "B02", "B03", "B04", "F04"]);

if (part("upload")) {
console.log("\nevery effect on the visitor's video, of four shapes");
  const { aspect } = w.__check;
  for (const [name, uw, uh] of SHAPES) {
    const footage = uploadOf(uw, uh);
    check(Math.abs(aspect([], footage) - uw / uh) < 1e-9, `aspect ${name} (${aspect([], footage)})`);
    const ids = (name === "16:9" || name === "9:16" ? ALL : ["B01", "B05", "B06", "B17", "C02", "C08", "E08", "F01", "F03", "F06"]).filter((id) => !ONLY || ONLY.includes(id));
    for (const id of ids) {
      const e = BY_ID.get(id);
      const r = await mount([id], { footage, wait: 600 });
      if (VERBOSE) line(r, [id], name);
      check(!r.last?.error, `${id} on a ${name} upload: no error or note (${r.last?.error})`);
      const videos = [...r.box.querySelectorAll("video")];
      if (e.footageKinds.length && id !== "F01") {
        check(videos.length >= 1 && videos.every((v) => v.getAttribute("src").endsWith("look.mp4#upload")), `${id} on a ${name} upload: the visitor's video is played (${videos.map((v) => v.getAttribute("src")).join(", ")})`);
        const filters = videos.map((v) => v.style.filter ?? "").join(" ");
        if (GREYED.has(id)) check(/grayscale\(1\)/.test(filters), `${id} greys the visitor's video (${filters})`);
        else check(!/grayscale/.test(filters), `${id} keeps the visitor's video's colour (${filters})`);
      } else check(videos.length === 0, `${id}: no video in the stage (${videos.length})`);
      if (id !== "F01") {
        const [pw, ph] = plateFor(uw, uh);
        const plate = [...r.box.querySelectorAll("div")].some((d) => parseFloat(d.style.width) === pw && parseFloat(d.style.height) === ph);
        check(plate, `${id} on a ${name} upload: a plate of ${pw} x ${ph}`);
      }
      r.unmount();
    }
    console.log(`  ${name.padEnd(5)} ${ids.length} effects mounted`);
  }
  // a stack on an upload: only the first plays it
  const r = await mount(["B05", "C02", "C08"], { footage: uploadOf(1080, 1920) });
  line(r, ["B05", "C02", "C08"], "9:16 up");
  check(!r.last?.error && r.stats.videos === 1, `one video under a stack of three (${r.stats.videos}, ${r.last?.error})`);
  r.unmount();
}

// ------------------------------------------------------------------------------- the frames of a file
/** Is this text well-formed XML (one root, tags closed in order, attributes quoted and unique, & only in entities)? Returns what is wrong, or "". */
const notWellFormed = (xml) => {
  const stack = [];
  let i = 0, roots = 0;
  const NAME = /[A-Za-z_][\w.:-]*/y;
  const badAmp = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
  const name = (at) => {
    NAME.lastIndex = at;
    const m = NAME.exec(xml);
    return m ? m[0] : null;
  };
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    const text = xml.slice(i, lt < 0 ? xml.length : lt);
    if (badAmp.test(text)) return `a bare & in text at ${i}`;
    if (text.trim() && !stack.length) return `text outside the root at ${i}`;
    if (lt < 0) break;
    if (xml.startsWith("</", lt)) {
      const n = name(lt + 2);
      const end = xml.indexOf(">", lt);
      if (!n || end < 0 || xml.slice(lt + 2 + n.length, end).trim()) return `a bad end tag at ${lt}`;
      if (stack.pop() !== n) return `</${n}> does not close the open element at ${lt}`;
      i = end + 1;
      continue;
    }
    if (xml.startsWith("<!--", lt) || xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) return `a comment, instruction or declaration at ${lt}`;
    const n = name(lt + 1);
    if (!n) return `a bad tag at ${lt}`;
    let j = lt + 1 + n.length;
    const seen = new Set();
    let empty = false;
    for (;;) {
      const ws = j;
      while (/\s/.test(xml[j])) j++;
      if (xml.startsWith("/>", j)) {
        empty = true;
        j += 2;
        break;
      }
      if (xml[j] === ">") {
        j++;
        break;
      }
      if (j === ws) return `no space before an attribute of <${n}> at ${j}`;
      const a = name(j);
      if (!a) return `a bad attribute in <${n}> at ${j}`;
      if (seen.has(a)) return `${a} twice in <${n}>`;
      seen.add(a);
      j += a.length;
      if (xml[j] !== "=" || xml[j + 1] !== '"') return `attribute ${a} of <${n}> is not ="..." at ${j}`;
      const close = xml.indexOf('"', j + 2);
      if (close < 0) return `attribute ${a} of <${n}> is not closed`;
      const value = xml.slice(j + 2, close);
      if (value.includes("<")) return `a < in attribute ${a} of <${n}>`;
      if (badAmp.test(value)) return `a bare & in attribute ${a} of <${n}>`;
      const prefix = a.includes(":") ? a.split(":")[0] : null;
      if (prefix && prefix !== "xmlns" && prefix !== "xlink") return `an undeclared prefix ${prefix} in <${n}>`;
      j = close + 1;
    }
    if (!stack.length) roots++;
    if (roots > 1) return "more than one root";
    if (!empty) stack.push(n);
    i = j;
  }
  return stack.length ? `<${stack.at(-1)}> is not closed` : roots === 1 ? "" : "no root";
};

/** What a document refers to and holds: ids with their elements, references, addresses (what is inside a data URL left out). */
const readDoc = (full) => {
  const svg = full.replace(/data:[^"&\s]*/g, "data:");
  const ids = new Map();
  for (const m of svg.matchAll(/<([A-Za-z][\w:.-]*)\b[^>]*?\sid="([^"]+)"/g)) ids.set(m[2], m[1]);
  const filterRefs = [...svg.matchAll(/filter: [^;"]*/g)].flatMap((m) => [...m[0].matchAll(/url\((?:&quot;)?#([^&)]+)/g)].map((x) => x[1]));
  const refs = [...svg.matchAll(/url\((?:&quot;)?#([^&)]+)/g)].map((m) => m[1]);
  const hrefRefs = [...svg.matchAll(/\s(?:xlink:)?href="#([^"]+)"/g)].map((m) => m[1]);
  const urls = [...svg.matchAll(/url\((?:&quot;|'|")?([^&)'"]*)/g)].map((m) => m[1]);
  const addresses = [...svg.matchAll(/\s(?:src|href|xlink:href)="([^"]*)"/g)].map((m) => m[1]);
  return { ids, filterRefs, refs: [...refs, ...hrefRefs], urls, addresses };
};

/** The elements of a document, each as [tag, Map of attributes] (a style split into its declarations). */
const elementsOfDoc = (svg) =>
  [...svg.matchAll(/<([A-Za-z][\w:.-]*)((?:\s+[^\s=>]+="[^"]*")*)\s*\/?>/g)].map((m) => {
    const attrs = new Map();
    for (const a of m[2].matchAll(/([^\s=]+)="([^"]*)"/g)) {
      if (a[1] === "style") for (const d of a[2].split("; ")) attrs.set(`style.${d.slice(0, d.indexOf(":"))}`, d.slice(d.indexOf(":") + 1).trim());
      else attrs.set(a[1], a[2]);
    }
    return [m[1], attrs];
  });
/** Where two documents differ: "structure" when their elements differ in number or kind, else the attributes that differ (img src of a moment of the footage named "moment"). */
const diffDocs = (a, b) => {
  const x = elementsOfDoc(a), y = elementsOfDoc(b);
  if (x.length !== y.length || x.some(([t], k) => t !== y[k][0])) return { structure: true, attrs: new Set([`${x.length} vs ${y.length} elements`]) };
  const attrs = new Set();
  x.forEach(([tag, p], k) => {
    const q = y[k][1];
    for (const key of new Set([...p.keys(), ...q.keys()])) {
      if (p.get(key) === q.get(key)) continue;
      attrs.add(tag === "img" && key === "src" && /#at/.test(`${p.get(key)}${q.get(key)}`) ? "moment" : `${tag}.${key}`);
    }
  });
  return { structure: false, attrs };
};

const { offline, offlineHooks } = w.__check;
const docs = new Map();
offlineHooks.canRasterise = async () => true;
offlineHooks.load = async () => ({ width: 1, height: 1, __label: "svg" });
offlineHooks.document = (i, svg) => docs.set(i, svg);

/** A frame of the footage as the export hands it over: a picture of its size, labelled with its moment. */
const still = (label, width, height) => ({ width, height, __label: label });
const at = (s) => `at${(Math.round(s * 1000) / 1000).toFixed(3)}`;

/** One file: the frames `frames` of this stack, with every document drawn and what was asked of the footage. */
const file = async (ids, { footage, W, H, under = false, frames = [0, 1], from = 0, params = {} }) => {
  doing = `offline ${ids.join("+")} ${W}x${H} on ${under ? "the engine" : footage.id}`;
  docs.clear();
  const fw = footage.upload?.width ?? 1920, fh = footage.upload?.height ?? 1080;
  const asked = [];
  const footageAt = async (s) => (asked.push(s), still(at(s), fw / 2, fh / 2));
  const layers = ids.map((id) => ({ effect: BY_ID.get(id), params: params[id] ?? {} }));
  const o = await offline({ layers, footage, width: W, height: H, frames: 60, under, footageAt, from });
  const canvases = [];
  for (const i of frames) {
    const picture = under ? still(`engine${i}`, W, H) : still(at(from + i / 30), fw / 2, fh / 2);
    canvases.push(await o.frame(i, picture, null));
  }
  return { o, docs: new Map(docs), asked, canvases };
};

/** The checks every document of a file must pass. */
const checkDoc = (svg, W, H, what) => {
  const bad = notWellFormed(svg);
  check(!bad, `${what}: well-formed XML (${bad})`);
  check(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`), `${what}: an SVG of ${W} x ${H}`);
  check(svg.includes(`<foreignObject x="0" y="0" width="${W}" height="${H}">`) && svg.includes(`width: ${W}px; height: ${H}px;`), `${what}: the picture is ${W} x ${H}`);
  const d = readDoc(svg);
  const missing = d.refs.filter((id) => !d.ids.has(id));
  check(!missing.length, `${what}: every reference is in the document (missing ${missing.join(", ")})`);
  const notFilters = d.filterRefs.filter((id) => d.ids.get(id) !== "filter");
  check(!notFilters.length, `${what}: every filter it uses is a <filter> in it (${notFilters.join(", ")})`);
  const outside = [...d.urls, ...d.addresses].filter((u) => !/^(data:|#)/.test(u));
  check(!outside.length, `${what}: nothing to fetch (${outside.slice(0, 3).join(", ")})`);
  check(!/<(video|canvas|script|iframe)\b/.test(svg), `${what}: no video, canvas or script`);
  return d;
};

if (part("offline")) {
console.log("\nthe frames of a file: every effect, on uploads of four shapes, on a shot and over the engine's picture");
  // what is said instead of a file
  const L = (...ids) => ids.map((id) => ({ effect: BY_ID.get(id), params: {} }));
  const noAt = async () => still("x", 2, 2);
  offlineHooks.canRasterise = async () => false;
  let said = await offline({ layers: L("B05", "B06"), footage: FOOTAGE.look, width: 1280, height: 720, frames: 30, under: false, footageAt: noAt }).then(() => "", (e) => e.message);
  check(said === "VHS and CRT MONITOR can be rendered to a file in Chrome, Edge or Firefox, not yet in Safari.", `Safari: "${said}"`);
  said = await offline({ layers: L("B17"), footage: FOOTAGE.look, width: 1280, height: 720, frames: 30, under: false, footageAt: noAt }).then(() => "", (e) => e.message);
  check(said === "WORN TAPE can be rendered to a file in Chrome, Edge or Firefox, not yet in Safari.", `Safari: "${said}"`);
  offlineHooks.canRasterise = async () => true;
  said = await offline({ layers: L("B05"), footage: FOOTAGE.hand, width: 1280, height: 720, frames: 30, under: false, footageAt: noAt }).then(() => "", (e) => e.message);
  check(said === "VHS cannot be rendered on this sample video. Your own video, or any sample video that is not dimmed, will do.", `a vector-film clip: "${said}"`);
  said = await offline({ layers: L("B05"), footage: FOOTAGE.hand, width: 1280, height: 720, frames: 30, under: true, footageAt: noAt }).then((o) => (o.dispose(), ""), (e) => e.message);
  check(said === "", `over the engine's picture any footage will do ("${said}")`);
  console.log(`  Safari and a vector-film clip are told; over the engine any footage is drawn`);

  const table = [];
  for (const [name, uw, uh] of SHAPES) {
    const footage = uploadOf(uw, uh);
    const W = name === "9:16" ? 720 : name === "16:9" ? 1280 : name === "1:1" ? 720 : 960;
    const H = name === "9:16" ? 1280 : 720;
    for (const id of ALL.filter((id) => !ONLY || ONLY.includes(id))) {
      const full = name === "16:9";
      const run = await file([id], { footage, W, H, frames: full ? [0, 1, 2, 3, 4, 5] : [0, 1] });
      for (const [i, svg] of run.docs) checkDoc(svg, W, H, `${id} ${name} frame ${i}`);
      check(run.canvases.every((c) => c.width === W && c.height === H), `${id} ${name}: the canvas is ${W} x ${H}`);
      // route (a) for every effect: the file's canvas gets a black ground and one picture per new document, nothing else
      const distinct = [...run.docs.values()].filter((svg, k, all) => k === 0 || svg !== all[k - 1]).length;
      const calls = run.canvases[0].__calls ?? [];
      const expected = Array.from({ length: distinct }, () => ["fillRect", "drawImage"]).flat();
      check(JSON.stringify(calls) === JSON.stringify(expected), `${id} ${name}: the canvas calls are ${expected.length / 2} x (fillRect, drawImage) (${calls.join(",")})`);
      if (full) {
        // the same frame is the same document, however it is reached (a new file asked for 3 and 4 only)
        const again = await file([id], { footage, W, H, frames: [3, 4] });
        for (const f of [3, 4]) {
          const a = run.docs.get(f), b = again.docs.get(f);
          if (check(a === b, `${id}: frame ${f} is the same document in a second file`)) continue;
          const k = [...a].findIndex((ch, n) => ch !== b[n]);
          console.log(`  ${id} frame ${f}: ${[...diffDocs(a, b).attrs].join(" ")}; first difference at ${k}: "${a.slice(Math.max(0, k - 80), k + 60)}" / "${b.slice(Math.max(0, k - 80), k + 60)}"`);
        }
        again.o.dispose();
        const d34 = diffDocs(run.docs.get(3), run.docs.get(4));
        const same45 = run.docs.get(4) === run.docs.get(5);
        const bytes = Math.round(run.docs.get(4).length / 1024);
        table.push(`  ${id}  ${String(bytes).padStart(5)} KB  footageAt ${String(run.asked.length).padStart(2)}  4=5 ${same45 ? "yes" : "no "}  3->4 ${d34.structure ? "STRUCTURE " : ""}${[...d34.attrs].sort().join(" ") || "(none)"}`);
      }
      run.o.dispose();
      check(!w.document.querySelector("[data-reel-offline]"), `${id} ${name}: nothing left in the page after dispose`);
    }
    console.log(`  ${name.padEnd(5)} ${W} x ${H}: ${ALL.length} effects`);
  }
  console.log("  per effect on 16:9 (frame 4's size; footageAt calls over frames 0-5; frame 5 the same document as 4; what differs from frame 3 to 4):");
  for (const t of table) console.log(t);

  // on a shot, from 1 s into it; and over the engine's picture
  // (E08's set is dark in its first drawings: it is looked at later too)
  const later = (id) => (id === "E08" ? [0, 30] : [0, 1]);
  for (const id of ALL.filter((id) => !ONLY || ONLY.includes(id))) {
    const run = await file([id], { footage: FOOTAGE.look, W: 1280, H: 720, from: 1, frames: later(id) });
    for (const [i, svg] of run.docs) checkDoc(svg, 1280, 720, `${id} on look frame ${i}`);
    if (BY_ID.get(id).footageKinds.length && id !== "F01") check(/#at\d/.test(run.docs.get(later(id)[1])), `${id} on look: the shot's moments are in the document`);
    run.o.dispose();
  }
  console.log(`  look from 1 s: ${ALL.length} effects`);
  for (const id of OVER.filter((id) => !ONLY || ONLY.includes(id))) {
    const run = await file([id], { footage: FOOTAGE.hand, W: 1280, H: 720, under: true, frames: later(id) });
    for (const [i, svg] of run.docs) checkDoc(svg, 1280, 720, `${id} over the engine frame ${i}`);
    const shown = id === "E08" ? [30] : [0, 1];
    check(shown.every((i) => run.docs.get(i).includes(`#engine${i}"`)) && run.asked.length === 0, `${id} over the engine: the engine's picture of each frame, nothing else asked (${run.asked.length})`);
    run.o.dispose();
  }
  console.log(`  over the engine's picture: ${OVER.length} effects`);

  // stacks
  for (const [ids, under] of [[["B05", "C02", "C08"], false], [["B06", "C06", "C02"], true], [["F04", "B04", "C10"], false], [["C01", "C07", "F03"], true], [["F05", "C02"], false], [["C08", "B17", "C02"], true]]) {
    const run = await file(ids, { footage: under ? FOOTAGE.hand : uploadOf(1080, 1920), W: under ? 1280 : 720, H: under ? 720 : 1280, under, frames: [0, 1, 2] });
    for (const [i, svg] of run.docs) checkDoc(svg, under ? 1280 : 720, under ? 720 : 1280, `${ids.join("+")} frame ${i}`);
    console.log(`  ${ids.join(" + ").padEnd(16)} ${under ? "over the engine" : "9:16 upload    "}  ${Math.round(run.docs.get(2).length / 1024)} KB, footageAt ${run.asked.length}`);
    run.o.dispose();
  }

  // the worn tape in a file: the tracking lost at 0 s and 3 s (a torn band, the picture twice where it
  // slips out of vertical hold), steady between; B05 at its defaults has its band all the time.
  // And a stretch from 2 s: frame 0 is the picture handed over (2 s), nothing else asked.
  if (!ONLY || ONLY.includes("B17")) {
    const bandOf = (svg) => /<feFlood [^>]*flood-opacity="([\d.]+)"[^>]*result="m1"/.exec(svg)?.[1];
    const pictures = (svg) => (svg.match(/<img [^>]*src="data:[^"]*#at/g) ?? []).length;
    const tape = await file(["B17"], { footage: uploadOf(1920, 1080), W: 1280, H: 720, frames: [0, 6, 30, 60, 90] });
    const bands = [0, 6, 30, 60, 90].map((i) => bandOf(tape.docs.get(i)));
    check(bands.join() === "1,1,0,0,1", `B17: a torn band at 0, 0.2 and 3 s, none at 1 and 2 s (${bands.join()})`);
    check(pictures(tape.docs.get(30)) >= 1 && pictures(tape.docs.get(6)) > pictures(tape.docs.get(30)), `B17: out of vertical hold at 0.2 s (${pictures(tape.docs.get(6))} pictures of the video), steady at 1 s (${pictures(tape.docs.get(30))})`);
    tape.o.dispose();
    const vhs = await file(["B05"], { footage: uploadOf(1920, 1080), W: 1280, H: 720, frames: [0, 30] });
    check([0, 30].map((i) => bandOf(vhs.docs.get(i))).join() === "1,1", "B05 at its defaults: its band all the time");
    vhs.o.dispose();
    const later = await file(["B17"], { footage: uploadOf(1080, 1920), W: 720, H: 1280, from: 2, frames: [0, 1, 2] });
    check(later.docs.get(0).includes("#at2.000") && later.asked.length === 0, `B17 from 2 s: frame 0 is the video at 2 s, nothing else asked (${later.asked.length})`);
    later.o.dispose();
    console.log(`  B17 worn tape: bands ${bands.join()}, from 2 s on a 9:16 video`);
  }

  // dispose while a frame is being drawn: the frame is given up, nothing is thrown elsewhere
  {
    doing = "offline: dispose during a frame";
    const o = await offline({ layers: L("C08"), footage: uploadOf(1920, 1080), width: 1280, height: 720, frames: 30, under: false, footageAt: async (s) => still(at(s), 960, 540) });
    const pending = o.frame(0, still(at(0), 960, 540), null).then(() => "drawn", (e) => e.name);
    o.dispose();
    o.dispose();
    const how = await pending;
    check(how === "AbortError" || how === "drawn", `a frame pending at dispose ends (${how})`);
    check(!w.document.querySelector("[data-reel-offline]"), "nothing left in the page after dispose");
    const after = await o.frame(1, still(at(1 / 30), 960, 540), null).then(() => "drawn", (e) => e.name);
    check(after === "AbortError", `a frame after dispose is refused (${after})`);
    console.log(`  dispose during a frame: ${how}; a frame after it: ${after}`);
  }
}

if (part("view")) {
console.log(`\n${RANDOM} random stacks of 1 to 4, every order, a third over the engine's picture (first ones only first)`);
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const shuffle = (a) => a.map((x) => [rnd(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
let worst = null;
for (let n = 0; n < RANDOM; n++) {
  const withUnder = rnd() < 0.33;
  const size = 1 + Math.floor(rnd() * 4);
  const firstOne = !withUnder && rnd() < 0.3 ? [FIRST[Math.floor(rnd() * FIRST.length)]] : [];
  const ids = [...firstOne, ...shuffle(OVER)].slice(0, size);
  const r = await mount(ids, { withUnder, wait: 500 });
  if (VERBOSE) line(r, ids, withUnder ? "engine" : "footage");
  check(!r.last?.error, `no error or note (${r.last?.error})`);
  if (!worst || r.stats.elements > worst.r.stats.elements) worst = { r, ids, withUnder };
  r.unmount();
}
if (worst) line(worst.r, worst.ids, worst.withUnder ? "engine*" : "footage*");
}

await browser.close();
console.log(fails.length ? `\nFAIL ${fails.length}:\n${fails.map((f) => `  ${f}`).join("\n")}` : `\nall checks of part ${PART} hold`);
process.exit(fails.length ? 1 : 0);

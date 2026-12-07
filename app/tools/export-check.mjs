// Checks the export module (app/src/export) in node: the arithmetic, the export loop and, with
// stand-in codecs, Mediabunny's own reading and writing as the page runs them. Draws nothing, decodes
// no picture and opens no browser.
//
//   node app/tools/export-check.mjs        (npm run check:export)
//
// Part A, with stand-ins for everything: how many frames a stretch makes, which footage frame each file
// frame shows (23.976 to 60 fps, the vector film's clip rule against the page's own `frameOf`, read out
// of app/src/engine/effects.ts), `before`, a reel shot's edges, then the loop: engine then reel and the
// `under` flag, one `frame` call per frame in order, progress, abort in the middle, a side that fails,
// the cut to EXPORT_MAX_SECONDS, names and endings, and that nothing handed out is left unclosed.
//
// Part B, through Mediabunny itself (one copy, bundled with the module): files made here with made-up
// packets at each frame rate (and one of the reel's real clips, with its B-frames) are read by the
// module's own reader, with a stand-in decoder that only says which frame a packet was; whole exports
// are written with stand-in encoders into the module's own Blob file and read back: frame count and
// times, key frames every 2 s, the MP4's index before its data, the sound copied or encoded anew, the
// WebM way when H.264 cannot be made, an abort with the real writer, and probe's answers and refusals.
//
// What it cannot check (it needs a browser): real decoding and encoding, canvases and drawing,
// VideoFrame from a canvas, the speed, the memory. See the module's report.
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const t00 = Date.now();
// the module is loaded from a data: URL; an error's stack would print all of it
const short = (e) => String(e?.stack ?? e).replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g, "bundle");
process.on("uncaughtException", (e) => {
  console.log(`\nThe check itself stopped: ${short(e)}`);
  process.exit(1);
});

// ------------------------------------------------------------------------------------ the module
const entry = `
export * from "./export/plan";
export { runExport } from "./export/run";
export { Sequencer, Pair, queue } from "./export/sequence";
export { BlobFile } from "./export/blobfile";
export { mediaIO, probeFile } from "./export/media";
export { canExport } from "./export/index";
export { ExportError } from "./export/errors";
export { FPS_OUT, EXPORT_MAX_SECONDS, EXPORT_SIZES } from "./types";
export { FOOTAGE } from "./footage";
export * as MB from "mediabunny";
`;
const built = await esbuild.build({
  stdin: { contents: entry, resolveDir: path.join(DEMO, "src"), loader: "ts", sourcefile: "export-check-entry.ts" },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  target: "node20",
  loader: { ".json": "json" },
  logLevel: "silent",
});
const M = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);
const { MB } = M;

// The page's own rule for a clip's frame, read out of the engine's source, so that a change there shows here.
const effectsSrc = fs.readFileSync(path.join(DEMO, "src/engine/effects.ts"), "utf8");
const frameOfSrc = /const frameOf = \(f: FootageDef, t: number\) => (.+);\n/.exec(effectsSrc)?.[1];

// --------------------------------------------------------------------------------- the harness
const failures = [];
let checks = 0;
const ok = (name, cond, detail = "") => {
  checks++;
  if (!cond) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  console.log(`${cond ? "  ok  " : "  FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  return cond;
};
const section = (t) => console.log(`\n${t}`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const W = 64, H = 36;

// Every VideoSample and AudioSample is marked when closed; the stand-in codecs and the stand-in
// "canvas to frame" record what they make, so the check can ask whether all of it was closed.
const closed = new WeakSet();
for (const C of [MB.VideoSample, MB.AudioSample]) {
  const close = C.prototype.close;
  C.prototype.close = function () {
    closed.add(this);
    return close.call(this);
  };
}
const made = { decoded: new Set(), audio: new Set(), encodedFrom: new Set(), bitmaps: new Set() };
const allClosed = (set) => [...set].filter((s) => !closed.has(s)).length;

// ======================================================================================= PART A
section("A1. Frames of a stretch: round((to - from) * 30), cut to the footage and to EXPORT_MAX_SECONDS");
const up = (duration = 600) => ({ id: "upload", label: "", kind: "upload", clip: "", fps: 30, aspect: 16 / 9, upload: { file: null, url: "", width: 1920, height: 1080, duration, audio: true } });
const clip = M.FOOTAGE.find((f) => f.kind === "clip");
const shot = (id) => M.FOOTAGE.find((f) => f.id === id);
{
  const rows = [
    [up(), 0, 4, 120],
    [up(), 0, 1.001, 30],
    [up(), 0.5, 2.25, 53],
    [up(), 1 / 3, 2, 50],
    [up(), 0, 0.05, 2],
    [up(), 10, 130, 3600],
    [up(), 10, 300, 3600],
    [up(12.5), 3, 30, 285],
    [shot("front"), 0, 2.417, 73],
    [shot("front"), 0, 5, 73],
    [clip, 0, 4.0417, 121],
    [clip, 0, 200, 3600],
  ];
  for (const [f, from, to, frames] of rows) {
    const p = M.planJob({ footage: f, width: 1920, height: 1080, from, to });
    ok(`${f.kind} ${f.id} ${+from.toFixed(4)}..${to} s -> ${frames} frames`, p.frames === frames, `got ${p.frames}${p.clipped ? ", cut to 120 s" : ""}${p.ended ? ", cut at the footage's end" : ""}`);
  }
  ok("a stretch longer than EXPORT_MAX_SECONDS is marked cut", M.planJob({ footage: up(), width: 640, height: 360, from: 10, to: 300 }).clipped === true && M.EXPORT_MAX_SECONDS === 120);
  for (const [why, job] of [
    ["empty stretch", { footage: up(), width: 640, height: 360, from: 2, to: 2 }],
    ["under one frame", { footage: up(), width: 640, height: 360, from: 2, to: 2.01 }],
    ["start after the footage's end", { footage: up(5), width: 640, height: 360, from: 6, to: 8 }],
    ["odd size", { footage: up(), width: 641, height: 360, from: 0, to: 1 }],
    ["not a number", { footage: up(), width: 640, height: 360, from: NaN, to: 1 }],
  ]) {
    let e = null;
    try {
      M.planJob(job);
    } catch (x) {
      e = x;
    }
    ok(`refused: ${why}`, e instanceof M.ExportError, e?.message);
  }
}

section("A2. Which footage frame each file frame shows (Sequencer over stand-in frames), against exact fractions");
// exact: frame k = floor((p/q + i/30) * num/den), all in whole numbers
const exact = (p, q, i, num, den) => Math.floor(((30 * p + q * i) * num) / (30 * q * den));
const RATES = [[24000, 1001, "23.976"], [24, 1, "24"], [25, 1, "25"], [30, 1, "30"], [50, 1, "50"], [60, 1, "60"]];
const FROMS = [[0, 1], [1, 2], [1, 3], [1, 100], [17, 10]];
const standIn = (num, den, startK, lastK) => {
  const out = { made: 0, released: new Set(), twice: 0 };
  out.iter = (async function* () {
    for (let k = startK; k <= lastK; k++) {
      out.made++;
      yield { k, timestamp: (k * den) / num };
    }
  })();
  out.release = (f) => {
    if (out.released.has(f.k)) out.twice++;
    out.released.add(f.k);
  };
  return out;
};
{
  const table = [];
  for (const [num, den, name] of RATES) {
    let bad = 0, badBefore = 0, n = 0, leaks = 0;
    for (const [p, q] of FROMS) {
      const from = p / q;
      const frames = 60;
      const k0 = exact(p, q, 0, num, den);
      const s = standIn(num, den, Math.max(0, k0 - 1), exact(p, q, frames + 2, num, den) + 3);
      const seq = new M.Sequencer(s.iter, -Infinity, s.release);
      for (let i = 0; i < frames; i++) {
        const { shown, before } = await seq.at(from + i / 30);
        const k = exact(p, q, i, num, den);
        if (shown.k !== k) bad++;
        if ((before?.k ?? null) !== (k > 0 ? k - 1 : null)) badBefore++;
        n++;
      }
      await seq.close();
      leaks += s.made - s.released.size + s.twice;
    }
    table.push(`${name.padStart(6)} fps: ${n} file frames over ${FROMS.length} starts, ${bad} wrong frames, ${badBefore} wrong befores, ${leaks} frames not let go of exactly once`);
    ok(`${name} fps footage: shown and before as a player has them`, bad === 0 && badBefore === 0 && leaks === 0, `${bad}/${badBefore}/${leaks}`);
  }
  console.log(table.map((t) => `        ${t}`).join("\n"));
  // a file whose first frame comes late: the first frame is shown until then, with no before
  const s = standIn(30, 1, 2, 40);
  const seq = new M.Sequencer(s.iter, -Infinity, s.release);
  const a = await seq.at(0), b = await seq.at(1 / 30), c = await seq.at(2 / 30), d = await seq.at(3 / 30);
  ok("before the first frame: the first frame, no before", a.shown.k === 2 && a.before === null && b.shown.k === 2 && c.shown.k === 2 && d.shown.k === 3 && d.before.k === 2);
  await seq.close();
  const e = await rejects((async () => {
    const t = standIn(30, 1, 0, 10);
    const q = new M.Sequencer(t.iter, -Infinity, t.release);
    await q.at(0.2);
    await q.at(0.1);
  })());
  ok("a time that goes back is refused", e instanceof Error && /went back/.test(e.message));
}

section("A3. The vector film's clips: the page's own frameOf (read from effects.ts), on its first round and after it loops");
{
  ok("frameOf found in app/src/engine/effects.ts", !!frameOfSrc, frameOfSrc ?? "not found");
  const frameOf = new Function("f", "t", `return (${frameOfSrc});`);
  let bad = 0, badBefore = 0, n = 0;
  for (const from of [0, 0.5, 2, 7 / 30, 3.9]) {
    // a player of the page: the frame shown on each page frame, and the last different one
    let last = null, prevDistinct = null;
    const T0 = Math.round(from * 30);
    for (let T = 0; T < T0 + 400; T++) {
      const shown = frameOf(clip, T);
      if (last !== null && shown !== last) prevDistinct = last;
      last = shown;
      if (T < T0) continue;
      const m = M.clipFrames(clip, from, T - T0);
      if (m.shown !== shown) bad++;
      if (m.before !== prevDistinct) badBefore++;
      n++;
    }
  }
  ok(`clip ${clip.id} (${clip.count} frames, ${clip.fps} fps): file frame -> JPEG as frameOf, ${n} frames from 5 starts`, bad === 0, `${bad} differ`);
  ok("clip before: the JPEG shown just before (null on the first round only)", badBefore === 0, `${badBefore} differ`);
  ok("footageAt on a clip: frame floor(seconds * fps) % count", M.clipFrameAt(clip, 0) === 0 && M.clipFrameAt(clip, 1) === 24 && M.clipFrameAt(clip, 97 / 24) === 0 && M.clipFrameAt(clip, 5) === 120 % 97);
}

section("A4. A reel shot's edges: no frame of the shot before, no before outside the shot");
{
  for (const id of ["front", "chase", "chain", "visor", "socket"]) {
    const f = shot(id);
    const { lo, offset } = M.clockOf(f);
    const firstOwn = Math.ceil(f.t0 * 24 - 0.004 * 24 - 1e-9);
    const s = standIn(24, 1, Math.max(0, firstOwn - 2), Math.ceil(f.t1 * 24) + 2);
    const seq = new M.Sequencer(s.iter, lo, s.release);
    const shownList = [];
    let beforeOk = true;
    for (let i = 0; i < 12; i++) {
      const { shown, before } = await seq.at(offset + i / 30);
      shownList.push(shown.k);
      if (before && before.k < firstOwn) beforeOk = false;
      if (i === 0 && before !== null) beforeOk = false;
    }
    await seq.close();
    ok(`${id} (t0 ${f.t0}, first frame of its own ${firstOwn} at ${(firstOwn / 24).toFixed(4)} s)`, shownList[0] === firstOwn && Math.min(...shownList) === firstOwn && beforeOk, shownList.slice(0, 6).join(" "));
  }
}

section("A5. The export loop with stand-ins: order, under, one call per frame, progress, notes");
const layer = (id, renderer) => ({ effect: { id, renderer, name: id, group: "", about: "", source: "", film: "", params: [], footage: "look", footageKinds: ["reel"] }, params: {} });
/** A stand-in for every part: it writes down what it is asked. */
const world = (opts = {}) => {
  const log = [];
  const w = {
    log,
    progress: [],
    disposed: { engine: 0, reel: 0 },
    args: {},
    readerClosed: 0,
    canceled: 0,
    added: [],
    wantBefore: [],
    footageOpen: 0,
    stillsOpen: 0,
  };
  const io = {
    async openFootage(f, plan) {
      w.footageOpen++;
      let held = [];
      return {
        audio: opts.audio ?? null,
        reader: {
          async frame(i, wantBefore) {
            for (const s of held) (s.open = false), w.stillsOpen--;
            const pic = { kind: "footage", i, width: 1280, height: 720, open: true };
            const bef = wantBefore && i > 0 ? { kind: "footage-before", i, width: 1280, height: 720, open: true } : null;
            held = [pic, bef].filter(Boolean);
            w.stillsOpen += held.length;
            w.wantBefore.push(wantBefore);
            log.push(`footage ${i}`);
            return { picture: pic, before: bef };
          },
          async at(s) {
            return { kind: "at", s };
          },
          async close() {
            for (const s of held) (s.open = false), w.stillsOpen--;
            held = [];
            w.readerClosed++;
          },
        },
      };
    },
    async openWriter(plan, audio) {
      w.writerAudio = audio;
      if (opts.writerFails) throw new M.ExportError("This browser cannot encode a video of 64 x 36 (stand-in).");
      return {
        mime: opts.webm ? "video/webm" : "video/mp4",
        ext: opts.webm ? "webm" : "mp4",
        sound: !!audio,
        note: opts.note,
        async add(canvas, i) {
          w.added.push([i, canvas.from, canvas.width, canvas.height]);
          log.push(`encode ${i}`);
        },
        async finish() {
          return new Blob([new Uint8Array(10)], { type: opts.webm ? "video/webm" : "video/mp4" });
        },
        async cancel() {
          w.canceled++;
        },
      };
    },
    board(width, height) {
      const canvas = { from: "board", width, height };
      return { canvas, cover: (still) => (canvas.last = still, log.push(`board ${still.kind ?? still.from}`)) };
    },
  };
  const sideOf = (name) => ({
    EFFECTS: [],
    View: () => null,
    offline: async (args) => {
      w.args[name] = args;
      log.push(`offline ${name}`);
      if (opts.failOffline === name) throw new Error(`The ${name} side cannot start (stand-in).`);
      return {
        frame: (i, picture, before) => {
          log.push(`${name} ${i} ${picture.kind ?? picture.from}${before ? " +before" : ""}`);
          if (picture.open === false) log.push(`STALE picture ${i}`);
          if (opts.hang && opts.hang[0] === name && opts.hang[1] === i) return new Promise(() => {});
          if (opts.fail && opts.fail[0] === name && opts.fail[1] === i) return Promise.reject(opts.failWith ?? new Error(`The ${name} side could not draw frame ${i} (stand-in).`));
          if (opts.abortAt && opts.abortAt[0] === name && opts.abortAt[1] === i) opts.controller.abort();
          const size = opts.wrongSize === name ? [1280, 720] : [W, H];
          return Promise.resolve({ from: name, i, width: size[0], height: size[1] });
        },
        dispose: () => {
          w.disposed[name]++;
          log.push(`dispose ${name}`);
        },
      };
    },
  });
  w.sides = { engine: sideOf("engine"), reel: sideOf("reel") };
  w.io = io;
  return w;
};
const jobOf = (w, over = {}) => {
  const controller = over.controller ?? new AbortController();
  return {
    footage: up(),
    engine: [layer("A13", "engine"), layer("E01", "engine")],
    reel: [layer("C02", "reel")],
    width: W,
    height: H,
    from: 0,
    to: 2,
    sound: true,
    onProgress: (p) => w.progress.push(p),
    signal: controller.signal,
    ...over,
  };
};
const progressOk = (w, frames) => {
  const order = ["preparing", "rendering", "finishing"];
  let back = 0;
  for (let k = 1; k < w.progress.length; k++) {
    const a = w.progress[k - 1], b = w.progress[k];
    if (order.indexOf(b.stage) < order.indexOf(a.stage) || b.frame < a.frame || b.frames !== frames) back++;
  }
  const last = w.progress[w.progress.length - 1];
  return { back, last: last && `${last.stage} ${last.frame}/${last.frames}`, endsRight: last?.stage === "finishing" && last.frame === frames && last.frames === frames };
};
{
  // engine + reel
  const w = world();
  const r = await M.runExport(jobOf(w), w.sides, w.io);
  const frames = 60;
  const calls = w.log.filter((l) => /^(engine|reel|encode|footage) \d+/.test(l));
  let orderBad = 0;
  for (let i = 0; i < frames; i++) {
    const want = [`footage ${i}`, `engine ${i} footage +before`.replace(i === 0 ? " +before" : "@", ""), `reel ${i} engine`, `encode ${i}`];
    if (!eq(calls.slice(i * 4, i * 4 + 4), want)) orderBad++;
  }
  ok("each frame: footage, engine (picture, before), reel over the engine's canvas, encoder; i = 0, 1, 2 ... once each", orderBad === 0 && calls.length === frames * 4, `${orderBad} frames out of order, ${calls.length} calls`);
  ok("offline args: engine under=false, reel under=true; frames, width, height, layers, footageAt", w.args.engine.under === false && w.args.reel.under === true && w.args.engine.frames === frames && w.args.reel.width === W && w.args.reel.height === H && w.args.engine.layers.length === 2 && w.args.reel.layers[0].effect.id === "C02" && typeof w.args.engine.footageAt === "function");
  ok("engine's offline is made before the reel's, both before the first frame", w.log.indexOf("offline engine") < w.log.indexOf("offline reel") && w.log.indexOf("offline reel") < w.log.indexOf("footage 0"));
  ok("the encoder gets the reel's canvas of each frame", w.added.every(([i, from], k) => i === k && from === "reel") && w.added.length === frames);
  const pr = progressOk(w, frames);
  ok("progress never goes back and ends at frames/frames", pr.back === 0 && pr.endsRight, `${w.progress.length} reports, last ${pr.last}`);
  ok("both sides disposed once, the reader closed, the writer not cancelled", w.disposed.engine === 1 && w.disposed.reel === 1 && w.readerClosed === 1 && w.canceled === 0);
  ok("no footage still was stale when a side had it, none left open", !w.log.some((l) => l.startsWith("STALE")) && w.stillsOpen === 0);
  ok("name and mime: vhs-A13+E01+C02.mp4, video/mp4", r.name === "vhs-A13+E01+C02.mp4" && r.mime === "video/mp4" && r.frames === frames && r.width === W && r.height === H, `${r.name} ${r.mime}`);
  ok("footageAt reaches the reader", eq(await w.args.reel.footageAt(1.5), { kind: "at", s: 1.5 }));
}
{
  const w = world();
  await M.runExport(jobOf(w, { reel: [] }), w.sides, w.io);
  ok("engine only: the encoder gets the engine's canvas; before asked for", w.added.every(([, from]) => from === "engine") && !w.log.some((l) => l.startsWith("reel")) && w.wantBefore.every(Boolean) && w.log.includes("engine 1 footage +before"));
}
{
  const w = world();
  const r = await M.runExport(jobOf(w, { engine: [] }), w.sides, w.io);
  ok("reel only: under=false, the footage's picture, before not asked for (null)", w.args.reel.under === false && w.log.includes("reel 5 footage") && !w.log.some((l) => /^reel .*\+before/.test(l)) && w.wantBefore.every((x) => !x) && r.name === "vhs-C02.mp4");
}
{
  const w = world({ webm: true, note: "This browser cannot make an MP4 video of 64 x 36, so the file is WebM (VP9) (stand-in)." });
  const r = await M.runExport(jobOf(w, { engine: [], reel: [] }), w.sides, w.io);
  ok("nothing applied: the footage drawn over the module's own canvas, no side made", w.added.every(([, from]) => from === "board") && !w.args.engine && !w.args.reel && w.log.filter((l) => l === "board footage").length === 60);
  ok("nothing applied: vhs-footage.webm, video/webm, the writer's note", r.name === "vhs-footage.webm" && r.mime === "video/webm" && /WebM/.test(r.note ?? ""), `${r.name} ${r.mime}`);
}
{
  const w = world();
  const r = await M.runExport(jobOf(w, { footage: clip, from: 0, to: 500, reel: [] }), w.sides, w.io);
  const is = w.log.filter((l) => l.startsWith("engine ")).map((l) => +l.split(" ")[1]);
  ok("a stretch of 500 s is cut to EXPORT_MAX_SECONDS: 3600 frames, i = 0 ... 3599, a note", r.frames === 3600 && is.length === 3600 && is.every((x, k) => x === k) && /at most 120 seconds/.test(r.note ?? ""), r.note);
}
{
  const w = world({ wrongSize: "reel" });
  const warn = console.warn;
  let warned = 0;
  console.warn = () => warned++;
  await M.runExport(jobOf(w), w.sides, w.io);
  console.warn = warn;
  ok("a side's canvas of the wrong size is drawn fitted into the file's size (warned once)", w.added.every(([, from, ww, hh]) => from === "board" && ww === W && hh === H) && warned === 1);
}
{
  const w = world({ audio: { stand: "in" } });
  await M.runExport(jobOf(w, { sound: true }), w.sides, w.io);
  const w2 = world({ audio: { stand: "in" } });
  await M.runExport(jobOf(w2, { sound: false }), w2.sides, w2.io);
  ok("sound: the footage's sound reaches the writer when asked for, not otherwise", eq(w.writerAudio, { stand: "in" }) && w2.writerAudio === null);
}

section("A6. Abort, failures, refusals (stand-ins)");
{
  // abort while the engine is drawing frame 25 and never answers: the export must not wait for it
  const controller = new AbortController();
  const w = world({ hang: ["engine", 25] });
  const job = jobOf(w, { controller });
  const t = Date.now();
  const p = M.runExport(job, w.sides, w.io);
  setTimeout(() => controller.abort(), 30);
  const e = await rejects(p);
  const after = w.log.slice(w.log.indexOf("engine 25 footage +before") + 1);
  ok("abort while a side hangs: rejects at once with an AbortError", e?.name === "AbortError" && Date.now() - t < 1000, `${e?.name} after ${Date.now() - t} ms`);
  ok("abort: both sides disposed, the encoder cancelled, the reader closed, no frame asked for after it", w.disposed.engine === 1 && w.disposed.reel === 1 && w.canceled === 1 && w.readerClosed === 1 && !after.some((l) => /^(engine|reel|encode) /.test(l)), after.join(", "));
  ok("abort: no footage still left open", w.stillsOpen === 0);
}
{
  const controller = new AbortController();
  const w = world({ abortAt: ["reel", 40], controller });
  const e = await rejects(M.runExport(jobOf(w, { controller }), w.sides, w.io));
  ok("abort between frames (from inside the reel side at frame 40): AbortError, disposed, cancelled, frame 40 never encoded", e?.name === "AbortError" && w.disposed.engine === 1 && w.disposed.reel === 1 && w.canceled === 1 && w.added.length === 40);
}
{
  const controller = new AbortController();
  controller.abort();
  const w = world();
  const e = await rejects(M.runExport(jobOf(w, { controller }), w.sides, w.io));
  ok("aborted before it starts: AbortError, nothing opened", e?.name === "AbortError" && w.footageOpen === 0);
}
{
  const w = world({ fail: ["reel", 10] });
  const e = await rejects(M.runExport(jobOf(w), w.sides, w.io));
  ok("the reel side fails at frame 10: its own message comes through unchanged", e?.message === "The reel side could not draw frame 10 (stand-in).", e?.message);
  ok("... both sides disposed, the encoder cancelled, the reader closed", w.disposed.engine === 1 && w.disposed.reel === 1 && w.canceled === 1 && w.readerClosed === 1);
}
{
  const w = world({ fail: ["engine", 0], failWith: "a plain string from the engine" });
  const e = await rejects(M.runExport(jobOf(w), w.sides, w.io));
  ok("a side that rejects with a string: the same words, as an Error", e instanceof Error && e.message === "a plain string from the engine");
}
{
  const w = world({ failOffline: "reel" });
  const e = await rejects(M.runExport(jobOf(w), w.sides, w.io));
  ok("the reel side cannot start: its message, the engine (already made) disposed, no frame drawn", e?.message === "The reel side cannot start (stand-in)." && w.disposed.engine === 1 && w.disposed.reel === 0 && !w.log.some((l) => l.startsWith("footage ")) && w.canceled === 1);
}
{
  const w = world({ writerFails: true });
  const e = await rejects(M.runExport(jobOf(w), w.sides, w.io));
  ok("the browser cannot encode: the writer's sentence, the reader closed, no side made", /cannot encode/.test(e?.message ?? "") && w.readerClosed === 1 && !w.args.engine);
}
{
  const w = world();
  const e = await rejects(M.runExport(jobOf(w), { engine: { EFFECTS: [], View: () => null }, reel: w.sides.reel }, w.io));
  ok("a side without offline: refused with a sentence before anything opens", e instanceof M.ExportError && w.footageOpen === 0, e?.message);
}
{
  const w = world();
  w.io.openWriter = async () => {
    throw new TypeError("x is undefined");
  };
  const e = await rejects(M.runExport(jobOf(w), w.sides, w.io));
  ok("an unforeseen error: a sentence with the browser's words after it", /^Something went wrong while making the file.*\(x is undefined\)$/.test(e?.message ?? ""), e?.message);
}

section("A7. Names, endings, bitrates, the sound's way");
{
  const job = (e, r) => ({ engine: e.map((id) => layer(id, "engine")), reel: r.map((id) => layer(id, "reel")) });
  ok("names", M.fileName(job(["A13", "E01"], ["C02"]), "mp4") === "vhs-A13+E01+C02.mp4" && M.fileName(job([], []), "webm") === "vhs-footage.webm" && M.fileName(job(["B 12/x"], []), ".mp4") === "vhs-B12x.mp4");
  ok("mime types", M.MIME.mp4 === "video/mp4" && M.MIME.webm === "video/webm");
  const shapes = [["16:9", 16 / 9], ["9:16", 9 / 16], ["4:3", 4 / 3], ["1:1", 1], ["4:5", 4 / 5], ["clip 752:560", 752 / 560]];
  const even = (x) => Math.max(2, Math.round(x / 2) * 2);
  const rows = [];
  for (const long of M.EXPORT_SIZES) {
    rows.push(
      `        ${String(long).padStart(4)}: ` +
        shapes
          .map(([name, a]) => {
            const [w, h] = a >= 1 ? [long, even(long / a)] : [even(long * a), long];
            return `${name} ${w}x${h} ${(M.videoBitrate(w, h) / 1e6).toFixed(1)}`;
          })
          .join(" | "),
    );
  }
  console.log("        video bitrate, Mbit/s, by long side and shape:\n" + rows.join("\n"));
  ok("bitrate: 16 Mbit/s at 1920x1080 and 1080x1920, never under 4 or over 28", M.videoBitrate(1920, 1080) === 16e6 && M.videoBitrate(1080, 1920) === 16e6 && M.videoBitrate(640, 360) === 4e6 && M.videoBitrate(1920, 1920) === 28e6);
  const A = (codec, container, canDecode, aac, opus) => M.chooseAudio({ codec, canDecode, container, takes: container === "mp4" ? new MB.Mp4OutputFormat().getSupportedAudioCodecs() : new MB.WebMOutputFormat().getSupportedAudioCodecs(), canEncode: { aac, opus } });
  const cases = [
    ["aac", "mp4", true, true, true, "copy aac"],
    ["mp3", "mp4", false, false, false, "copy mp3"],
    ["opus", "mp4", true, true, true, "encode aac"],
    ["opus", "mp4", true, false, true, "copy opus +note"],
    ["pcm-s16", "mp4", true, true, true, "encode aac"],
    ["ac3", "mp4", false, true, true, "copy ac3 +note"],
    ["aac", "webm", true, false, true, "encode opus"],
    ["aac", "webm", false, false, true, "none +note"],
    ["opus", "webm", false, false, false, "copy opus"],
    [null, "mp4", false, true, true, "none +note"],
  ];
  for (const [codec, container, dec, aac, opus, want] of cases) {
    const r = A(codec, container, dec, aac, opus);
    const got = `${r.kind}${r.codec ? ` ${r.codec}` : ""}${r.note ? " +note" : ""}`;
    ok(`sound ${codec} into ${container} (decode ${dec}, AAC ${aac}, Opus ${opus}): ${want}`, got === want, got);
  }
}

section("A8. canExport without and with the browser's parts");
{
  const g = globalThis;
  const r0 = M.canExport();
  ok("node as it is: no, with a sentence", r0.ok === false && /WebCodecs video encoder/.test(r0.why), r0.why);
  const names = ["VideoEncoder", "VideoFrame", "VideoDecoder", "EncodedVideoChunk", "createImageBitmap", "OffscreenCanvas"];
  const had = names.filter((n) => n in g);
  for (const n of names) if (!(n in g)) g[n] = function () {};
  const r1 = M.canExport();
  g.window = { isSecureContext: false };
  const r2 = M.canExport();
  delete g.window;
  for (const n of names) if (!had.includes(n)) delete g[n];
  ok("with WebCodecs and a canvas: yes", r1.ok === true);
  ok("over plain http: no, it says why", r2.ok === false && /https/.test(r2.why), r2.why);
}

section("A9. The Blob file: writes at the end and back at the front");
{
  const f = new M.BlobFile();
  const bytes = (n, v) => new Uint8Array(n).fill(v);
  f.write(bytes(8, 1), 0);
  f.write(bytes(100, 2), 8);
  f.write(bytes(50, 3), 108);
  f.write(bytes(4, 9), 4); // inside the first two pieces
  f.write(bytes(10, 7), 160); // after a gap
  f.write(bytes(20, 5), 100); // across two pieces
  const out = new Uint8Array(await f.toBlob("x/y").arrayBuffer());
  const want = new Uint8Array(170);
  want.fill(1, 0, 8);
  want.fill(2, 8, 108);
  want.fill(3, 108, 158);
  want.fill(9, 4, 8);
  want.set(bytes(4, 9), 4);
  want.fill(7, 160, 170);
  want.fill(5, 100, 120);
  ok("bytes as written, the latest write winning, a gap as zeros", out.length === 170 && out.every((b, k) => b === want[k]), `${out.length} bytes, ${f.pieces} pieces`);
}

// ======================================================================================= PART B
// Stand-in codecs. The decoder knows which frame a packet is (from the packet's bytes in files made
// here, from its time in the reel's real clip), reorders as a real decoder does (B-frames), and makes
// a 2 x 2 frame holding that number. The encoders make packets with the right shape and type.
const AVC_CONFIG = (() => {
  const input = new MB.Input({ source: new MB.BufferSource(fs.readFileSync(path.join(DEMO, ".media/reel/clips/road.mp4"))), formats: [MB.MP4] });
  return input.getPrimaryVideoTrack().then((v) => v.getDecoderConfig());
})();
const avcConfig = await AVC_CONFIG;
const enc = { avc: true, vp9: false, aac: false, opus: false };
/** What the stand-in encoders can make from now on. Mediabunny remembers its answers to canEncodeVideo and
 * canEncodeAudio (right in a page, where they do not change); registering a coder makes it forget them. */
const setEnc = (flags) => {
  Object.assign(enc, flags);
  MB.registerEncoder(class extends MB.CustomVideoEncoder { static supports() { return false; } });
  MB.registerEncoder(class extends MB.CustomAudioEncoder { static supports() { return false; } });
};
let realFps = 24;
const nal = (key, k) => new Uint8Array([0, 0, 0, 5, key ? 0x65 : 0x41, 0xee, (k >> 16) & 255, (k >> 8) & 255, k & 255]);
/** A packet of `size` bytes (one NAL unit), frame number k after the 0xee mark, the rest k's low byte. */
const bigNal = (key, k, size) => {
  const b = new Uint8Array(size).fill(k & 255);
  new DataView(b.buffer).setUint32(0, size - 4);
  b.set([key ? 0x65 : 0x41, 0xee, (k >> 16) & 255, (k >> 8) & 255, k & 255], 4);
  return b;
};
const numberOf = (p) => (p.data.length === 9 && p.data[5] === 0xee ? (p.data[6] << 16) | (p.data[7] << 8) | p.data[8] : Math.round(p.timestamp * realFps));
const vp9 = (key) => new Uint8Array(key ? [0x82, 0x49, 0x83, 0x42, 0, 0, 0, 0] : [0x86, 0, 0, 0]);
const OPUS_HEAD = new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]);

class StandInAvcDecoder extends MB.CustomVideoDecoder {
  static supports(codec) {
    return codec === "avc";
  }
  init() {
    this.held = [];
  }
  decode(p) {
    this.held.push({ ts: p.timestamp, dur: p.duration, k: numberOf(p) });
    this.held.sort((a, b) => a.ts - b.ts);
    while (this.held.length > 8) this.emit(this.held.shift());
  }
  flush() {
    while (this.held.length) this.emit(this.held.shift());
  }
  emit(h) {
    const data = new Uint8Array(16);
    data[0] = (h.k >> 16) & 255;
    data[1] = (h.k >> 8) & 255;
    data[2] = h.k & 255;
    const s = new MB.VideoSample(data, { format: "RGBX", codedWidth: 2, codedHeight: 2, timestamp: h.ts, duration: h.dur });
    made.decoded.add(s);
    this.onSample(s);
  }
  close() {
    this.held = [];
  }
}
class StandInAacDecoder extends MB.CustomAudioDecoder {
  static supports(codec) {
    return codec === "aac";
  }
  init() {}
  decode(p) {
    const s = new MB.AudioSample({ data: new Float32Array(1024 * 2), format: "f32-planar", numberOfChannels: 2, sampleRate: 48000, timestamp: p.timestamp });
    made.audio.add(s);
    this.onSample(s);
  }
  flush() {}
  close() {}
}
const videoEncoder = (codec) =>
  class extends MB.CustomVideoEncoder {
    static supports(c) {
      return c === codec && enc[codec];
    }
    init() {
      this.n = 0;
    }
    encode(sample, options) {
      const key = !!options?.keyFrame;
      const k = Math.round(sample.timestamp * 30);
      const data = codec === "avc" ? (enc.packetSize ? bigNal(key, k, enc.packetSize) : nal(key, k)) : vp9(key);
      const meta = this.n++ === 0 ? { decoderConfig: codec === "avc" ? { codec: this.config.codec, codedWidth: sample.codedWidth, codedHeight: sample.codedHeight, description: avcConfig.description } : { codec: this.config.codec, codedWidth: sample.codedWidth, codedHeight: sample.codedHeight } } : undefined;
      this.onPacket(new MB.EncodedPacket(data, key ? "key" : "delta", sample.timestamp, sample.duration), meta);
    }
    flush() {}
    close() {}
  };
const audioEncoder = (codec) =>
  class extends MB.CustomAudioEncoder {
    static supports(c) {
      return c === codec && enc[codec];
    }
    init() {
      this.n = 0;
    }
    encode(sample) {
      const meta = this.n++ === 0 ? { decoderConfig: codec === "opus" ? { codec: "opus", numberOfChannels: 2, sampleRate: 48000, description: OPUS_HEAD } : { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48000, description: new Uint8Array([0x11, 0x90]) } } : undefined;
      this.onPacket(new MB.EncodedPacket(new Uint8Array([0xf8, 1, 2, 3]), "key", sample.timestamp, sample.duration), meta);
    }
    flush() {}
    close() {}
  };
MB.registerDecoder(StandInAvcDecoder);
MB.registerDecoder(StandInAacDecoder);
MB.registerEncoder(videoEncoder("avc"));
MB.registerEncoder(videoEncoder("vp9"));
MB.registerEncoder(audioEncoder("opus"));
MB.registerEncoder(audioEncoder("aac"));

/** A file made here: frame k at k * den / num s, a key frame every `gop`, optionally AAC sound (1024 samples a packet at 48 kHz). */
const makeFile = async ({ num, den = 1, seconds, rotation = 0, audio = false, gop = 12, container = "mp4", codec = "avc" }) => {
  const target = new MB.BufferTarget();
  const output = new MB.Output({ format: container === "mp4" ? new MB.Mp4OutputFormat() : new MB.WebMOutputFormat(), target });
  const vs = new MB.EncodedVideoPacketSource(codec);
  output.addVideoTrack(vs, { rotation, frameRate: num / den });
  const as = audio ? new MB.EncodedAudioPacketSource("aac") : null;
  if (as) output.addAudioTrack(as);
  await output.start();
  const n = Math.round((seconds * num) / den);
  for (let k = 0; k < n; k++) {
    const key = k % gop === 0;
    const cfg = codec === "avc" ? { codec: avcConfig.codec, codedWidth: 1280, codedHeight: 720, description: avcConfig.description } : { codec: "vp09.00.31.08", codedWidth: 1280, codedHeight: 720 };
    await vs.add(new MB.EncodedPacket(codec === "avc" ? nal(key, k) : vp9(key), key ? "key" : "delta", (k * den) / num, den / num), k === 0 ? { decoderConfig: cfg } : undefined);
  }
  if (as) {
    const per = 1024 / 48000;
    for (let j = 0; j * per < seconds; j++) {
      await as.add(new MB.EncodedPacket(new Uint8Array([0x21, 0x10, j & 255, 7]), "key", j * per, per), j === 0 ? { decoderConfig: { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48000, description: new Uint8Array([0x11, 0x90]) } } : undefined);
    }
  }
  await output.finalize();
  return new Uint8Array(target.buffer);
};

/** The module's own reading and writing, with canvases that only remember which frame was drawn on them. */
const canvases = new Set();
const ioFor = (bytes, extra = {}) =>
  M.mediaIO({
    sourceOf: () => new MB.BufferSource(bytes),
    canvas: (width, height) => {
      const c = { width, height, shows: null };
      canvases.add(c);
      return c;
    },
    drawSample: async (s, c) => {
      const b = new Uint8Array(s.allocationSize());
      await s.copyTo(b);
      c.shows = (b[0] << 16) | (b[1] << 8) | b[2];
    },
    drawCover: (still, c) => {
      c.shows = still.shows ?? still.k;
    },
    clipFrame: async (f, k) => {
      const b = { k, width: 752, height: 560, close() {
        closed.add(b);
      } };
      made.bitmaps.add(b);
      return b;
    },
    sampleOf: (canvas, timestamp, duration) => {
      const s = new MB.VideoSample(new Uint8Array(canvas.width * canvas.height * 4), { format: "RGBX", codedWidth: canvas.width, codedHeight: canvas.height, timestamp, duration });
      made.encodedFrom.add(s);
      return s;
    },
    ...extra,
  });
const upFoot = (duration, fps, audio = false) => ({ id: "upload", label: "", kind: "upload", clip: "", fps, aspect: 16 / 9, upload: { file: null, url: "", width: 1280, height: 720, duration, audio } });

section("B1. The module's reader on files made here (Mediabunny's demuxing and decoder plumbing, a stand-in decoder)");
{
  const files = {};
  for (const [num, den, name] of RATES) files[name] = await makeFile({ num, den, seconds: 3.2 });
  const lines = [];
  for (const [num, den, name] of RATES) {
    let bad = 0, badBefore = 0, n = 0;
    for (const [p, q] of [[0, 1], [1, 2], [1, 3], [17, 10]]) {
      const from = p / q, to = from + 1.4;
      const f = upFoot(3.2, num / den);
      const plan = M.planJob({ footage: f, width: W, height: H, from, to });
      const { reader } = await ioFor(files[name]).openFootage(f, plan, new AbortController().signal);
      for (let i = 0; i < plan.frames; i++) {
        const { picture, before } = await reader.frame(i, true);
        const k = exact(p, q, i, num, den);
        if (picture.shows !== k) bad++;
        if ((before?.shows ?? null) !== (k > 0 ? k - 1 : null)) badBefore++;
        n++;
      }
      await reader.close();
    }
    lines.push(`${name.padStart(6)} fps: ${n} file frames from 4 starts, ${bad} wrong frames, ${badBefore} wrong befores`);
    ok(`${name} fps file read through Mediabunny: every file frame shows the right footage frame and before`, bad === 0 && badBefore === 0, `${bad}/${badBefore}`);
  }
  console.log(lines.map((l) => `        ${l}`).join("\n"));
  ok("every decoded frame was closed", allClosed(made.decoded) === 0, `${made.decoded.size} decoded, ${allClosed(made.decoded)} open`);
}

section("B2. The reel's real clip road.mp4 (x264, B-frames, its own index), shot 'front' and 'chase'");
{
  const bytes = fs.readFileSync(path.join(DEMO, ".media/reel/clips/road.mp4"));
  for (const [id, from] of [["front", 0], ["front", 1], ["chase", 0.5]]) {
    const f = shot(id);
    const [tp, tq] = [Math.round(f.t0 * 1000), 1000];
    const firstOwn = Math.ceil(f.t0 * 24 - 0.004 * 24 - 1e-9);
    const plan = M.planJob({ footage: f, width: W, height: H, from, to: from + 1.2 });
    const { reader } = await ioFor(bytes).openFootage(f, plan, new AbortController().signal);
    let bad = 0, badBefore = 0;
    const seen = [];
    for (let i = 0; i < plan.frames; i++) {
      const { picture, before } = await reader.frame(i, true);
      // t0 + from + i/30 in whole numbers: (30 * (tp + from * 1000) + 1000 i) / 30000
      const k = Math.max(firstOwn, Math.floor(((30 * (tp + Math.round(from * 1000)) + tq * i) * 24) / (30 * tq)));
      if (picture.shows !== k) bad++;
      if ((before?.shows ?? null) !== (k - 1 >= firstOwn ? k - 1 : null)) badBefore++;
      if (i < 6) seen.push(`${picture.shows}/${before?.shows ?? "-"}`);
    }
    const at = await reader.at(0);
    const atShows = at.shows;
    await reader.close();
    ok(`${id} from ${from} s (t0 ${f.t0}): frames and befores, never the shot before's`, bad === 0 && badBefore === 0, `${seen.join(" ")} ... ${bad}/${badBefore} wrong`);
    ok(`${id}: footageAt(0) is the shot's first frame of its own (${firstOwn})`, atShows === firstOwn, `got ${atShows}`);
  }
  ok("every decoded frame was closed", allClosed(made.decoded) === 0);
}

section("B3. Whole exports through Mediabunny's muxer into the module's Blob file, read back");
/** The top-level boxes of an MP4, in order. */
const boxes = async (blob) => {
  const b = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(b.buffer);
  const out = [];
  for (let at = 0; at + 8 <= b.length; ) {
    let size = dv.getUint32(at);
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (size === 1) size = Number(dv.getBigUint64(at + 8));
    if (size === 0) size = b.length - at;
    out.push(type);
    if (size < 8) break;
    at += size;
  }
  return out;
};
const readBack = async (blob) => {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  const fmt = await input.getFormat();
  const v = await input.getPrimaryVideoTrack();
  const a = await input.getPrimaryAudioTrack();
  const vp = [];
  for await (const p of new MB.EncodedPacketSink(v).packets(undefined, undefined, { metadataOnly: true })) vp.push(p);
  vp.sort((x, y) => x.timestamp - y.timestamp);
  const ap = [];
  if (a) for await (const p of new MB.EncodedPacketSink(a).packets(undefined, undefined, { metadataOnly: true })) ap.push(p);
  const out = { format: fmt.name, mime: fmt.mimeType, vcodec: await v.getCodec(), acodec: a ? await a.getCodec() : null, vp, ap, w: await v.getDisplayWidth(), h: await v.getDisplayHeight() };
  input.dispose();
  return out;
};
const fakeSides = (log = []) => {
  const side = (name) => ({
    EFFECTS: [],
    View: () => null,
    offline: async (args) => ({
      frame: async (i, picture, before) => {
        log.push(`${name} ${i}`);
        return { width: args.width, height: args.height, from: name, i };
      },
      dispose: () => log.push(`dispose ${name}`),
    }),
  });
  return { engine: side("engine"), reel: side("reel") };
};
{
  const src = await makeFile({ num: 24, seconds: 4, audio: true });
  const f = upFoot(4, 24, true);
  const progress = [];
  const job = { footage: f, engine: [layer("A13", "engine")], reel: [layer("C02", "reel")], width: W, height: H, from: 0.5, to: 2.5, sound: true, onProgress: (p) => progress.push(p), signal: new AbortController().signal };
  setEnc({ avc: true, vp9: false });
  const r = await M.runExport(job, fakeSides(), ioFor(src));
  const back = await readBack(r.blob);
  const top = await boxes(r.blob);
  const tsBad = back.vp.filter((p, i) => Math.abs(p.timestamp - i / 30) > 1e-6).length;
  const keys = back.vp.map((p, i) => (p.type === "key" ? i : -1)).filter((i) => i >= 0);
  ok("MP4 with H.264: 60 frames at i/30 s", back.format === "MP4" && back.vcodec === "avc" && back.vp.length === 60 && tsBad === 0, `${back.format} ${back.vcodec} ${back.vp.length} frames, ${tsBad} off time`);
  ok("2 s: one key frame, the first (the next would be frame 60)", eq(keys, [0]) && back.vp.length === 60, `key frames at ${keys.join(",")}`);
  ok("fast start: the index (moov) before the data (mdat)", top.indexOf("moov") >= 0 && top.indexOf("moov") < top.indexOf("mdat"), top.join(" "));
  const a0 = back.ap[0], aN = back.ap[back.ap.length - 1];
  ok("the sound copied as AAC, from just before 0 (the decoder's run-up) to the end of the stretch", back.acodec === "aac" && a0.timestamp <= 0 && a0.timestamp > -0.2 && aN.timestamp < 2.0 && aN.timestamp + aN.duration >= 2.0 - 0.03, `${back.ap.length} packets, ${a0.timestamp.toFixed(4)} .. ${(aN.timestamp + aN.duration).toFixed(4)} s`);
  ok("the result: vhs-A13+C02.mp4, video/mp4, sound, no note", r.name === "vhs-A13+C02.mp4" && r.mime === "video/mp4" && r.blob.type === "video/mp4" && r.sound === true && !r.note && r.frames === 60, `${r.name} ${r.mime} ${r.blob.size} bytes`);
  const pr = progressOk({ progress }, 60);
  ok("progress through the real writer: never back, ends at 60/60", pr.back === 0 && pr.endsRight, pr.last);
}
{
  const src = await makeFile({ num: 30, seconds: 5, audio: true });
  const f = upFoot(5, 30, true);
  const job = { footage: f, engine: [], reel: [], width: W, height: H, from: 0, to: 4.5, sound: false, onProgress: () => {}, signal: new AbortController().signal };
  const r = await M.runExport(job, fakeSides(), ioFor(src));
  const back = await readBack(r.blob);
  const keys = back.vp.map((p, i) => (p.type === "key" ? i : -1)).filter((i) => i >= 0);
  ok("4.5 s, nothing applied, sound not asked for: 135 frames, key frames at 0, 60, 120, no sound track", back.vp.length === 135 && eq(keys, [0, 60, 120]) && back.acodec === null && r.sound === false && r.name === "vhs-footage.mp4", `${back.vp.length} frames, keys ${keys.join(",")}`);
}
{
  // H.264 cannot be made: WebM with VP9, the AAC sound made Opus
  const src = await makeFile({ num: 25, seconds: 3, audio: true });
  const f = upFoot(3, 25, true);
  setEnc({ avc: false, vp9: true, opus: true });
  const job = { footage: f, engine: [layer("E01", "engine")], reel: [], width: W, height: H, from: 1, to: 2.5, sound: true, onProgress: () => {}, signal: new AbortController().signal };
  const r = await M.runExport(job, fakeSides(), ioFor(src));
  const back = await readBack(r.blob);
  ok("no H.264: WebM with VP9, 45 frames at i/30 s", back.format === "WebM" && back.vcodec === "vp9" && back.vp.length === 45 && back.vp.every((p, i) => Math.abs(p.timestamp - i / 30) < 1e-3), `${back.format} ${back.vcodec} ${back.vp.length}`);
  ok("... the AAC sound decoded and encoded anew as Opus, from 0", back.acodec === "opus" && back.ap.length > 0 && back.ap[0].timestamp >= -1e-6 && back.ap[0].timestamp < 0.03, `${back.ap.length} packets from ${back.ap[0]?.timestamp}`);
  ok("... vhs-E01.webm, video/webm, a note that says so", r.name === "vhs-E01.webm" && r.mime === "video/webm" && /WebM \(VP9\)/.test(r.note ?? "") && r.sound === true, r.note);
  setEnc({ opus: false });
  const r2 = await M.runExport({ ...job, signal: new AbortController().signal }, fakeSides(), ioFor(src));
  ok("... and when Opus cannot be made either: no sound, a note", r2.sound === false && /no sound/.test(r2.note ?? ""), r2.note);
  setEnc({ avc: true, vp9: false });
  ok("every decoded sound sample was closed", allClosed(made.audio) === 0, `${made.audio.size} decoded`);
}
{
  setEnc({ avc: false });
  const f = upFoot(3, 25, false);
  const e = await rejects(M.runExport({ footage: f, engine: [], reel: [], width: W, height: H, from: 0, to: 1, sound: false, onProgress: () => {}, signal: new AbortController().signal }, fakeSides(), ioFor(await makeFile({ num: 25, seconds: 3 }))));
  setEnc({ avc: true });
  ok("no codec at all: a sentence that names the size and what to try", /cannot encode a video of 64 x 36.*smaller size/.test(e?.message ?? ""), e?.message);
}

{
  // a file larger than the pieces it is written in (4 MiB): 150 frames of 64 KB, read back byte for byte
  const src = await makeFile({ num: 30, seconds: 5.2 });
  setEnc({ packetSize: 65536 });
  const r = await M.runExport({ footage: upFoot(5.2, 30), engine: [layer("A13", "engine")], reel: [], width: W, height: H, from: 0, to: 5, sound: false, onProgress: () => {}, signal: new AbortController().signal }, fakeSides(), ioFor(src));
  setEnc({ packetSize: 0 });
  const top = await boxes(r.blob);
  const input = new MB.Input({ source: new MB.BlobSource(r.blob), formats: [MB.MP4] });
  const v = await input.getPrimaryVideoTrack();
  let n = 0, bad = 0;
  for await (const p of new MB.EncodedPacketSink(v).packets()) {
    const d = p.data;
    const k = (d[6] << 16) | (d[7] << 8) | d[8];
    if (d.length !== 65536 || d[5] !== 0xee || k !== n || d[d.length - 1] !== (n & 255) || (p.type === "key") !== (n % 60 === 0)) bad++;
    n++;
  }
  input.dispose();
  ok("a file of 9.8 MB, written in 4 MiB pieces and its index filled in at the front: every packet's bytes read back in place", n === 150 && bad === 0 && top.indexOf("moov") < top.indexOf("mdat") && r.blob.size > 9.8e6, `${n} packets, ${bad} wrong, ${(r.blob.size / 1e6).toFixed(1)} MB, ${top.join(" ")}`);
}

section("B4. Abort with the real writer; the vector film's clip through the real writer");
{
  const src = await makeFile({ num: 24, seconds: 4, audio: true });
  const f = upFoot(4, 24, true);
  const controller = new AbortController();
  const log = [];
  const sides = fakeSides(log);
  const inner = sides.engine.offline;
  sides.engine.offline = async (args) => {
    const o = await inner(args);
    return { ...o, frame: async (i, p, b) => (i === 30 && controller.abort(), o.frame(i, p, b)) };
  };
  const base = ioFor(src);
  let cancels = 0;
  const io = { ...base, openWriter: async (...a) => {
    const w = await base.openWriter(...a);
    return { ...w, cancel: () => (cancels++, w.cancel()) };
  } };
  const e = await rejects(M.runExport({ footage: f, engine: [layer("A13", "engine")], reel: [layer("C02", "reel")], width: W, height: H, from: 0, to: 3, sound: true, onProgress: () => {}, signal: controller.signal }, sides, io));
  ok("abort at frame 30: AbortError, both sides disposed, the real writer cancelled", e?.name === "AbortError" && log.includes("dispose engine") && log.includes("dispose reel") && cancels === 1 && !log.includes("engine 31"), `${e?.name}, ${cancels} cancel`);
  ok("no frame left unclosed: decoded frames, frames made for the encoder", allClosed(made.decoded) === 0 && allClosed(made.encodedFrom) === 0, `${made.decoded.size} decoded, ${made.encodedFrom.size} made for the encoder`);
}
{
  const job = { footage: clip, engine: [layer("A13", "engine")], reel: [], width: W, height: H, from: 3.5, to: 5, sound: true, onProgress: () => {}, signal: new AbortController().signal };
  const seen = [];
  const sides = fakeSides();
  const inner = sides.engine.offline;
  sides.engine.offline = async (args) => {
    const o = await inner(args);
    return { ...o, frame: async (i, p, b) => (seen.push(`${p.k}/${b?.k ?? "-"}`), o.frame(i, p, b)) };
  };
  const r = await M.runExport(job, sides, ioFor(new Uint8Array(0)));
  const back = await readBack(r.blob);
  const frameOf = new Function("f", "t", `return (${frameOfSrc});`);
  const want = Array.from({ length: 45 }, (_, i) => frameOf(clip, 105 + i));
  ok("clip m-" + clip.clip + " from 3.5 s: 45 frames, the JPEGs as frameOf, looping 96 -> 0, no sound track", back.vp.length === 45 && eq(seen.map((s) => +s.split("/")[0]), want) && back.acodec === null && r.sound === false, seen.slice(10, 16).join(" "));
  ok("... every frame bitmap closed", made.bitmaps.size > 0 && allClosed(made.bitmaps) === 0, `${made.bitmaps.size} made, ${allClosed(made.bitmaps)} open`);
}

section("B5. probe: sizes after rotation, frame rates, sound, and its refusals");
{
  const file = (name) => ({ name });
  for (const [num, den, name] of RATES) {
    const bytes = await makeFile({ num, den, seconds: 12, audio: name === "25" });
    const p = await M.probeFile(file(`${name}.mp4`), { sourceOf: () => new MB.BufferSource(bytes) });
    ok(`${name} fps file: 1280 x 720, 12 s, ${name} fps${name === "25" ? ", sound" : ""}`, p.width === 1280 && p.height === 720 && Math.abs(p.duration - 12) < 0.05 && Math.abs(p.fps - num / den) < 0.01 && p.audio === (name === "25"), JSON.stringify(p));
  }
  const rot = await makeFile({ num: 30, seconds: 1, rotation: 90 });
  const pr = await M.probeFile(file("phone.mov"), { sourceOf: () => new MB.BufferSource(rot) });
  ok("a phone video turned 90 degrees: 720 x 1280", pr.width === 720 && pr.height === 1280, `${pr.width} x ${pr.height}`);
  const e1 = await rejects(M.probeFile(file("notes.txt"), { sourceOf: () => new MB.BufferSource(new TextEncoder().encode("hello, this is not a video at all, just words ".repeat(40))) }));
  ok("not a video: says so and what it takes", /"notes\.txt" is not a video this page can read: it takes MP4, MOV, WebM/.test(e1?.message ?? ""), e1?.message);
  const webm = await makeFile({ num: 30, seconds: 1, container: "webm", codec: "vp9" });
  const e2 = await rejects(M.probeFile(file("screen.webm"), { sourceOf: () => new MB.BufferSource(webm) }));
  ok("a codec this browser cannot decode (VP9 here, no decoder): names it and the size", /cannot decode the picture of this file \(VP9, 1280 x 720\)/.test(e2?.message ?? ""), e2?.message);
  const audioOnly = await (async () => {
    const target = new MB.BufferTarget();
    const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target });
    const as = new MB.EncodedAudioPacketSource("aac");
    output.addAudioTrack(as);
    await output.start();
    for (let j = 0; j < 50; j++) await as.add(new MB.EncodedPacket(new Uint8Array([0x21, 0x10, j, 7]), "key", (j * 1024) / 48000, 1024 / 48000), j === 0 ? { decoderConfig: { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48000, description: new Uint8Array([0x11, 0x90]) } } : undefined);
    await output.finalize();
    return new Uint8Array(target.buffer);
  })();
  const e3 = await rejects(M.probeFile(file("song.m4a"), { sourceOf: () => new MB.BufferSource(audioOnly) }));
  ok("sound only: no video track, says so", /has no picture in it \(no video track\)/.test(e3?.message ?? ""), e3?.message);
}

// ------------------------------------------------------------------------------------- the end
console.log(`\n${checks} checks, ${failures.length} failed, ${((Date.now() - t00) / 1000).toFixed(1)} s`);
if (failures.length) {
  console.log(failures.map((f) => `  FAIL ${f}`).join("\n"));
  process.exit(1);
}

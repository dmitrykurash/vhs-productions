// npm run check:engine
//
// Runs the WebGL calls of the editor's engine side in headless Chrome, with the numbers the
// page gives the engine, and reports any WebGL error or exception. Nothing is drawn or looked at:
// every picture is a flat grey canvas, small (one size for a reel shot, one for a vector-film clip,
// one for the frame before that the instruments keep, one per place photograph, handed to the
// engine with setPhoto), and the buffers are an eighth of the page's (160 x 90 for its 1280 x 720,
// a signal of 200 x 150 for 1600 x 1200; software WebGL on this server is slow, and the calls are
// the same). Only in round 3 below is anything read back: the numbers of a few pixels; `npm run
// check:engine:calls` leaves round 3 out (ENGINE_READ_BACK below), and then nothing is read back.
//
// It goes through the page's own lines: each effect's build() (app/src/engine/effects.ts, a stack
// of that one effect) or a stack's (stackOf), the frame of its shots that a frame of the page shows
// and the number the engine is handed as the frame (plan.ts planAt: Built.frame, the film's frame
// for a shot taken whole from the film), and the assembly of the engine's input in
// app/src/engine/frame.ts (inputsAt), given the stand-ins in place of the page's live sources. The
// numbers are the page's at Standard quality (scale 1280 / 1920).
//
// In four rounds, so that a slow machine still gets through every effect once:
//   1. each of the 49 effects with its defaults, on its own footage and on footage of the other kind
//      where it takes both, at: the first frame; the first of each other make-up of a frame it has
//      in its first 240 (two shots at once, the warp, a room: for a transition, both shots present);
//      two inside the events an effect repeats (frames 3 and 40: a thump settling, a set switching
//      on, a ring running out); and one held, frame 200;
//   2. stacks of several effects (STACKS below: faults together, faults under a transition, an
//      instrument with faults and another tube, a footage treatment in a place's photograph, the
//      film's scan processor and figure's chain under faults and lenses ...), on a reel shot and on
//      a clip (where every effect of the stack takes it), at the same frames as round 1;
//   3. the instruments that draw into float buffers (the scan processor, B12, on the hand's clip and
//      the profile's; the figure's chain, B14), as the page runs them, on a second engine of the
//      page's own size (a canvas of 1280 x 720 and the films' signal, 1600 x 1200, so that the
//      instruments' buffers of a fixed size meet the page's), given a flat white frame of
//      footage and then a flat black one of a clip's size (752 x 560), the middle of the picture read
//      back each time (numbers only). A
//      scan processor's raster is lit by a white frame and all but dark on a black one (only its
//      marked lines are seen in black). The figure's chain in a state that turns the picture over
//      (pink: she is a dark figure on a white wall) is lit by black and not by white; in one that
//      leaves it as it is (pinkneg), the other way round. The browser must offer float buffers. In
//      a context that cannot read back (the WebGL stand-in of app/tools/gl-stand-in.mjs, run in
//      node) this round is said not to have been run, and is not failed;
//   4. each parameter at its ends (a range at its minimum and maximum, a select at each option, a
//      switch the other way), on its own footage, at the first frame and the first of each other
//      make-up;
//   5. B12 and B14 played both ways (the clip whole, the original shot): in a browser on their own
//      clips and, the clip whole, on one that is neither's, at frames 0, 1, 3879 and 3880 (the far
//      ones reached at once, without the frames between, and timed apart); on the WebGL stand-in
//      (app/tools/gl-stand-in.mjs, in node, where a frame costs nothing) on four clips at the frames
//      where the two ways differ, up to the round of the frame numbers (3879, 3880). A frame of
//      either is the same work at any frame number and whatever frame was drawn before it (the engine
//      keeps nothing from one frame to the next: counted on the stand-in, 68 draws for B12 and 83 for
//      B14 at frames 0 to 3880 alike), so the far frames are a check of the numbers, which the
//      stand-in does as well as a browser, and a browser is spared most of them. They come last, so
//      that every other setting is reached first.
//   U. a visitor's video (FootageDef kind "upload"; a flat grey picture of its shape stands for it),
//      run after rounds 1 and 2: first the page's own stage (app/src/engine/stage.ts, one canvas
//      and one context, as the live View and a file use it), the engine made again at four sizes and
//      shapes (16:9, 9:16, 1:1, 16:9 again, small, with the films' signal), everything of the engine
//      before deleted each time, a frame drawn at each (A01 on the reel shot, B12 on a tall video,
//      the scan processor given the video laid in a 4:3 picture of its own, B14 on a square one,
//      A01 again) and the context's errors read; then every effect at its defaults on a tall
//      (9:16) video, at its first frame, on an engine of that shape (90 x 160, the signal an eighth).
// Past BUDGET seconds no new setting is started, nor a new frame of one under way (so the run ends within
// a frame of BUDGET, before Chrome's limit). What was not run is said apart from failures: an effect's
// line says how many of its settings were "not reached", the summary how many effects were "not reached
// in full", and the run as a whole fails (FAIL ... settings not run), so that a short run is not taken
// for a whole one.
// The scan processor and the figure's chain are heavy in software WebGL (seconds a frame here, tens
// of seconds at the page's size), so the whole takes some thirteen minutes on a 4-core machine
// without a GPU (762 s before the stacks of round 2 were added): package.json gives Chrome 1020 s
// (CHROME_TIMEOUT), a little more than BUDGET. `npm run check:engine:calls` gives BUDGET 2000 s
// (ENGINE_BUDGET) and Chrome 2160 s: on that machine rounds 1 and 2 alone took 626 s, 900 s did not
// reach the parameter ends of the last effects (C05 to E07), and with the clip and shot cases of B12
// and B14 added, 1500 s and a Chrome limit of 1620 s ran out before any result came back. A run of
// 2000 s there reached 177 of 394 settings: late in it frames took 7 to 13 s on average, light ones
// (16 draws, a tenth of a megapixel) as long as the scan processor's (68 draws, 21 megapixels and half a
// million beam segments), against 3 to 300 ms for frames of the same work earlier in the run: a slow
// stretch of the machine or the browser, not an effect's cost. The summary names the slowest frames and
// when they ran, to tell the two apart.
//
// One line an effect: "ok" with what was run, or the exception, or the WebGL errors by name; and the
// time the frames took.
import { SH, SW } from "../../engine/machina/config";
import { createEngine } from "../../engine/machina/gl/engine";
import { PLACES, type PlaceName } from "../../engine/machina/places";
import { ENGINE_EFFECTS, engineEffect, stackOf, takes, type Built, type EngineEffect } from "../src/engine/effects";
import { inputsAt, type Pictures } from "../src/engine/frame";
import { getStage } from "../src/engine/stage";
import { FOOTAGE, footageById } from "../src/footage";
import type { FootageDef, Params } from "../src/types";

/** Seconds after which no new setting is started: ENGINE_BUDGET if given at bundle time (esbuild --define), else 900. */
declare const ENGINE_BUDGET: number | undefined;
const BUDGET = typeof ENGINE_BUDGET === "number" ? ENGINE_BUDGET : 900;
/**
 * Whether round 3 is run: given at bundle time (esbuild --define), true when not given.
 * `npm run check:engine:calls` bundles with ENGINE_READ_BACK=false and --minify-syntax, so round 3 is
 * not in the bundle at all: no engine of the page's size, no readPixels; rounds 1, 2 and 4 only.
 */
declare const ENGINE_READ_BACK: boolean | undefined;
/** The stacks of round 2, in the order applied, with settings that differ from the defaults. */
const STACKS: [string, Params?][][] = [
  // faults together
  [["A01"], ["A02"], ["A03"]],
  [["A04"], ["A05", { view: "whole" }], ["A08"]],
  [["A07"], ["A09"], ["A10"], ["A12"]],
  [["A13", { view: "fill" }], ["A15"], ["A16"]],
  [["A14"], ["A06"], ["A11"]],
  [["A17", { picture: false }], ["A08"], ["A12"]],
  [["A18"], ["A01"], ["A04"], ["C11"]],
  // faults under a transition, and a transition under faults
  [["A01"], ["D01"], ["C11"]],
  [["D04"], ["A12"], ["A05"]],
  [["A13"], ["D10", { slow: 3 }]],
  [["D02"], ["D03"], ["A07"]],
  [["D05"], ["A16"], ["E02"]],
  [["D06"], ["A18"], ["C04"]],
  [["D07"], ["D08"]],
  [["D09"], ["B07"], ["A10"]],
  // an instrument with faults and another tube
  [["B12"], ["A01"], ["E02"]],
  [["B13"], ["A12"], ["E05", { colour: "amber" }]],
  [["B14"], ["E04"], ["C11", { ca: 0.2 }]],
  [["B15"], ["A05", { view: "whole" }], ["E03", { closer: 1 }]],
  [["B16"], ["A13"], ["E01", { closer: 0 }], ["D01"]],
  [["B12"], ["B13"]],
  [["A17", { picture: false }], ["B14"]],
  [["B13"], ["A17", { picture: false }]],
  // a footage treatment with a place's photograph
  [["B07"], ["E07"]],
  [["B08"], ["E07", { place: "shop", across: true }]],
  [["B09"], ["E07", { place: "scope" }], ["A03"]],
  [["B10"], ["E07", { place: "dash" }], ["C11"]],
  [["B11"], ["E07", { place: "arcade" }], ["D02"]],
  [["E07", { place: "wall", across: true }], ["B12"], ["A12"]],
  // the film's own shots (B12, B14) under faults, lenses and the stack's other settings
  [["A01"], ["B12"], ["C11"]],
  [["B14", { state: "pink" }], ["A03"], ["C05"]],
  [["B12"], ["A13"], ["E06"]],
  [["C04"], ["B14"], ["A18"], ["D08"]],
  [["D01"], ["B12", { copies: 0 }]],
  [["B14"], ["D04"]],
  // and as their original shots (plays shot): the same rules
  [["A01"], ["B12", { plays: "shot" }], ["C11"]],
  [["B14", { plays: "shot", state: "pink" }], ["A03"], ["C05"]],
  // the tube, the lens and the camera
  [["E06"], ["C04"], ["C11"]],
  [["C03"], ["C05"], ["C11"], ["E01"]],
  [["E05", { colour: "white", closer: 1 }], ["C05", { bloom: 3 }], ["A01", { soft: 10 }]],
  [["E04", { closer: 1 }], ["E06"]],
  [["C04"], ["E02", { closer: 0 }], ["B08"], ["D04"]],
  [["A18"], ["B11"], ["D10"], ["C03"], ["E03"], ["A09"]],
];
const out: string[] = ["the editor, engine side"];
const names: Record<number, string> = { 0x0500: "INVALID_ENUM", 0x0501: "INVALID_VALUE", 0x0502: "INVALID_OPERATION", 0x0505: "OUT_OF_MEMORY", 0x0506: "INVALID_FRAMEBUFFER_OPERATION", 0x9242: "CONTEXT_LOST_WEBGL" };
try {
  const t0 = performance.now();
  const secs = () => (performance.now() - t0) / 1000;
  const flat = (w: number, h: number, colour: string) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d")!; x.fillStyle = colour; x.fillRect(0, 0, w, h); return c; };
  const shot = flat(64, 36, "#777"), clip = flat(47, 35, "#777"), before = flat(32, 18, "#707070");
  const pictures: Pictures = { frame: (f) => (f.kind === "reel" ? shot : clip), before: (f) => (f.kind === "reel" ? before : clip), started: () => true };
  const K = 0.125;
  const W = Math.round(1280 * K), H = Math.round(720 * K);
  const SCALE = 1280 / 1920;
  const cv = document.createElement("canvas");
  const engine = createEngine(cv, W, H, Math.round(SW * K), Math.round(SH * K));
  const gl = cv.getContext("webgl2")!;
  const errs = () => { const list: string[] = []; for (let e = gl.getError(); e !== gl.NO_ERROR && list.length < 8; e = gl.getError()) list.push(names[e] ?? String(e)); return list; };
  const places = Object.keys(PLACES) as PlaceName[];
  for (const name of places) engine.setPhoto(name, flat(Math.round(PLACES[name].w / 32), Math.round(PLACES[name].h / 32), "#555"));
  const setup = errs();
  out.push(`engine of ${W}x${H} (signal ${Math.round(SW * K)}x${Math.round(SH * K)}, ${engine.hdr ? "float" : "8-bit"} buffers) made and given ${places.length} photographs in ${secs().toFixed(1)} s: ${setup.length ? `ERRORS ${setup.join(",")}` : "no errors"}`);
  const photo = () => true;

  /** The first frame, and the first of every other make-up of a frame in the first 240. */
  const makeUps = (b: Built) => {
    const seen = new Map<string, number>();
    for (let t = 0; t <= 240; t++) {
      const fr = b.frame(t);
      const sig = `${Boolean(fr.b)}|${Boolean(fr.warp)}|${Boolean(fr.a.look.room)}|${Boolean(fr.b?.look.room)}`;
      if (!seen.has(sig)) seen.set(sig, t);
    }
    return [...new Set([0, ...seen.values()])];
  };
  /** And two inside the events an effect repeats, and one held. */
  const handful = (b: Built) => [...new Set([...makeUps(b), 3, 40, 200])].sort((x, y) => x - y);
  const defaultsOf = (e: EngineEffect): Params => Object.fromEntries(e.params.map((p) => [p.key, p.value]));
  const endsOf = (e: (typeof ENGINE_EFFECTS)[number]): [string, Params][] => {
    const base = defaultsOf(e);
    const list: [string, Params][] = [];
    for (const p of e.params) {
      if (p.type === "range") list.push([`${p.key}=${p.min}`, { ...base, [p.key]: p.min }], [`${p.key}=${p.max}`, { ...base, [p.key]: p.max }]);
      if (p.type === "select") for (const o of p.options) if (o.value !== p.value) list.push([`${p.key}=${o.value}`, { ...base, [p.key]: o.value }]);
      if (p.type === "toggle") list.push([`${p.key}=${!p.value}`, { ...base, [p.key]: !p.value }]);
    }
    return list;
  };

  /** A job: one effect (its id), or a stack (its ids joined by " > "), with its settings, on footage f. */
  type Job = { id: string; layers: { e: EngineEffect; p: Params }[]; label: string; f: FootageDef; frames: (b: Built) => number[] };
  const jobs: Job[] = [];
  for (const e of ENGINE_EFFECTS) {
    const own = footageById(e.footage)!;
    const kinds = [own, ...e.footageKinds.filter((k) => k !== own.kind).map((k) => FOOTAGE.find((f) => f.kind === k)!)] as FootageDef[];
    for (const f of kinds) jobs.push({ id: e.id, layers: [{ e, p: defaultsOf(e) }], label: "defaults", f, frames: handful });
  }
  const stackIds: string[] = [];
  for (const stack of STACKS) {
    const layers = stack.map(([id, p]) => {
      const e = engineEffect(id);
      if (!e) throw new Error(`a stack names ${id}, which the engine does not have`);
      return { e, p: { ...defaultsOf(e), ...p } };
    });
    const id = stack.map(([i, p]) => (p ? `${i}${JSON.stringify(p)}` : i)).join(" > ");
    stackIds.push(id);
    for (const f of [footageById("look")!, footageById("m-hand")!]) if (layers.every(({ e }) => takes(e, f))) jobs.push({ id, layers, label: "stack", f, frames: handful });
  }
  // round 5: B12 and B14 as the clip whole (their default) and as the original shot. On the stand-in, on their clips and
  // two that are neither's, at the frames where the two differ: the hand's opening (0, 14, 15), the shot's end and its
  // loop (39, 40, 41), a hit (12, 19, 27), the clip's own loop (121, 122) and the round of the frame numbers (3879,
  // 3880). In a browser, frames 0, 1, 3879 and 3880 on their own clips, and the clip whole on one that is neither's
  const standIn = (gl as unknown as { standIn?: boolean }).standIn === true;
  const FILM_FRAMES = standIn ? [0, 1, 12, 14, 15, 19, 27, 39, 40, 41, 121, 122, 3879, 3880] : [0, 1, 3879, 3880];
  const film: Job[] = [];
  for (const id of ["B12", "B14"]) {
    const e = engineEffect(id)!;
    const own = id === "B12" ? ["m-hand", "m-profile"] : ["m-figure"];
    for (const plays of ["clip", "shot"])
      for (const clip of standIn ? ["m-hand", "m-profile", "m-figure", "m-eye"] : [...own, ...(plays === "clip" ? ["m-eye"] : [])])
        film.push({ id, layers: [{ e, p: { ...defaultsOf(e), plays } }], label: `plays ${plays}`, f: footageById(clip)!, frames: () => FILM_FRAMES });
  }
  const ends: Job[] = [];
  for (const e of ENGINE_EFFECTS) for (const [label, p] of endsOf(e)) ends.push({ id: e.id, layers: [{ e, p }], label, f: footageById(e.footage)!, frames: makeUps });

  const per = new Map<string, { bad: string[]; settings: number; frames: number; ms: number; left: number }>();
  for (const id of [...ENGINE_EFFECTS.map((e) => e.id), ...stackIds]) per.set(id, { bad: [], settings: 0, frames: 0, ms: 0, left: 0 });
  let clean = 0, ran = 0, notRun = 0, uploadBad = 0;
  /** Every frame run, with its time and when it ran: the summary names the slowest, to tell an effect's cost from a slow stretch of the machine. */
  const timed: { n: number; id: string; label: string; f: string; t: number; ms: number; at: number }[] = [];
  const round = (list: Job[], n: number) => {
  for (const { id, layers, label, f, frames } of list) {
    const r = per.get(id)!;
    if (secs() > BUDGET) {
      r.left++;
      notRun++;
      continue;
    }
    r.settings++;
    let b: Built;
    try {
      b = stackOf(layers, f);
    } catch (err) {
      r.bad.push(`${label} on ${f.id}: THROWN in build(): ${(err as Error)?.message ?? err}`);
      continue;
    }
    for (const t of frames(b)) {
      // past the budget no new frame either: the rest of this setting is not run
      if (secs() > BUDGET) {
        r.left++;
        notRun++;
        break;
      }
      ran++;
      r.frames++;
      // timed to the answer of getError, which waits for the GPU to have done the frame (finish() does not)
      const s0 = performance.now();
      let list: string[];
      try {
        const input = inputsAt(b, t, SCALE, photo, pictures);
        if ("wait" in input) {
          r.bad.push(`${label} on ${f.id}, frame ${t}: FAIL the frame waits (${input.wait}) with every picture there`);
          continue;
        }
        engine.render(input);
        gl.finish();
        list = errs();
      } catch (err) {
        r.bad.push(`${label} on ${f.id}, frame ${t}: THROWN ${(err as Error)?.message ?? err}`);
        errs();
        continue;
      } finally {
        const ms = performance.now() - s0;
        r.ms += ms;
        timed.push({ n, id, label, f: f.id, t, ms, at: secs() });
      }
      if (list.length) r.bad.push(`${label} on ${f.id}, frame ${t}: ERRORS ${list.join(",")}`);
      else clean++;
    }
  }
  };
  round(jobs, 1);
  out.push(`rounds 1 and 2: ${secs().toFixed(0)} s from the start`);

  // ---- round U: a visitor's video, on the page's own stage made again at other shapes, then every effect on a tall one
  {
    const upload = (w: number, h: number): FootageDef => ({ id: "upload", label: "a stand-in video", kind: "upload", clip: "", fps: 30, aspect: w / h, upload: { file: null as unknown as File, url: "blob:stand-in", width: w, height: h, duration: 9.6, audio: false } });
    const tall = upload(1080, 1920), square = upload(1080, 1080);
    const tallPic = flat(36, 64, "#777"), squarePic = flat(48, 48, "#777");
    const upPictures: Pictures = {
      frame: (f) => (f.kind === "upload" ? (f.aspect < 1 ? tallPic : squarePic) : f.kind === "reel" ? shot : clip),
      before: (f) => (f.kind === "upload" ? (f.aspect < 1 ? tallPic : squarePic) : f.kind === "reel" ? before : clip),
      started: () => true,
    };
    const line: string[] = [];
    let bad = 0;
    // the stage: made again at each size, a frame drawn on it
    const steps: [number, number, string, FootageDef][] = [
      [160, 90, "A01", footageById("look")!],
      [90, 160, "B12", tall],
      [120, 120, "B14", square],
      [160, 90, "A01", footageById("look")!],
    ];
    for (const [w, h, id, f] of steps) {
      if (secs() > BUDGET) {
        notRun++;
        line.push(`${id} at ${w}x${h}: not reached`);
        continue;
      }
      const e = engineEffect(id)!;
      const s0 = performance.now();
      try {
        const st = getStage(w, h);
        const serr = () => { const list: string[] = []; for (let x = st.gl.getError(); x !== st.gl.NO_ERROR && list.length < 8; x = st.gl.getError()) list.push(names[x] ?? String(x)); return list; };
        const made = serr();
        if (e.id !== "A01" && !st.float) {
          line.push(`${id} at ${w}x${h}: not run, no float buffers`);
          continue;
        }
        const input = inputsAt(stackOf([{ e, p: defaultsOf(e) }], f), 0, SCALE, photo, upPictures);
        if ("wait" in input) throw new Error(`the frame waits (${input.wait}) with every picture there`);
        st.engine.render(input);
        st.gl.finish();
        const drew = serr();
        ran++;
        const list = [...made, ...drew];
        if (list.length) bad++;
        else clean++;
        line.push(`${id} on ${f.id === "upload" ? `a ${f.aspect < 1 ? "tall" : "square"} video` : f.id} at ${w}x${h} (engine ${st.made}): ${list.length ? `ERRORS ${list.join(",")}` : "no errors"}, ${Math.round(performance.now() - s0)} ms`);
      } catch (err) {
        bad++;
        line.push(`${id} at ${w}x${h}: THROWN ${(err as Error)?.message ?? err}`);
      }
    }
    out.push(`round U, the page's stage made again at other shapes: ${line.join("; ")}`);
    // every effect at its defaults on a tall video, its first frame, on an engine of that shape
    const tcv = document.createElement("canvas");
    const TW = Math.round(720 * K), TH = Math.round(1280 * K);
    const tEngine = createEngine(tcv, TW, TH, Math.round(SW * K), Math.round(SH * K));
    const tgl = tcv.getContext("webgl2")!;
    const terrs = () => { const list: string[] = []; for (let x = tgl.getError(); x !== tgl.NO_ERROR && list.length < 8; x = tgl.getError()) list.push(names[x] ?? String(x)); return list; };
    for (const name of places) tEngine.setPhoto(name, flat(Math.round(PLACES[name].w / 32), Math.round(PLACES[name].h / 32), "#555"));
    terrs();
    const failed: string[] = [];
    let ok = 0, left = 0;
    for (const e of ENGINE_EFFECTS) {
      if (secs() > BUDGET) {
        left++;
        notRun++;
        continue;
      }
      try {
        const input = inputsAt(stackOf([{ e, p: defaultsOf(e) }], tall), 0, SCALE, photo, upPictures);
        if ("wait" in input) throw new Error(`the frame waits (${input.wait})`);
        tEngine.render(input);
        tgl.finish();
        ran++;
        const list = terrs();
        if (list.length) failed.push(`${e.id} ERRORS ${list.join(",")}`);
        else {
          ok++;
          clean++;
        }
      } catch (err) {
        failed.push(`${e.id} THROWN ${(err as Error)?.message ?? err}`);
        terrs();
      }
    }
    bad += failed.length;
    out.push(`round U, every effect on a tall video at ${TW}x${TH}: ${ok} of ${ENGINE_EFFECTS.length} ok${failed.length ? `, FAILED ${failed.slice(0, 8).join("; ")}` : ""}${left ? `; ${left} not reached in the ${BUDGET} s` : ""}`);
    tgl.getExtension("WEBGL_lose_context")?.loseContext();
    if (bad) out.push(`round U: FAIL ${bad} of the frames on a visitor's video`);
    uploadBad = bad;
    out.push(`round U: ${secs().toFixed(0)} s from the start`);
  }

  // round 3 reads pixels back; `npm run check:engine:calls` leaves it out whole (ENGINE_READ_BACK, at the top)
  let read3 = 0;
  if (typeof ENGINE_READ_BACK === "undefined" || ENGINE_READ_BACK) {
    // ---- round 3: the instruments that draw into float buffers, given white and black, the middle read back,
    // on an engine of the page's own size (Standard: a canvas 1280 x 720, the films' signal), so that the
    // instruments' buffers of a fixed size meet the page's
    const pageCv = document.createElement("canvas");
    const PW = 1280, PH = 720;
    const page = createEngine(pageCv, PW, PH, SW, SH);
    const pgl = pageCv.getContext("webgl2")!;
    const perrs = () => { const list: string[] = []; for (let e = pgl.getError(); e !== pgl.NO_ERROR && list.length < 8; e = pgl.getError()) list.push(names[e] ?? String(e)); return list; };
    const float = Boolean(pgl.getExtension("EXT_color_buffer_float"));
    out.push(`an engine of the page's size, ${PW}x${PH} (signal ${SW}x${SH}): ${perrs().join(",") || "no errors"}; float buffers (EXT_color_buffer_float): ${float ? "yes" : "NO: FAIL, the scan processor and the figure's chain cannot be run"}; float blending (EXT_float_blend): ${pgl.getExtension("EXT_float_blend") ? "yes" : "no (the scan processor adds its beam in 16-bit floats)"}`);
    const white = flat(752, 560, "#fff"), black = flat(752, 560, "#000");
    const block = new Uint8Array(4 * 9 * 9);
    const middle = () => {
      pgl.readPixels(Math.round(PW / 2) - 4, Math.round(PH / 2) - 4, 9, 9, pgl.RGBA, pgl.UNSIGNED_BYTE, block);
      let sum = 0;
      for (let i = 0; i < 81; i++) sum += block[i * 4] + block[i * 4 + 1] + block[i * 4 + 2];
      return Math.round(sum / 243);
    };
    const reads: { id: string; f: string; p: Params; t: number; lit: "white" | "black"; why: string }[] = [
      { id: "B12", f: "m-hand", p: { plays: "shot" }, t: 30, lit: "white", why: "the hand's shot, its focus found and its deflection up" },
      { id: "B12", f: "m-profile", p: { plays: "shot" }, t: 20, lit: "white", why: "the face's shot, a frame after its struck tape" },
      { id: "B12", f: "m-hand", p: { plays: "clip" }, t: 0, lit: "white", why: "the clip whole, in focus from its first frame" },
      { id: "B14", f: "m-figure", p: { plays: "shot", state: "pink" }, t: 5, lit: "black", why: "pink held: the picture turned over" },
      { id: "B14", f: "m-figure", p: { plays: "shot", state: "pinkneg" }, t: 5, lit: "white", why: "pinkneg held: the picture as the camera gives it" },
    ];
    // the WebGL stand-in (node) draws nothing and has nothing to read back: this round is not run there
    const canRead = typeof (pgl as { readPixels?: unknown }).readPixels === "function";
    if (!canRead) out.push("round 3 not run: this context cannot read back (it draws nothing)");
    for (const x of canRead ? reads : []) {
      const e = ENGINE_EFFECTS.find((y) => y.id === x.id)!;
      const r = per.get(e.id)!;
      if (secs() > BUDGET) {
        r.left++;
        notRun++;
        continue;
      }
      if (!float) {
        r.bad.push(`on ${x.f}: not run, no float buffers`);
        continue;
      }
      r.settings++;
      try {
        const b = e.build({ p: { ...defaultsOf(e), ...x.p }, f: footageById(x.f)! });
        let pair = 0;
        const got = [white, black].map((src) => {
          const s0 = performance.now();
          const input = inputsAt(b, x.t, PW / 1920, photo, { frame: () => src, before: () => src, started: () => true });
          if ("wait" in input) throw new Error("the frame waits with every picture there");
          page.render(input);
          // timed to the read-back, which waits for the frame to be done
          const v = middle();
          pair += performance.now() - s0;
          r.ms += performance.now() - s0;
          r.frames++;
          ran++;
          return v;
        });
        const e2 = perrs();
        const [w, k] = got;
        const ok = x.lit === "white" ? w > k + 20 : k > w + 20;
        out.push(`  ${x.id} on ${x.f}${Object.keys(x.p).length ? ` (${Object.entries(x.p).map(([a, v]) => `${a} ${v}`).join(", ")})` : ""}, frame ${x.t} (${x.why}): a white frame of footage reads ${w} in the middle of the picture, a black one ${k}${ok ? "" : ` WRONG: the ${x.lit} one should give the light`}; ${Math.round(pair / 2)} ms a frame here; errors ${e2.join(",") || "none"}`);
        if (!ok) r.bad.push(`on ${x.f}: WRONG the ${x.lit} frame does not give the light (white ${w}, black ${k})`);
        if (e2.length) r.bad.push(`on ${x.f}, white and black: ERRORS ${e2.join(",")}`);
        else clean += 2;
      } catch (err) {
        r.bad.push(`white and black on ${x.f}: THROWN ${(err as Error)?.message ?? err}`);
        perrs();
      }
    }

    out.push(`round 3: ${secs().toFixed(0)} s from the start`);
    // the page-sized engine's buffers are let go before round 4
    pgl.getExtension("WEBGL_lose_context")?.loseContext();
    read3 = canRead ? reads.length : 0;
  } else out.push("round 3 left out (check:engine:calls): no engine of the page's size is made and nothing is read back");

  round(ends, 4);
  out.push(`round 4: ${secs().toFixed(0)} s from the start`);
  round(film, 5);
  out.push(`round 5: ${secs().toFixed(0)} s from the start (B12 and B14 played both ways, ${standIn ? "on the stand-in: four clips, frames 0 to 3880" : "in a browser: frames 0, 1, 3879 and 3880 on their own clips (and the clip whole on the eye's); the frames between are run on the stand-in, in node"})`);
  // round 5's time by frame number: a far frame costs what the first does (nothing is replayed to reach it)
  for (const id of ["B12", "B14"]) {
    const by = new Map<number, number[]>();
    for (const x of timed) if (x.n === 5 && x.id === id) by.set(x.t, [...(by.get(x.t) ?? []), x.ms]);
    if (by.size) out.push(`  ${id} in round 5, ms a frame by frame number: ${[...by].map(([t, v]) => `${t} ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)}`).join(", ")}`);
  }
  /** Each line: its failures, or ok with what was run, and what the budget left out (said apart: not a failure of the effect). */
  const okOf = (ids: string[]) => {
    const n = { ok: 0, failed: 0, short: 0 };
    for (const id of ids) {
      const r = per.get(id)!;
      // the time from handing a frame over to its errors: in a browser the card may still be drawing it, and the
      // time of a heavy frame can then fall to a later one (a light effect after B12 or B14 can show seconds)
      const time = r.frames ? `, ${Math.round(r.ms / r.frames)} ms a frame` : "";
      const short = r.left ? `; ${r.left} not reached in the ${BUDGET} s` : "";
      if (r.bad.length) {
        n.failed++;
        out.push(`${id}  ${r.bad.slice(0, 6).join("; ")}${r.bad.length > 6 ? `; and ${r.bad.length - 6} more` : ""}${short}`);
      } else {
        if (r.left) n.short++;
        else n.ok++;
        out.push(`${id}  ok (${r.settings} ${r.settings === 1 ? "setting" : "settings"}, ${r.frames} frames${time})${short}`);
      }
    }
    return n;
  };
  // ok: nothing wrong in what was run, whether or not the budget let all of it be run (said in brackets)
  const said = (n: { ok: number; failed: number; short: number }, of: number, what: string) => `${n.ok + n.short} of ${of} ${what} ok${n.short ? ` (${n.short} not reached in full)` : ""}${n.failed ? `, ${n.failed} FAILED` : ""}`;
  const effectsOk = okOf(ENGINE_EFFECTS.map((e) => e.id));
  const stacksOk = okOf(stackIds);
  const settings = jobs.length + read3 + ends.length + film.length;
  // the slowest frames, and when they ran: one effect's own cost shows on its frames wherever they fall in the run, a
  // slow stretch of the machine on every frame of a stretch of time, light or heavy
  const slow = [...timed].sort((a, b) => b.ms - a.ms).slice(0, 5);
  const median = [...timed].sort((a, b) => a.ms - b.ms)[Math.floor(timed.length / 2)];
  if (slow.length) out.push(`slowest frames: ${slow.map((x) => `${x.id} (${x.label}) on ${x.f}, frame ${x.t}: ${Math.round(x.ms)} ms, at ${x.at.toFixed(0)} s`).join("; ")}; the middle frame took ${Math.round(median.ms)} ms`);
  const over = timed.filter((x) => x.ms > 2000);
  if (over.length) out.push(`${over.length} of ${timed.length} frames took over 2 s, from ${over[0].at.toFixed(0)} s to ${over[over.length - 1].at.toFixed(0)} s from the start; between those times ${timed.filter((x) => x.at >= over[0].at && x.at <= over[over.length - 1].at && x.ms <= 2000).length} frames took less`);
  out.push(`${said(effectsOk, ENGINE_EFFECTS.length, "effects")}, ${said(stacksOk, stackIds.length, "stacks")}${uploadBad ? `, FAIL ${uploadBad} frames on a visitor's video (round U)` : ", a visitor's video ok (round U)"}; ${clean} of ${ran} frames ran with no errors${notRun ? `; FAIL ${notRun} of ${settings} settings not run in the ${BUDGET} s allowed` : ` (${settings} settings)`}; ${secs().toFixed(0)} s in all`);
} catch (err) {
  out.push("THROWN: " + ((err as Error)?.stack ?? String(err)));
}
const pre = document.createElement("pre");
pre.id = "result";
pre.textContent = out.join("\n");
document.body.appendChild(pre);

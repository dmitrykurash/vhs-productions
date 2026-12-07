// Checks the logic of the editor's shell (app/src/stack.ts) in node: the rules of a stack of
// effects, the footage a stack allows, the address of what is on screen, the values of
// parameters, and the query of each quality. Draws nothing and opens no browser.
//
//   node app/tools/stack-check.mjs
//
// stack.ts is bundled with esbuild in memory, with the real footage table (app/src/footage.ts) and a
// small made-up list of effects of both renderers, whose rules and wording are checked case by case.
// If the two sides' real lists load (both do now), the address and the rules are also checked on them.
// Prints a table and exits non-zero on any failure.
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const load = async (contents) => {
  const out = await esbuild.build({
    stdin: { contents, resolveDir: path.join(DEMO, "src"), loader: "ts", sourcefile: "stack-check-entry.ts" },
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node18",
    loader: { ".json": "json" },
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
};

const M = await load(`export * from "./stack"; export { FOOTAGE } from "./footage";`);

// ------------------------------------------------------------------------------- the made-up list
const R = (key, min, max, value, step) => ({ key, label: key, type: "range", min, max, value, step });
const SEL = (key, values, value) => ({ key, label: key, type: "select", options: values.map((v) => ({ value: v, label: `${v}: a choice` })), value });
const TOG = (key, value) => ({ key, label: key, type: "toggle", value });
const base = { group: "g", about: "", source: "", film: "" };
const eng = (id, name, params, extra = {}) => ({ ...base, id, name, renderer: "engine", params, footage: "chase", footageKinds: ["reel", "clip"], ...extra });
const reel = (id, name, params, extra = {}) => ({ ...base, id, name, renderer: "reel", params, footage: "look", footageKinds: ["reel"], ...extra });
const EFFECTS = [
  eng("A13", "VHS tape", [R("track", 0, 1, 0.3, 0.01), SEL("mode", ["lens", "scale"], "lens"), TOG("tape", false)]),
  eng("A14", "Signal", [R("amount", 0, 80, 30, 0.5)]),
  eng("B07", "Clip only", [R("x", 0.05, 1, 0.05, 0.1)], { footage: "m-hand", footageKinds: ["clip"] }),
  eng("D01", "Wipe", [R("speed", -2, 2, 0, 0.25), R("free", 0, 3, 1)]),
  eng("D02", "Reel only", [], { footageKinds: ["reel"] }),
  // a setting named like the address's own keys
  eng("E01", "Tube", [R("footage", 0, 1, 0.5, 0.1), TOG("sel", true)]),
  reel("B01", "Dots", [R("dot", 4, 48, 15, 1)]),
  reel("C02", "Chromatic", [R("amount", 0, 10, 3, 0.1)]),
  reel("C06", "Tear", [R("amount", 0, 80, 30, 0.5), SEL("rhythm", ["held", "hits"], "held")]),
  reel("F05", "Echo", [R("n", 1, 8, 3, 1)], { first: true }),
  reel("F02", "Wheel", [], { first: true, footageKinds: [] }),
  reel("F06", "Field", [SEL("field", ["ink", "yellow", "blue"], "ink")], { first: true, footageKinds: [] }),
];
const CAT = M.makeCatalog(EFFECTS, M.FOOTAGE);
const IDS = EFFECTS.map((e) => e.id);

// ------------------------------------------------------------------------------------ the harness
const groups = new Map();
const failures = [];
let group = "";
const check = (name, ok, detail = "") => {
  const g = groups.get(group) ?? { checks: 0, failed: 0 };
  g.checks++;
  if (!ok) {
    g.failed++;
    failures.push(`${group}: ${name}${detail ? `\n      ${detail}` : ""}`);
  }
  groups.set(group, g);
};
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  check(name, a === b, `got ${a}, want ${b}`);
};
const noThrow = (name, f) => {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    check(name, false, `threw ${e?.stack ?? e}`);
    return { ok: false };
  }
};
// a seeded random, so a failure can be found again
let seed = 20261204;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const read = (h) => M.readAddress(CAT, h);
const write = (s) => M.writeAddress(CAT, s);
const screen = (ids, params = {}, footage, selected) => ({ ids, params, selected: selected ?? ids[ids.length - 1] ?? null, footage: footage ?? M.defaultFootage(CAT, ids) });
const codes = (whys) => whys.map((w) => w.code);

// -------------------------------------------------------------------------------------- old links
group = "old links";
{
  let r = read("#A13");
  eq("#A13: the stack", r?.screen.ids, ["A13"]);
  eq("#A13: selected", r?.screen.selected, "A13");
  eq("#A13: defaults", r?.screen.params.A13, { track: 0.3, mode: "lens", tape: false });
  eq("#A13: its footage", r?.screen.footage, "chase");
  eq("#A13: written back as it was", write(r.screen), "#A13");

  r = read("#A13?track=0.6&footage=chase");
  eq("#A13?track=0.6&footage=chase: track", r?.screen.params.A13.track, 0.6);
  eq("... footage", r?.screen.footage, "chase");
  eq("... written back (chase is its default, so not written)", write(r.screen), "#A13?track=0.6");

  r = read("#A13?track=0.6&footage=look");
  eq("#A13?track=0.6&footage=look: footage", r?.screen.footage, "look");
  eq("... written back as it was", write(r.screen), "#A13?track=0.6&footage=look");

  r = read("#a13");
  eq("#a13 is A13", r?.screen.ids, ["A13"]);
  eq("#a13 written as #A13", write(r.screen), "#A13");

  for (const t of ["1", "true", "on", "TRUE"]) eq(`tape=${t} is on`, read(`#A13?tape=${t}`)?.screen.params.A13.tape, true);
  eq("toggles written as 1", write(read("#A13?tape=on&mode=scale").screen), "#A13?mode=scale&tape=1");
  eq("#B01?dot=20 (a film filter)", write(read("#B01?dot=20").screen), "#B01?dot=20");
  eq("a setting named footage is written with its id", write(screen(["E01"], { E01: { footage: 0.7, sel: true } }, "m-hand")), "#E01?E01.footage=0.7&footage=m-hand");
  r = read("#E01?E01.footage=0.7&E01.sel=0&footage=m-hand");
  eq("... and read back", [r?.screen.params.E01, r?.screen.footage], [{ footage: 0.7, sel: false }, "m-hand"]);
}

// ------------------------------------------------------------------------------------- the rules
group = "rules";
{
  const ins = (ids, id, at) => M.insert(CAT, ids, id, at);
  const mv = (ids, id, at) => M.move(CAT, ids, id, at);
  let r;
  r = ins([], "A13");
  eq("into an empty stack", [r.ids, r.at, r.changed, r.why], [["A13"], 0, true, undefined]);
  r = ins(["A13"], "C02");
  eq("a film filter after a shader effect", [r.ids, r.why], [["A13", "C02"], undefined]);
  r = ins(["A13"], "C02", 0);
  eq("a film filter dropped before a shader effect: placed after it", [r.ids, r.why?.code], [["A13", "C02"], "after-shaders"]);
  r = ins(["A13", "C02"], "A14");
  eq("a shader effect dropped at the end: placed before the film filters", [r.ids, r.at, r.why?.code], [["A13", "A14", "C02"], 1, "before-filters"]);
  r = ins(["A13", "C02"], "A14", 0);
  eq("a shader effect at the start", [r.ids, r.why], [["A14", "A13", "C02"], undefined]);
  r = ins(["A13", "C02"], "A14", 1);
  eq("a shader effect between", [r.ids, r.why], [["A13", "A14", "C02"], undefined]);
  r = ins(["C02"], "F05", 1);
  eq("a first-only effect dropped after film filters: placed at the start", [r.ids, r.why?.code], [["F05", "C02"], "to-start"]);
  r = ins(["A13"], "F05");
  eq("a first-only effect with a shader effect: refused", [r.ids, r.at, r.changed, r.why], [["A13"], -1, false, { code: "first-refused", id: "F05", because: "A13" }]);
  r = ins(["F05"], "F02");
  eq("a first-only effect after another: refused", [r.ids, r.why], [["F05"], { code: "first-refused", id: "F02", because: "F05" }]);
  r = ins(["F05", "C02"], "A13", 0);
  eq("a shader effect onto a stack that starts with a first-only effect: refused", [r.ids, r.why], [["F05", "C02"], { code: "shader-refused", id: "A13", first: "F05" }]);
  r = ins(["F05"], "C02", 0);
  eq("a film filter dropped before a first-only effect: placed after it", [r.ids, r.why], [["F05", "C02"], { code: "after-first", id: "C02", first: "F05" }]);
  r = ins(["A13", "C02"], "C02", 0);
  eq("dropped again: nothing changes, it is only selected", [r.ids, r.at, r.changed, r.why], [["A13", "C02"], 1, false, undefined]);
  r = ins(["A13"], "a14");
  eq("an id in another case", [r.ids, r.id], [["A13", "A14"], "A14"]);
  r = ins([], "ZZ9");
  eq("an unknown effect: refused", [r.ids, r.at, r.why?.code], [[], -1, "unknown"]);
  r = ins(["A13"], "C02", 99);
  eq("a place past the end", r.ids, ["A13", "C02"]);
  r = ins(["A13", "A14"], "D01", -5);
  eq("a place before the start", r.ids, ["D01", "A13", "A14"]);
  r = ins(["A13", "A14"], "D01", NaN);
  eq("no place: the end", r.ids, ["A13", "A14", "D01"]);

  r = mv(["A13", "A14", "C02"], "C02", 0);
  eq("a film filter moved before the shader effects: kept after them", [r.ids, r.changed, r.why?.code], [["A13", "A14", "C02"], false, "after-shaders"]);
  r = mv(["A13", "A14", "C02"], "A13", 2);
  eq("a shader effect moved past a film filter: kept before it", [r.ids, r.changed, r.why?.code], [["A14", "A13", "C02"], true, "before-filters"]);
  r = mv(["A13", "A14", "C02"], "A13", 1);
  eq("a shader effect moved within the shaders", [r.ids, r.why], [["A14", "A13", "C02"], undefined]);
  r = mv(["F05", "C02", "C06"], "C06", 0);
  eq("a film filter moved before the first-only effect: kept after it", [r.ids, r.why?.code], [["F05", "C06", "C02"], "after-first"]);
  r = mv(["F05", "C02"], "F05", 1);
  eq("the first-only effect cannot move", [r.ids, r.changed, r.why?.code], [["F05", "C02"], false, "to-start"]);
  r = mv(["A13", "C02"], "C02", 1);
  eq("moved to where it is: unchanged", [r.ids, r.changed, r.why], [["A13", "C02"], false, undefined]);

  eq("remove", M.remove(["A13", "A14", "C02"], "A14"), ["A13", "C02"]);
  eq("removing the selected selects the next", M.selectedAfterRemoving(["A13", "A14", "C02"], "A14", "A14"), "C02");
  eq("... or, at the end, the one before", M.selectedAfterRemoving(["A13", "A14", "C02"], "C02", "C02"), "A14");
  eq("removing another keeps the selection", M.selectedAfterRemoving(["A13", "A14", "C02"], "A13", "C02"), "C02");
  eq("removing the last leaves none", M.selectedAfterRemoving(["A13"], "A13", "A13"), null);

  eq("arrange: repeats and unknown ids", [M.arrange(CAT, ["A13", "A13", "zz", "C02"]).ids, codes(M.arrange(CAT, ["A13", "A13", "zz", "C02"]).whys)], [["A13", "C02"], ["unknown"]]);
  eq("arrange: filters before shaders", M.arrange(CAT, ["C02", "B01", "A13", "A14"]).ids, ["A13", "A14", "C02", "B01"]);
  eq("arrange: a first-only effect last", M.arrange(CAT, ["C02", "F05"]).ids, ["F05", "C02"]);
  eq("arrange: two first-only effects", [M.arrange(CAT, ["F05", "F06"]).ids, codes(M.arrange(CAT, ["F05", "F06"]).whys)], [["F05"], ["first-refused"]]);

  // every stack any of these make keeps the rules
  let broken = 0, placedWrong = 0, lost = 0;
  for (let n = 0; n < 4000; n++) {
    const raw = Array.from({ length: Math.floor(rnd() * 8) }, () => pick([...IDS, "zz", "a13"]));
    const { ids } = M.arrange(CAT, raw);
    if (!M.keepsRules(CAT, ids)) broken++;
    const id = pick(IDS);
    const at = Math.floor(rnd() * (ids.length + 3)) - 1;
    const r1 = M.insert(CAT, ids, id, at);
    if (!M.keepsRules(CAT, r1.ids)) broken++;
    if (r1.at >= 0 && r1.ids[r1.at] !== id) lost++;
    if (r1.changed && !r1.why && r1.at !== Math.min(ids.length, Math.max(0, at))) placedWrong++;
    if (ids.length) {
      const r2 = M.move(CAT, ids, pick(ids), Math.floor(rnd() * (ids.length + 2)) - 1);
      if (!M.keepsRules(CAT, r2.ids) || r2.ids.length !== ids.length) broken++;
    }
  }
  eq("4000 random stacks, adds and moves keep the rules", broken, 0);
  eq("... an added effect is where it says", lost, 0);
  eq("... and where it was asked when no reason is given", placedWrong, 0);

  const whys = [
    { code: "after-shaders", id: "C02" },
    { code: "before-filters", id: "A14" },
    { code: "after-first", id: "C02", first: "F05" },
    { code: "to-start", id: "F05" },
    { code: "first-refused", id: "F05", because: "A13" },
    { code: "first-refused", id: "F02", because: "F05" },
    { code: "shader-refused", id: "A13", first: "F05" },
    { code: "shader-refused", id: "A13", first: "F02" },
    { code: "unknown", id: "Q99" },
  ];
  for (const w of whys) {
    const t = M.explain(CAT, w);
    check(`worded: ${w.code} (${t})`, typeof t === "string" && t.length > 20 && !/undefined|null|\[object/.test(t), t);
  }
  for (const w of whys) {
    const t = M.explain(CAT, w, ["A13", "A14", "C02", "B01"]);
    check(`worded with the stack: ${w.code} (${t})`, typeof t === "string" && t.length > 20 && !/undefined|null|\[object/.test(t), t);
    // the visitor reads "filters": never the kinds the rules are made of, nor "effect"
    check(`no kind named: ${w.code}`, !/shader|browser|effect/i.test(t), t);
  }
  eq("a moved film filter names what it was put after", M.explain(CAT, { code: "after-shaders", id: "C02" }, ["A13", "A14", "C02"]), "A13 and A14 have to come first: C02 was placed after them.");
  eq("... one of them", M.explain(CAT, { code: "after-shaders", id: "C02" }, ["A13", "C02"]), "A13 has to come first: C02 was placed after it.");
  eq("a moved shader effect names what it was put before", M.explain(CAT, { code: "before-filters", id: "A14" }, ["A13", "A14", "C02", "B01"]), "A14 has to come before C02 and B01: it was placed there.");
  eq("the wording of a refusal", M.explain(CAT, { code: "first-refused", id: "F05", because: "A13" }), "F05 Echo draws from the footage itself, so it cannot follow other filters. Clear the layers first.");
}

// ----------------------------------------------------------------------------------- the footage
group = "footage";
{
  eq("nothing applied: every kind", M.footageKinds(CAT, []), ["reel", "clip"]);
  eq("a shader effect: both", M.footageKinds(CAT, ["A13"]), ["reel", "clip"]);
  eq("shader effects: the kinds they all take", M.footageKinds(CAT, ["A13", "B07"]), ["clip"]);
  eq("film filters after shaders do not read the footage", M.footageKinds(CAT, ["A13", "C02"]), ["reel", "clip"]);
  eq("film filters alone: theirs", M.footageKinds(CAT, ["C02", "B01"]), ["reel"]);
  eq("a subject of its own: no choice", M.footageKinds(CAT, ["F02"]), null);
  eq("... also with filters after it", M.footageKinds(CAT, ["F02", "C02"]), null);
  eq("no kind in common: no choice", M.footageKinds(CAT, ["B07", "D02"]), null);
  eq("... and the first reader's own footage", M.fitFootage(CAT, ["B07", "D02"], "chase"), "m-hand");
  eq("the default: the first reader's", M.defaultFootage(CAT, ["A13", "A14"]), "chase");
  eq("... or the first reader's that is allowed", M.defaultFootage(CAT, ["A13", "B07"]), "m-hand");
  eq("allowed footage stays", M.fitFootage(CAT, ["A13"], "m-eye"), "m-eye");
  eq("footage no longer allowed: the default", M.fitFootage(CAT, ["B07"], "chase"), "m-hand");
  eq("unknown footage: the default", M.fitFootage(CAT, ["A13"], "nowhere"), "chase");
  eq("no choice: the first reader's own", M.fitFootage(CAT, ["F02"], "m-eye"), "look");
  eq("choices offered", M.footageChoices(CAT, ["B07"]).every((f) => f.kind === "clip") && M.footageChoices(CAT, ["B07"]).length > 0, true);
  eq("no choices offered", M.footageChoices(CAT, ["F06"]).length, 0);
  eq("no choice: footage is not written", write(screen(["F02"], {}, "chase")), "#F02");
  eq("footage not allowed is repaired", write(read("#B07?footage=chase").screen), "#B07");
  eq("an empty stack keeps its footage", write(read("#none?footage=m-eye").screen), "#none?footage=m-eye");
}

// ------------------------------------------------------------------------- the visitor's video
group = "upload";
{
  const UP = { id: "upload", label: "Your video", kind: "upload", clip: "", fps: 30, aspect: 9 / 16 };
  const U = M.withUpload(CAT, UP);
  eq("the visitor's video comes first of the footage", U.footage[0]?.id, "upload");
  eq("... once, whatever was there before", M.withUpload(U, { ...UP, aspect: 1 }).footage.filter((f) => f.kind === "upload").length, 1);
  eq("... and taken out again", M.withUpload(U, null).footage.some((f) => f.kind === "upload"), false);
  eq("the effects are the same", U.effects.length, CAT.effects.length);
  eq("nothing applied: every kind, the video first", M.footageKinds(U, []), ["upload", "reel", "clip"]);
  eq("a shader effect takes it", M.footageKinds(U, ["A13"]), ["upload", "reel", "clip"]);
  eq("one that takes clips only takes it", M.footageKinds(U, ["B07"]), ["upload", "clip"]);
  eq("two with no site footage in common: the video alone", M.footageKinds(U, ["B07", "D02"]), ["upload"]);
  eq("... without a video: no choice, as before", M.footageKinds(CAT, ["B07", "D02"]), null);
  eq("a subject of its own does not take it", M.footageKinds(U, ["F02"]), null);
  eq("... and says why", M.noFootageWhy(U, ["F02"]), "own");
  eq("... no kind in common says so", M.noFootageWhy(CAT, ["B07", "D02"]), "none");
  eq("the video asked for is shown", M.fitFootage(U, ["A13"], "upload"), "upload");
  eq("the default is still the site's own footage", M.defaultFootage(U, ["A13"]), "chase");
  eq("... and an empty stack's", M.defaultFootage(U, []), M.FOOTAGE[0].id);
  eq("... unless only the video fits", M.defaultFootage(U, ["B07", "D02"]), "upload");
  eq("a subject of its own: the site's footage, not the video", M.fitFootage(U, ["F02"], "upload") !== "upload", true);
  eq("the video in the choices, first", M.footageChoices(U, ["A13"])[0]?.id, "upload");
  eq("the address names it", M.writeAddress(U, { ids: ["A13"], params: {}, selected: "A13", footage: "upload" }), "#A13?footage=upload");
  eq("an address that names it, without a video: the default", read("#A13?footage=upload")?.screen.footage, "chase");
  eq("... with one: the video", M.readAddress(U, "#A13?footage=upload")?.screen.footage, "upload");

  // the export's sizes and the words for times
  eq("a wide picture: the long side across", M.exportSize(1280, 16 / 9), { width: 1280, height: 720 });
  eq("a tall one: the long side down", M.exportSize(1920, 9 / 16), { width: 1080, height: 1920 });
  eq("the short side rounded to even", M.exportSize(640, 752 / 560), { width: 640, height: 476 });
  eq("an odd shape: even", M.exportSize(960, 1.37), { width: 960, height: 700 });
  eq("the first size from the quality", [M.qualityLong("fast"), M.qualityLong("sharp"), M.qualityLong("custom")], [640, 1920, 1280]);
  eq("a clock", [M.clock(0), M.clock(4.04), M.clock(62.55), M.clock(120)], ["0:00.0", "0:04.0", "1:02.5", "2:00.0"]);
  eq("a limit in words", [M.lengthWords(120), M.lengthWords(90), M.lengthWords(45)], ["2 min", "1 min 30 s", "45 s"]);
  eq("time left", [M.timeLeft(0.2), M.timeLeft(42), M.timeLeft(61.5)], ["0:01", "0:42", "1:02"]);
}

// ------------------------------------------------------------------ the footage stays (main.tsx)
// The shell keeps the footage the visitor has and shows every stack on it (fitFootage); a stack that
// cannot use it is shown on its own, with the reason (standInWhy), and the picture comes back by itself.
group = "the footage stays";
{
  const UP = { id: "upload", label: "Your video", kind: "upload", clip: "", fps: 30, aspect: 9 / 16 };
  const U = M.withUpload(CAT, UP);
  eq("on it: no reason", M.standInWhy(CAT, ["A13"], "m-eye"), null);
  eq("nothing wanted: no reason", M.standInWhy(CAT, ["F02"], null), null);
  eq("an empty stack takes any", M.standInWhy(CAT, [], "m-eye"), null);
  eq("a picture of its own", M.standInWhy(CAT, ["F02"], "m-eye"), "F02 Wheel draws its own picture. The footage you chose comes back with the next filter that takes footage.");
  eq("... with filters after it", M.standInWhy(CAT, ["F02", "C02"], "chase"), "F02 Wheel draws its own picture. The footage you chose comes back with the next filter that takes footage.");
  eq("a kind it does not take", M.standInWhy(CAT, ["B07"], "chase"), "B07 Clip only cannot be shown on the footage you chose. The footage you chose comes back when the filters can use it.");
  eq("... named: the reader that cannot", M.standInWhy(CAT, ["A13", "B07"], "chase"), "B07 Clip only cannot be shown on the footage you chose. The footage you chose comes back when the filters can use it.");
  eq("film filters after shaders do not read it", M.standInWhy(CAT, ["A13", "C02"], "m-eye"), null);
  eq("the visitor's video, on a picture of its own", M.standInWhy(U, ["F02"], "upload"), "F02 Wheel draws its own picture. Your video comes back with the next filter that takes footage.");
  eq("... taken by anything that takes footage", M.standInWhy(U, ["B07", "D02"], "upload"), null);
  eq("footage no longer there: no reason", M.standInWhy(CAT, ["A13"], "upload"), null);

  // the visitor's footage through a walk of stacks: on it wherever it can be, the stack's own elsewhere, back by itself
  const walk = [
    [["A13"], "m-eye", null],
    [["A13", "B01"], "m-eye", null],
    [["B01"], "look", "cannot"],
    [["F02"], "look", "own"],
    [["A14"], "m-eye", null],
    [["B07"], "m-eye", null],
    [["D02"], "chase", "cannot"],
    [[], "m-eye", null],
  ];
  for (const [ids, shown, why] of walk) {
    const w = M.standInWhy(CAT, ids, "m-eye");
    eq(`m-eye chosen, ${ids.join("+") || "nothing"} applied: shown on`, M.fitFootage(CAT, ids, "m-eye"), shown);
    check(`... the reason (${why ?? "none"})`, why === null ? w === null : why === "own" ? /draws its own picture/.test(w ?? "") : /cannot be shown on the footage you chose/.test(w ?? ""), `got ${w}`);
  }

  // the address: footage= written exactly when the picture's footage is not what the link without it opens on, and read back
  const strip = (h) => h.replace(/([?&])footage=[^&]*(&|$)/, (m, a, b) => (b ? a : "")).replace(/[?&]$/, "");
  let trips = 0;
  for (const cat of [CAT, U]) {
    for (let k = 0; k < 400; k++) {
      const { ids } = M.arrange(cat, Array.from({ length: Math.floor(rnd() * 4) }, () => pick(IDS)));
      const want = pick(cat.footage).id;
      const s = { ids, params: {}, selected: ids[ids.length - 1] ?? null, footage: M.fitFootage(cat, ids, want) };
      const h = M.writeAddress(cat, s);
      const back = M.readAddress(cat, h);
      const without = M.readAddress(cat, strip(h) === "#" ? "#none" : strip(h));
      const named = /[?&]footage=/.test(h);
      check(`${h} (${want} chosen): read back on its footage`, back?.screen.footage === s.footage, `read back on ${back?.screen.footage}, shown on ${s.footage}`);
      check(`${h}: footage= written exactly when the link without it opens on other footage`, named === (without?.screen.footage !== s.footage), `without it: ${strip(h)} opens on ${without?.screen.footage}`);
      trips++;
    }
  }
  check("round trips made", trips === 800);
}

// ------------------------------------------------------------------------------------- the values
group = "values";
{
  const p = (id, key) => EFFECTS.find((e) => e.id === id).params.find((x) => x.key === key);
  const track = p("A13", "track"), x = p("B07", "x"), speed = p("D01", "speed"), free = p("D01", "free");
  eq("off the step: snapped", M.snap(track, 0.6371), 0.64);
  eq("above the range: the maximum", M.snap(track, 5), 1);
  eq("below the range: the minimum", M.snap(track, -3), 0);
  eq("not a number: the default", M.snap(track, NaN), 0.3);
  eq("a minimum with more decimals than the step", [M.decimals(x), M.snap(x, 0.62), M.snap(x, 0.99), M.snap(x, 1)], [2, 0.65, 0.95, 1]);
  eq("half way between two steps: the upper", [M.snap(x, 0.5), M.snap(track, 0.305), M.snap(speed, 0.125)], [0.55, 0.31, 0.25]);
  eq("negative ranges", [M.snap(speed, 0.3), M.snap(speed, -1.9), M.snap(speed, -0.13)], [0.25, -2, -0.25]);
  eq("no step: a hundredth of the range", [M.stepOf(free), M.snap(free, 1.234)], [0.03, 1.23]);
  eq("shown with the step's decimals", [M.showValue(track, 0.3), M.showValue(speed, -2), M.showValue(x, 0.05)], ["0.30", "-2.00", "0.05"]);
  eq("written short", [M.addressValue(track, 0.3), M.addressValue(speed, -2), M.addressValue(p("A13", "tape"), true)], ["0.3", "-2", "1"]);
  eq("a step at a time", [M.stepped(track, 0.3, 1), M.stepped(track, 0.3, -10), M.stepped(track, 0.99, 10), M.stepped(track, 0.305, 1)], [0.31, 0.2, 1, 0.32]);
  eq("a place on the bar", [M.atFraction(track, 0.5), M.atFraction(track, 1.2), M.atFraction(track, -1), M.fraction(track, 0.25)], [0.5, 1, 0, 0.25]);
  for (const [raw, want] of [["0.4", 0.4], [" 0.4 ", 0.4], ["1e-1", 0.1], ["abc", null], ["", null], ["Infinity", null], ["-Infinity", null], ["NaN", null], ["0x10", 1], ["7", 1], ["-0", 0]])
    eq(`typed or linked "${raw}"`, M.coerce(track, raw), want);
  for (const [raw, want] of [["yes", null], ["TRUE", true], ["off", false], ["0", false], ["2", null]]) eq(`switch "${raw}"`, M.coerce(p("A13", "tape"), raw), want);
  for (const [raw, want] of [["scale", "scale"], ["SCALE", "scale"], ["nope", null], ["", null]]) eq(`choice "${raw}"`, M.coerce(p("A13", "mode"), raw), want);
  eq("an off-step link is written back on the step", write(read("#A13?track=0.6371").screen), "#A13?track=0.64");
  eq("an out-of-range link is written back clamped", write(read("#A13?track=7&mode=scale").screen), "#A13?track=1&mode=scale");
  eq("a value that is not one is dropped", write(read("#A13?track=abc&mode=nope&tape=maybe").screen), "#A13");
  eq("remembered settings of the wrong type are not used", M.settingsOf(EFFECTS[0], { track: "0.5", mode: 3, tape: "1", other: 1 }), { track: 0.3, mode: "lens", tape: false });
  eq("remembered settings off the step are snapped", M.settingsOf(EFFECTS[0], { track: 0.123456 }), { track: 0.12, mode: "lens", tape: false });
  eq("a value at the default is not written", write(screen(["A13"], { A13: { track: 0.3000001 } })), "#A13");
}

// ------------------------------------------------------------------------------------ the address
group = "address";
{
  let r;
  eq("several: in the order of application, with their ids", write(screen(["A13", "C02"], { A13: { track: 0.6 }, C02: { amount: 4 } }, "chase", "A13")), "#A13+C02?A13.track=0.6&C02.amount=4&sel=A13");
  r = read("#A13+C02?A13.track=0.6&C02.amount=4&sel=A13");
  eq("... read back", [r.screen.ids, r.screen.selected, r.screen.params.A13.track, r.screen.params.C02.amount], [["A13", "C02"], "A13", 0.6, 4]);
  eq("the last layer selected: sel is not written", write(screen(["A13", "C02"], {}, "chase", "C02")), "#A13+C02");
  eq("an empty stack", write(screen([], {}, "look")), "#none");
  r = read("#none");
  eq("#none: an empty stack", [r?.screen.ids, r?.screen.selected], [[], null]);
  eq("a stack in the wrong order is repaired", [write(read("#C02+A13").screen), codes(read("#C02+A13").whys)], ["#A13+C02", ["before-filters"]]);
  eq("a shader effect after a first-only effect is dropped", [write(read("#F05+A13").screen), codes(read("#F05+A13").whys)], ["#F05", ["shader-refused"]]);
  eq("a first-only effect after a shader effect is dropped", [write(read("#A13+F05").screen), codes(read("#A13+F05").whys)], ["#A13", ["first-refused"]]);
  eq("the settings of a dropped effect are dropped", write(read("#A13+F05?F05.n=5&A13.track=0.5").screen), "#A13?track=0.5");
  eq("an unknown id is dropped", [write(read("#ZZ9+A13").screen), codes(read("#ZZ9+A13").whys)], ["#A13", ["unknown"]]);
  eq("only unknown ids: nothing to show", read("#ZZ9"), null);
  eq("no address: nothing", [read(""), read("#"), read("#  ")], [null, null, null]);
  eq("a key with no id goes to the first effect that has it", read("#A13+C02?amount=5").screen.params.C02.amount, 5);
  eq("... the first of two", read("#A14+C02?amount=5").screen.params.A14.amount, 5);
  eq("a setting of an effect not in the stack is dropped", write(read("#A13?C02.amount=5").screen), "#A13");
  eq("sel of an effect not in the stack is dropped", read("#A13?sel=C02").screen.selected, "A13");
  eq("sel in another case", read("#A13+C02?sel=a13").screen.selected, "A13");
  for (const h of ["#A13+C02", "#A13,C02", "#A13 C02", "#A13%2BC02", "#A13%20C02", "#a13+c02", "#A13++C02+"]) eq(`separators: ${h}`, read(h)?.screen.ids, ["A13", "C02"]);
  eq("a link encoded whole", read("#A13%3Ftrack%3D0.6")?.screen.params.A13.track, 0.6);
  eq("a repeated key: the last", read("#A13?track=0.4&track=0.5").screen.params.A13.track, 0.5);

  // round trips: address -> state -> address, for many stacks
  let trips = 0, bad = 0;
  const firstBad = [];
  for (let n = 0; n < 1500; n++) {
    const { ids } = M.arrange(CAT, Array.from({ length: Math.floor(rnd() * 6) }, () => pick(IDS)));
    const params = {};
    for (const id of ids) {
      const e = EFFECTS.find((x) => x.id === id);
      params[id] = {};
      for (const q of e.params) {
        if (rnd() < 0.4) continue;
        params[id][q.key] = q.type === "range" ? M.snap(q, q.min + rnd() * (q.max - q.min)) : q.type === "toggle" ? rnd() < 0.5 : pick(q.options).value;
      }
    }
    const choices = M.footageChoices(CAT, ids);
    const s = screen(ids, params, choices.length ? pick(choices).id : M.defaultFootage(CAT, ids), ids.length ? pick(ids) : null);
    const a = write(s);
    const back = read(a);
    trips++;
    const same =
      back &&
      JSON.stringify(back.screen.ids) === JSON.stringify(ids) &&
      back.screen.selected === s.selected &&
      back.screen.footage === s.footage &&
      ids.every((id) => EFFECTS.find((x) => x.id === id).params.every((q) => M.sameValue(q, back.screen.params[id][q.key], M.settingsOf(EFFECTS.find((x) => x.id === id), params[id])[q.key]))) &&
      write(back.screen) === a &&
      back.whys.length === 0;
    if (!same) {
      bad++;
      if (firstBad.length < 3) firstBad.push(`${a} -> ${JSON.stringify(back?.screen)}`);
    }
  }
  check(`${trips} round trips of state -> address -> state -> address`, bad === 0, firstBad.join("\n      "));
}

// ----------------------------------------------------------------------------------- malformed
group = "malformed";
{
  const cases = [
    ["#A13?track=%E0%A4%A", ["A13"]],
    ["#%E0%A4%A", null],
    ["#A13+%ZZ", ["A13"]],
    ["#A13+%", ["A13"]],
    ["#???", []],
    ["#+++", []],
    ["#?&&==&", []],
    ["#A13?=&&=&track", ["A13"]],
    ["#A13?A13.=1&.track=1&A13..track=2", ["A13"]],
    ["#A13?track=0.5#C02", ["A13"]],
    ["#A13?%E0=1&track%=2", ["A13"]],
    ["#A13?footage=%00", ["A13"]],
    ["#A13?sel=%FF", ["A13"]],
    ["#😀+A13", ["A13"]],
    ["#A13\u0000C02", null],
    ["#__proto__+constructor+A13", ["A13"]],
    ["#A13?__proto__=1&constructor.x=2&toString=3", ["A13"]],
    [`#${"A13+".repeat(3000)}`, ["A13"]],
    [`#A13?${"track=0.5&".repeat(3000)}`, ["A13"]],
  ];
  for (const [h, want] of cases) {
    const r = noThrow(`reading ${JSON.stringify(h.slice(0, 40))}`, () => read(h));
    if (!r.ok) continue;
    eq(`${JSON.stringify(h.slice(0, 40))}: what it shows`, r.value ? r.value.screen.ids : null, want);
    if (r.value) {
      const again = write(r.value.screen);
      eq(`${JSON.stringify(h.slice(0, 40))}: written back, it reads the same`, write(read(again).screen), again);
    }
  }
  eq("#A13?__proto__=1 leaves its settings plain", Object.keys(read("#A13?__proto__=1&constructor=2").screen.params.A13), ["track", "mode", "tape"]);

  // anything at all: never throws, and what it shows keeps the rules and is written back stably
  const alphabet = ["A13", "a14", "C02", "F05", "F02", "B07", "zz", "+", ",", " ", "?", "&", "=", ".", "%", "%2B", "%3F", "%E0", "#", "track", "footage", "sel", "none", "0.5", "-1", "1e9", "x", "😀", "\u0000"];
  let thrown = 0, broken = 0, unstable = 0;
  const firstBad = [];
  for (let n = 0; n < 5000; n++) {
    const h = "#" + Array.from({ length: Math.floor(rnd() * 14) }, () => pick(alphabet)).join("");
    let r;
    try {
      r = read(h);
    } catch (e) {
      thrown++;
      if (firstBad.length < 3) firstBad.push(`${JSON.stringify(h)}: ${e?.message}`);
      continue;
    }
    if (!r) continue;
    if (!M.keepsRules(CAT, r.screen.ids)) broken++;
    const a = write(r.screen);
    const b = read(a);
    if (!b || write(b.screen) !== a) {
      unstable++;
      if (firstBad.length < 3) firstBad.push(`${JSON.stringify(h)} -> ${a} -> ${b ? write(b.screen) : "null"}`);
    }
  }
  check("5000 random addresses: none throws", thrown === 0, firstBad.join("\n      "));
  eq("... what they show keeps the rules", broken, 0);
  check("... and is written back stably", unstable === 0, firstBad.join("\n      "));
  eq("parseAddress never throws on things that are not text", [M.parseAddress(CAT, undefined), M.parseAddress(CAT, null)], [null, null]);
}

// ------------------------------------------------------------------------------------ the quality
group = "quality";
{
  eq("four, smallest first", M.QUALITIES.map((q) => q.id), ["fast", "light", "standard", "sharp"]);
  eq("their labels", M.QUALITIES.map(M.qualityLabel), ["Fast · 640 × 360", "Light · 960 × 540", "Standard · 1280 × 720", "Sharp · 1920 × 1080"]);
  // each option's query, from an empty one and from each other's
  const WANT = { fast: "?w=640&k=0.25", light: "?w=960&k=0.375", standard: "", sharp: "?w=1920&k=1" };
  for (const [id, q] of Object.entries(WANT)) {
    eq(`${id}: its query`, M.withQuality("", id), q);
    for (const from of Object.values(WANT)) eq(`${id} from "${from}"`, M.withQuality(from, id), q);
    // and back: the query reads as that option
    eq(`"${q}" reads as ${id}`, M.qualityOf(q), id);
    eq(`"${q.replace(/^\?/, "")}" (no ?) reads as ${id}`, M.qualityOf(q.replace(/^\?/, "")), id);
  }
  // round trips with other keys in the query: they are kept as they were, in their order, the hash is not the query's business
  const OTHERS = ["?debug=1", "?a=b%20c&x", "?footage=chase&k2=3", "?w2=1&ss=2&kk=0.5"];
  for (const o of OTHERS)
    for (const id of Object.keys(WANT)) {
      const q = M.withQuality(o, id);
      eq(`${id} keeps "${o}"`, q, `${o}${WANT[id] ? `&${WANT[id].slice(1)}` : ""}`);
      eq(`${id} with "${o}" reads back`, M.qualityOf(q), id);
    }
  // the quality keys anywhere among others, and in any order
  eq("keys in another order, among others", M.qualityOf("?debug=1&k=0.25&w=640"), "fast");
  eq("replacing them keeps the rest in place", M.withQuality("?debug=1&k=0.25&w=640&z=9", "sharp"), "?debug=1&z=9&w=1920&k=1");
  // s is no option's any more: an address that carries it (Fast and Light gave it once) is custom, and choosing drops it
  eq("an old Fast address (?w=640&k=0.25&s=0.5) is custom", M.qualityOf("?w=640&k=0.25&s=0.5"), "custom");
  eq("an old Light address (?w=960&k=0.375&s=0.75) is custom", M.qualityOf("?w=960&k=0.375&s=0.75"), "custom");
  eq("Fast chosen from an old Fast address drops s", M.withQuality("?w=640&k=0.25&s=0.5", "fast"), "?w=640&k=0.25");
  eq("Light chosen from an old one drops s, keeps the rest", M.withQuality("?s=0.75&debug=1&k=0.375&w=960", "light"), "?debug=1&w=960&k=0.375");
  eq("Standard chosen from s alone", M.withQuality("?s=0.5", "standard"), "");
  for (const q of M.QUALITIES) eq(`${q.id} gives no s`, "s" in q.query, false);
  eq("an old Sharp link (?k=1&w=1920)", M.qualityOf("?k=1&w=1920"), "sharp");
  eq("numbers written otherwise (.25, 640.0)", M.qualityOf("?w=640.0&k=.25"), "fast");
  eq("an encoded key (%77 is w)", M.qualityOf("?%77=1920&k=1"), "sharp");
  // custom: anything that is not exactly one of the four
  for (const q of ["?w=1280", "?w=1920", "?k=1", "?s=0.5", "?w=640", "?w=640&k=0.25&s=0.75", "?w=640&k=0.25&s=", "?w=1920&k=1&s=1", "?w=&k=1", "?w=1920&k=1&w=1920", "?w=abc&k=1", "?w=960&k=0.375&k=1"])
    eq(`"${q}" is custom`, M.qualityOf(q), "custom");
  eq("nothing is standard", M.qualityOf(""), "standard");
  eq("a bare ? is standard", M.qualityOf("?"), "standard");
  eq("other keys only are standard", M.qualityOf("?debug&x=1"), "standard");
  eq("custom replaced by an option", M.withQuality("?w=1280&x=1&s=2", "light"), "?x=1&w=960&k=0.375");
  eq("custom replaced by standard", M.withQuality("?w=1280&x=1&s=2", "standard"), "?x=1");
}

// ----------------------------------------------------------------------------- the real lists
// Both sides' lists, if they load in node (the engine's effects.ts and the reel's meta.ts import no
// drawing; the reel's index does). Each is checked on its own if the other does not load.
group = "real lists";
{
  const real = [];
  const notes = [];
  const tryLoad = async (name, contents, pickList) => {
    try {
      const list = pickList(await load(contents));
      if (Array.isArray(list) && list.length) {
        real.push(...list);
        notes.push(`${name} ${list.length}`);
      } else notes.push(`${name}: empty`);
    } catch (e) {
      notes.push(`${name}: does not load in node now (${String(e?.message ?? e).split("\n")[0].slice(0, 50)})`);
    }
  };
  await tryLoad("engine", `export { ENGINE_EFFECTS } from "./engine/effects";`, (m) => m.ENGINE_EFFECTS?.map(({ build, recipe, transition, ...meta }) => meta));
  await tryLoad("reel", `export { EFFECTS } from "./reel/meta";`, (m) => m.EFFECTS);
  groups.set(group, { checks: 0, failed: 0, note: notes.join(", ") });
  if (real.length) {
    const cat = M.makeCatalog(real, M.FOOTAGE);
    const ids = cat.effects.map((e) => e.id);
    eq("no two effects share an id", cat.effects.length, real.length);
    eq("no setting is named like the address's own keys (it would be written with its id)", real.flatMap((e) => e.params.filter((q) => ["footage", "sel"].includes(q.key) || q.key.includes(".")).map((q) => `${e.id}.${q.key}`)), []);
    eq("every effect's own footage is one of the table's", real.filter((e) => !cat.footageById.has(e.footage)).map((e) => e.id), []);
    eq("every effect's own footage is of a kind it takes", real.filter((e) => e.footageKinds.length && !e.footageKinds.includes(cat.footageById.get(e.footage)?.kind)).map((e) => e.id), []);
    eq("only film filters are first-only", real.filter((e) => e.first && e.renderer !== "reel").map((e) => e.id), []);

    // every value a control can set, written and read back, is the same value
    let bad = 0, values = 0;
    const firstBad = [];
    for (const e of real) {
      for (const q of e.params) {
        const vs = q.type === "range" ? [q.min, q.max, q.value, M.snap(q, (q.min + q.max) / 2), M.stepped(q, q.value, 1), M.stepped(q, q.value, -3), M.atFraction(q, 0.37)] : q.type === "toggle" ? [true, false] : q.options.map((o) => o.value);
        for (const v of vs) {
          values++;
          const s = { ids: [e.id], selected: e.id, params: { [e.id]: { [q.key]: v } }, footage: M.defaultFootage(cat, [e.id]) };
          const a = M.writeAddress(cat, s);
          const b = M.readAddress(cat, a);
          const ok = b && M.sameValue(q, b.screen.params[e.id][q.key], M.settingsOf(e, s.params[e.id])[q.key]) && M.writeAddress(cat, b.screen) === a;
          if (!ok) {
            bad++;
            if (firstBad.length < 3) firstBad.push(`${e.id}.${q.key}=${v}: ${a}`);
          }
        }
      }
    }
    check(`${real.length} effects, ${values} values at their ends, defaults and steps survive the address`, bad === 0, firstBad.join("\n      "));

    // random stacks of the real effects: kept to the rules, and round trips of their addresses
    let broken = 0, trips = 0, badTrips = 0;
    const tripBad = [];
    for (let n = 0; n < 1500; n++) {
      const { ids: stack } = M.arrange(cat, Array.from({ length: Math.floor(rnd() * 7) }, () => pick(ids)));
      const r = M.insert(cat, stack, pick(ids), Math.floor(rnd() * (stack.length + 1)));
      if (!M.keepsRules(cat, stack) || !M.keepsRules(cat, r.ids)) broken++;
      const params = {};
      for (const id of stack) {
        params[id] = {};
        for (const q of cat.byId.get(id).params) params[id][q.key] = q.type === "range" ? M.atFraction(q, rnd()) : q.type === "toggle" ? rnd() < 0.5 : pick(q.options).value;
      }
      const choices = M.footageChoices(cat, stack);
      const s = { ids: stack, selected: stack.length ? pick(stack) : null, params, footage: choices.length ? pick(choices).id : M.defaultFootage(cat, stack) };
      const a = M.writeAddress(cat, s);
      const b = M.readAddress(cat, a);
      trips++;
      const ok = b && JSON.stringify(b.screen.ids) === JSON.stringify(stack) && b.screen.selected === s.selected && b.screen.footage === s.footage && M.writeAddress(cat, b.screen) === a && !b.whys.length;
      if (!ok) {
        badTrips++;
        if (tripBad.length < 3) tripBad.push(`${a} -> ${b ? M.writeAddress(cat, b.screen) : "null"}`);
      }
    }
    eq("1500 random stacks of them keep the rules", broken, 0);
    check(`${trips} round trips of their addresses`, badTrips === 0, tripBad.join("\n      "));

    // the first screen: the owner's five layers, the glitch selected, on the eye, every setting at its
    // default but the portable set's Closer, at 0 (the filter's own default stays 0.6); the bare
    // address opens it, it writes the bare address, and Reset on its layers keeps it
    group = "the first screen";
    const H = M.HOME;
    const home = M.homeScreen(cat);
    const UPLOAD = { id: "upload", label: "Your video", kind: "upload", clip: "", fps: 30, aspect: 16 / 9 };
    const shape = (s) => s && [s.ids.join("+"), s.selected, s.footage];
    const closerOf = (s) => s?.params?.E03?.closer;
    eq("what it is", [H.ids.join("+"), H.selected, H.footage, JSON.stringify(H.params)], ["A08+A13+E03+D04+C08", "D04", "m-eye", '{"E03":{"closer":0}}']);
    eq("the real lists can show it", shape(home), [H.ids.join("+"), H.selected, H.footage]);
    if (home) {
      const e03 = cat.byId.get("E03"), closer = e03.params.find((q) => q.key === "closer");
      eq("it keeps the rules as it is (nothing to repair, nothing to say)", [M.arrange(cat, home.ids).ids.join("+"), codes(M.arrange(cat, home.ids).whys), M.keepsRules(cat, home.ids)], [H.ids.join("+"), [], true]);
      eq("its footage is one the stack takes, and not the stack's own default", [M.fitFootage(cat, home.ids, H.footage), M.defaultFootage(cat, home.ids) !== H.footage], [H.footage, true]);
      eq("every setting at its default but E03's Closer, at 0", home.ids.filter((id) => JSON.stringify(home.params[id]) !== JSON.stringify({ ...M.defaultsOf(cat.byId.get(id)), ...(id === "E03" ? { closer: 0 } : {}) })), []);
      eq("E03's own Closer is still 0.6 (a portable set added anywhere else opens there)", [closer?.value, M.defaultsOf(e03).closer, M.settingsOf(e03, undefined).closer], [0.6, 0.6, 0.6]);
      eq("its address is the bare one", M.writeAddress(cat, home), "");
      eq("its stack with E03's Closer written out at 0 opens it, and writes the bare address", (() => {
        const r = M.readAddress(cat, "#A08+A13+E03+D04+C08?E03.closer=0&sel=D04&footage=m-eye");
        return [shape(r?.screen), closerOf(r?.screen), r && M.writeAddress(cat, r.screen)];
      })(), [shape(home), 0, ""]);
      for (const h of ["", "#", "#  "]) {
        const r = M.readAddress(cat, h);
        eq(`"${h}" opens it, saying nothing`, [shape(r?.screen), r?.whys.length, r && M.writeAddress(cat, r.screen)], [shape(home), 0, ""]);
      }
      eq("the settings of filters not in the stack do not change it", M.writeAddress(cat, { ...home, params: { ...home.params, A01: { amount: 0.1 } } }), "");
      eq("a default written out is still a default", M.writeAddress(cat, { ...home, params: { ...home.params, D04: { ...home.params.D04, amount: 1 } } }), "");
      eq("with a visitor's video in the page: the same", [M.writeAddress(M.withUpload(cat, UPLOAD), home), shape(M.readAddress(M.withUpload(cat, UPLOAD), "")?.screen)], ["", shape(home)]);
      // one thing changed: a real address, which opens exactly that again
      const d04 = cat.byId.get("D04").params.find((q) => q.key === "amount");
      const changed = [
        ["another layer selected", { ...home, selected: "A13" }],
        ["the last layer selected", { ...home, selected: "C08" }],
        ["other footage", { ...home, footage: "m-hand" }],
        ["the stack's own footage", { ...home, footage: M.defaultFootage(cat, home.ids) }],
        ["a setting moved a step", { ...home, params: { ...home.params, D04: { ...home.params.D04, amount: M.stepped(d04, d04.value, -1) } } }],
        ["a layer taken off", { ...home, ids: home.ids.filter((id) => id !== "C08") }],
        ["two layers swapped", { ...home, ids: ["A13", "A08", "E03", "D04", "C08"] }],
        ["the visitor's video", { ...home, footage: M.UPLOAD }],
        ["E03's Closer at its own default (0.6)", { ...home, params: { ...home.params, E03: M.defaultsOf(e03) } }],
        ["E03's Closer a step from 0", { ...home, params: { ...home.params, E03: { ...home.params.E03, closer: M.stepped(closer, 0, 1) } } }],
      ];
      for (const [what, s] of changed) {
        const c = what === "the visitor's video" ? M.withUpload(cat, UPLOAD) : cat;
        const a = M.writeAddress(c, s);
        const b = a ? M.readAddress(c, a) : null;
        eq(`${what}: a real address that opens it again`, [a !== "" && a.startsWith("#"), shape(b?.screen), closerOf(b?.screen), b && M.writeAddress(c, b.screen) === a], [true, shape(s), M.settingsOf(e03, s.params.E03).closer, true]);
      }
      // Reset: the first screen's layers go back to the first screen's settings, whatever the footage
      // and the selection; any other stack, a portable set in it included, to the filters' defaults
      const moved = { ...home.params, D04: { ...home.params.D04, amount: M.stepped(d04, d04.value, -1) }, E03: { ...home.params.E03, closer: 0.8 } };
      eq("Reset on its layers gives its settings, and the bare address again", [JSON.stringify(M.resetParams(cat, home.ids)), M.writeAddress(cat, { ...home, params: { ...moved, ...M.resetParams(cat, home.ids) } })], [JSON.stringify(home.params), ""]);
      eq("Reset on its layers on other footage or with another selected: its settings still, written out", [closerOf({ params: M.resetParams(cat, home.ids) }), M.writeAddress(cat, { ...home, footage: "m-hand", selected: "A13", params: { ...moved, ...M.resetParams(cat, home.ids) } })], [0, "#A08+A13+E03+D04+C08?E03.closer=0&sel=A13&footage=m-hand"]);
      eq("Reset on other stacks with a portable set: its own default, 0.6", [["E03"], ["A13", "E03"], ["A08", "A13", "E03", "D04"], ["A13", "A08", "E03", "D04", "C08"]].map((ids) => M.resetParams(cat, ids).E03.closer), [0.6, 0.6, 0.6, 0.6]);
      eq("Reset gives every layer of a stack and nothing else", Object.keys(M.resetParams(cat, ["A13", "Z99", "C02"])).join("+"), "A13+C02");
      // a catalog without one of its filters, or whose portable set has no Closer, has no first screen:
      // the bare address names nothing there, and Reset gives the defaults
      const less = M.makeCatalog(real.filter((e) => e.id !== "E03"), M.FOOTAGE);
      eq("a catalog without one of them: no first screen, the bare address nothing", [M.homeScreen(less), M.readAddress(less, ""), M.writeAddress(less, { ...home, ids: home.ids.filter((id) => id !== "E03") }) !== ""], [null, null, true]);
      const noCloser = M.makeCatalog(real.map((e) => (e.id === "E03" ? { ...e, params: e.params.filter((q) => q.key !== "closer") } : e)), M.FOOTAGE);
      eq("a catalog whose portable set has no Closer: no first screen, Reset the defaults", [M.homeScreen(noCloser), M.readAddress(noCloser, ""), JSON.stringify(M.resetParams(noCloser, home.ids).E03)], [null, null, JSON.stringify(M.defaultsOf(noCloser.byId.get("E03")))]);
    }
  }
}

// --------------------------------------------------------------------------------------- report
const rows = [...groups.entries()];
const w = Math.max(...rows.map(([n]) => n.length), 5);
console.log(`${"group".padEnd(w)}  checks  failed`);
for (const [name, g] of rows) console.log(`${name.padEnd(w)}  ${String(g.checks).padStart(6)}  ${String(g.failed).padStart(6)}${g.note ? `  ${g.note}` : ""}`);
const total = rows.reduce((n, [, g]) => n + g.checks, 0);
const failed = rows.reduce((n, [, g]) => n + g.failed, 0);
console.log(`${"all".padEnd(w)}  ${String(total).padStart(6)}  ${String(failed).padStart(6)}`);
if (failures.length) {
  console.log("\nfailures:");
  for (const f of failures.slice(0, 40)) console.log(`  ${f}`);
  if (failures.length > 40) console.log(`  ... and ${failures.length - 40} more`);
  process.exit(1);
}
console.log("\nall good");

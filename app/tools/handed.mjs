// What every engine filter of the editor hands the engine, here and in another tree of the repo, number
// by number. No browser, no canvas, no GL: like the dry run (./dry-run.mjs), nothing here makes a
// picture.
//
//   node app/tools/handed.mjs --before <dir> [--frames 120] [--only B12,B14] [--variants] [--with plays=shot]
//
// `<dir>` is another checkout of the repo (its app/ and engine/), for instance the commit before a
// change, made with `git archive <commit> app engine | tar -x -C <dir>`. The engine side's effects and
// the module that turns a frame into the engine's input (app/src/engine/frame.ts, as the page runs
// it) are bundled from both trees, in memory; each effect is built with its defaults (and with
// `--variants`, each parameter at the ends of its range, each option and each toggle the other way,
// as the dry run does) on its default footage and on one of the other kind, and every frame from 0
// to `--frames`, at the page's two scales, is turned into the engine's input by both. The pictures
// are stand-ins: a name and a frame number, so a frame of footage asked for differently is seen too.
//
// Each input is flattened into its numbers (`a.signal.uTape`, `a.video.uScan[3]`, ...) and the two
// are compared: for each effect, whether every number the earlier tree hands the engine is the same,
// which numbers are new and what values they take, and which are gone. An effect or a parameter that
// one tree has and the other does not is said so and passed over. `--with key=value[,key=value]`
// sets those parameters in this tree, on every effect that has them, before anything is built (for
// a parameter the earlier tree did not have: `--with plays=shot` holds B12 and B14 as they were).
//
// Prints one line an effect, then what differs. Exits with 0: it reports, it does not judge.
import * as esbuild from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ROOT = path.dirname(DEMO);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BEFORE = arg("before", "");
if (!BEFORE) {
  console.error("usage: node app/tools/handed.mjs --before <dir> [--frames 120] [--only B12,B14] [--variants] [--with plays=shot]");
  process.exit(2);
}
const FRAMES = Number(arg("frames", 120));
const ONLY = arg("only", "") ? new Set(arg("only", "").split(",")) : null;
const VARIANTS = process.argv.includes("--variants");
/** Parameters set in this tree on every effect that has them (`--with plays=shot`). */
const WITH = Object.fromEntries(
  arg("with", "")
    .split(",")
    .filter(Boolean)
    .map((kv) => kv.split("=")),
);
/** The page's two scales: the engine canvas 1280 px wide (Standard) and 1920 (Sharp). */
const SCALES = [1280 / 1920, 1];

// a stand-in for the page: frame.ts makes a canvas for the empty vector layer when first asked
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null, __stand: "canvas" }) };

const load = async (root) => {
  const demo = path.join(root, "app");
  const entry = `
export * as effects from "./src/engine/effects";
export * as frame from "./src/engine/frame";
export { FOOTAGE, footageById } from "./src/footage";
export { frameAt } from "../engine/machina/film";
`;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: demo, loader: "ts", sourcefile: "handed-entry.ts" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    write: false,
    logLevel: "error",
    nodePaths: [path.join(ROOT, "node_modules")],
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".png": "empty", ".jpg": "empty", ".css": "empty", ".mp4": "empty" },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
  const m = mod.exports;
  // the page's way from a frame of the page to the engine's input: `inputsAt` where the tree has it
  // (with the stacks, plan.ts planAt runs Built.frame, the stack's own frame); else as the page of a
  // tree without it did it: its Built's frame(t) where it has one (the stacks before this merge),
  // else frameAt at the frame of the shots (af1fffe). A tree with neither is not compared at all.
  let way;
  let at;
  if (typeof m.frame.inputsAt === "function") {
    way = "frame.inputsAt";
    at = m.frame.inputsAt;
  } else if (typeof m.frame.inputs === "function") {
    way = "frame.inputs, of Built.frame(t) or frameAt(shots)";
    at = (b, t, scale, photo, pictures) => m.frame.inputs(typeof b.frame === "function" ? b.frame(t) : m.frameAt(b.shots, m.effects.shotFrame(b, t)), t % 3600, scale, photo, pictures);
  } else throw new Error(`${root}: its app/src/engine/frame.ts has neither inputsAt nor inputs: there is no way to what it hands the engine`);
  return { ...m, at, way };
};

const pictures = {
  frame: (f, index) => ({ __pic: `${f.id}#${index}` }),
  before: (f, index) => ({ __pic: `${f.id}#before ${index}` }),
  started: () => true,
};
const photo = () => true;

/** An input as a map of its numbers (and the names of its pictures), by path. */
const flatten = (v, key = "", out = new Map()) => {
  if (v === null || v === undefined) out.set(key, String(v));
  else if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.set(key, v);
  else if (v.__pic) out.set(key, `picture ${v.__pic}`);
  else if (v.__stand) out.set(key, `the empty vector layer`);
  else if (ArrayBuffer.isView(v) || Array.isArray(v)) {
    if (!v.length) out.set(key, "[]");
    for (let i = 0; i < v.length; i++) flatten(v[i], `${key}[${i}]`, out);
  } else if (typeof v === "object") {
    const keys = Object.keys(v);
    if (!keys.length) out.set(key, "{}");
    for (const k of keys) flatten(v[k], key ? `${key}.${k}` : k, out);
  } else out.set(key, typeof v);
  return out;
};
/** Paths with their list indices taken out, so `uScan[0]` and `uScan[71]` are one name. */
const family = (k) => k.replace(/\[\d+\]/g, "[]");

const [old, now] = await Promise.all([load(BEFORE), load(ROOT)]);
const oldById = new Map(old.effects.ENGINE_EFFECTS.map((e) => [e.id, e]));

const variantsOf = (e, o) => {
  const base = Object.fromEntries(e.params.map((p) => [p.key, p.key in WITH ? (p.type === "range" ? Number(WITH[p.key]) : p.type === "toggle" ? WITH[p.key] === "true" : WITH[p.key]) : p.value]));
  const out = [["defaults", base, Object.fromEntries(o.params.map((p) => [p.key, p.value]))]];
  if (!VARIANTS) return out;
  for (const p of e.params) {
    // a variant is run on both only where the earlier tree has the same parameter
    if (!o.params.some((q) => q.key === p.key && q.type === p.type)) continue;
    const vals = p.type === "range" ? [p.min, p.max] : p.type === "select" ? p.options.map((x) => x.value).filter((v) => v !== p.value) : [!p.value];
    for (const v of vals) out.push([`${p.key}=${v}`, { ...base, [p.key]: v }, { ...out[0][2], [p.key]: v }]);
  }
  return out;
};
const footagesOf = (e, m) => {
  const first = m.footageById(e.footage);
  const fs = first ? [first] : [];
  for (const kind of e.footageKinds) if (!fs.some((f) => f.kind === kind)) fs.push(m.FOOTAGE.find((f) => f.kind === kind && f.id !== e.footage));
  return fs.filter(Boolean);
};

const report = [];
const t0 = Date.now();
for (const e of now.effects.ENGINE_EFFECTS) {
  if (ONLY && !ONLY.has(e.id)) continue;
  const o = oldById.get(e.id);
  if (!o) {
    report.push({ id: e.id, line: "new: the earlier tree has no such effect" });
    continue;
  }
  const changed = new Map(); // path family -> { n, example }
  const added = new Map(); // path family -> Set of values
  const gone = new Map(); // path family -> Set of values
  const notes = [];
  let frames = 0;
  const footages = footagesOf(e, now).filter((f) => {
    const ok = o.footageKinds.includes(f.kind);
    if (!ok) notes.push(`not compared on ${f.id} (the earlier tree does not show it on a ${f.kind})`);
    return ok;
  });
  const oldFootages = footagesOf(o, old).filter((f) => !e.footageKinds.includes(f.kind));
  for (const f of oldFootages) notes.push(`the earlier tree showed it on ${f.kind} footage (${f.id}); this one does not`);
  for (const f of footages) {
    const of = old.footageById(f.id);
    for (const [label, p, op] of variantsOf(e, o)) {
      let b, ob;
      try {
        b = e.build({ p, f });
        ob = o.build({ p: op, f: of });
      } catch (err) {
        notes.push(`${f.id} ${label}: build threw ${String(err?.message ?? err)}`);
        continue;
      }
      for (let t = 0; t <= FRAMES; t++)
        for (const scale of SCALES) {
          let x, y;
          try {
            x = flatten(now.at(b, t, scale, photo, pictures));
          } catch (err) {
            notes.push(`${f.id} ${label} t=${t}: threw ${String(err?.message ?? err)}`);
            break;
          }
          y = flatten(old.at(ob, t, scale, photo, pictures));
          frames++;
          for (const [k, v] of x) {
            if (!y.has(k)) {
              const fam = family(k);
              if (!added.has(fam)) added.set(fam, new Set());
              if (added.get(fam).size < 6) added.get(fam).add(JSON.stringify(v));
            } else if (y.get(k) !== v) {
              const fam = family(k);
              const c = changed.get(fam) ?? { n: 0, example: `${f.id} ${label} t=${t} scale ${scale.toFixed(3)}: ${JSON.stringify(y.get(k))} -> ${JSON.stringify(v)} (${k})` };
              c.n++;
              changed.set(fam, c);
            }
          }
          for (const [k, v] of y)
            if (!x.has(k)) {
              const fam = family(k);
              if (!gone.has(fam)) gone.set(fam, new Set());
              if (gone.get(fam).size < 6) gone.get(fam).add(JSON.stringify(v));
            }
        }
    }
  }
  const paramsGone = o.params.filter((q) => !e.params.some((p) => p.key === q.key)).map((q) => q.key);
  const paramsNew = e.params.filter((p) => !o.params.some((q) => q.key === p.key)).map((p) => p.key);
  if (paramsGone.length || paramsNew.length) notes.push(`parameters: ${paramsGone.length ? `gone ${paramsGone.join(", ")}` : ""}${paramsGone.length && paramsNew.length ? "; " : ""}${paramsNew.length ? `new ${paramsNew.join(", ")}` : ""}`);
  // an effect none of whose frames could be run is not "the same": it was not compared
  const line = !frames ? "NOT COMPARED (no frame of it could be run)" : changed.size ? `CHANGED (${changed.size} numbers differ)` : added.size || gone.size ? "same numbers, and new ones" : "the same";
  report.push({ id: e.id, line: `${line}, ${frames} frames`, changed, added, gone, notes });
}

console.log(`what the engine is handed: ${report.length} effects, frames 0 to ${FRAMES}, ${VARIANTS ? "every variant" : "defaults"}${Object.keys(WITH).length ? ` with ${Object.entries(WITH).map(([k, v]) => `${k}=${v}`).join(", ")} where an effect has it` : ""}, scales ${SCALES.map((s) => s.toFixed(3)).join(" and ")}, ${((Date.now() - t0) / 1000).toFixed(1)} s; earlier tree ${BEFORE} (through ${old.way}), this tree through ${now.way}`);
for (const r of report) console.log(`${r.id}  ${r.line}`);
// the new numbers are the same in most effects: said once, with the effects they are in
const addedAll = new Map();
for (const r of report)
  for (const [fam, vals] of r.added ?? []) {
    const key = `${fam} = ${[...vals].join(" | ")}`;
    if (!addedAll.has(key)) addedAll.set(key, []);
    addedAll.get(key).push(r.id);
  }
if (addedAll.size) {
  console.log("\nnew numbers (path = the values seen: effects):");
  for (const [k, ids] of addedAll) console.log(`  ${k}: ${ids.length === report.length ? "all" : ids.join(" ")}`);
}
for (const r of report) {
  if (!r.changed?.size && !r.gone?.size && !r.notes?.length) continue;
  console.log(`\n${r.id}`);
  for (const [fam, c] of r.changed) console.log(`  changed ${fam} (${c.n}): e.g. ${c.example}`);
  for (const [fam, vals] of r.gone) console.log(`  gone ${fam} = ${[...vals].join(" | ")}`);
  for (const n of r.notes) console.log(`  ${n}`);
}

// Writes the catalogue of the filters, docs/filters.md (to read) and docs/filters.json (for a
// program or an agent), from the filters' own definitions: app/src/engine/effects.ts (the shader
// filters) and app/src/reel/meta.ts (the browser filters). Nothing in the two files is written by
// hand, so they cannot drift from the code.
//
//   npm run catalogue            write both files
//   node scripts/catalogue.mjs --check    exit 1 if either file is not what the code gives (npm run check runs this)
import * as esbuild from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CHECK = process.argv.includes("--check");

const entry = `
export { ENGINE_EFFECTS } from "./src/engine/effects";
export { EFFECTS as REEL_EFFECTS } from "./src/reel/meta";
export { GROUPS } from "./src/types";
export { HOME, QUALITIES } from "./src/stack";
export { FOOTAGE } from "./src/footage";
`;
const built = await esbuild.build({
  stdin: { contents: entry, resolveDir: path.join(ROOT, "app"), loader: "ts", sourcefile: "catalogue-entry.ts" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  write: false,
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".png": "empty", ".jpg": "empty", ".css": "empty", ".mp4": "empty", ".json": "json" },
});
const mod = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const { ENGINE_EFFECTS, REEL_EFFECTS, GROUPS, HOME, QUALITIES, FOOTAGE } = mod.exports;

const KIND = { engine: "shader", reel: "browser" };
const filters = [...ENGINE_EFFECTS, ...REEL_EFFECTS]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((e) => ({
    id: e.id,
    name: e.name,
    group: e.group,
    kind: KIND[e.renderer],
    about: e.about,
    ...(e.note ? { note: e.note } : {}),
    address: `#${e.id}`,
    source: e.source,
    usedIn: e.film,
    sampleFootage: e.footage,
    takesFootage: e.footageKinds.length > 0,
    ...(e.first ? { firstOnly: true } : {}),
    params: e.params.map((p) => ({
      key: p.key,
      label: p.label,
      type: p.type,
      ...(p.type === "range" ? { min: p.min, max: p.max, ...(p.step !== undefined ? { step: p.step } : {}) } : {}),
      ...(p.type === "select" ? { options: p.options.map((o) => ({ value: o.value, label: o.label })) } : {}),
      default: p.value,
      ...(p.hint ? { hint: p.hint } : {}),
    })),
  }));

const groups = GROUPS.map(([letter, title]) => ({ letter, title, count: filters.filter((f) => f.id[0] === letter).length }));
const json = {
  count: filters.length,
  shader: filters.filter((f) => f.kind === "shader").length,
  browser: filters.filter((f) => f.kind === "browser").length,
  address: "#<id>+<id>?<id>.<setting>=<value>&footage=<footage id>",
  firstScreen: HOME,
  qualities: QUALITIES.map((q) => ({ id: q.id, name: q.name, width: q.width, height: q.height })),
  sampleFootage: FOOTAGE.map((f) => ({ id: f.id, what: f.label, kind: f.kind === "reel" ? "video" : "frames", file: f.kind === "reel" ? `public/reel/clips/${f.clip}.mp4` : `public/machina/clips/${f.clip}/`, ...(f.kind === "reel" ? { from: f.t0, to: f.t1 } : { frames: f.count }), fps: f.fps })),
  groups,
  filters,
};

// ------------------------------------------------------------------------------------ the page
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const num = (v) => (typeof v === "number" ? String(Number(v.toFixed(6))) : String(v));
const range = (p) => (p.type === "range" ? `${num(p.min)} to ${num(p.max)}` : p.type === "select" ? p.options.map((o) => `\`${o.value}\` (${o.label})`).join(", ") : "on or off");
const fallback = (p) => (p.type === "toggle" ? (p.default ? "on" : "off") : `\`${num(p.default)}\``);

const md = [];
md.push(`# The filters`);
md.push("");
md.push(`<!-- Written by scripts/catalogue.mjs from the code. Do not edit: run \`npm run catalogue\`. -->`);
md.push("");
md.push(`${json.count} filters: ${json.shader} are shaders that run in the WebGL 2 engine (\`engine/\`), ${json.browser} are browser filters, React components made of SVG and CSS filters (\`app/src/reel/\`). The same list as data: [filters.json](filters.json).`);
md.push("");
md.push(`Every filter has an id, a letter for its group and a number. The id is how a filter is named everywhere: in the editor's list, in a link, in the code and in a request to an agent ("put A13 and E03 on this clip").`);
md.push("");
md.push(`| Group | What is in it | Filters |`);
md.push(`|---|---|---|`);
for (const g of groups) md.push(`| **${g.letter}** | ${g.title} | ${g.count} |`);
md.push("");
md.push(`## Stacks and addresses`);
md.push("");
md.push(`Filters stack: the first is applied to the footage, the next to the result. A stack and all its settings fit in the page's address, so a look can be saved, shared and handed to an agent as one line:`);
md.push("");
md.push("```");
md.push(`#A13                                        one filter at its defaults`);
md.push(`#A13?track=0.6&footage=chase                one filter, a setting changed, on the sample clip "chase"`);
md.push(`#A13+C02?A13.track=0.6&C02.amount=40        two filters; settings carry their filter's id`);
md.push(`#none                                       the footage as it is`);
md.push("```");
md.push("");
md.push(`Open it as \`https://www.vhs.productions/#A13+E03\`, or on your own copy as \`http://127.0.0.1:5174/#A13+E03\`. A setting is written only when it differs from its default. The rules of a stack:`);
md.push("");
md.push(`- All the shader filters of a stack make one picture. The engine is one machine (a signal, a tube, a lens, a camera), and each shader filter is a setting of that machine; where two set the same thing, the later one wins.`);
md.push(`- Shader filters always come before browser filters, which treat the picture the engine made. A shader cannot read a browser-filtered picture.`);
md.push(`- A browser filter marked "first only" below needs the footage itself, so it can only be the first of a stack, with no shader filter in it.`);
md.push("");
md.push(`"Used in" says where a filter was used in the short films these were made for, and at what settings: values that are known to look right. The films themselves are not in this repository.`);
md.push("");
for (const g of groups) {
  md.push(`## ${g.letter}. ${g.title}`);
  md.push("");
  md.push(`| Id | Name | Kind | What it does |`);
  md.push(`|---|---|---|---|`);
  for (const f of filters.filter((x) => x.id[0] === g.letter)) md.push(`| [${f.id}](#${f.id.toLowerCase()}-${f.name.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-")}) | ${cell(f.name)} | ${f.kind} | ${cell(f.about)} |`);
  md.push("");
  for (const f of filters.filter((x) => x.id[0] === g.letter)) {
    md.push(`### ${f.id} ${f.name}`);
    md.push("");
    md.push(f.about);
    md.push("");
    if (f.note) {
      md.push(`Note: ${f.note}`);
      md.push("");
    }
    md.push(`- Kind: ${f.kind === "shader" ? "shader filter (WebGL 2 engine)" : "browser filter (SVG and CSS)"}${f.firstOnly ? ", first only" : ""}${f.takesFootage ? "" : ", has a subject of its own and takes no footage"}`);
    md.push(`- Try it: [vhs.productions/${f.address}](https://www.vhs.productions/${f.address})`);
    md.push(`- Code: ${cell(f.source)}`);
    md.push(`- Used in: ${cell(f.usedIn)}`);
    md.push("");
    if (f.params.length) {
      md.push(`| Setting | Key | Values | Default | |`);
      md.push(`|---|---|---|---|---|`);
      for (const p of f.params) md.push(`| ${cell(p.label)} | \`${p.key}\` | ${cell(range(p))} | ${fallback(p)} | ${cell(p.hint ?? "")} |`);
    } else md.push(`No settings.`);
    md.push("");
  }
}
const mdText = `${md.join("\n").trimEnd()}\n`;
const jsonText = `${JSON.stringify(json, null, 2)}\n`;

const files = [
  [path.join(ROOT, "docs/filters.md"), mdText],
  [path.join(ROOT, "docs/filters.json"), jsonText],
];
if (CHECK) {
  const stale = files.filter(([file, text]) => !fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text).map(([file]) => path.relative(ROOT, file));
  if (stale.length) {
    console.error(`The catalogue is not what the code gives: ${stale.join(", ")}. Run: npm run catalogue`);
    process.exit(1);
  }
  console.log(`catalogue: docs/filters.md and docs/filters.json are what the code gives (${json.count} filters: ${json.shader} shader, ${json.browser} browser)`);
} else {
  fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
  for (const [file, text] of files) fs.writeFileSync(file, text);
  console.log(`catalogue: wrote docs/filters.md and docs/filters.json (${json.count} filters: ${json.shader} shader, ${json.browser} browser)`);
}

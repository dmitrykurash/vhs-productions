// Builds the editor for Vercel and, when asked, puts it online as the production deployment of a
// Vercel project of yours. Any other static host needs none of this: `npm run build` writes the
// whole site to app/dist.
//
//   npm run vercel                                                        build and check the output; upload nothing
//   VERCEL_SCOPE=<scope> VERCEL_PROJECT=<project> npm run vercel -- --deploy   and then deploy it to production
//   npm run vercel -- --deploy --scope <scope> --project <project>        the same, with both given here
//
// The scope (the Vercel team or account the project belongs to) and the project's name are given
// each time, from the environment or the command line: neither is written in any file of the
// repository.
//
// Once, before the first deploy, the folder is linked to the project (it writes .vercel/project.json,
// which git ignores and this script leaves alone):
//   npx --yes vercel@latest project add <project> --scope <scope>
//   npx --yes vercel@latest link --yes --project <project> --scope <scope>
//
// A project connected to this repository on GitHub needs no upload: give it the build command
// `npm run media && npm run vercel` (it writes .vercel/output itself) and leave the output folder unset.
//
// What it does:
//   1. empties .vercel/output and builds the site into .vercel/output/static (app/build.mjs, with
//      no source map; it stops if the lighter copies of the footage or the footage thumbnails are not
//      made: npm run media);
//   2. writes .vercel/output/config.json (Vercel's Build Output API, version 3): the site is public
//      (it is indexed: no X-Robots-Tag), the bundle and its CSS, whose names change with their content, are
//      cached for a year, and the footage, its thumbnails, the pictures and the fonts for 30 days (they
//      keep their names when they are made again, so they are not immutable: a returning visitor
//      gets a remade file once their copy is 30 days old), and the grain tiles, JPEGs under .png
//      names, are sent as image/jpeg (app/files.mjs: hostConfig);
//   3. refuses to go on if the output holds a source map or any file that is not the page, its bundle
//      and CSS, or one of the files the build copies (app/files.mjs);
//   4. with --deploy: `vercel deploy --prebuilt --prod` (the output as it is, built here, not on
//      Vercel), then prints the deployment's address and the production address.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { copiedFiles, DEMO, hostConfig, ROOT, SERVED_AS } from "./files.mjs";

const VERCEL = ["--yes", "vercel@latest"];

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : undefined;
};
const DEPLOY = process.argv.includes("--deploy");
const SCOPE = arg("scope") ?? process.env.VERCEL_SCOPE;
const PROJECT = arg("project") ?? process.env.VERCEL_PROJECT;
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

const VERCEL_DIR = path.join(ROOT, ".vercel");
const OUTPUT = path.join(VERCEL_DIR, "output");
const STATIC = path.join(OUTPUT, "static");

// a deploy needs to know where to go before anything is built
let link = null;
if (DEPLOY) {
  if (!SCOPE) stop("--deploy needs the Vercel scope: set VERCEL_SCOPE, or give --scope <scope>.");
  if (!PROJECT) stop("--deploy needs the Vercel project's name: set VERCEL_PROJECT, or give --project <project>.");
  const file = path.join(VERCEL_DIR, "project.json");
  if (!fs.existsSync(file))
    stop(`This folder is not linked to the Vercel project ${PROJECT}. Link it once:\n  npx --yes vercel@latest project add ${PROJECT} --scope ${SCOPE}\n  npx --yes vercel@latest link --yes --project ${PROJECT} --scope ${SCOPE}`);
  link = JSON.parse(fs.readFileSync(file, "utf8"));
  if (link.projectName && link.projectName !== PROJECT) stop(`.vercel/project.json links this folder to the project "${link.projectName}", not ${PROJECT}: not deploying.`);
}

// ---------------------------------------------------------------------------------- 1. the build
fs.rmSync(OUTPUT, { recursive: true, force: true });
const built = spawnSync(process.execPath, [path.join(DEMO, "build.mjs"), "--out", STATIC], { stdio: "inherit" });
if (built.status !== 0) stop("The build failed (above): nothing deployed.");

// ------------------------------------------------------------------------------ 2. config.json
// (app/files.mjs: the cache headers, and the grain tiles' type)
fs.writeFileSync(path.join(OUTPUT, "config.json"), `${JSON.stringify(hostConfig(), null, 2)}\n`);

// ------------------------------------------------------------------------- 3. nothing else goes up
const allowed = new Set(copiedFiles(() => {}).map((f) => f.to));
const all = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs);
    else all.push(path.relative(STATIC, abs).split(path.sep).join("/"));
  }
};
walk(STATIC);
const wrong = all.filter((f) => f.endsWith(".map") || !(f === "index.html" || /^assets\/[a-z][a-z0-9_-]*-[A-Z0-9]{8}\.(js|css)$/.test(f) || allowed.has(f)));
if (wrong.length) stop(`Not going on: the output holds files that are not part of the site:\n${wrong.map((f) => `  .vercel/output/static/${f}`).join("\n")}`);
const missing = [...allowed].filter((f) => !all.includes(f));
if (missing.length) stop(`Not going on: files the build copies are not in the output:\n${missing.map((f) => `  ${f}`).join("\n")}`);
// a file sent with a type of its own must hold that (a JPEG begins ff d8 ff)
const MAGIC = { "image/jpeg": "ffd8ff" };
const mislabelled = Object.entries(SERVED_AS).filter(([f, type]) => !MAGIC[type] || fs.readFileSync(path.join(STATIC, f)).subarray(0, MAGIC[type].length / 2).toString("hex") !== MAGIC[type]);
if (mislabelled.length) stop(`Not going on: files sent with a type of their own do not hold it:\n${mislabelled.map(([f, type]) => `  ${f} (sent as ${type})`).join("\n")}`);
const outside = fs.readdirSync(OUTPUT).filter((n) => n !== "static" && n !== "config.json");
if (outside.length) stop(`Not going on: .vercel/output holds more than static/ and config.json: ${outside.join(", ")}`);

const bytes = all.reduce((n, f) => n + fs.statSync(path.join(STATIC, f)).size, 0);
const count = (dir) => all.filter((f) => f.startsWith(dir)).length;
console.log(`output: .vercel/output/static, ${all.length} files, ${mb(bytes)} (the page, its bundle and CSS, and ${allowed.size} files of footage, thumbnails, pictures and the fonts: ${count("fonts/")} fonts, ${count("thumbs/")} thumbnails); config.json: cache headers, and ${Object.keys(SERVED_AS).length} files sent as ${[...new Set(Object.values(SERVED_AS))].join(", ")}`);
if (!DEPLOY) {
  console.log(`not deployed (no --deploy). To put it online as production: VERCEL_SCOPE=<scope> VERCEL_PROJECT=<project> npm run vercel -- --deploy`);
  process.exit(0);
}

// ------------------------------------------------------------------------------------ 4. deploy
/** Runs the Vercel CLI, showing what it says, and gives back its output. */
const vercel = (args) =>
  new Promise((resolve) => {
    const child = spawn("npx", [...VERCEL, ...args], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => {
      out += d;
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      err += d;
      process.stderr.write(d);
    });
    child.on("close", (code) => resolve({ code, out, err }));
  });

console.log(`deploying to production: project ${PROJECT}, scope ${SCOPE}`);
const run = await vercel(["deploy", "--prebuilt", "--prod", "--scope", SCOPE]);
if (run.code !== 0) stop(`vercel deploy failed (exit ${run.code}).`);
// the CLI writes a JSON summary on its output when it is not run in a terminal, and lines like
// "Production  https://…" and "Aliased  https://…" on its error stream
let url, production;
try {
  const json = JSON.parse(run.out.slice(run.out.indexOf("{"), run.out.lastIndexOf("}") + 1));
  url = json.deployment?.url;
  production = json.deployment?.productionUrl;
} catch {
  // not JSON: read the lines
}
url ??= run.err.match(/Production\s+(https:\/\/\S+)/)?.[1] ?? run.out.match(/https:\/\/[\w.-]+/)?.[0];
production ??= run.err.match(/Aliased:?\s+(https:\/\/\S+)/)?.[1];
if (!url) stop("vercel deploy printed no address.");
console.log(`\ndeployment: ${url}`);
console.log(`production: ${production ?? "(no production address reported: see the project's domains on Vercel)"}`);

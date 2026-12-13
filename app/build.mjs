// Builds the editor's site: a static folder that can be served as it is (Vercel, or any file server).
//
//   node app/build.mjs [--out <dir>] [--map] [--serve [port]]
//
//   --out    where the site is written (default app/dist, which git ignores)
//   --map    write a source map beside the bundle, for debugging on your own machine only: it holds
//            the films' source in full, so a site that goes online is built without it (the default)
//   --serve  afterwards, serve it on http://127.0.0.1:<port> (default 5174) until stopped, each file
//            with the type the host sends it as (by its name; the grain tiles, JPEGs under .png
//            names, as image/jpeg: SERVED_AS in app/files.mjs)
//
//   NO_REEL=1  build without the reel side: `./reel` is replaced by an empty side (no effects, a view
//              that draws nothing) and its esbuild plugin is not loaded
//
// The page is app/src/main.tsx bundled by esbuild into <out>/assets/ with its CSS (app-<hash>.js and
// .css, and <name>-<hash>.js for the chunks it loads itself when needed, such as the export module);
// <out>/index.html is written here. The footage and pictures the filters need are copied from public/ to the same
// paths under <out>/ (PUBLIC in app/files.mjs), and a few files from elsewhere to a folder of their
// own or, the site's icon (app/icons.mjs), to the root (MORE there); a file already there with the
// same size and time is skipped. Nothing else is
// copied. A build for the site online: app/deploy.mjs.
import * as esbuild from "esbuild";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { copiedFiles, notReadyAll, SERVED_AS } from "./files.mjs";

const DEMO = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(DEMO);
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true) : undefined;
};
const OUT = path.resolve(typeof arg("out") === "string" ? arg("out") : path.join(DEMO, "dist"));
const NO_REEL = Boolean(process.env.NO_REEL && process.env.NO_REEL !== "0");
const MAP = Boolean(arg("map"));

// The footage and pictures copied into the site, and from where: app/files.mjs. The reel's clips and
// the scratch sheet go in as the lighter copies app/media.mjs makes, and the footage thumbnails are
// app/thumbs.mjs's: without them, or with copies older than their originals or made with other
// settings, nothing is built (the originals, 13 to 19 MB a clip, are not put in their place).
const unready = notReadyAll();
if (unready) {
  console.error(unready);
  process.exit(1);
}

const t0 = Date.now();
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

// ---------------------------------------------------------------------------------- the bundle
const reelIndex = path.join(DEMO, "src/reel/index.tsx");
const reelPluginFile = path.join(DEMO, "src/reel/esbuild-plugin.mjs");

/** Without the reel side: `./reel` (from main.tsx) is an empty side. */
const noReel = {
  name: "no-reel",
  setup(build) {
    build.onResolve({ filter: /^\.\/reel(\/index(\.tsx)?)?$/ }, (a) => (path.resolve(a.resolveDir) === path.join(DEMO, "src") ? { path: "reel-stub", namespace: "no-reel" } : undefined));
    build.onLoad({ filter: /.*/, namespace: "no-reel" }, () => ({ contents: "export const EFFECTS = [];\nexport const View = () => null;\n", loader: "js" }));
  },
};

const plugins = [];
if (NO_REEL) plugins.push(noReel);
else {
  if (!fs.existsSync(reelIndex)) {
    console.error(`The reel side is not there (${path.relative(ROOT, reelIndex)}). Build with NO_REEL=1 to leave it out.`);
    process.exit(1);
  }
  if (fs.existsSync(reelPluginFile)) {
    const mod = await import(pathToFileURL(reelPluginFile).href);
    if (typeof mod.reelPlugin !== "function") {
      console.error(`${path.relative(ROOT, reelPluginFile)} does not export reelPlugin().`);
      process.exit(1);
    }
    plugins.push(mod.reelPlugin());
  }
}

const assets = path.join(OUT, "assets");
fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets, { recursive: true });

let result;
try {
  result = await esbuild.build({
    entryPoints: { app: path.join(DEMO, "src/main.tsx") },
    bundle: true,
    format: "esm",
    // the export module (and what only it uses) is a file of its own, loaded on the first upload or
    // the first press of Export: import("./export") in the page
    splitting: true,
    minify: true,
    sourcemap: MAP,
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".json": "json" },
    // the page's script is app-<hash>.js (and .css); the chunks it loads itself <name>-<hash>.js (the
    // export module's index-<hash>.js, what both share chunk-<hash>.js): the names app/deploy.mjs lets through
    entryNames: "app-[hash]",
    chunkNames: "[name]-[hash]",
    assetNames: "[name]-[hash]",
    outdir: assets,
    metafile: true,
    legalComments: "none",
    logLevel: "warning",
    plugins,
  });
} catch {
  // esbuild has printed the errors
  process.exit(1);
}

const outputs = Object.keys(result.metafile.outputs).map((p) => path.resolve(ROOT, p));
// the page's own script: the output of the entry point (the others are the chunks it loads itself)
const mainEntry = path.join(DEMO, "src/main.tsx");
const entryOut = Object.entries(result.metafile.outputs).find(([p, o]) => p.endsWith(".js") && o.entryPoint && path.resolve(ROOT, o.entryPoint) === mainEntry)?.[0];
const js = entryOut ? path.resolve(ROOT, entryOut) : outputs.find((p) => p.endsWith(".js"));
const chunks = outputs.filter((p) => p.endsWith(".js") && p !== js);
// the chunks the page's script imports only with import(): the rest come with it
const lazy = new Set(
  Object.entries(result.metafile.outputs)
    .filter(([p, o]) => p.endsWith(".js") && o.entryPoint && path.resolve(ROOT, p) !== js)
    .map(([p]) => path.resolve(ROOT, p)),
);
const css = outputs.find((p) => p.endsWith(".css"));
const rel = (p) => path.relative(OUT, p).split(path.sep).join("/");

// What the head says of the site: the number of filters is counted from the two sides' lists (as the
// page counts them: an id once), and the quality a phone starts at is the stack's Fast.
const facts = await (async () => {
  const entry = [
    `export { ENGINE_EFFECTS } from "./src/engine/effects";`,
    NO_REEL ? `export const REEL_EFFECTS = [];` : `export { EFFECTS as REEL_EFFECTS } from "./src/reel/meta";`,
    `export { QUALITIES, QUALITY_KEYS } from "./src/stack";`,
  ].join("\n");
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: DEMO, loader: "ts", sourcefile: "build-facts.ts" },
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
  new Function("module", "exports", "require", out.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
  const ids = new Set([...mod.exports.ENGINE_EFFECTS, ...mod.exports.REEL_EFFECTS].map((e) => e.id));
  return { count: ids.size, qualities: mod.exports.QUALITIES, keys: mod.exports.QUALITY_KEYS };
})();
const fast = facts.qualities.find((q) => q.id === "fast");
const fastQuery = facts.keys.filter((k) => fast.query[k] !== undefined).map((k) => `${k}=${fast.query[k]}`).join("&");
const DESCRIPTION = `${facts.count} retro video filters that run in your browser: VHS tape, CRT tubes, signal faults, lens and glitch looks. Add your own video, stack filters, export the file.`;
// the page's title (the tab, a shared link) in its own case; the top bar's wordmark (main.tsx) is set apart, as VHS.PRODUCTIONS
const TITLE = "VHS Productions";
const attr = (t) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// The page as a shared link shows it (Open Graph; X reads its own tags and these): the address it is
// known by, its name and description, and its picture, app/og.jpg, served at /og.jpg (MORE in
// app/files.mjs): 1200 x 630, the owner's own picture (a VHS cassette with the name on its label),
// kept under 300 KB so that messaging apps show it: their JPEG encoded again at ffmpeg -q:v 2, 4:4:4.
const SITE = "https://www.vhs.productions/";
const CARD = { url: `${SITE}og.jpg`, width: 1200, height: 630, type: "image/jpeg", alt: "A black VHS cassette seen close, its worn paper label reading VHS.PRODUCTIONS." };
const SHARED = [
  `<link rel="canonical" href="${SITE}">`,
  `<meta property="og:type" content="website">`,
  `<meta property="og:site_name" content="${TITLE}">`,
  `<meta property="og:title" content="${TITLE}">`,
  `<meta property="og:description" content="${attr(DESCRIPTION)}">`,
  `<meta property="og:url" content="${SITE}">`,
  `<meta property="og:image" content="${CARD.url}">`,
  `<meta property="og:image:width" content="${CARD.width}">`,
  `<meta property="og:image:height" content="${CARD.height}">`,
  `<meta property="og:image:type" content="${CARD.type}">`,
  `<meta property="og:image:alt" content="${attr(CARD.alt)}">`,
  `<meta name="twitter:card" content="summary_large_image">`,
  `<meta name="twitter:title" content="${TITLE}">`,
  `<meta name="twitter:description" content="${attr(DESCRIPTION)}">`,
  `<meta name="twitter:image" content="${CARD.url}">`,
  `<meta name="twitter:image:alt" content="${attr(CARD.alt)}">`,
].join("\n");

// A phone starts at Fast: before the bundle runs (both sides read the quality from the address when
// they start), an address that names no quality gets Fast's, on a narrow or touch screen, unless the
// visitor has chosen a quality in this tab (the page notes that in sessionStorage before it reloads).
const phoneQuality = `(function(){try{var s=location.search;if(/(?:^|[?&])(?:${facts.keys.join("|")})=/.test(s))return;if(sessionStorage.getItem("vhs-quality"))return;if(!matchMedia("(max-width: 680px), (hover: none) and (pointer: coarse)").matches)return;history.replaceState(history.state,"",location.pathname+(s?s+"&":"?")+${JSON.stringify(fastQuery)}+location.hash)}catch(e){}})();`;

// The first paint, before the stylesheet has come: the stylesheet's own ground, text colour and
// typeface (its :root --ground, --text and --font), so that the page does not change when it comes.
// This comes before the stylesheet's link, so that the stylesheet has the last word. The two
// typefaces are declared here, not in the stylesheet, and both are preloaded: DM Mono for
// everything, DM Sans (the stylesheet's --sans) for the long texts.
const root = /:root\s*\{([^}]*)\}/.exec(fs.readFileSync(path.join(DEMO, "src/style.css"), "utf8"))?.[1] ?? "";
const cssVar = (name) => {
  const v = new RegExp(`(?:^|[;\\s])--${name}\\s*:\\s*([^;]+);`).exec(root)?.[1]?.trim();
  if (!v || /[<>{}]/.test(v)) {
    console.error(`app/src/style.css has no --${name} in its :root: the page's first paint takes it from there.`);
    process.exit(1);
  }
  return v;
};
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${cssVar("ground")}">
<title>${TITLE}</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="description" content="${attr(DESCRIPTION)}">
${SHARED}
<link rel="preload" as="font" type="font/woff2" crossorigin href="fonts/dm-mono-latin-400-normal.woff2">
<link rel="preload" as="font" type="font/woff2" crossorigin href="fonts/dm-sans-latin-400-normal.woff2">
<style>
@font-face{font-family:"DM Mono";src:url("fonts/dm-mono-latin-400-normal.woff2") format("woff2");font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:"DM Sans";src:url("fonts/dm-sans-latin-400-normal.woff2") format("woff2");font-weight:400;font-style:normal;font-display:swap}
html,body{background:${cssVar("ground")};color:${cssVar("text")};margin:0}
body{font-family:${cssVar("font")}}
</style>
${css ? `<link rel="stylesheet" href="${rel(css)}">\n` : ""}</head>
<body>
<div id="root"></div>
<script>${phoneQuality}</script>
<script type="module" src="${rel(js)}"></script>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, "index.html"), html);

// ---------------------------------------------------------------------------- the public files
let copied = 0, kept = 0, bytes = 0;
for (const { from, to: rel } of copiedFiles()) {
  const to = path.join(OUT, rel);
  const a = fs.statSync(from);
  bytes += a.size;
  const b = fs.existsSync(to) ? fs.statSync(to) : null;
  if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 1000) {
    kept++;
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  fs.utimesSync(to, a.atime, a.mtime);
  copied++;
}

const size = (p) => (p ? fs.statSync(p).size : 0);
console.log(`built ${path.relative(process.cwd(), OUT) || "."} in ${((Date.now() - t0) / 1000).toFixed(1)} s${NO_REEL ? " (NO_REEL: without the reel side)" : ""}${MAP ? " (with a source map: not for the site that goes online)" : ""}`);
console.log(`  ${rel(js)}  ${(size(js) / 1024).toFixed(0)} KB${chunks.map((c) => `\n  ${rel(c)}  ${(size(c) / 1024).toFixed(0)} KB (${lazy.has(c) ? "loaded when needed" : "loaded with the page"})`).join("")}${css ? `\n  ${rel(css)}  ${(size(css) / 1024).toFixed(0)} KB` : ""}`);
console.log(`  ${facts.count} filters (in the page's description)`);
console.log(`  footage, thumbnails, pictures and the fonts: ${copied + kept} files (${mb(bytes)}), ${copied} copied, ${kept} unchanged`);
console.log(`  the site in all: ${copied + kept + (css ? 3 : 2) + chunks.length} files, ${mb(bytes + size(js) + chunks.reduce((n, c) => n + size(c), 0) + size(css) + Buffer.byteLength(html))}`);

// ------------------------------------------------------------------------------------ serving
const serve = arg("serve");
if (serve) {
  const port = typeof serve === "string" ? Number(serve) : 5174;
  const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".map": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".mp4": "video/mp4", ".ttf": "font/ttf", ".woff2": "font/woff2" };
  http
    .createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(OUT, p);
      if (!file.startsWith(OUT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end("not found");
      const n = fs.statSync(file).size;
      const type = SERVED_AS[path.relative(OUT, file).split(path.sep).join("/")] ?? TYPES[path.extname(file)] ?? "application/octet-stream";
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
      if (range && (range[1] || range[2])) {
        // "a-b", "a-" (to the end), or "-n" (the last n bytes)
        const a = range[1] ? Number(range[1]) : Math.max(0, n - Number(range[2]));
        const b = range[1] && range[2] ? Math.min(n - 1, Number(range[2])) : n - 1;
        if (a > b || a >= n) return res.writeHead(416, { "Content-Range": `bytes */${n}` }).end();
        res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${a}-${b}/${n}`, "Content-Length": b - a + 1, "Accept-Ranges": "bytes" });
        fs.createReadStream(file, { start: a, end: b }).pipe(res);
      } else {
        res.writeHead(200, { "Content-Type": type, "Content-Length": n, "Accept-Ranges": "bytes" });
        fs.createReadStream(file).pipe(res);
      }
    })
    .listen(port, "127.0.0.1", () => console.log(`serving on http://127.0.0.1:${port}/`));
}

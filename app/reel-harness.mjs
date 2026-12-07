// Two jobs for the reel side of the editor (the browser filters):
//
//   1. It makes the thermal data that F01 reads (below). The site's build (app/build.mjs) copies
//      it but does not make it, so this is the way to make it again when a clip changes.
//   2. It builds a bare page of the reel side alone into app/dist-reel/ (git ignores it):
//      app/src/reel/harness.tsx, which mounts the reel side's View for one effect (?id=B05, see
//      the harness's header), with the public files it needs linked at the same paths as under
//      public/. It is for opening in a browser on your own machine (serve app/dist-reel with any
//      static file server); on the server where the films are made, pages are not opened in a
//      browser, and the reel side is checked by app/tools/smoke.mjs (npm run check) instead,
//      and its stacks by app/src/reel/check.mjs (which builds this page first).
//
//   node app/reel-harness.mjs            build the page (and make the thermal data first if it is missing)
//   node app/reel-harness.mjs --heat     make the thermal data again
//
// The thermal data (F01) is app/src/reel/heat/<clip>.png: every frame of the clip as 64x36 grey
// levels, stacked top to bottom, made from public/reel/clips/<clip>.mp4 with the ffmpeg that
// Remotion ships. The page reads it at reel-heat/<clip>.png.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import * as esbuild from "esbuild";
import { reelPlugin } from "./src/reel/esbuild-plugin.mjs";

const demo = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(demo, "..");
const out = path.join(demo, "dist-reel");
const heatDir = path.join(demo, "src/reel/heat");
const CLIPS = ["look", "road", "metal", "ring", "skull"];
const HW = 64, HH = 36;

// --- the thermal data -------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
/** An 8-bit grey PNG; every row filtered against the one above it. */
const greyPng = (w, h, pixels) => {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = y === 0 ? 0 : 2;
    for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (pixels[y * w + x] - (y === 0 ? 0 : pixels[(y - 1) * w + x])) & 0xff;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grey
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

const makeHeat = (clip) => {
  const lib = path.join(repo, "node_modules/@remotion/compositor-linux-x64-gnu");
  const raw = execFileSync(path.join(lib, "ffmpeg"), ["-v", "error", "-i", path.join(repo, `public/reel/clips/${clip}.mp4`), "-vf", `scale=${HW}:${HH}:flags=area,format=gray`, "-c:v", "rawvideo", "-f", "image2pipe", "-"], {
    env: { ...process.env, LD_LIBRARY_PATH: lib },
    maxBuffer: 64 * 1024 * 1024,
  });
  const frames = Math.floor(raw.length / (HW * HH));
  const png = greyPng(HW, frames * HH, raw.subarray(0, frames * HW * HH));
  fs.writeFileSync(path.join(heatDir, `${clip}.png`), png);
  console.log(`heat/${clip}.png: ${frames} frames, ${(png.length / 1024).toFixed(0)} KB`);
};

fs.mkdirSync(heatDir, { recursive: true });
const again = process.argv.includes("--heat");
for (const clip of CLIPS) if (again || !fs.existsSync(path.join(heatDir, `${clip}.png`))) makeHeat(clip);

// --- the page ---------------------------------------------------------------------------------

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const result = await esbuild.build({
  entryPoints: [path.join(demo, "src/reel/harness.tsx")],
  outfile: path.join(out, "harness.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  sourcemap: "linked",
  metafile: true,
  logLevel: "warning",
  plugins: [reelPlugin()],
});
fs.writeFileSync(path.join(out, "meta.json"), JSON.stringify(result.metafile));
fs.writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Reel side</title></head>\n<body><div id="root"></div><script type="module" src="./harness.js"></script></body></html>\n`,
);

// the public files the reel side reads, linked at the paths staticFile() gives them
const link = (from, to) => {
  fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  fs.symlinkSync(from, path.join(out, to));
};
link(path.join(repo, "public/reel/clips"), "reel/clips");
link(path.join(repo, "public/reel/tex"), "reel/tex");
link(path.join(repo, "public/reel/img"), "reel/img");
link(path.join(repo, "public/textures/scratch.jpg"), "textures/scratch.jpg");
link(heatDir, "reel-heat");
// for the harness's labels only
link(path.join(repo, "node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2"), "fonts/dm-mono-latin-400-normal.woff2");

const bytes = fs.statSync(path.join(out, "harness.js")).size;
console.log(`built ${path.relative(repo, out)}/ (harness.js ${(bytes / 1024).toFixed(0)} KB)`);

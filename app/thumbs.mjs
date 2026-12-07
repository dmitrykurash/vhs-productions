// Makes the editor's footage thumbnails, one small picture per piece of footage the shell lets
// you choose (app/src/footage.ts), into <media folder>/thumbs/<id>.jpg (MEDIA_DIR below: app/.media,
// which git ignores; on Vercel the build cache's folder):
//
//   node app/thumbs.mjs            make what is missing or out of date; a second run does nothing
//   node app/thumbs.mjs --force    make them all again
//   node app/thumbs.mjs --check    only say whether they are ready (exit 1 if not)
//
// The page asks for them at thumbs/<id>.jpg. Each is a frame of the source footage, not of a film:
//   - a reel shot: one frame of public/reel/clips/<clip>.mp4 inside its stretch (t0 to t1), at the
//     moment AT gives for it (seconds from the clip's start), or the middle of the stretch;
//   - a vector-film clip: one of its frames, public/machina/clips/<clip>/<NNN>.jpg (FRAME, or the
//     middle one);
// scaled to cover 256 x 144 and cropped to it from the centre, as a JPEG whose quality is lowered
// step by step until it is at most 5 KB (most land at 4 to 5 KB; dark ones smaller). The grid shows
// them about 60 px wide on a computer and 80 on a phone, so 256 px is enough for a screen of three
// device pixels to the px; at 320 x 180 the same 5 KB needed a quality that showed its blocks.
//
// The ffmpeg is the one Remotion ships (node_modules/@remotion/compositor-*), or FFMPEG from the
// environment; one picture at a time, on two threads, at a low priority. <media folder>/thumbs.json
// records what each picture was made from and with, by content (a SHA-256 of its source file and of
// the picture made), so a change of moment, of size or of a source makes it again, and a fresh clone
// with the same files does not.
//
// The media folder (shared with app/media.mjs, which imports it from here): MEDIA_DIR if set;
// on Vercel (VERCEL set) .vercel/cache/media, a folder Vercel's build cache keeps from one build
// to the next, so that a build reuses the copies of the build before; else app/.media.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEMO = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(DEMO);
/** Where app/media.mjs and this file put what they make (see the top of this file). */
export const MEDIA_DIR = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : process.env.VERCEL
    ? path.join(ROOT, ".vercel", "cache", "media")
    : path.join(DEMO, ".media");
export const THUMBS_DIR = path.join(MEDIA_DIR, "thumbs");
const RECORD_FILE = path.join(MEDIA_DIR, "thumbs.json");

/** The SHA-256 of a file's bytes (hex), remembered by path, size and date for the run. */
const hashes = new Map();
export const hashFile = (file) => {
  const st = fs.statSync(file);
  const key = `${file}\0${st.size}\0${st.mtimeMs}`;
  let h = hashes.get(key);
  if (!h) {
    h = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    hashes.set(key, h);
  }
  return h;
};

/** The size of a thumbnail, and the most a file may weigh. */
const W = 256, H = 144, MAX_BYTES = 5 * 1024;
/** JPEG quality steps (ffmpeg's -q:v, 2 best to 31 worst): the first that keeps a picture under MAX_BYTES. */
const QUALITY = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20];

/**
 * The moment of each reel shot, in seconds from its clip's start, where the middle of its stretch is
 * not the best picture of it (black, or between two shots). Any other shot: the middle.
 */
const AT = {
  // the middle (8.77 s) is flame and smoke with only the edge of a wheel; at 8.4 s the rider comes
  // out through the wall of flame, which is what the shot is
  burst: 8.4,
};
/** The frame of each vector-film clip (by its footage id), where the middle one is not the best. */
const FRAME = {};

// ------------------------------------------------------------------------------------ the footage
// app/src/footage.ts is TypeScript that imports JSON: read through esbuild, as the checks do
const require = createRequire(import.meta.url);
const loadFootage = async () => {
  const esbuild = require("esbuild");
  const out = esbuild.buildSync({
    stdin: { contents: `export { FOOTAGE } from "./footage";`, resolveDir: path.join(DEMO, "src"), loader: "ts" },
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    loader: { ".json": "json" },
    logLevel: "silent",
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`)).FOOTAGE;
};
const FOOTAGE = await loadFootage();

const round = (t) => Math.round(t * 1000) / 1000;
/** Every thumbnail: its id, its site path (thumbs/<id>.jpg), its file, its source, and the moment taken. */
export const THUMBS = FOOTAGE.map((f) => {
  if (f.kind === "reel") {
    const at = AT[f.id] ?? round((f.t0 + f.t1) / 2);
    if (!(at >= f.t0 && at < f.t1)) throw new Error(`app/thumbs.mjs: AT.${f.id} = ${at} s is outside its stretch (${f.t0} to ${f.t1} s in app/src/footage.ts)`);
    return { id: f.id, site: `thumbs/${f.id}.jpg`, file: path.join(THUMBS_DIR, `${f.id}.jpg`), source: `public/reel/clips/${f.clip}.mp4`, at, frame: null };
  }
  const frame = FRAME[f.id] ?? Math.floor((f.count ?? 1) / 2);
  if (!(frame >= 0 && frame < (f.count ?? 1))) throw new Error(`app/thumbs.mjs: FRAME.${f.id} = ${frame} is not one of its ${f.count} frames`);
  return { id: f.id, site: `thumbs/${f.id}.jpg`, file: path.join(THUMBS_DIR, `${f.id}.jpg`), source: `public/machina/clips/${f.clip}/${String(frame).padStart(3, "0")}.jpg`, at: null, frame };
});

/** What a picture is made from and with, as recorded: a change makes it again. */
const settingsOf = (t) => JSON.stringify({ source: t.source, at: t.at, frame: t.frame, w: W, h: H, max: MAX_BYTES, quality: QUALITY, version: 2 });
const readRecord = () => {
  try {
    return JSON.parse(fs.readFileSync(RECORD_FILE, "utf8"));
  } catch {
    return {};
  }
};

/**
 * Which thumbnails are missing or out of date: [site path, why]. Up to date: there, the picture the
 * record says was made (its hash), from a source of the recorded content, with today's settings.
 * File dates play no part (a fresh clone has new ones).
 */
export const staleThumbs = () => {
  const record = readRecord();
  const out = [];
  for (const t of THUMBS) {
    const src = path.join(ROOT, t.source);
    const r = record[t.id];
    if (!fs.existsSync(src)) out.push([t.site, `its source ${t.source} is not there`]);
    else if (!fs.existsSync(t.file)) out.push([t.site, "not made yet"]);
    else if (!r || r.settings !== settingsOf(t)) out.push([t.site, "made from another moment or with other settings"]);
    else if (r.sourceHash !== hashFile(src)) out.push([t.site, `${t.source} has changed since`]);
    else if (r.hash !== hashFile(t.file)) out.push([t.site, "not the picture that was made (changed since)"]);
  }
  return out;
};

// ------------------------------------------------------------------------------------- making
const ffmpeg = () => {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  const base = path.join(ROOT, "node_modules/@remotion");
  const dirs = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => d.startsWith("compositor-")) : [];
  // the glibc build first: it is the one with the full set of codecs on this kind of machine
  dirs.sort((a, b) => Number(b.endsWith("-gnu")) - Number(a.endsWith("-gnu")));
  for (const d of dirs) {
    const exe = path.join(base, d, "ffmpeg");
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error("No ffmpeg: Remotion's compositor is not installed (npm install), and FFMPEG is not set.");
};
const hasNice = (() => {
  try {
    execFileSync("nice", ["true"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const run = (args) => {
  const [cmd, rest] = hasNice ? ["nice", ["-n", "10", ffmpeg(), ...args]] : [ffmpeg(), args];
  execFileSync(cmd, rest, { stdio: ["ignore", "ignore", "pipe"] });
};

/**
 * Makes one thumbnail: the frame, covered and cropped to W x H (taken once, as a PNG), then as a JPEG
 * at the best quality under MAX_BYTES (the quality steps searched by halves: a file grows as the
 * quality rises).
 */
const makeOne = (t) => {
  const src = path.join(ROOT, t.source);
  const still = `${t.file}.tmp.png`, tmp = `${t.file}.tmp.jpg`;
  const input = t.at === null ? ["-i", src] : ["-ss", String(t.at), "-i", src];
  run([
    "-hide_banner", "-v", "error", "-nostdin", "-threads", "2",
    ...input,
    "-frames:v", "1", "-an", "-map_metadata", "-1",
    "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`,
    "-c:v", "png", "-update", "1", "-y", still,
  ]);
  const jpeg = (q) => {
    run(["-hide_banner", "-v", "error", "-nostdin", "-threads", "2", "-i", still, "-map_metadata", "-1", "-c:v", "mjpeg", "-pix_fmt", "yuvj420p", "-q:v", String(q), "-update", "1", "-y", tmp]);
    return fs.statSync(tmp).size;
  };
  // the first step whose file is at most MAX_BYTES (the last step if none is)
  let lo = 0, hi = QUALITY.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (jpeg(QUALITY[mid]) <= MAX_BYTES) hi = mid;
    else lo = mid + 1;
  }
  const q = QUALITY[lo];
  jpeg(q);
  fs.renameSync(tmp, t.file);
  fs.rmSync(still, { force: true });
  return { bytes: fs.statSync(t.file).size, q };
};

/**
 * Makes the thumbnails that are missing or out of date (all of them with `force`), and returns what
 * it made. For a build or `npm run media` to call.
 */
export const makeThumbs = ({ force = false, log = (m) => console.log(m) } = {}) => {
  const stale = new Map(staleThumbs());
  const todo = THUMBS.filter((t) => force || stale.has(t.site));
  const missing = todo.filter((t) => !fs.existsSync(path.join(ROOT, t.source)));
  if (missing.length) throw new Error(`app/thumbs.mjs: no source for ${missing.map((t) => `${t.id} (${t.source})`).join(", ")}`);
  if (!todo.length) {
    log(`thumbnails: all ${THUMBS.length} up to date in ${path.relative(process.cwd(), THUMBS_DIR) || "."}`);
    return [];
  }
  fs.mkdirSync(THUMBS_DIR, { recursive: true });
  const record = readRecord();
  const made = [];
  for (const t of todo) {
    const { bytes, q } = makeOne(t);
    record[t.id] = { settings: settingsOf(t), sourceHash: hashFile(path.join(ROOT, t.source)), hash: hashFile(t.file), bytes, q };
    // written after each, so that a run stopped half way keeps what it made
    fs.writeFileSync(RECORD_FILE, `${JSON.stringify(record, null, 1)}\n`);
    made.push(t.site);
    log(`  ${t.site}  ${(bytes / 1024).toFixed(1)} KB (q ${q})  from ${t.source}${t.at !== null ? ` at ${t.at} s` : ""}`);
  }
  log(`thumbnails: made ${made.length} of ${THUMBS.length}`);
  return made;
};

/** What a build or a check says when the thumbnails are not ready (staleThumbs' list). */
export const thumbsNotReady = (stale) =>
  `The footage thumbnails are not ready:\n${stale.map(([f, why]) => `  ${f}: ${why}`).join("\n")}\nMake them first (a few seconds):\n  node app/thumbs.mjs`;

// ------------------------------------------------------------------------------------ run directly
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.includes("--check")) {
    const stale = staleThumbs();
    if (stale.length) {
      console.error(thumbsNotReady(stale));
      process.exit(1);
    }
    console.log(`thumbnails: all ${THUMBS.length} ready`);
  } else {
    try {
      makeThumbs({ force: args.includes("--force") });
    } catch (e) {
      console.error(e?.stderr ? `${e.message}\n${e.stderr}` : (e?.message ?? e));
      process.exit(1);
    }
  }
}

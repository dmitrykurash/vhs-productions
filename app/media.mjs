// Makes the site's lighter copies of its heaviest files, into the media folder (MEDIA_DIR
// of app/thumbs.mjs: app/.media, which git ignores; on Vercel the build cache's folder), from the
// originals in public/, which stay as they are (the films use them):
//
//   npm run media            make what is missing or out of date; a second run does nothing
//   npm run media -- --force make everything again
//   node app/media.mjs --check    only say whether they are ready (exit 1 if not); check runs it first
//
// After the copies it makes the footage thumbnails (app/thumbs.mjs: makeThumbs, into
// <media folder>/thumbs), and --check looks at them too.
//
// app/files.mjs copies these into the site in place of the originals, at the same paths, so no page
// changes; app/build.mjs stops, naming this command, if one is missing or out of date.
//
// What is made (the site is billed by the bytes it sends, so these are made small on purpose):
//
// - The reel's five clips (public/reel/clips/<clip>.mp4: 1920 x 1080, 24 fps, 10.7 to 15.5 Mbit/s,
//   13 to 19 MB) become H.264 High, yuv420p, in MP4, at 960 x 540, 0.4 to 0.8 MB each (3 MB the five):
//   - quality by CRF (CLIPS below: 32, and 30 for skull, whose close faces and out-of-focus lights
//     showed blocks at 32), the slow preset;
//   - x264's adaptive quantisation biased to dark areas, and more of it (aq-mode 3, aq-strength 1.3:
//     the footage is dark and the effects lift it, so its dark gradients get the bits), and its
//     psychovisual detail lowered (psy-rd 0.6: the film's grain is not kept as noise, which costs
//     bits and is replaced by the effects' own grain anyway; about 6% smaller at the same SSIM);
//   - 960 x 540, not 1280 x 720: at the same bytes, upscaled to 1280 as the page shows it, it is
//     closer to the original (PSNR, PSNR of the dark flat areas) and shows fewer blocks;
//   - a key frame every 12 frames, and only there (-g 12, -keyint_min 12, no scene-cut key frames):
//     the reel side plays a clip in the Player by seeking a paused video 15 times a second (see
//     app/src/reel/media.ts), and every seek decodes from the key frame before it, so a longer
//     spacing (7.5% smaller at 24 frames) would make that work up to twice as hard;
//   - the index (moov) before the data (+faststart), so playback can start from the first bytes;
//   - no audio (the originals have none);
//   - the frame rate, the number of frames and the duration exactly the original's: the shots are cut
//     by seconds and F01's heat maps are indexed by frame. Each output is checked against its source
//     with ffprobe and the run fails on any difference.
// - The scratch sheet of the reel side (public/textures/scratch.jpg, 4096 x 2731, grey) becomes a JPEG
//   of SCRATCH below, 3456 x 2304 at ffmpeg's quality 6 (405 KB). The film layer (C08, C10) and the worn shot (Rough) draw it 1.5 to 1.73 times
//   as wide as the plate: at most 3326 px wide at Sharp (a tall frame; 2976 to 3024 at 16:9) and
//   in an export (at most 1920 long, the same scale), half that at Standard. Its width is kept at
//   least that, and its shape (the code sizes it by 4096 : 2731, not by its pixels). Only its bright
//   marks show (the layers lift it with contrast 1.75 to 1.9, and its ground of about 35 of 255
//   goes to black), and that is what the comparison was made on. It was quality 4 (578 KB) until the
//   first screen (C08) made every first visit fetch it. Against that, drawn as wide as at Sharp and
//   at Standard, plain and as each layer lifts it: the mean and the deviation within 1.5%, the
//   finest octave (periods of 2 to 4 px) at most 3.6% weaker, the coarser ones within 2.5%. Against
//   quality 4 too, smaller sheets or lower qualities lose more of that octave: 3072 x 2048 at 6
//   (339 KB) 4 to 6%, 3456 x 2304 at 8 (309 KB) 6 to 7%, 2560 x 1707 at 4 (374 KB) up to 10%.
// - The wheel cut-out (public/reel/img/wheel.png, 2048 x 2048, RGBA, grey) becomes 1024 x 1024 grey
//   and alpha: each 2 x 2 block averaged with its colour weighted by its alpha (as a browser scales a
//   picture with transparency, so the edge does not darken), the alpha kept to 8 bits. F06 draws it
//   997 px across at Sharp and in an export, 499 at Standard (d 880 design px, the wheel spanning
//   1807/2048 of the picture); only an address typed with k above 1 draws it larger than 1024.
//   Written as PNG here (each row filtered by the least sum, deflate level 9): this ffmpeg cannot
//   average with alpha weights.
// - The four grain tiles (public/reel/tex/grain-*.png: 512 x 512, 8-bit grey, 240 KB each: noise of
//   deviation 42 about mid grey, 7.43 bits a pixel, which no lossless coder makes smaller) become
//   JPEGs of the same 512 x 512 at ffmpeg's quality 6 (GRAIN_Q below; 94 KB each), under their own
//   PNG names, so no page changes; the host sends them as image/jpeg (SERVED_AS below), and the
//   export gives its inline copies the type their first bytes say. Measured on each tile: the same mean,
//   the deviation 3.2% lower, the finest octave 4.3% weaker and the coarser ones 2.2, 1.3 and 0.5%.
//   Laid as C08 lays it (overlay at 0.55 over a flat tone) and drawn 190, 380 or 825 px wide, the
//   grain's strength is 1.8 to 2.7% lower; the gritty look's white share (contrast 26) moves 0.7
//   points at most. The pixels stay 512: the layers draw the tile 95 to 825 px wide (stretched to
//   1500 across in the tape look), and fewer would coarsen the grain wherever it is enlarged.
//   Quality 4 keeps 0.9% more of the deviation for 20 KB more a tile; a flat quantiser table gives
//   no better trade (at its quality 12, 89 KB, the deviation 3.7% lower).
// - Not served at all: the sprocket cut-out, which no page asks for (app/files.mjs).
// - The photographs of places (public/machina/places/*.jpg, 2752 x 1536 or 1568 x 1536, JPEG quality
//   about 86) are written again at ffmpeg's JPEG quality 6, the same size in pixels (the screens'
//   places in them are measured on the picture): 38 to 48% of their bytes, no difference to see at
//   the size they are drawn.
// - The vector film's clips (public/machina/clips/<clip>/000.jpg ..., 752 x 560, quality about 86)
//   are written again, frame by frame, at ffmpeg's JPEG quality 7, same names, same size: 52 to 60%
//   of their bytes. Not figure: it is mostly a flat white wall, already small, and would keep 71%.
//
// The ffmpeg and ffprobe are the ones Remotion ships (node_modules/@remotion/compositor-*), or
// FFMPEG / FFPROBE from the environment. One file at a time, on two threads, at a low priority.
//
// Freshness is by content: <media folder>/manifest.json records, for each copy, the SHA-256 of its
// original (of every frame, for a clip of frames), the settings it was made with and the SHA-256 of
// what was made. A copy is up to date when all three still hold; file dates play no part, so a fresh
// clone with the same files makes nothing, and a change of an original or of the settings below
// makes that copy again.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { MEDIA_DIR, THUMBS, hashFile, makeThumbs, staleThumbs, thumbsNotReady } from "./thumbs.mjs";

export { MEDIA_DIR };
const DEMO = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(DEMO);
const MANIFEST = path.join(MEDIA_DIR, "manifest.json");

/** CRF of each of the reel's clips (lower is better and larger). */
const CLIPS = { look: 32, metal: 32, ring: 32, road: 32, skull: 30 };
/** The size of the clips, and how many frames apart their key frames are (at most). */
const CLIP_W = 960, CLIP_H = 540, KEY_EVERY = 12;
const VIDEO = (crf) => [
  "-map", "0:v:0", "-an", "-sn", "-dn",
  "-vf", `scale=${CLIP_W}:${CLIP_H}:flags=lanczos`,
  "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p",
  "-preset", "slow", "-crf", String(crf),
  "-g", String(KEY_EVERY), "-keyint_min", String(KEY_EVERY), "-sc_threshold", "0",
  "-x264-params", "aq-mode=3:aq-strength=1.3:psy-rd=0.6,0:ssim=1:psnr=1",
  "-movflags", "+faststart",
];
const JPEG = (q) => ["-c:v", "mjpeg", "-q:v", String(q), "-pix_fmt", "yuvj420p"];
/** The vector film's clips made lighter (see the top), and the JPEG quality of the places and of those frames. */
const LIGHTER_SEQUENCES = ["eye", "face", "hand", "hands", "profile"];
const PLACES_Q = 6, FRAMES_Q = 7;
/** The scratch sheet: its size in pixels and its JPEG quality. */
const SCRATCH = { w: 3456, h: 2304, q: 6 };
/** The JPEG quality of the grain tiles (their size kept). */
const GRAIN_Q = 6;

const pad3 = (k) => String(k).padStart(3, "0");
const placesOnDisk = () =>
  fs
    .readdirSync(path.join(ROOT, "public/machina/places"))
    .filter((n) => n.endsWith(".jpg"))
    .sort();
const CLIP_LIST = JSON.parse(fs.readFileSync(path.join(ROOT, "engine/machina/clips.json"), "utf8"));

/**
 * Every copy made here: `id`, the site paths it gives (`files`, also their paths under the media
 * folder), its originals (`sources`, under the repository, in the same order as `files` for
 * pictures), its kind and how it is made; `type`, the type a copy is sent as when its name says
 * another (SERVED_AS below).
 */
export const MEDIA = [
  ...Object.entries(CLIPS).map(([clip, crf]) => ({ id: `reel/clips/${clip}.mp4`, kind: "video", files: [`reel/clips/${clip}.mp4`], sources: [`public/reel/clips/${clip}.mp4`], args: VIDEO(crf) })),
  { id: "textures/scratch.jpg", kind: "image", files: ["textures/scratch.jpg"], sources: ["public/textures/scratch.jpg"], size: [SCRATCH.w, SCRATCH.h], args: ["-vf", `scale=${SCRATCH.w}:${SCRATCH.h}:flags=lanczos`, ...JPEG(SCRATCH.q)] },
  // JPEG under the .png name, so that no page changes; sent as image/jpeg (SERVED_AS: deploy's config.json, build's --serve)
  ...[1, 2, 3, 4].map((n) => ({ id: `reel/tex/grain-${n}.png`, kind: "image", files: [`reel/tex/grain-${n}.png`], sources: [`public/reel/tex/grain-${n}.png`], args: JPEG(GRAIN_Q), type: "image/jpeg" })),
  { id: "reel/img/wheel.png", kind: "cutout", files: ["reel/img/wheel.png"], sources: ["public/reel/img/wheel.png"], args: ["half", "grey+alpha", "premultiplied 2x2 box"] },
  ...placesOnDisk().map((n) => ({ id: `machina/places/${n}`, kind: "image", files: [`machina/places/${n}`], sources: [`public/machina/places/${n}`], args: JPEG(PLACES_Q) })),
  ...LIGHTER_SEQUENCES.map((clip) => {
    const count = CLIP_LIST[clip].count;
    const frames = Array.from({ length: count }, (_, k) => `machina/clips/${clip}/${pad3(k)}.jpg`);
    return { id: `machina/clips/${clip}/`, kind: "frames", files: frames, sources: frames.map((f) => `public/${f}`), args: JPEG(FRAMES_Q) };
  }),
];

/**
 * The site's files whose names do not say what they hold, each with the Content-Type the host sends
 * it with (path under the site: type): the grain tiles, JPEGs under their .png names. app/files.mjs
 * puts them in Vercel's config.json; app/build.mjs's --serve sends them so.
 */
export const SERVED_AS = Object.fromEntries(MEDIA.filter((m) => m.type).flatMap((m) => m.files.map((f) => [f, m.type])));

/** The settings a copy is made with, as recorded: a change in them makes it again. */
const settingsOf = (m) => JSON.stringify({ kind: m.kind, args: m.args, size: m.size ?? null, files: m.files.length, version: 2 });
/** One hash for all of a copy's originals: a file's own, or for frames the hash of their hashes in order. */
const sourceHashOf = (m) => {
  const files = m.sources.map((s) => path.join(ROOT, s));
  return files.length === 1 ? hashFile(files[0]) : crypto.createHash("sha256").update(files.map((f) => hashFile(f)).join("\n")).digest("hex");
};

const readManifest = () => {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  } catch {
    return {};
  }
};

/**
 * Which copies are missing or out of date: [id, why]. A copy is up to date when every file of it is
 * there and is what was made (its hash), from originals of the recorded content, with today's settings.
 */
export const staleMedia = () => {
  const record = readManifest();
  const out = [];
  for (const m of MEDIA) {
    const r = record[m.id];
    const missingSource = m.sources.find((s) => !fs.existsSync(path.join(ROOT, s)));
    if (missingSource) out.push([m.id, `its original ${missingSource} is not there`]);
    else if (m.files.some((f) => !fs.existsSync(path.join(MEDIA_DIR, f)))) out.push([m.id, "not made yet"]);
    else if (!r || r.settings !== settingsOf(m)) out.push([m.id, "made with other settings"]);
    else if (r.sourceHash !== sourceHashOf(m)) out.push([m.id, "its original has changed since"]);
    else if (m.files.some((f) => r.hashes?.[f] !== hashFile(path.join(MEDIA_DIR, f)))) out.push([m.id, "not what was made (changed since)"]);
  }
  return out;
};

/** What a build or a check says when the lighter copies are not ready (staleMedia's list). */
export const notReady = (stale) =>
  `The site's lighter copies of its footage and pictures are not ready (a fresh checkout has none):\n${stale.map(([f, why]) => `  ${f}: ${why}`).join("\n")}\nMake them first (a minute or two, once):\n  npm run media`;

// ------------------------------------------------------------------------------------- making
const tool = (name) => {
  const env = process.env[name.toUpperCase()];
  if (env) return env;
  const base = path.join(ROOT, "node_modules/@remotion");
  const dirs = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => d.startsWith("compositor-")) : [];
  // the glibc build first: it is the one with the full set of codecs on this kind of machine
  dirs.sort((a, b) => Number(b.endsWith("-gnu")) - Number(a.endsWith("-gnu")));
  for (const d of dirs) {
    const exe = path.join(base, d, name);
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error(`No ${name}: Remotion's compositor is not installed (npm install), and ${name.toUpperCase()} is not set.`);
};
const hasNice = spawnSync("nice", ["true"]).status === 0;
const ffmpeg = (args) => {
  const [cmd, rest] = hasNice ? ["nice", ["-n", "10", tool("ffmpeg"), ...args]] : [tool("ffmpeg"), args];
  return spawnSync(cmd, rest, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
};

/** What ffprobe says of a video: frames counted by decoding, frame rate, duration, and more. */
const probe = (file) => {
  const out = execFileSync(tool("ffprobe"), ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,profile,pix_fmt,width,height,r_frame_rate,nb_read_frames:format=duration,size", "-of", "json", file], { encoding: "utf8" });
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.codec_type === "video");
  return { streams: j.streams.length, audio: j.streams.some((s) => s.codec_type === "audio"), codec: v?.codec_name, profile: v?.profile, pixFmt: v?.pix_fmt, width: v?.width, height: v?.height, rate: v?.r_frame_rate, frames: Number(v?.nb_read_frames), duration: Number(j.format.duration), size: Number(j.format.size) };
};
/** The frames that are key frames. */
const keyFrames = (file) =>
  execFileSync(tool("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=flags", "-of", "csv=p=0", file], { encoding: "utf8" })
    .trim()
    .split("\n")
    .flatMap((flags, i) => (flags.includes("K") ? [i] : []));
/** The top-level boxes of an MP4 file, in order. */
const boxes = (file) => {
  const fd = fs.openSync(file, "r");
  const n = fs.fstatSync(fd).size, b = Buffer.alloc(16), out = [];
  for (let at = 0; at < n; ) {
    fs.readSync(fd, b, 0, 16, at);
    let size = b.readUInt32BE(0);
    if (size === 1) size = Number(b.readBigUInt64BE(8));
    else if (size === 0) size = n - at;
    out.push(b.toString("latin1", 4, 8));
    if (size < 8) break;
    at += size;
  }
  fs.closeSync(fd);
  return out;
};
/** A JPEG's size in pixels, from its frame header; null if it is not a JPEG. */
const jpegSize = (file) => {
  const b = fs.readFileSync(file);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
};

/** A PNG's size in pixels and colour type, from its header; null if it is not a PNG. */
const pngInfo = (file) => {
  const b = fs.readFileSync(file);
  if (b.length < 33 || b.toString("latin1", 1, 4) !== "PNG" || b.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), depth: b[24], colour: b[25] };
};

/** A PNG of 8-bit samples (colour type 0 grey, 4 grey and alpha, 6 RGBA), each row filtered by the least sum of absolute values. */
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const pngOf = (px, w, h, colour) => {
  const bpp = { 0: 1, 4: 2, 6: 4 }[colour], stride = w * bpp;
  const raw = Buffer.alloc((stride + 1) * h), cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(stride)), none = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = px.subarray(y * stride, (y + 1) * stride), up = y ? px.subarray((y - 1) * stride, y * stride) : none;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = up[i], c = i >= bpp ? up[i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      cand[0][i] = row[i];
      cand[1][i] = row[i] - a;
      cand[2][i] = row[i] - b;
      cand[3][i] = row[i] - ((a + b) >> 1);
      cand[4][i] = row[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
    }
    let best = 0, least = Infinity;
    cand.forEach((f, k) => {
      let sum = 0;
      for (const v of f) sum += v < 128 ? v : 256 - v;
      if (sum < least) (least = sum), (best = k);
    });
    raw[y * (stride + 1)] = best;
    cand[best].copy(raw, y * (stride + 1) + 1);
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(4), tail = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    head.writeUInt32BE(data.length);
    let c = 0xffffffff;
    for (const x of body) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
    tail.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = colour;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

/**
 * A grey picture with transparency at half its size, as grey and alpha: each 2 x 2 block's alpha is
 * their mean and its grey their mean weighted by alpha. Throws if a visible pixel is not grey.
 */
const halveGreyAlpha = (rgba, w, h) => {
  const W = w / 2, H = h / 2, out = Buffer.alloc(W * H * 2);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let a = 0, ga = 0;
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const i = ((2 * y + dy) * w + 2 * x + dx) * 4, r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], al = rgba[i + 3];
          if (al && (r !== g || g !== b)) throw new Error(`not grey: the pixel at ${2 * x + dx},${2 * y + dy} is ${r},${g},${b}`);
          a += al;
          ga += g * al;
        }
      out[(y * W + x) * 2] = a ? Math.round(ga / a) : 0;
      out[(y * W + x) * 2 + 1] = Math.round(a / 4);
    }
  return out;
};

/** Checks a made video against its original; the faults found. */
const checkVideo = (made, source) => {
  const a = probe(source), b = probe(made), faults = [];
  if (b.frames !== a.frames) faults.push(`${b.frames} frames, the original has ${a.frames}`);
  if (b.rate !== a.rate) faults.push(`frame rate ${b.rate}, the original's is ${a.rate}`);
  if (Math.abs(b.duration - a.duration) > 1e-3) faults.push(`duration ${b.duration} s, the original's is ${a.duration} s`);
  // this ffprobe gives the profile by its number (100 is High)
  if (b.codec !== "h264" || !["High", "100"].includes(String(b.profile)) || b.pixFmt !== "yuv420p") faults.push(`${b.codec} profile ${b.profile} ${b.pixFmt}, not h264 High (100) yuv420p`);
  if (b.width !== CLIP_W || b.height !== CLIP_H) faults.push(`${b.width}x${b.height}, not ${CLIP_W}x${CLIP_H}`);
  if (b.audio || b.streams !== 1) faults.push(`${b.streams} streams${b.audio ? ", with audio" : ""}`);
  const order = boxes(made);
  if (order.indexOf("moov") < 0 || order.indexOf("moov") > order.indexOf("mdat")) faults.push(`its boxes are ${order.join(" ")}: the index is not before the data`);
  const keys = keyFrames(made);
  const gaps = keys.slice(1).map((k, i) => k - keys[i]);
  const last = a.frames - 1 - keys.at(-1);
  if (keys[0] !== 0 || Math.max(...gaps, last + 1) > KEY_EVERY) faults.push(`key frames ${keys.join(",")}: not one at least every ${KEY_EVERY} frames`);
  return { faults, source: a, made: b, keys: keys.length };
};
/** Checks made pictures against their originals (JPEG or PNG): JPEGs of the same size in pixels (or of `size`). */
const checkPictures = (made, sources, size) => {
  const faults = [];
  made.forEach((f, k) => {
    const a = jpegSize(sources[k]) ?? pngInfo(sources[k]), b = jpegSize(f);
    const [w, h] = size ?? [a?.width, a?.height];
    if (!b) faults.push(`${path.basename(f)} is not a JPEG`);
    else if (!a) faults.push(`${path.basename(f)}: its original is neither a JPEG nor a PNG`);
    else if (b.width !== w || b.height !== h) faults.push(`${path.basename(f)} is ${b.width}x${b.height}, not ${w}x${h}`);
  });
  return faults;
};

/** Makes one copy into a scratch place beside it; its files there (in the order of m.files), or throws. */
const makeOne = (m) => {
  const srcs = m.sources.map((s) => path.join(ROOT, s));
  if (m.kind === "frames") {
    // the whole clip in one run: frame k of the original to frame k of the copy
    const dir = path.join(MEDIA_DIR, `${m.id.replace(/\/$/, "")}.part`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const run = ffmpeg(["-hide_banner", "-nostdin", "-y", "-start_number", "0", "-i", path.join(path.dirname(srcs[0]), "%03d.jpg"), "-frames:v", String(srcs.length), ...m.args, "-threads", "2", "-start_number", "0", path.join(dir, "%03d.jpg")]);
    if (run.status !== 0) throw new Error(`ffmpeg could not make ${m.id} (exit ${run.status}):\n${run.stderr.split("\n").slice(-12).join("\n")}`);
    const made = m.files.map((f) => path.join(dir, path.basename(f)));
    const missing = made.filter((f) => !fs.existsSync(f));
    const extra = fs.readdirSync(dir).length - made.length;
    if (missing.length || extra) throw new Error(`${m.id}: ${missing.length} frames not made, ${Math.max(0, extra)} more than the original has`);
    const faults = checkPictures(made, srcs);
    if (faults.length) throw new Error(`${m.id}: ${faults.join("; ")}`);
    return { made, note: "", scratch: dir };
  }
  const out = path.join(MEDIA_DIR, m.files[0]);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.part${path.extname(out)}`;
  if (m.kind === "cutout") {
    const a = pngInfo(srcs[0]);
    if (!a || a.width % 2 || a.height % 2) throw new Error(`${m.id}: its original is not a PNG of even width and height`);
    const [cmd, rest] = hasNice ? ["nice", ["-n", "10", tool("ffmpeg")]] : [tool("ffmpeg"), []];
    const run = spawnSync(cmd, [...rest, "-hide_banner", "-v", "error", "-nostdin", "-threads", "2", "-i", srcs[0], "-frames:v", "1", "-f", "image2pipe", "-c:v", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 256 * 1024 * 1024 });
    if (run.status !== 0 || run.stdout.length !== a.width * a.height * 4) throw new Error(`ffmpeg could not read ${m.sources[0]} (exit ${run.status}): ${String(run.stderr).trim().split("\n").slice(-4).join(" ")}`);
    fs.writeFileSync(tmp, pngOf(halveGreyAlpha(run.stdout, a.width, a.height), a.width / 2, a.height / 2, 4));
    const b = pngInfo(tmp);
    if (!b || b.width !== a.width / 2 || b.height !== a.height / 2 || b.colour !== 4) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`${m.id}: the copy is not a ${a.width / 2}x${a.height / 2} grey and alpha PNG`);
    }
    return { made: [tmp], note: `${a.width}x${a.height} RGBA -> ${b.width}x${b.height} grey and alpha` };
  }
  // (a picture is one JPEG file whatever its name says: the grain's copies keep their .png names)
  const run = ffmpeg(["-hide_banner", "-nostdin", "-y", "-i", srcs[0], ...m.args, ...(m.kind === "image" ? ["-frames:v", "1", "-update", "1", "-f", "image2"] : []), "-threads", "2", tmp]);
  if (run.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`ffmpeg could not make ${m.id} (exit ${run.status}):\n${run.stderr.split("\n").slice(-12).join("\n")}`);
  }
  if (m.kind === "video") {
    const c = checkVideo(tmp, srcs[0]);
    const ssim = run.stderr.match(/SSIM Mean Y:([\d.]+)/)?.[1], psnr = run.stderr.match(/PSNR Mean Y:([\d.]+)[^\n]*kb\/s/)?.[1];
    if (c.faults.length) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`${m.id}: ${c.faults.join("; ")}`);
    }
    return { made: [tmp], note: `${c.made.frames} frames at ${c.made.rate}, ${c.made.duration.toFixed(6)} s (the original: ${c.source.frames}, ${c.source.rate}, ${c.source.duration.toFixed(6)} s), ${c.keys} key frames; x264 SSIM ${ssim ?? "?"}, PSNR ${psnr ?? "?"} dB` };
  }
  const faults = checkPictures([tmp], srcs, m.size);
  if (faults.length) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`${m.id}: ${faults.join("; ")}`);
  }
  return { made: [tmp], note: "" };
};

const bytesOf = (files) => files.reduce((n, f) => n + (fs.existsSync(f) ? fs.statSync(f).size : 0), 0);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

const main = async () => {
  if (process.argv.includes("--check")) {
    // (npm run check starts with this: it says at once what a fresh checkout lacks)
    const s = staleMedia(), t = staleThumbs();
    if (s.length || t.length) {
      console.error([s.length ? notReady(s) : "", t.length ? thumbsNotReady(t) : ""].filter(Boolean).join("\n"));
      process.exit(1);
    }
    console.log(`${path.relative(ROOT, MEDIA_DIR)}: the ${MEDIA.length} lighter copies (${MEDIA.reduce((n, m) => n + m.files.length, 0)} files) and the ${THUMBS.length} footage thumbnails are ready, by content`);
    return;
  }
  const started = Date.now();
  const force = process.argv.includes("--force");
  const stale = new Map(staleMedia());
  const todo = MEDIA.filter((m) => force || stale.has(m.id));
  console.log(`media folder: ${path.relative(ROOT, MEDIA_DIR)}; ${MEDIA.length - todo.length} of ${MEDIA.length} copies up to date${process.env.VERCEL ? " (kept by Vercel's build cache from the build before)" : ""}, ${todo.length} to make`);
  const record = readManifest();
  const rows = [];
  let failed = false;
  for (const m of MEDIA) {
    const srcs = m.sources.map((s) => path.join(ROOT, s));
    const outs = m.files.map((f) => path.join(MEDIA_DIR, f));
    if (!todo.includes(m)) {
      rows.push(`${m.id.padEnd(30)} ${kb(bytesOf(srcs)).padStart(9)} -> ${kb(bytesOf(outs)).padStart(8)}  up to date`);
      continue;
    }
    const t0 = Date.now();
    console.log(`making ${m.id} from ${m.sources.length === 1 ? m.sources[0] : `${m.sources.length} frames in ${path.dirname(m.sources[0])}`} (${stale.get(m.id) ?? "--force"})`);
    let made;
    try {
      made = makeOne(m);
    } catch (e) {
      console.error(`FAILED: ${e.message}`);
      failed = true;
      continue;
    }
    // into place: a clip of frames as a whole folder, a file by renaming
    if (made.scratch) {
      const dir = path.join(MEDIA_DIR, m.id);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(made.scratch, dir);
    } else fs.renameSync(made.made[0], outs[0]);
    record[m.id] = {
      settings: settingsOf(m),
      sourceHash: sourceHashOf(m),
      hashes: Object.fromEntries(m.files.map((f) => [f, hashFile(path.join(MEDIA_DIR, f))])),
      sourceBytes: bytesOf(srcs),
      bytes: bytesOf(outs),
      seconds: Math.round((Date.now() - t0) / 100) / 10,
    };
    // written after each, so that a run stopped half way keeps what it made
    fs.writeFileSync(MANIFEST, `${JSON.stringify(record, null, 1)}\n`);
    rows.push(`${m.id.padEnd(30)} ${kb(bytesOf(srcs)).padStart(9)} -> ${kb(bytesOf(outs)).padStart(8)}  made in ${((Date.now() - t0) / 1000).toFixed(1)} s${made.note ? `: ${made.note}` : ""}`);
  }
  const before = MEDIA.reduce((n, m) => n + bytesOf(m.sources.map((s) => path.join(ROOT, s))), 0);
  const after = MEDIA.reduce((n, m) => n + bytesOf(m.files.map((f) => path.join(MEDIA_DIR, f))), 0);
  console.log(rows.join("\n"));
  console.log(`in all: ${(before / 1048576).toFixed(1)} MB of originals -> ${(after / 1048576).toFixed(1)} MB in ${path.relative(ROOT, MEDIA_DIR)}${todo.length ? "" : " (nothing to do)"}`);
  // the footage thumbnails (a few seconds)
  try {
    makeThumbs({ force });
  } catch (e) {
    console.error(e?.stderr ? `${e.message}\n${e.stderr}` : (e?.message ?? e));
    console.error("FAILED: the footage thumbnails could not be made.");
    failed = true;
  }
  console.log(`the media step took ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (failed) process.exit(1);
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();

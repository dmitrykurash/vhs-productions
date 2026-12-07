import { EXPORT_MAX_SECONDS, FPS_OUT } from "../types";
import type { ExportJob, FootageDef } from "../types";
import { ExportError } from "./errors";

/**
 * The arithmetic of an export, with nothing of the browser in it (node runs it as it is, see
 * app/tools/export-check.mjs): how many frames, which footage frame each file frame shows, the
 * file's name, the bitrates, the codecs tried in turn and what becomes of the sound.
 */

/** Below this, two times in seconds are the same time (float noise; far below any frame's length). */
export const EPS = 1e-6;
/**
 * A reel shot's t0 is rounded to the millisecond, so its first frame can start a little before it; a
 * frame that starts more than this before t0 belongs to the shot before and is never shown.
 */
export const SHOT_TOLERANCE = 0.004;

/** x, or the whole number it is within float noise of. */
export const snap = (x: number) => {
  const r = Math.round(x);
  return Math.abs(x - r) < 1e-7 ? r : x;
};

export type Plan = {
  /** Seconds from the footage's start (a reel shot's start is its t0). */
  from: number;
  to: number;
  frames: number;
  width: number;
  height: number;
  /** The stretch asked for was longer than EXPORT_MAX_SECONDS and was cut to it. */
  clipped: boolean;
  /** The stretch asked for ran past the footage's end and was cut there. */
  ended: boolean;
};

/** How long the footage is in seconds, as far as the module can know (a clip loops: no end). */
export const footageLength = (f: FootageDef): number => {
  if (f.kind === "reel") return Math.max(0, (f.t1 ?? 0) - (f.t0 ?? 0));
  if (f.kind === "upload") return f.upload && Number.isFinite(f.upload.duration) && f.upload.duration > 0 ? f.upload.duration : Infinity;
  return Infinity;
};

const isWhole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

/** The frames of the file: round((to - from) * FPS_OUT) after the stretch is cut to the footage and to EXPORT_MAX_SECONDS. */
export const planJob = (job: Pick<ExportJob, "footage" | "width" | "height" | "from" | "to">): Plan => {
  const { width, height, footage } = job;
  if (!isWhole(width) || !isWhole(height) || width < 2 || height < 2 || width % 2 || height % 2 || width > 8192 || height > 8192) {
    throw new ExportError(`The file's size must be two even numbers of pixels; ${width} x ${height} is not.`);
  }
  let { from, to } = job;
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new ExportError("The start or the end of the stretch to export is not a number of seconds.");
  from = Math.max(0, from);
  const length = footageLength(footage);
  let ended = false;
  if (to > length + EPS) {
    to = length;
    ended = true;
  }
  if (from >= to - EPS) {
    throw new ExportError(ended ? "The stretch to export starts at or after the end of the footage: choose an earlier start." : "The stretch to export is empty: its end must come after its start.");
  }
  let clipped = false;
  if (to - from > EXPORT_MAX_SECONDS + EPS) {
    to = from + EXPORT_MAX_SECONDS;
    clipped = true;
  }
  const frames = Math.round(snap((to - from) * FPS_OUT));
  if (frames < 1) throw new ExportError(`The stretch to export is shorter than one frame (1/${FPS_OUT} s): make it longer.`);
  return { from, to, frames, width, height, clipped, ended };
};

/** Seconds from the footage's start shown by file frame i. */
export const secondsOf = (plan: Pick<Plan, "from">, i: number) => plan.from + i / FPS_OUT;

/**
 * The vector film's clips: the JPEG shown by file frame i, by the page's own rule
 * (`frameOf` in app/src/engine/effects.ts: frame floor(t * fps / 30) % count of the page's frame t),
 * and the one shown just before it (null on the clip's first round only: the clip loops).
 */
export const clipFrames = (f: Pick<FootageDef, "fps" | "count">, from: number, i: number) => {
  const count = Math.max(1, f.count ?? 97);
  const t = snap(from * FPS_OUT) + i;
  const n = Math.floor((t * f.fps) / FPS_OUT);
  return { shown: n % count, before: n >= 1 ? (n - 1) % count : null, n };
};

/** The JPEG of a clip a player shows `seconds` after the clip's start (footageAt). */
export const clipFrameAt = (f: Pick<FootageDef, "fps" | "count">, seconds: number) => clipFrames(f, Math.max(0, seconds), 0).shown;

/**
 * Where on a video file's own clock (its timestamps) the footage's second s is, and the part of the
 * file that is the footage: a reel shot is t0..t1 of its clip; an upload is all of its file.
 */
export const clockOf = (f: FootageDef) =>
  f.kind === "reel" ? { offset: f.t0 ?? 0, lo: f.t0 ?? 0, hi: f.t1 ?? Infinity } : { offset: 0, lo: -Infinity, hi: Infinity };

/** The file's name: "vhs-" and the stack's ids joined by "+", or "vhs-footage" with nothing applied. */
export const fileName = (job: Pick<ExportJob, "engine" | "reel">, ext: string) => {
  const ids = [...job.engine, ...job.reel].map((l) => String(l.effect.id).replace(/[^A-Za-z0-9_-]/g, "")).filter(Boolean);
  return `${ids.length ? `vhs-${ids.join("+")}` : "vhs-footage"}.${ext.replace(/^\./, "")}`;
};

// ------------------------------------------------------------------------------------ the codecs
export type Container = "mp4" | "webm";
export type VideoRoute = { codec: "avc" | "hevc" | "vp9" | "av1" | "vp8"; container: Container };

/**
 * The codecs tried in turn, each in the container it plays best from. H.264 in MP4 plays everywhere
 * (phones' galleries, chat apps, editors); HEVC in MP4 on Apple devices and most phones; the rest in
 * WebM, which browsers and most video apps play.
 */
export const ROUTES: readonly VideoRoute[] = [
  { codec: "avc", container: "mp4" },
  { codec: "hevc", container: "mp4" },
  { codec: "vp9", container: "webm" },
  { codec: "av1", container: "webm" },
  { codec: "vp8", container: "webm" },
];

export const MIME: Record<Container, string> = { mp4: "video/mp4", webm: "video/webm" };

const NAMES: Record<string, string> = {
  avc: "H.264",
  hevc: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  prores: "ProRes",
  aac: "AAC",
  opus: "Opus",
  mp3: "MP3",
  vorbis: "Vorbis",
  flac: "FLAC",
  ac3: "AC-3 (Dolby Digital)",
  eac3: "E-AC-3 (Dolby Digital Plus)",
  dts: "DTS",
  truehd: "Dolby TrueHD",
  ulaw: "G.711",
  alaw: "G.711",
};
/** A codec's name as people know it. */
export const codecName = (c: string | null | undefined) => (!c ? "an unknown format" : NAMES[c] ?? (c.startsWith("pcm") ? "uncompressed PCM" : c));

/** What the visitor is told when the file is not an H.264 MP4. */
export const routeNote = (r: VideoRoute, width: number, height: number) =>
  r.codec === "avc"
    ? undefined
    : r.container === "mp4"
      ? `This browser cannot make an H.264 video of ${width} x ${height}, so the file is ${codecName(r.codec)} in MP4: it plays on Apple devices and most phones, but not in every browser or editor.`
      : `This browser cannot make an MP4 video of ${width} x ${height}, so the file is WebM (${codecName(r.codec)}): it plays in browsers and most video apps, but not in every phone's gallery. Another browser (Chrome, Edge or Safari) makes MP4.`;

/**
 * Bits a second for the picture: 16 Mbit/s at 1920 x 1080, scaled by the area, kept between
 * 4 and 28 Mbit/s. The pictures are full of noise, scanlines and fine grain, which a stingy
 * encoder turns to mush; the floor keeps the small sizes clean.
 */
export const videoBitrate = (width: number, height: number) => {
  const linear = (16e6 * width * height) / (1920 * 1080);
  return Math.round(Math.min(28e6, Math.max(4e6, linear)) / 1e5) * 1e5;
};

/** Bits a second for sound that is encoded anew (copied sound keeps its own). */
export const AUDIO_BITRATE = { aac: 192_000, opus: 160_000 } as const;

// ------------------------------------------------------------------------------------- the sound
export type AudioRoute =
  | { kind: "none"; note?: string }
  | { kind: "copy"; codec: string; note?: string }
  | { kind: "encode"; codec: "aac" | "opus"; note?: string };

/**
 * What becomes of the footage's sound, from what the browser says it can do (asked before starting):
 *   MP4:  AAC and MP3 are copied as they are; anything else is made AAC if the browser can read it and
 *         write AAC; failing that it is copied if MP4 takes it (with a note), or made Opus; else no sound.
 *   WebM: Opus and Vorbis are copied; anything else is made Opus if the browser can; else no sound.
 */
export const chooseAudio = (a: {
  codec: string | null;
  canDecode: boolean;
  container: Container;
  /** The codecs the container can hold. */
  takes: readonly string[];
  canEncode: { aac: boolean; opus: boolean };
}): AudioRoute => {
  const name = codecName(a.codec);
  if (!a.codec) return { kind: "none", note: "The sound of this file is in a format this page does not know, so the file has no sound." };
  if (a.container === "mp4") {
    if (a.codec === "aac" || a.codec === "mp3") return { kind: "copy", codec: a.codec };
    if (a.canDecode && a.canEncode.aac) return { kind: "encode", codec: "aac" };
    if (a.takes.includes(a.codec)) return { kind: "copy", codec: a.codec, note: `The sound is kept as it was, in ${name}, which some players and phones do not play.` };
    if (a.canDecode && a.canEncode.opus) return { kind: "encode", codec: "opus", note: "The sound is in Opus, which some players and phones do not play." };
  } else {
    if (a.codec === "opus" || a.codec === "vorbis") return { kind: "copy", codec: a.codec };
    if (a.canDecode && a.canEncode.opus) return { kind: "encode", codec: "opus" };
  }
  return {
    kind: "none",
    note: a.canDecode
      ? `This browser cannot write the sound of this file into ${a.container === "mp4" ? "an MP4" : "a WebM"} file, so the file has no sound.`
      : `This browser cannot read the sound of this file (${name}), so the file has no sound.`,
  };
};

/**
 * The size of the footage pictures handed to the sides: the footage's own shape, scaled down (never
 * up) to cover the file's size 1.25 times over, which leaves the sides' cameras room to look closer
 * without the memory of a 4K frame.
 */
export const pictureSize = (w: number, h: number, width: number, height: number) => {
  const s = Math.min(1, 1.25 * Math.max(width / w, height / h));
  return { width: Math.max(2, Math.round(w * s)), height: Math.max(2, Math.round(h * s)) };
};

/** Where a picture of w x h lies when it covers a box of width x height (centred, its overflow cut). */
export const coverRect = (w: number, h: number, width: number, height: number) => {
  const s = Math.max(width / w, height / h);
  const dw = w * s, dh = h * s;
  return { x: (width - dw) / 2, y: (height - dh) / 2, w: dw, h: dh };
};

import {
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  canEncodeAudio,
  canEncodeVideo,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  MPEG_TS,
  Output,
  QTFF,
  Quality,
  StreamTarget,
  UrlSource,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WEBM,
  WebMOutputFormat,
} from "mediabunny";
import type { AudioCodec, InputAudioTrack, InputVideoTrack, Source } from "mediabunny";
import { footageUrl } from "../footage";
import { FPS_OUT } from "../types";
import type { FootageDef, Probe, Still } from "../types";
import { BlobFile } from "./blobfile";
import { abortError, ExportError, withDetail } from "./errors";
import { AUDIO_BITRATE, chooseAudio, clipFrameAt, clipFrames, clockOf, codecName, coverRect, EPS, MIME, pictureSize, ROUTES, routeNote, secondsOf, SHOT_TOLERANCE, videoBitrate } from "./plan";
import type { AudioRoute, Container, Plan, VideoRoute } from "./plan";
import type { Board, Canvas, ExportIO, FileWriter, FootageReader } from "./run";
import { Pair, Sequencer } from "./sequence";

/**
 * The export module's hands: reading footage and writing files with Mediabunny (WebCodecs underneath),
 * drawing with canvases. Everything that touches the browser is in a function, nothing runs at import.
 * The few things node cannot do (canvases, decoding a JPEG, turning a canvas into a frame) are options,
 * which app/tools/export-check.mjs replaces; the rest (Mediabunny's reading, muxing and its encoder and
 * decoder plumbing) runs in the check as it runs in the page, with stand-in codecs.
 */

/** The containers an uploaded file may be in: MP4 and MOV (phones, cameras), WebM and MKV (screen recorders), MPEG-TS (camcorders). */
const FORMATS = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS];

/** A still that may need closing (an ImageBitmap; a canvas needs none). */
type Owned = Still & { close?: () => void };

export type MediaOptions = {
  /** Where a footage file is read from: the reel's clip by URL, an upload from its File. */
  sourceOf?: (f: FootageDef) => Source;
  /** A canvas to draw into. */
  canvas?: (width: number, height: number) => Canvas;
  /** Draw a decoded frame, upright (rotation and pixel shape applied), over the whole canvas. */
  drawSample?: (sample: VideoSample, canvas: Canvas) => void | Promise<void>;
  /** Draw a still over the whole canvas, covering it (centred, overflow cut). */
  drawCover?: (still: Still, canvas: Canvas) => void;
  /** Frame k of a vector-film clip, decoded (an ImageBitmap in the page). */
  clipFrame?: (f: FootageDef, k: number) => Promise<Owned>;
  /** The frame to encode from the finished canvas. */
  sampleOf?: (canvas: Canvas, timestamp: number, duration: number) => VideoSample;
};

// ------------------------------------------------------------------------------ browser defaults
const pageUrl = (rel: string) => (typeof document !== "undefined" ? new URL(rel, document.baseURI).href : rel);

const newCanvas = (width: number, height: number): Canvas => {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
  }
  return new OffscreenCanvas(width, height);
};

/** A canvas's 2D context. `alpha` stays on for the canvases turned into encoder frames (the module's own
 * board): Mediabunny notes that Firefox makes faulty VideoFrames of opaque canvases. They are filled
 * black first, so the file is opaque all the same. */
const ctx2d = (c: Canvas, alpha = false) => {
  const ctx = c.getContext("2d", { alpha }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new ExportError("This browser would not give a canvas to draw the footage on (it may be short of memory): close other tabs and try again.");
  return ctx;
};

/** The size a still is drawn at. */
const sizeOf = (s: Still) => {
  if (typeof VideoFrame !== "undefined" && s instanceof VideoFrame) return { w: s.displayWidth, h: s.displayHeight };
  if (typeof HTMLImageElement !== "undefined" && s instanceof HTMLImageElement) return { w: s.naturalWidth, h: s.naturalHeight };
  return { w: (s as { width: number }).width, h: (s as { height: number }).height };
};

const defaults: Required<MediaOptions> = {
  sourceOf: (f) => {
    if (f.kind === "reel") return new UrlSource(pageUrl(footageUrl(f)), { getRetryDelay: (n) => (n < 3 ? 1 : null) });
    if (f.kind === "upload" && f.upload) return new BlobSource(f.upload.file);
    throw new ExportError("The footage has no video file to read.");
  },
  canvas: newCanvas,
  drawSample: (sample, canvas) => {
    sample.drawWithFit(ctx2d(canvas), { fit: "fill" });
  },
  drawCover: (still, canvas) => {
    const ctx = ctx2d(canvas, true);
    const { w, h } = sizeOf(still);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!(w > 0 && h > 0)) return;
    const r = coverRect(w, h, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(still as CanvasImageSource, r.x, r.y, r.w, r.h);
  },
  clipFrame: () => Promise.reject(new Error("replaced in mediaIO")),
  sampleOf: (canvas, timestamp, duration) => new VideoSample(canvas, { timestamp, duration }),
};

/** A vector-film clip's frames, for one export: the JPEGs as they came (10 to 30 KB each) are kept, so a
 * clip that loops is fetched once; they go with the export (a clip is 1.2 to 2.9 MB of them). */
const clipLoader = (): ((f: FootageDef, k: number) => Promise<Owned>) => {
  const files = new Map<string, Promise<Blob>>();
  return async (f: FootageDef, k: number) => {
    const rel = footageUrl(f, k);
    let file = files.get(rel);
    if (!file) {
      file = fetch(pageUrl(rel)).then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`.trim());
        return r.blob();
      });
      files.set(rel, file);
      file.catch(() => files.delete(rel));
    }
    let blob: Blob;
    try {
      blob = await file;
    } catch (e) {
      throw withDetail(`A frame of the footage could not be loaded (${rel}): check the connection and try again.`, e);
    }
    try {
      return await createImageBitmap(blob);
    } catch (e) {
      throw withDetail(`A frame of the footage could not be decoded (${rel}).`, e);
    }
  };
};

// ---------------------------------------------------------------------------------- the footage
type AudioIn = { track: InputAudioTrack; from: number; to: number };

/** A video file's frames for the file frames, through a decoder, in order (never a playing <video>). */
const videoReader = async (input: Input, track: InputVideoTrack, f: FootageDef, plan: Plan, o: Required<MediaOptions>): Promise<FootageReader> => {
  const clock = clockOf(f);
  const [dw, dh, first, resolution] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), track.getFirstTimestampOrNull(), track.getTimeResolution()]);
  if (first === null) throw new ExportError("The footage's video has no frames.");
  const size = pictureSize(dw, dh, plan.width, plan.height);
  const target = (i: number) => clock.offset + secondsOf(plan, i);

  // Decoding starts at the frame before the first one shown, so that frame 0 has its `before` too.
  const packets = new EncodedPacketSink(track);
  const shownFirst = await packets.getPacket(Math.max(first, target(0) + EPS), { metadataOnly: true });
  let start = shownFirst ? shownFirst.timestamp : first;
  if (shownFirst) {
    const earlier = await packets.getPacket(shownFirst.timestamp - 0.5 / Math.max(1, resolution), { metadataOnly: true });
    if (earlier && earlier.timestamp < shownFirst.timestamp) start = earlier.timestamp;
  }
  const end = Math.min(clock.offset + plan.to + 1, clock.hi + 1);
  const sink = new VideoSampleSink(track);
  const seq = new Sequencer<VideoSample>(sink.samples(start, end)[Symbol.asyncIterator](), clock.lo, (s) => s.close());
  const pair = new Pair<Canvas>(() => undefined);
  const draw = async (s: VideoSample, old: Canvas | null) => {
    const c = old ?? o.canvas(size.width, size.height);
    await o.drawSample(s, c);
    return c;
  };

  // footageAt: a decoder of its own for each call, from the nearest key frame
  let atSink: VideoSampleSink | null = null;
  let atCanvas: Canvas | null = null;
  const sampleAt = async (t: number): Promise<VideoSample | null> => {
    atSink ??= new VideoSampleSink(track);
    const s = (await atSink.getSample(Math.max(first, t + EPS))) ?? (await atSink.getSample(first));
    if (!s || s.timestamp >= clock.lo - SHOT_TOLERANCE) return s;
    // the frame there is the shot before's: the shot's own first frame
    s.close();
    for await (const n of atSink.samples(clock.lo - SHOT_TOLERANCE)) {
      if (n.timestamp >= clock.lo - SHOT_TOLERANCE) return n;
      n.close();
    }
    return null;
  };

  return {
    async frame(i, wantBefore) {
      const { shown, before } = await seq.at(target(i));
      const keepBefore = wantBefore && before ? before.timestamp : null;
      const picture = await pair.get(shown.timestamp, keepBefore, (old) => draw(shown, old));
      const b = wantBefore && before ? await pair.get(before.timestamp, shown.timestamp, (old) => draw(before, old)) : null;
      return { picture, before: b };
    },
    async at(seconds) {
      const t = Math.min(clock.offset + Math.max(0, seconds), clock.hi - EPS);
      const s = await sampleAt(t);
      if (!s) throw new ExportError(`The footage has no picture at ${Math.round(seconds * 100) / 100} s.`);
      try {
        atCanvas ??= o.canvas(size.width, size.height);
        await o.drawSample(s, atCanvas);
      } finally {
        s.close();
      }
      return atCanvas;
    },
    async close() {
      try {
        await seq.close();
      } finally {
        pair.close();
        input.dispose();
      }
    },
  };
};

/** A vector-film clip: its JPEGs by the page's rule, as ImageBitmaps closed when let go of. */
const clipReader = (f: FootageDef, plan: Plan, o: Required<MediaOptions>): FootageReader => {
  const pair = new Pair<Owned>((b) => b.close?.());
  const load = async (k: number, old: Owned | null) => {
    try {
      return await o.clipFrame(f, k);
    } finally {
      old?.close?.();
    }
  };
  let atStill: Owned | null = null;
  return {
    async frame(i, wantBefore) {
      const { shown, before } = clipFrames(f, plan.from, i);
      const keep = wantBefore ? before : null;
      const picture = await pair.get(shown, keep, (old) => load(shown, old));
      const b = wantBefore && before !== null ? await pair.get(before, shown, (old) => load(before, old)) : null;
      return { picture, before: b };
    },
    async at(seconds) {
      const k = clipFrameAt(f, seconds);
      const old = atStill;
      atStill = null;
      atStill = await load(k, old);
      return atStill;
    },
    async close() {
      pair.close();
      atStill?.close?.();
      atStill = null;
    },
  };
};

const cannotDecode = (codec: string | null, w: number, h: number) =>
  codec === "hevc"
    ? `This browser cannot decode the picture of this file: it is HEVC (H.265). Safari decodes it, as do Chrome and Edge on most computers and phones; or use an H.264 copy of the file.`
    : codec === "prores"
      ? "The picture of this file is ProRes, which browsers cannot decode: export an H.264 or HEVC copy of it and use that."
      : `This browser cannot decode the picture of this file (${codecName(codec)}, ${w} x ${h}). Another browser may, or an H.264 MP4 copy of the file will.`;

const openFootage = async (f: FootageDef, plan: Plan, signal: AbortSignal, o: Required<MediaOptions>): Promise<{ reader: FootageReader; audio: AudioIn | null }> => {
  if (f.kind === "clip") return { reader: clipReader(f, plan, o), audio: null };
  if (f.kind === "upload" && !f.upload) throw new ExportError("The video you chose is not there any more: choose it again.");
  const input = new Input({ source: o.sourceOf(f), formats: f.kind === "reel" ? [MP4] : FORMATS });
  let handed = false;
  try {
    let track: InputVideoTrack | null;
    try {
      track = await input.getPrimaryVideoTrack();
    } catch (e) {
      throw withDetail(f.kind === "reel" ? `The footage could not be loaded (${footageUrl(f)}): check the connection and try again.` : "The video you chose could not be read again.", e);
    }
    if (!track) throw new ExportError("The footage has no picture (no video track).");
    if (!(await track.canDecode().catch(() => false))) {
      throw new ExportError(cannotDecode(await track.getCodec(), await track.getDisplayWidth(), await track.getDisplayHeight()));
    }
    if (signal.aborted) throw abortError(signal);
    const reader = await videoReader(input, track, f, plan, o);
    handed = true;
    let audio: AudioIn | null = null;
    if (f.kind === "upload") {
      const a = await input.getPrimaryAudioTrack().catch(() => null);
      if (a) audio = { track: a, from: plan.from, to: plan.to };
    }
    if (signal.aborted) {
      await reader.close();
      throw abortError(signal);
    }
    return { reader, audio };
  } finally {
    if (!handed) input.dispose();
  }
};

// ------------------------------------------------------------------------------------- the file
const audioPacketsAtMost = (seconds: number, sampleRate: number) => Math.ceil(((seconds + 1) / Math.min(0.01, 512 / Math.max(8000, sampleRate))) * 1.34) + 64;

/** The sound, decided before the file starts: copied, encoded anew (and how) or left out. */
const planAudio = async (a: AudioIn, container: Container, takes: readonly string[]) => {
  const { track } = a;
  const codec = await track.getCodec().catch(() => null);
  const [channels, sampleRate] = await Promise.all([track.getNumberOfChannels(), track.getSampleRate()]);
  // does it reach the stretch at all?
  const packets = new EncodedPacketSink(track);
  const last = await packets.getPacket(a.to - EPS, { metadataOnly: true }).catch(() => null);
  if (!last || last.timestamp + last.duration <= a.from + EPS) return { route: { kind: "none" } as AudioRoute, channels, sampleRate, transform: undefined };
  const canDecode = codec ? await track.canDecode().catch(() => false) : false;
  /** Can the browser write it, as it is or made stereo at 48 kHz? */
  const encodable = async (c: "aac" | "opus") => {
    const quality = new Quality({ bitrate: AUDIO_BITRATE[c] });
    const ok = (numberOfChannels: number, rate: number) => canEncodeAudio(c, { numberOfChannels, sampleRate: rate, quality }).catch(() => false);
    if (await ok(channels, sampleRate)) return { transform: undefined };
    const ch = Math.min(2, channels);
    if (await ok(ch, 48000)) return { transform: { numberOfChannels: ch, sampleRate: 48000 } };
    return null;
  };
  const aac = canDecode && container === "mp4" ? await encodable("aac") : null;
  const opus = canDecode ? await encodable("opus") : null;
  const route = chooseAudio({ codec, canDecode, container, takes, canEncode: { aac: !!aac, opus: !!opus } });
  const transform = route.kind === "encode" ? (route.codec === "aac" ? aac : opus)?.transform : undefined;
  return { route, channels, sampleRate, transform };
};

/** Copy the stretch's packets as they are (with the decoder's run-up before it, where the container takes it). */
const copyAudio = async (a: AudioIn, source: EncodedAudioPacketSource, container: Container, signal: AbortSignal) => {
  const { track, from, to } = a;
  const sink = new EncodedPacketSink(track);
  const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
  const preRoll = container === "mp4" ? ((await track.getPreRollDuration()) ?? 0) : 0;
  const start = (await sink.getKeyPacket(from - preRoll, { verifyKeyPackets: true })) ?? (await sink.getFirstKeyPacket({ verifyKeyPackets: true }));
  let first = true;
  if (start) {
    for await (const p of sink.packets(start)) {
      if (signal.aborted) break;
      if (p.timestamp >= to - EPS) break;
      // WebM wants no times before zero: its sound starts with the first packet at or after `from`
      if (p.timestamp + p.duration <= from - preRoll + EPS || (container === "webm" && p.timestamp < from - EPS)) continue;
      await source.add(p.clone({ timestamp: p.timestamp - from }), first ? { decoderConfig } : undefined);
      first = false;
    }
  }
  source.close();
};

/** Decode the stretch and encode it anew, cut to the sample at both ends. */
const encodeAudio = async (a: AudioIn, source: AudioSampleSource, signal: AbortSignal) => {
  const { track, from, to } = a;
  const sink = new AudioSampleSink(track);
  for await (const s of sink.samples(from, to)) {
    try {
      if (signal.aborted) break;
      const end = s.timestamp + s.duration;
      if (end <= from + EPS || s.timestamp >= to - EPS) continue;
      const a0 = Math.max(0, Math.round((from - s.timestamp) * s.sampleRate));
      const a1 = Math.min(s.numberOfFrames, Math.round((to - s.timestamp) * s.sampleRate));
      if (a1 <= a0) continue;
      const piece = a0 > 0 || a1 < s.numberOfFrames ? s.trim(a0, a1) : s;
      try {
        piece.setTimestamp(piece.timestamp - from);
        await source.add(piece);
      } finally {
        if (piece !== s) piece.close();
      }
    } finally {
      s.close();
    }
  }
  source.close();
};

const openWriter = async (plan: Plan, audio: AudioIn | null, signal: AbortSignal, o: Required<MediaOptions>): Promise<FileWriter> => {
  const { width, height, frames } = plan;
  const bitrate = videoBitrate(width, height);
  const quality = new Quality({ bitrate, bitrateMode: "variable" });

  // what the browser can encode, asked before anything is made
  let route: VideoRoute | null = null;
  for (const r of ROUTES) {
    const takes = (r.container === "mp4" ? new Mp4OutputFormat() : new WebMOutputFormat()).getSupportedVideoCodecs();
    if (!takes.includes(r.codec)) continue;
    const ok = await canEncodeVideo(r.codec, { width, height, quality, frameRate: FPS_OUT, latencyMode: "quality" }).catch(() => false);
    if (signal.aborted) throw abortError(signal);
    if (ok) {
      route = r;
      break;
    }
  }
  if (!route) {
    throw new ExportError(`This browser cannot encode a video of ${width} x ${height}: it has no encoder for H.264, HEVC, VP9, AV1 or VP8 at that size. Try a smaller size, or Chrome, Edge or Safari.`);
  }
  const container = route.container;
  const format = container === "mp4" ? new Mp4OutputFormat({ fastStart: "reserve" }) : new WebMOutputFormat();
  const notes: (string | undefined)[] = [routeNote(route, width, height)];

  let sound: Awaited<ReturnType<typeof planAudio>> | null = null;
  if (audio) {
    try {
      sound = await planAudio(audio, container, format.getSupportedAudioCodecs());
    } catch (e) {
      sound = null;
      notes.push("The sound of this file could not be read, so the file has no sound.");
      console.error(e);
    }
    if (sound?.route.note) notes.push(sound.route.note);
    if (signal.aborted) throw abortError(signal);
  }

  const file = new BlobFile();
  // written in 4 MiB pieces (a 2-minute 1080p file is some 60 Blobs, not one per frame)
  const output = new Output({ format, target: new StreamTarget(file.writable(), { chunked: true, chunkSize: 4 * 1024 * 1024 }) });
  const video = new VideoSampleSource({ codec: route.codec, quality, keyFrameInterval: 2, latencyMode: "quality", sizeChangeBehavior: "deny" });
  let done = false;
  try {
    output.addVideoTrack(video, { frameRate: FPS_OUT, maximumPacketCount: frames + 8 });
    const r = sound?.route;
    const seconds = plan.to - plan.from;
    let pump: (() => Promise<void>) | null = null;
    if (audio && sound && r && r.kind === "copy") {
      const src = new EncodedAudioPacketSource(r.codec as AudioCodec);
      output.addAudioTrack(src, { maximumPacketCount: audioPacketsAtMost(seconds, sound.sampleRate) });
      pump = () => copyAudio(audio, src, container, signal);
    } else if (audio && sound && r && r.kind === "encode") {
      const src = new AudioSampleSource({ codec: r.codec, quality: new Quality({ bitrate: AUDIO_BITRATE[r.codec] }), ...(sound.transform ? { transform: sound.transform } : {}) });
      output.addAudioTrack(src, { maximumPacketCount: audioPacketsAtMost(seconds, sound.transform?.sampleRate ?? sound.sampleRate) });
      pump = () => encodeAudio(audio, src, signal);
    }
    try {
      await output.start();
    } catch (e) {
      throw withDetail("The file could not be started.", e);
    }
    if (pump) {
      try {
        await pump();
      } catch (e) {
        if (signal.aborted) throw abortError(signal);
        throw withDetail("The sound could not be written into the file; making the file without its sound will work.", e);
      }
    }
    if (signal.aborted) throw abortError(signal);
    const hasSound = !!pump;
    const mime = MIME[container];
    done = true;
    return {
      mime,
      ext: container,
      sound: hasSound,
      ...(notes.filter(Boolean).length ? { note: notes.filter(Boolean).join(" ") } : {}),
      async add(canvas, i) {
        let sample: VideoSample;
        try {
          sample = o.sampleOf(canvas, i / FPS_OUT, 1 / FPS_OUT);
        } catch (e) {
          throw withDetail(`The picture of frame ${i + 1} could not be taken for the encoder.`, e);
        }
        try {
          await video.add(sample);
        } catch (e) {
          throw withDetail(`The browser's ${codecName(route!.codec)} encoder failed at frame ${i + 1} of ${frames}. A smaller size may work.`, e);
        } finally {
          sample.close();
        }
      },
      async finish() {
        try {
          video.close();
          await output.finalize();
        } catch (e) {
          throw withDetail("The file could not be finished.", e);
        }
        return file.toBlob(mime);
      },
      async cancel() {
        await output.cancel();
      },
    };
  } finally {
    if (!done) await output.cancel().catch(() => undefined);
  }
};

// --------------------------------------------------------------------------------- put together
export const mediaIO = (options: MediaOptions = {}): ExportIO<AudioIn> => {
  const o: Required<MediaOptions> = { ...defaults, clipFrame: clipLoader(), ...options };
  return {
    openFootage: (f, plan, signal) => openFootage(f, plan, signal, o),
    openWriter: (plan, audio, signal) => openWriter(plan, audio, signal, o),
    board: (width, height): Board => {
      const canvas = o.canvas(width, height);
      return { canvas, cover: (still) => o.drawCover(still, canvas) };
    },
  };
};

// --------------------------------------------------------------------------------------- probe
export const probeFile = async (file: File, options: Pick<MediaOptions, "sourceOf"> = {}): Promise<Probe> => {
  const name = file.name ? `"${file.name}"` : "This file";
  if (!options.sourceOf && typeof VideoDecoder === "undefined") {
    throw new ExportError("This browser cannot read video files in the page (it has no WebCodecs video decoder). Chrome, Edge and Safari 16.4 or later can.");
  }
  const input = new Input({ source: options.sourceOf ? options.sourceOf({ id: "upload", label: "", kind: "upload", clip: "", fps: 0, aspect: 1 }) : new BlobSource(file), formats: FORMATS });
  try {
    if (!(await input.canRead())) throw new ExportError(`${name} is not a video this page can read: it takes MP4, MOV, WebM, MKV and MPEG-TS files.`);
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new ExportError(`${name} has no picture in it (no video track): choose a video file.`);
    const codec = await v.getCodec();
    const [width, height] = await Promise.all([v.getDisplayWidth(), v.getDisplayHeight()]);
    if (!codec) throw new ExportError(`The picture of ${name} is in a format this page does not know (${String((await v.getCodecParameterString().catch(() => null)) ?? (await v.getInternalCodecId().catch(() => null)) ?? "?")}). An H.264 MP4 copy of it will work.`);
    if (!(await v.canDecode().catch(() => false))) throw new ExportError(cannotDecode(codec, width, height));
    const duration = await v.computeDuration();
    if (!(duration > 0)) throw new ExportError(`${name} has no frames of video in it.`);
    let fps = 0;
    try {
      fps = (await v.computeFrameRateMetrics()).bestGuessFrameRate;
    } catch {
      fps = (await v.computePacketStats(120).catch(() => null))?.averagePacketRate ?? 0;
    }
    if (!(fps > 0 && Number.isFinite(fps))) fps = FPS_OUT;
    const audio = (await input.getPrimaryAudioTrack().catch(() => null)) !== null;
    return { width, height, duration, fps, audio };
  } catch (e) {
    if (e instanceof ExportError) throw e;
    throw withDetail(`${name} could not be read as a video.`, e);
  } finally {
    input.dispose();
  }
};

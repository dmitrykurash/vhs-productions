import type { ExportModule } from "../types";
import { mediaIO, probeFile } from "./media";
import { runExport } from "./run";

/**
 * The export module: a video file in, a rendered video file out, all in the page (the visitor's file
 * is never sent anywhere). See the FOURTH ROUND notes in ../types.ts for how it is called, and
 * app/tools/export-check.mjs for what is checked of it in node.
 *
 *   index.ts     the three functions the shell calls
 *   run.ts       the export loop: footage frame, engine side, reel side, encoder; abort, progress, clearing up
 *   media.ts     reading and writing with Mediabunny (WebCodecs), drawing with canvases; probe
 *   plan.ts      the arithmetic: frames, which footage frame each file frame shows, names, bitrates, codecs, sound
 *   sequence.ts  walking decoded frames in order; two stills kept by key
 *   blobfile.ts  the file as Blob pieces placed by byte position
 *   errors.ts    failures worded for the visitor
 *
 * Nothing runs at import: load it when it is needed, with import("./export").
 */

/** Whether this browser can make a file at all, and if not, why (in a sentence for the visitor). */
export const canExport: ExportModule["canExport"] = () => {
  const g = globalThis as Record<string, unknown>;
  const has = (name: string) => typeof g[name] === "function";
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return { ok: false, why: "Making a file needs the page to be opened over https: this browser keeps its video encoder from pages opened over plain http." };
  }
  if (!has("VideoEncoder") || !has("VideoFrame")) {
    return { ok: false, why: "This browser cannot make video files in a page: it has no WebCodecs video encoder. Chrome, Edge and Safari (16.4 or later) have one." };
  }
  if (!has("VideoDecoder") || !has("EncodedVideoChunk")) {
    return { ok: false, why: "This browser cannot read video in a page: it has no WebCodecs video decoder. Chrome, Edge and Safari (16.4 or later) have one." };
  }
  if (!has("WritableStream") || !has("Blob") || !has("createImageBitmap")) {
    return { ok: false, why: "This browser is too old to make video files in a page. A recent Chrome, Edge or Safari can." };
  }
  if (typeof document === "undefined" && !has("OffscreenCanvas")) {
    return { ok: false, why: "This browser has no canvas to draw the file's frames on." };
  }
  return { ok: true };
};

/** Measure a video file: its shown size (after rotation), length, frame rate and whether it has sound. */
export const probe: ExportModule["probe"] = (file) => probeFile(file);

/** Make the file. Rejects with a sentence for the visitor, or with an AbortError when `job.signal` aborts. */
export const exportVideo: ExportModule["exportVideo"] = (job, sides) => runExport(job, sides, mediaIO());

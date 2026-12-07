import React, { useCallback, useEffect, useRef, useState } from "react";
import { clock, lengthWords, UPLOAD } from "../stack";
import { EXPORT_MAX_SECONDS, type FootageDef } from "../types";
import { loadExport } from "./media";

/**
 * The visitor's own video: chosen with Upload (a file picker) or dropped anywhere on the page.
 * It is measured by the export module's `probe` and held in the page only, as an object URL of the
 * File (nothing is sent anywhere). One at a time: a new one replaces it; the URL of the one before is
 * revoked once the page has let go of it (after the drawing that replaced it).
 */

/** What the line under the bar says: a few words in capitals, and a sentence after them. */
export type Said = { head?: string; text?: string };

const VIDEO_ENDINGS = /\.(mp4|m4v|mov|qt|webm|mkv|ogv|ogg|avi|3gp|3g2|mts|m2ts|ts|mpg|mpeg|wmv|flv|hevc)$/i;
/** A file that may be a video: its type says so, or it has none and its name ends like one. */
export const looksLikeVideo = (f: File) => (f.type ? f.type.startsWith("video/") || (f.type === "application/octet-stream" && VIDEO_ENDINGS.test(f.name)) : VIDEO_ENDINGS.test(f.name));

/**
 * The words of a failure, as the module gave them (they are written for the visitor). Read from
 * anything with a message, not only this window's Error: a DOMException, or an error made in
 * another realm (a worker's, a frame's), carries its words the same way.
 */
export const messageOf = (e: unknown) => {
  const raw = typeof e === "string" ? e : e && typeof e === "object" && "message" in e ? (e as { message: unknown }).message : "";
  const m = typeof raw === "string" ? raw : "";
  return m.trim() || "The browser could not say why.";
};

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** The facts of a video as the line says them: "1080 × 1920 · 0:24 · with sound". */
export const factsOf = (f: FootageDef) => {
  const u = f.upload;
  if (!u) return "";
  const d = Math.max(0, u.duration);
  return `${u.width} × ${u.height} · ${clock(d).replace(/\.\d$/, "")} · ${u.audio ? "with sound" : "no sound"}`;
};

/**
 * The visitor's video: read, held and let go of. `onReady` and `onRemoved` may return a sentence
 * for the visitor (why the picture is not on the video, or not back on their footage): it is said
 * after the news of the video.
 */
export const useUpload = ({
  say,
  blocked,
  onReady,
  onRemoved,
}: {
  say: (s: Said, hold?: boolean) => void;
  blocked: boolean;
  onReady: (f: FootageDef) => string | void;
  onRemoved: () => string | void;
}) => {
  const [upload, setUpload] = useState<FootageDef | null>(null);
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef({ say, blocked, onReady, onRemoved, upload });
  live.current = { say, blocked, onReady, onRemoved, upload };
  /** The read under way (a later one wins). */
  const reads = useRef(0);

  // the URL of a video let go of: revoked after the drawing that took it off the page
  useEffect(() => {
    const u = upload?.upload?.url;
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [upload]);

  const take = useCallback(async (files: ArrayLike<File> | null | undefined) => {
    const all = Array.from(files ?? []);
    if (!all.length) return;
    const l = live.current;
    if (l.blocked) return l.say({ head: "Wait for the export to finish", text: "A new video can be added when it is done." });
    const videos = all.filter(looksLikeVideo);
    if (!videos.length) return l.say({ head: "That is not a video file", text: "Try an MP4, MOV or WebM." });
    const file = videos[0];
    const several = all.length > 1;
    const n = ++reads.current;
    setReading(true);
    l.say({ head: "Reading your video…" }, true);
    let p;
    try {
      p = await (await loadExport()).probe(file);
    } catch (e) {
      if (n !== reads.current) return;
      setReading(false);
      live.current.say({ head: "Cannot read this video", text: messageOf(e) });
      return;
    }
    if (n !== reads.current) return;
    setReading(false);
    const width = Math.round(p.width),
      height = Math.round(p.height);
    if (!(width > 0 && height > 0 && p.duration > 0)) return live.current.say({ head: "Cannot read this video", text: "It has no picture this browser can show." });
    const url = URL.createObjectURL(file);
    const f: FootageDef = {
      id: UPLOAD,
      label: "Your video",
      kind: "upload",
      clip: "",
      fps: p.fps > 0 ? p.fps : 30,
      aspect: width / height,
      upload: { file, url, width, height, duration: p.duration, audio: Boolean(p.audio) },
    };
    const replaced = Boolean(live.current.upload);
    setUpload(f);
    const why = live.current.onReady(f);
    const notes = [
      several ? "One video at a time: the first was taken." : "",
      p.duration > EXPORT_MAX_SECONDS + 1e-6 ? `Longer than ${lengthWords(EXPORT_MAX_SECONDS)}: an export takes up to ${lengthWords(EXPORT_MAX_SECONDS)} of it.` : "",
      why || "",
    ].filter(Boolean);
    live.current.say({ head: replaced ? `Your video was replaced · ${factsOf(f)}` : `Your video · ${factsOf(f)}`, text: notes.join(" ") || undefined });
  }, []);

  const remove = useCallback(() => {
    if (!live.current.upload) return;
    reads.current++;
    setReading(false);
    setUpload(null);
    const why = live.current.onRemoved();
    live.current.say({ head: "Your video was removed", text: why || undefined });
  }, []);

  const pick = useCallback(() => {
    if (live.current.blocked) return;
    input.current?.click();
  }, []);

  // a file dragged over the page: the whole page takes it (a row of the list carries no files)
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overIt = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = live.current.blocked ? "none" : "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      // out of the window (no element under the pointer), or every enter left again
      if (depth === 0 || !e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      void take(e.dataTransfer?.files);
    };
    const end = () => {
      depth = 0;
      setOver(false);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", overIt);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", overIt);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragend", end);
    };
  }, [take]);

  /** The file picker, hidden: Upload opens it. */
  const picker = (
    <input
      ref={input}
      className="upload-input"
      type="file"
      accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
      tabIndex={-1}
      aria-hidden="true"
      data-upload-input=""
      onChange={(e) => {
        const files = Array.from(e.currentTarget.files ?? []);
        // the same file chosen again is a change too
        e.currentTarget.value = "";
        void take(files);
      }}
    />
  );

  return { upload, reading, over, take, remove, pick, picker };
};

/** Over the whole page while a file is held over it. */
export const DropOverlay: React.FC<{ on: boolean; blocked: boolean }> = ({ on, blocked }) =>
  on ? (
    <div className="drop-overlay" data-drop-overlay="" aria-hidden="true">
      <div className="drop-box">
        <span className="drop-title">{blocked ? "Wait for the export to finish" : "Drop your video"}</span>
        <p className="drop-text">It stays on this device: nothing is uploaded anywhere.</p>
      </div>
    </div>
  ) : null;

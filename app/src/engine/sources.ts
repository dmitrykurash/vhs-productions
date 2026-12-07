import { PLACES, type PlaceName } from "../../../engine/machina/places";
import { bufferedShare } from "../buffered";
import { footageUrl } from "../footage";
import type { FootageDef } from "../types";
import { footageKey } from "./shape";

/**
 * Where the engine's pictures come from while the page runs: the reel's shots as videos playing
 * their stretch of the clip round and round, a visitor's video playing whole round and round, the
 * vector film's clips as their JPEG frames, and the photographs of places. Everything is loaded when
 * it is first asked for (the view asks for all of a stack's footage once its first picture is up,
 * the other picture of a transition before its turn). The footage in use is kept, and a few pieces used last besides (KEEP);
 * older ones are let go and loaded again if asked for. Footage is told apart by `footageKey` (a new
 * upload is new footage under the same id).
 */

/** How many videos and clips not in use are kept, the ones used last first. */
const KEEP = { reel: 4, clip: 2 };
/** How many refused play() calls in a row before a video waits for a click on the stage. */
const REFUSALS = 3;

export const url = (rel: string) => new URL(rel, document.baseURI).href;

/** Hidden, but in the document: some browsers will not play a video that is not. */
let shelf: HTMLDivElement | null = null;
export const onShelf = (el: HTMLElement) => {
  if (!shelf) {
    shelf = document.createElement("div");
    shelf.setAttribute("aria-hidden", "true");
    shelf.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(shelf);
  }
  shelf.appendChild(el);
};

/** Said when a visitor's video cannot be played (a file the browser cannot decode, or one taken away). */
export const UPLOAD_FAILED = "This browser cannot play your video. Try another file (MP4 with H.264 plays almost everywhere).";

// ------------------------------------------------------------------------------- the reel's shots
/**
 * A shot of the reel: a muted video playing from `t0 + 0.05` to `t1 - 0.1` seconds of its clip,
 * round and round. It also keeps the frame it showed before the current one (for the instruments,
 * which do not let go of a picture at once), as a smaller copy, made only when asked for. A
 * visitor's video is one too: the whole file, looping, from its object URL.
 */
export class ReelSource {
  readonly video: HTMLVideoElement;
  readonly start: number;
  readonly end: number;
  error: string | null = null;
  private cur: HTMLCanvasElement | null = null;
  private prev: HTMLCanvasElement | null = null;
  private copiedAt = -1;
  private shown = false;
  private gone = false;
  /** A play() is under way; and how many in a row the browser has refused. */
  private asking = false;
  private refused = 0;
  constructor(readonly footage: FootageDef) {
    const v = document.createElement("video");
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    const upload = footage.kind === "upload";
    this.start = upload ? 0 : (footage.t0 ?? 0) + 0.05;
    this.end = upload ? Infinity : (footage.t1 ?? 1) - 0.1;
    // a visitor's video plays whole: the browser loops it, with no seek of ours at its end
    v.loop = upload;
    v.addEventListener("error", () => {
      if (this.gone) return;
      this.error = upload ? UPLOAD_FAILED : `Could not load the video ${footageUrl(footage)} (${v.error?.message || `media error ${v.error?.code ?? "?"}`}). Check your connection and choose it again.`;
    });
    v.addEventListener("loadedmetadata", () => {
      v.currentTime = this.start;
    });
    v.src = upload ? (footage.upload?.url ?? "") : url(footageUrl(footage));
    onShelf(v);
    this.video = v;
  }
  /** Let it go: no more loading, no more decoding, out of the document. */
  dispose() {
    this.gone = true;
    const v = this.video;
    v.pause();
    v.removeAttribute("src");
    v.load();
    v.remove();
    this.cur = this.prev = null;
  }
  /** Keep it inside its stretch: called on every tick of the page. */
  keep(playing: boolean) {
    const v = this.video;
    if (v.readyState >= 1 && (v.ended || v.currentTime >= this.end || v.currentTime < this.start - 0.2)) v.currentTime = this.start;
    if (playing && v.paused && !this.asking && !this.blocked) this.ask();
    if (!playing && !v.paused) v.pause();
  }
  /**
   * The browser has refused to play it a few times running (autoplay rules: Safari may want a
   * gesture even for a muted video). It is not asked again from keep(), only from retry().
   */
  get blocked() {
    return this.refused >= REFUSALS;
  }
  /** Ask it to play now: called from a press on the stage, which the browser counts as the viewer's own gesture. */
  retry() {
    this.refused = 0;
    this.ask();
  }
  private ask() {
    this.asking = true;
    const done = (ok: boolean) => {
      this.refused = ok ? 0 : this.refused + 1;
      // a refusal is not asked again at once: the next tick, at the soonest a quarter of a second on
      if (ok) this.asking = false;
      else window.setTimeout(() => (this.asking = false), 250);
    };
    let p: Promise<void> | undefined;
    try {
      p = this.video.play();
    } catch {
      return done(false);
    }
    if (p && typeof p.then === "function") p.then(() => done(true), () => !this.gone && done(false));
    else done(true);
  }
  /** The frame it shows now, or null while it has none (never hand the engine a video without a frame). */
  frame(): TexImageSource | null {
    const v = this.video;
    if (v.readyState >= 2 && v.videoWidth > 0) {
      this.shown = true;
      return v;
    }
    return null;
  }
  /** Has it ever had a frame: a source that has, and has none for a moment (while it goes back to its start), is not loading. */
  get started() {
    return this.shown;
  }
  /** How much of its stretch has come, 0 to 1 (1 once it has had a frame), or undefined while the browser cannot tell. */
  get share(): number | undefined {
    return this.shown ? 1 : bufferedShare(this.video, this.start, this.end);
  }
  /** Nothing of it is still loading: it has had a frame, or its stretch has all come, or it has failed (told elsewhere). */
  get complete() {
    return this.shown || Boolean(this.error) || this.share === 1;
  }
  /** The frame before the one it shows now: copies are made as it plays, so this is the last different frame. */
  before(): TexImageSource | null {
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return null;
    if (!this.cur || !this.prev) {
      const mk = () => {
        const c = document.createElement("canvas");
        c.width = 960;
        c.height = Math.round((960 * v.videoHeight) / v.videoWidth);
        return c;
      };
      this.cur = mk();
      this.prev = mk();
    }
    if (v.currentTime !== this.copiedAt) {
      const c = this.prev;
      this.prev = this.cur;
      this.cur = c;
      this.cur.getContext("2d")!.drawImage(v, 0, 0, this.cur.width, this.cur.height);
      // the first copy: there is no frame before it yet
      if (this.copiedAt < 0) this.prev.getContext("2d")!.drawImage(this.cur, 0, 0);
      this.copiedAt = v.currentTime;
    }
    return this.prev;
  }
}

// ------------------------------------------------------------------------ the vector film's clips
/** How many of a clip's frames are asked for at once, after its first. */
const CLIP_AHEAD = 8;

/**
 * One of the vector film's clips: its frames as images, all loaded when the clip is first asked for.
 * The first frame is asked for alone, so that the picture has it soonest; then the rest in order, a
 * few at a time, so that they come in about the order they are played. While they come the clip
 * plays what it has (frame): a frame not yet come is stood in for by the last one before it that has.
 */
export class ClipSource {
  readonly images: HTMLImageElement[];
  error: string | null = null;
  private left: number;
  /** Which frames have come. */
  private have: boolean[];
  /** The next frame to ask for, and how many are asked for and not yet come. */
  private next = 0;
  private asked = 0;
  private gone = false;
  constructor(readonly footage: FootageDef) {
    const n = footage.count ?? 97;
    this.left = n;
    this.have = new Array<boolean>(n).fill(false);
    this.images = Array.from({ length: n }, (_, i) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        this.left--;
        this.have[i] = true;
        this.asked--;
        this.ask();
      };
      img.onerror = () => {
        this.error = `Could not load ${footageUrl(footage, i)}, a frame of the sample clip. Check your connection and choose it again.`;
      };
      return img;
    });
    this.ask();
  }
  /** Ask for the next frames: the first alone, then up to CLIP_AHEAD at a time. */
  private ask() {
    const most = this.next === 0 ? 1 : CLIP_AHEAD;
    while (!this.gone && !this.error && this.next < this.images.length && this.asked < most) {
      const i = this.next++;
      this.asked++;
      this.images[i].src = url(footageUrl(this.footage, i));
    }
  }
  get ready() {
    return this.left <= 0;
  }
  /** Resolves when every frame has loaded; rejects with the first that could not be. */
  whenReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      const look = () => {
        if (this.error) reject(new Error(this.error));
        else if (this.ready) resolve();
        else window.setTimeout(look, 50);
      };
      look();
    });
  }
  /** A clip has all its frames from the moment it is ready, and keeps them (before that, a frame it lacks is loading, not a hold). */
  get started() {
    return this.ready;
  }
  /** How much of it has come: its frames loaded of their count, 0 to 1, in hundredths, rounded down. */
  get share(): number {
    const n = this.images.length;
    return n ? Math.floor(Math.max(0, Math.min(1, 1 - Math.max(0, this.left) / n)) * 100) / 100 : 1;
  }
  /** Let the frames go. */
  dispose() {
    this.gone = true;
    for (const img of this.images) {
      img.onload = img.onerror = null;
      img.removeAttribute("src");
    }
    this.images.length = 0;
    this.left = Infinity;
  }
  /**
   * Frame `index` (rounded, held at the ends). While the clip is loading, the last frame at or before
   * it that has come (the clip plays what it has, and holds where a frame is still to come), or null
   * if none has.
   */
  frame(index: number): TexImageSource | null {
    const i = Math.max(0, Math.min(this.images.length - 1, Math.round(index)));
    if (this.ready) return this.images[i] ?? null;
    for (let j = i; j >= 0; j--) if (this.have[j]) return this.images[j];
    return null;
  }
  /** Whether every frame has come (or the clip has failed, which is told elsewhere): nothing of it is still loading. */
  get complete() {
    return this.ready || Boolean(this.error);
  }
}

const reels = new Map<string, ReelSource>();
const clips = new Map<string, ClipSource>();
/** When each piece of footage was last wanted (a count of calls to keepSources, not a time). */
const lastWanted = new Map<string, number>();
let tick = 0;

/** The source of a piece of footage if it has been made, else undefined (none is made). */
const madeFor = (f: FootageDef): ReelSource | ClipSource | undefined => (f.kind === "reel" || f.kind === "upload" ? reels.get(footageKey(f)) : clips.get(footageKey(f)));

/** The source of a piece of footage, made when it is first asked for. */
export const sourceOf = (f: FootageDef): ReelSource | ClipSource => {
  const key = footageKey(f);
  if (f.kind === "reel" || f.kind === "upload") {
    let s = reels.get(key);
    if (!s) reels.set(key, (s = new ReelSource(f)));
    return s;
  }
  let s = clips.get(key);
  if (!s) clips.set(key, (s = new ClipSource(f)));
  return s;
};

/**
 * How much of these pieces of footage has come, 0 to 1: the least of theirs (a clip's frames loaded
 * of its count, a video's stretch buffered of its length; one that has had a frame counts whole), or
 * undefined if one of them cannot tell, or none has a source. One with no source yet is not loading
 * (a transition's other footage before it is first needed) and is left out. Makes no source.
 */
export const shareOf = (all: FootageDef[]): number | undefined => {
  let least: number | undefined;
  for (const f of all) {
    const s = madeFor(f);
    if (!s) continue;
    const share = s.share;
    if (share === undefined) return undefined;
    least = Math.min(least ?? 1, share);
  }
  return least;
};

/**
 * What is still coming of these pieces of footage while the picture is up: null when nothing is (each
 * that has a source has all its frames, or has had a frame, or has its stretch buffered, or has
 * failed, which is told elsewhere); else how much of those still coming has come, as shareOf. A
 * clip plays the frames it has while the rest come (ClipSource.frame): it is coming until all have.
 */
export const stillComing = (all: FootageDef[]): { share: number | undefined } | null => {
  const coming = all.filter((f) => {
    const s = madeFor(f);
    return s && !s.complete;
  });
  return coming.length ? { share: shareOf(coming) } : null;
};

/** Drop the sources that are not wanted beyond the `keep` used last. A visitor's video that is not wanted is let go at once (its URL is the shell's, and is revoked when it is replaced). */
const prune = <S extends { dispose(): void }>(map: Map<string, S>, wanted: Set<string>, keep: number) => {
  const idle = [...map.keys()].filter((id) => !wanted.has(id)).sort((a, b) => (lastWanted.get(b) ?? 0) - (lastWanted.get(a) ?? 0));
  for (const id of [...idle.slice(keep), ...idle.slice(0, keep).filter((k) => k.startsWith("upload:"))]) {
    map.get(id)!.dispose();
    map.delete(id);
  }
};

/**
 * Let go of the source of a piece of footage that has failed, once its error has been reported:
 * the next time it is asked for (the effect or the footage chosen again, Reset) a new one is made
 * and loads it again.
 */
export const dropSource = (f: FootageDef) => {
  const map: Map<string, { dispose(): void }> = f.kind === "clip" ? clips : reels;
  const key = footageKey(f);
  map.get(key)?.dispose();
  map.delete(key);
};

/** Whether a video among these (footage keys) is waiting for a click, the browser having refused to play it. */
export const blockedSources = (wanted: Set<string>) => [...reels.entries()].some(([id, s]) => wanted.has(id) && s.blocked);
/** Ask the videos among these that wait for a click to play: call it from the click itself. */
export const retryPlay = (wanted: Set<string>) =>
  reels.forEach((s, id) => {
    if (wanted.has(id) && s.blocked) s.retry();
  });

/** Every tick: the videos that are wanted (footage keys) play (while `playing`), the rest stand still; sources long unused are let go. */
export const keepSources = (wanted: Set<string>, playing: boolean) => {
  tick++;
  wanted.forEach((id) => lastWanted.set(id, tick));
  reels.forEach((s, id) => s.keep(playing && wanted.has(id)));
  prune(reels, wanted, KEEP.reel);
  prune(clips, wanted, KEEP.clip);
};

// ----------------------------------------------------------------------------- the places
const photos = new Map<PlaceName, { img: HTMLImageElement; ok: boolean; error: string | null }>();
/**
 * The photograph of a place, or null while it loads. An error is returned once: the next call
 * loads it again (the caller reports the error and asks again only when the effect is chosen again).
 */
export const photoOf = (name: PlaceName): { img: HTMLImageElement | null; error: string | null } => {
  const failed = photos.get(name);
  if (failed?.error) {
    photos.delete(name);
    return { img: null, error: failed.error };
  }
  let p = photos.get(name);
  if (!p) {
    const img = new Image();
    const entry = { img, ok: false, error: null as string | null };
    img.onload = () => (entry.ok = true);
    img.onerror = () => (entry.error = `Could not load the photograph ${PLACES[name].file} for the Wall of screens filter. Check your connection and try again.`);
    img.src = url(PLACES[name].file);
    photos.set(name, (p = entry));
  }
  return { img: p.ok ? p.img : null, error: p.error };
};

/** The photograph of a place, loaded: resolves with it, or rejects with what could not be loaded. */
export const loadPhoto = (name: PlaceName): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const look = () => {
      const p = photoOf(name);
      if (p.error) reject(new Error(p.error));
      else if (p.img) resolve(p.img);
      else window.setTimeout(look, 50);
    };
    look();
  });

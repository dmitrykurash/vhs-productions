/**
 * How the reel's clips are played in the Player. Footage picks its moment by trimming the clip
 * (OffthreadVideo trimBefore, inside Freeze), and the moment moves on every drawing; in the Player
 * that is a paused <video> seeked to a new time 15 times a second. Two things are fixed here, for
 * the reel's clips only (/reel/clips/<clip>.mp4):
 *
 * 1. The src stays put. Remotion gives a video's src a media fragment, #t=start,end, worked out
 *    from the trim; its end grows with trimBefore, so the src changed on every drawing and the
 *    browser loaded the clip again each time: no picture ever came. Remotion leaves a src that
 *    already has a fragment alone, and staticFile() returns the src of a matching entry in
 *    window.remotion_staticFiles. So the clips are listed there with a fragment that means nothing
 *    to the browser (a fragment is never sent: the URL fetched is the same).
 *
 * 2. Seeks are not cut short. A seek decodes from the last key frame (every 6 frames in these
 *    clips); asked for a new time before it is done, Chrome drops it and starts again, and shows
 *    nothing until the requests stop. On a machine where a seek takes longer than a drawing the
 *    picture froze while the Player ran at full speed. Here, while one of these clips is seeking,
 *    a new time is kept and asked for as soon as the seek lands, so every seek shows its picture
 *    and the clip always heads for the latest moment. On a fast machine nothing changes.
 *
 * The visitor's video (an object URL, given the fragment #upload by ./source.tsx, so Remotion leaves
 * its src alone as it leaves the clips') is played the same way, and its seeks are kept the same way:
 * its key frames may be seconds apart.
 *
 * The same list carries every other file the side asks staticFile() for (FILES), with a src relative
 * to the page ("reel/tex/grain-1.png"), as the shell's own footage URLs are: unlisted, staticFile()
 * always answers from the root of the domain ("/reel/tex/grain-1.png"), and the site would break in a
 * folder below it. This module must run before the films' modules (some call staticFile() as they
 * load): it is the first import of ./index.tsx.
 */
const CLIPS = ["look", "road", "metal", "ring", "skull"];
const MARK = "#reel";
/** The fragment of the visitor's video's src (./source.tsx). */
const UPLOAD_MARK = "#upload";

/** Every file of the reel side at run time, as staticFile() is asked for it. Keep in step with index.tsx. */
export const FILES = [
  ...CLIPS.map((clip) => `reel/clips/${clip}.mp4`),
  ...[1, 2, 3, 4].map((n) => `reel/tex/grain-${n}.png`),
  "textures/scratch.jpg",
  "reel/img/wheel.png",
  ...CLIPS.map((clip) => `reel-heat/${clip}.png`),
];

type StaticFile = { name: string; src: string; sizeInBytes: number; lastModified: number };

if (typeof window !== "undefined") {
  const w = window as Window & { remotion_staticFiles?: StaticFile[] };
  const listed = w.remotion_staticFiles ?? [];
  const ours = FILES.map((name) => ({ name, src: name.startsWith("reel/clips/") ? `${name}${MARK}` : name, sizeInBytes: 0, lastModified: 0 })).filter((f) => !listed.some((l) => l.name === f.name));
  w.remotion_staticFiles = [...listed, ...ours];

  const proto = HTMLMediaElement.prototype as HTMLMediaElement & { __reelSeeks?: boolean };
  const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
  if (time?.get && time.set && !proto.__reelSeeks) {
    proto.__reelSeeks = true;
    const get = time.get, set = time.set;
    const next = new WeakMap<HTMLMediaElement, number>();
    const watched = new WeakSet<HTMLMediaElement>();
    const ours = (el: HTMLMediaElement) => el.tagName === "VIDEO" && ((el.src.includes("/reel/clips/") && el.src.endsWith(MARK)) || el.src.endsWith(UPLOAD_MARK));
    Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
      configurable: true,
      enumerable: time.enumerable,
      get() {
        return get.call(this);
      },
      set(this: HTMLMediaElement, value: number) {
        if (!ours(this)) return set.call(this, value);
        if (!watched.has(this)) {
          watched.add(this);
          const land = () => {
            const t = next.get(this);
            next.delete(this);
            if (t !== undefined && Math.abs(t - get.call(this)) > 1e-3) set.call(this, t);
          };
          this.addEventListener("seeked", land);
          // a new src cancels the seek in flight without a seeked: start from scratch
          this.addEventListener("emptied", () => next.delete(this));
        }
        if (this.seeking) next.set(this, value);
        else set.call(this, value);
      },
    });
  }
}

export {};

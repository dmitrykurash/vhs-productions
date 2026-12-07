import { footageUrl } from "../footage";
import type { FootageDef, Offline, OfflineArgs, Still } from "../types";
import { filePlanner, followsPlayer, needsOf, partnerTime } from "./drive";
import { inputs, type Pictures } from "./frame";
import { footageKey } from "./shape";
import { ClipSource, loadPhoto, onShelf, sourceOf, url } from "./sources";
import { NO_FLOAT, currentStage, getStage, givePhoto, holdStage, releaseStage, stageFailed, type Stage } from "./stage";

/**
 * The engine side's frames of a file (types.ts `Side.offline`): the stack drawn frame after frame
 * on request, each exactly as the page draws it i / 30 s after Reset (drive.ts filePlanner: the
 * same stack, the same frame numbers, the same numbers at the file's size), on the page's one
 * stage, made at the file's width x height (stage.ts; the live View is unmounted meanwhile).
 *
 * The pictures:
 *   - a visitor's video or a reel shot: the frame the export hands in (`picture`), and the frame
 *     before it (`before`) for the instruments;
 *   - a vector-film clip shown as a player shows it (drive.ts followsPlayer): the frame handed in
 *     too, which follows the stretch chosen; shown otherwise (an instrument on its own clip, B12 and
 *     B14 on theirs, a transition's shots), its own JPEG frame of the number the page shows
 *     round(from x 30) frames on (drive.ts filePlanner), loaded whole before the first frame; what
 *     is handed in is then not used;
 *   - a transition's other footage (a reel shot): played by a video of its own, sought to where the
 *     page's would be (drive.ts partnerTime) before the frame is drawn;
 *   - the photographs of places: loaded and given to the engine before the first frame.
 * Nothing is drawn while anything is missing: such a frame is refused, never drawn.
 *
 * The stage is held for the file from the start to dispose (stage.ts holdStage): a live View still
 * mounted draws nothing meanwhile. dispose makes the engine again at the size it had before.
 */

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Said of a frame asked for, or still under way, after the file was given back (stopped). */
const STOPPED = "The file was stopped.";

/**
 * A picture the engine can measure. The engine reads a picture's size from its width (or a video's
 * or an image's own); a VideoFrame says its size otherwise, so it is copied into a canvas first.
 */
const copies: HTMLCanvasElement[] = [];
const usable = (s: Still, slot: 0 | 1): TexImageSource => {
  if (typeof VideoFrame === "undefined" || !(s instanceof VideoFrame)) return s as TexImageSource;
  let c = copies[slot];
  if (!c) c = copies[slot] = document.createElement("canvas");
  if (c.width !== s.displayWidth || c.height !== s.displayHeight) {
    c.width = s.displayWidth;
    c.height = s.displayHeight;
  }
  c.getContext("2d")!.drawImage(s, 0, 0, c.width, c.height);
  return c;
};

/** How long a video may take to load or to land on a frame before the file is given up. */
const PATIENCE = 20000;

/** A reel shot shown as a transition's other picture: a video of its own, sought frame by frame; the frame shown and the last different one before it. */
class Seeker {
  readonly video: HTMLVideoElement;
  cur: HTMLCanvasElement | null = null;
  prev: HTMLCanvasElement | null = null;
  private at = -1;
  private gone = false;
  constructor(readonly footage: FootageDef) {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url(footageUrl(footage));
    onShelf(v);
    this.video = v;
  }
  private wait(ok: string, what: string): Promise<void> {
    const v = this.video;
    return new Promise((resolve, reject) => {
      const done = (f: () => void) => {
        window.clearTimeout(timer);
        v.removeEventListener(ok, yes);
        v.removeEventListener("error", no);
        f();
      };
      const yes = () => done(resolve);
      const no = () => done(() => reject(new Error(`Could not load the sample video ${footageUrl(this.footage)}, which the transition filter cuts to and from. Check your connection and try again.`)));
      const timer = window.setTimeout(() => done(() => reject(new Error(`The sample video ${footageUrl(this.footage)} took too long ${what}. Check your connection and try again.`))), PATIENCE);
      v.addEventListener(ok, yes);
      v.addEventListener("error", no);
    });
  }
  async ready() {
    if (this.video.readyState < 2) await this.wait("loadeddata", "to load");
  }
  /** Land on the frame the page shows on frame `t`, keeping the one shown before. */
  async to(t: number) {
    const v = this.video, f = this.footage;
    const time = partnerTime(f, t);
    const index = Math.floor(time * (f.fps || 24));
    if (index === this.at) return;
    if (Math.abs(v.currentTime - time) > 1e-4 || v.readyState < 2) {
      const landed = this.wait("seeked", "to find its frames");
      v.currentTime = time;
      await landed;
    }
    // given back while it sought (the file was stopped): nothing more to do
    if (this.gone) return;
    const mk = () => {
      const c = document.createElement("canvas");
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      return c;
    };
    const first = !this.cur;
    if (first) {
      this.cur = mk();
      this.prev = mk();
    }
    [this.prev, this.cur] = [this.cur!, this.prev!];
    this.cur.getContext("2d")!.drawImage(v, 0, 0, this.cur.width, this.cur.height);
    if (first) this.prev.getContext("2d")!.drawImage(this.cur, 0, 0);
    this.at = index;
  }
  dispose() {
    this.gone = true;
    const v = this.video;
    v.removeAttribute("src");
    v.load();
    v.remove();
    for (const c of [this.cur, this.prev]) if (c) c.width = c.height = 0;
    this.cur = this.prev = null;
  }
}

export const offline = async (args: OfflineArgs): Promise<Offline> => {
  const { layers, footage, width, height, frames, from } = args;
  if (!layers.length) throw new Error("There is no filter to draw into the file. Add a filter and try again.");
  if (!(Number.isInteger(width) && Number.isInteger(height) && width >= 2 && height >= 2 && width % 2 === 0 && height % 2 === 0 && width <= 4096 && height <= 4096))
    throw new Error(`The picture cannot be made at ${width} x ${height}: both sides must be even and no more than 4096.`);
  const failed = stageFailed();
  if (failed) throw new Error(failed);
  let planner: ReturnType<typeof filePlanner>;
  try {
    planner = filePlanner(layers, footage, width, height, from ?? 0);
  } catch (e) {
    throw new Error(`The filters of this stack could not be prepared for the file (${message(e)}). Try again, or remove the filter added last.`);
  }
  // the stage at the file's size, held for the file; it is given back at the size it had (dispose)
  const had = currentStage();
  const back: [number, number] | null = had ? [had.W, had.H] : null;
  const token = {};
  holdStage(token);
  let s: Stage | null = null;

  const mainKey = footageKey(footage);
  const others = new Map<string, Seeker | ClipSource>();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    others.forEach((o) => {
      if (o instanceof Seeker) o.dispose();
    });
    others.clear();
    for (const c of copies) c.width = c.height = 0;
    copies.length = 0;
    // the engine at the size the page had, for the live View (which makes it at its own size anyway)
    const now = currentStage();
    if (back && s && now === s && (back[0] !== s.W || back[1] !== s.H)) {
      try {
        getStage(back[0], back[1]);
      } catch {
        // the View says so when it is mounted again
      }
    }
    releaseStage(token);
  };

  // everything a frame needs besides the footage handed in, loaded before the first frame
  let clip: ClipSource | null = null;
  try {
    s = getStage(width, height);
    if (planner.built.float && !s.float) throw new Error(NO_FLOAT);
    const needs = needsOf(planner.built, footage, frames);
    for (const name of needs.places) givePhoto(s, name, await loadPhoto(name));
    // (a photograph is given to the engine as it is now: the stage must still be this one)
    if (footage.kind === "clip" && !followsPlayer(planner.page, footage, frames)) {
      clip = sourceOf(footage) as ClipSource;
      await clip.whenReady();
    }
    for (const g of needs.footage) {
      if (g.kind === "clip") {
        const c = sourceOf(g) as ClipSource;
        others.set(footageKey(g), c);
        await c.whenReady();
      } else {
        const sk = new Seeker(g);
        others.set(footageKey(g), sk);
        await sk.ready();
      }
    }
  } catch (e) {
    dispose();
    throw new Error(message(e));
  }
  const stage = s!;

  let picture: TexImageSource | null = null;
  let before: TexImageSource | null = null;
  const pictures: Pictures = {
    frame: (f, index) => {
      const k = footageKey(f);
      if (k === mainKey) return clip ? clip.frame(index) : picture;
      const o = others.get(k);
      return !o ? null : o instanceof ClipSource ? o.frame(index) : o.cur;
    },
    before: (f, index) => {
      const k = footageKey(f);
      if (k === mainKey) return clip ? clip.frame(Math.round(index) - 1) : before;
      const o = others.get(k);
      return !o ? null : o instanceof ClipSource ? o.frame(Math.round(index) - 1) : o.prev;
    },
    started: () => true,
  };

  /** Stopped (dispose, which may come while a frame waits for a seek), lost, or the stage taken: no frame is drawn. */
  const stillOurs = () => {
    if (disposed) throw new Error(STOPPED);
    const lost = stageFailed();
    if (lost) throw new Error(lost);
    if (currentStage() !== stage) throw new Error("The picture was taken over by something else on the page while the file was being made. Try again.");
  };
  const frame = async (i: number, pic: Still, bef: Still | null) => {
    stillOurs();
    const plan = planner.plan(i);
    for (const part of [plan.a, plan.b]) {
      const o = part?.ref ? others.get(footageKey(part.ref.footage)) : undefined;
      if (o instanceof Seeker) await o.to(i);
    }
    // dispose may have come while a seek was awaited: then nothing is drawn (the stage is the page's again)
    stillOurs();
    picture = usable(pic, 0);
    before = bef ? usable(bef, 1) : null;
    const input = inputs(plan, (name) => stage.photos.has(name), pictures);
    if ("wait" in input) throw new Error(`Frame ${i} of the file could not be drawn: something it shows was not loaded. Try again.`);
    try {
      stage.engine.render(input);
    } catch (e) {
      throw new Error(`Frame ${i} of the file could not be drawn (${message(e)}). Try again, or choose a smaller size.`);
    }
    return stage.canvas;
  };

  return { frame, dispose };
};

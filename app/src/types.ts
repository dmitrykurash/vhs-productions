/**
 * The contract between the three parts of the editor:
 *
 *   the shell        app/src/main.tsx      the list, the stage, the stack of applied effects, the controls
 *   the engine side  app/src/engine/       filters that are settings of the WebGL 2 engine (engine/)
 *   the reel side    app/src/reel/         filters that are SVG/CSS filter components, played in a
 *                                           Remotion Player
 *
 * Each side exports `EFFECTS: EffectMeta[]` and `View: React.FC<ViewProps>` from its index file
 * (and what else `Side` names). The shell knows nothing else about them, and the two sides nothing
 * of each other: all three are built against this file, so a change here is a change to each.
 *
 * STACKS: several effects can be applied to one picture, a "stack" (see Layer).
 *
 *   - The stack is a list of effects in the order they are applied: the first is applied to the
 *     footage, the next to the result, and so on. An effect is in the stack once at most.
 *   - All the engine effects in a stack make ONE picture: the engine is one machine (signal, tube,
 *     lens, camera), so its effects are settings of that machine laid over each other in stack order
 *     (where two set the same thing, the later one wins). The engine reads the footage itself.
 *   - The reel side's effects are browser filters. One can be laid over the engine's picture or over
 *     another reel effect, but the engine cannot read a browser-filtered picture. So in a stack every
 *     engine effect comes before every reel effect; the shell keeps that order.
 *   - A reel effect marked `first` needs the footage itself (or has its own subject): it can only be
 *     the first of the stack, with no engine effect in it.
 *   - When a stack has both kinds, both views are mounted: the engine's with `hidden`, and the reel's
 *     with `under` = the engine's live picture, which it treats in place of the footage.
 *   - An empty stack is the shell's business (it shows the footage as it is); a view never gets one.
 *
 * UPLOADS AND FILES: a visitor can bring a video file of their own
 * (footage of kind "upload"), and can have the picture rendered to a video file (app/src/export/).
 *
 *   - An upload is held in the page only (an object URL of the File): nothing is sent anywhere.
 *     There is one at a time, with the id "upload". Every effect that takes footage takes it, on
 *     both sides, in the live view and in the file.
 *   - The file is always FPS_OUT frames a second, the clock of the effects. Frame i of the file is
 *     the picture the page shows i / FPS_OUT seconds after Reset, with the footage where a player
 *     would have it at that moment. What is exported is what is previewed.
 *   - To make the file each side draws frame after frame on request, not in real time
 *     (`Side.offline`): the engine side first if the stack has engine layers, then the reel side
 *     over its picture. While an export runs the shell keeps both Views unmounted, so a side may
 *     use for it whatever its View uses (the engine its one WebGL context).
 *   - The export module (app/src/export/index.ts) reads the footage's frames, calls the sides and
 *     writes the file. The shell calls only `canExport`, `probe` and `exportVideo` of it.
 */
import type React from "react";

/** Frames a second of the effects' clock and of every exported file. */
export const FPS_OUT = 30;

/** The longest stretch of footage one exported file can hold, in seconds. The shell offers no more; the export module takes no more. */
export const EXPORT_MAX_SECONDS = 120;

/** The long sides, in pixels, an exported file can have. The short side follows the picture's shape, rounded to even. */
export const EXPORT_SIZES = [640, 960, 1280, 1920] as const;

export type ParamDef =
  | { key: string; label: string; type: "range"; min: number; max: number; step?: number; value: number; hint?: string }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[]; value: string; hint?: string }
  | { key: string; label: string; type: "toggle"; value: boolean; hint?: string };

/** The current value of every parameter of the selected effect, by key. */
export type Params = Record<string, number | string | boolean>;

/**
 * A piece of existing footage the effects can be shown on.
 *   reel   a shot of one of the reel's five clips: public/reel/clips/<clip>.mp4 from `t0` to `t1` seconds
 *          (the 19 named shots of SHOTS in app/src/reel/dc/Footage.tsx; 1920x1080, 24 fps, H.264, no sound)
 *   clip   one of the vector film's six clips: public/machina/clips/<clip>/000.jpg ... (engine/machina/clips.json;
 *          97 frames, 752x560, 24 fps)
 *   upload the visitor's own video file (see Upload): id "upload", clip "", `fps` the file's own rate
 */
export type FootageDef = {
  /** Unique: the reel shot's name ("look", "chase", ...), "m-" + the clip's name ("m-hand", ...), or "upload". */
  id: string;
  label: string;
  kind: "reel" | "clip" | "upload";
  clip: string;
  /** upload: the file and what was measured of it. */
  upload?: Upload;
  /** reel: the shot's first and last second in its clip. */
  t0?: number;
  t1?: number;
  /** clip: how many frames it has. */
  count?: number;
  fps: number;
  /** Width over height. */
  aspect: number;
};

/**
 * The visitor's own video. The shell makes it (with `probe` of the export module) when a file is
 * chosen or dropped, and revokes `url` when the upload is replaced or removed.
 */
export type Upload = {
  file: File;
  /** An object URL of the file, for a <video>. */
  url: string;
  /** The picture's size in pixels as it is shown (after any rotation the file asks for). */
  width: number;
  height: number;
  /** Seconds. */
  duration: number;
  /** Whether the file has sound. */
  audio: boolean;
};

export type EffectMeta = {
  /** The effect's address: a letter for its group and a number, e.g. "A13". Shown in the list, used as the URL hash, quoted in feedback. */
  id: string;
  /** Title of its group in the list. */
  group: string;
  name: string;
  /** One or two plain sentences: what it is and what it models. */
  about: string;
  /** Where it lives in the repo (file paths), so it can be found. */
  source: string;
  /** Which film(s) it was made for or is used in. */
  film: string;
  renderer: "engine" | "reel";
  params: ParamDef[];
  /** The footage it is shown on when first selected (a FootageDef id). */
  footage: string;
  /**
   * Which of the site's own footage it can be shown on. Empty: it has a subject of its own and the
   * footage picker is hidden. An upload is not named here: every effect with a non-empty list takes one.
   */
  footageKinds: ("reel" | "clip")[];
  /** A caveat shown under the stage, e.g. "Not a video effect: shown on the wheel cut-out it was made for." */
  note?: string;
  /**
   * Reel side only. True: it makes its picture from the footage itself (several moments of it at
   * once, or data measured from it) or has a subject of its own, so it cannot treat another
   * effect's picture: in a stack it can only be the first, and no engine effect can be in the
   * stack with it. Reel effects without it can treat any picture under them.
   */
  first?: boolean;
};

/** One effect applied to the picture, with the current value of each of its parameters. */
export type Layer = { effect: EffectMeta; params: Params };

/**
 * A picture one side draws live for another to treat (the engine's, for the reel side's filters).
 * Copy from the canvas (a 2D `drawImage` inside `drawn`, which is called in the same task as each
 * new drawing, gets the frame); do not move the canvas, style it or keep a WebGL context on it.
 */
export type LivePicture = {
  canvas: HTMLCanvasElement;
  /** Hear of every new drawing. Returns the way to stop hearing. */
  subscribe: (drawn: () => void) => () => void;
};

/**
 * `ms`: what a frame takes the machine, from starting it to the graphics card having finished it (the engine side says it).
 * `progress`: while loading, how much of what is loading has come, 0 to 1 (frames of a clip loaded of
 * its count, a video's stretch buffered of its length), when the view can tell; left out when it cannot
 * (the shell then shows a load of unknown length). Never made up: no number that creeps on its own.
 */
export type ViewStatus = { fps?: number; ms?: number; error?: string; loading?: boolean; progress?: number };

export type ViewProps = {
  /** This side's effects of the stack, in the order they are applied. Never empty; all of this side's renderer. */
  layers: Layer[];
  footage: FootageDef;
  playing: boolean;
  /** Reel side: the picture to treat in place of the footage (given when engine effects come first in the stack). */
  under?: LivePicture | null;
  /** Engine side: draw as usual, but show nothing: the reel side shows the picture (it has been given `under`). */
  hidden?: boolean;
  /**
   * Quality (the size of the live picture) is in the address (`w`, `k`), as before. The shell now
   * changes it with history.replaceState and renders again, without a reload: a View reads it on
   * every render or frame, never once at load, and goes on at the new size with its clock kept.
   */
  /** Report frames per second, the time a frame takes, loading and errors to the shell (it shows them in the corner of the stage). */
  onStatus?: (s: ViewStatus) => void;
};

export type Side = {
  EFFECTS: EffectMeta[];
  View: React.FC<ViewProps>;
  /** Engine side: the page's one live picture, for `under` (null where there is no WebGL 2). The same object every time. */
  picture?: () => LivePicture | null;
  /**
   * Of these layers of this side, the ids of those that do nothing at the moment because later
   * layers replace everything they set (two transitions, two kinds of tube): the shell dims them.
   */
  idle?: (layers: Layer[]) => string[];
  /**
   * Width over height of the picture this side draws for these layers on this footage: 16/9 for the
   * site's own footage and for an effect that keeps a frame of its own (a wall of screens), the
   * upload's own shape otherwise. For a stack with engine layers the shell asks the engine side
   * (with the engine layers), else the reel side; it gives the stage that shape, and a file the
   * size `long side x long side / aspect` (or the other way for a tall picture), both even.
   */
  aspect?: (layers: Layer[], footage: FootageDef) => number;
  /**
   * Get ready to draw the frames of a file. Rejects with an Error whose message can be shown to the
   * visitor as it is (this browser cannot do it, the footage could not be read, ...).
   */
  offline?: (args: OfflineArgs) => Promise<Offline>;
};

/** A picture handed from one stage of an export to the next: anything a canvas or a texture takes. */
export type Still = HTMLCanvasElement | OffscreenCanvas | ImageBitmap | VideoFrame | HTMLImageElement;

export type OfflineArgs = {
  /** This side's layers of the stack, in the order they are applied. Never empty. */
  layers: Layer[];
  footage: FootageDef;
  /** The size of the file's picture in pixels. Both even. */
  width: number;
  height: number;
  /** How many frames will be asked for. */
  frames: number;
  /**
   * Where the file's stretch starts, in seconds from the start of the footage (ExportJob.from).
   * File frame i shows the footage at `from + i / FPS_OUT`; the effects' clock still reads i.
   */
  from: number;
  /** Reel side: true when engine layers come first in the stack. Then `picture` of every frame is the engine's picture, not the footage. */
  under: boolean;
  /**
   * Any frame of the footage, for a side that needs other moments than the one it is handed
   * (the frame at `seconds` from the start of the footage, as a player would show it). The Still is
   * the caller's: use it before asking for another, do not keep or close it.
   */
  footageAt: (seconds: number) => Promise<Still>;
};

export type Offline = {
  /**
   * Draw frame `i` of the file (0, 1, 2, ... in order, each once; the effects' clock reads i).
   *   picture  the footage's frame for i, or the engine's picture of frame i (reel side with `under`)
   *   before   the footage's frame shown one footage-frame earlier; null when the footage has no frame
   *            before the one shown (its first frame; a reel shot's first frame; a clip's first
   *            round), and always for the reel side
   * `picture` and `before` may be smaller than the file and of another shape: fit them yourself.
   * Resolves with a canvas of width x height holding the finished picture. The canvas may be the
   * same one every time: the caller copies or encodes it before asking for the next frame.
   */
  frame: (i: number, picture: Still, before: Still | null) => Promise<HTMLCanvasElement | OffscreenCanvas>;
  /** Give back everything taken for the export. The live Views are mounted again after it. */
  dispose: () => void;
};

/** What `probe` of the export module measures of a video file. `fps` is the file's own rate. */
export type Probe = { width: number; height: number; duration: number; fps: number; audio: boolean };

export type ExportProgress = { stage: "preparing" | "rendering" | "finishing"; frame: number; frames: number };

export type ExportJob = {
  footage: FootageDef;
  /** The stack, split by side. Either may be empty; both empty exports the footage as it is. */
  engine: Layer[];
  reel: Layer[];
  /** The size of the file's picture. Both even. */
  width: number;
  height: number;
  /** The stretch of the footage to export, in seconds from its start (a reel shot's start is its t0). */
  from: number;
  to: number;
  /** Keep the footage's sound where it has one and the browser can write it. */
  sound: boolean;
  onProgress: (p: ExportProgress) => void;
  /** Aborting it stops the export; `exportVideo` then rejects with an AbortError. */
  signal: AbortSignal;
};

export type ExportResult = {
  blob: Blob;
  /** A file name with the right ending, e.g. "vhs-A13+E01.mp4". */
  name: string;
  mime: string;
  width: number;
  height: number;
  frames: number;
  /** Whether the file has sound. */
  sound: boolean;
  /** Something the visitor should know, e.g. "This browser cannot write MP4: the file is WebM." */
  note?: string;
};

/**
 * What app/src/export/index.ts exports:
 *   canExport()                 whether this browser can make a file at all, and if not why (shown to the visitor)
 *   probe(file)                 measure a video file; rejects with a message for the visitor if it cannot be read
 *   exportVideo(job, sides)     make the file; rejects with a message for the visitor, or an AbortError
 */
export type ExportModule = {
  canExport: () => { ok: true } | { ok: false; why: string };
  probe: (file: File) => Promise<Probe>;
  exportVideo: (job: ExportJob, sides: Record<EffectMeta["renderer"], Side>) => Promise<ExportResult>;
};

/** The groups, in the order the list shows them. The letter is the first character of every id in the group. */
export const GROUPS = [
  ["A", "Signal and tape faults"],
  ["B", "Footage treatments"],
  ["C", "Lens, camera and print"],
  ["D", "Transitions"],
  ["E", "Tube and screens"],
  ["F", "One-offs"],
] as const;

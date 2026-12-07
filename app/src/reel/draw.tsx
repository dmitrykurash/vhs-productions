/**
 * How each reel-side entry is drawn: the films' own components with the entry's parameters, on
 * the baseline of ./parts.tsx. One frame of the Player's composition is one frame of the film's
 * 30 fps; pictures are drawn on twos as in the films.
 *
 * Entries are stacked (ReelComp): each treats the picture under it (./source.tsx). The entries that
 * treat the shot through the films' Footage (the footage modes, wear, the tube) get the picture under
 * them in place of the clip; those that lay a lens or a surface over the shot draw <Source>.
 *
 * The footage is a reel shot or the visitor's video (FeedCtx, ./source.tsx); every entry is drawn in
 * the frame's shape (./config-shim.ts), read when it draws.
 */
import React, { useContext } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { PostFX } from "./fx/PostFX";
import { Texture } from "./fx/Texture";
import { Camera, Motes, Plane } from "./kit/Depth";
import { Thermal } from "./kit/Thermal";
import { Full, Stage } from "./kit/stage";
import type { LivePicture, Params } from "../types";
import { BEAT, C, held, OUT_H, OUT_W, RH, RW } from "./config-shim";
import { Film as DcFilm } from "./dc/Film";
import { Cutout as DcCutout, SHOTS, type ShotName } from "./dc/Footage";
import { EFFECTS } from "./meta";
import { CLIP_FPS, FPS, heatAt, InSquare, type Look, Picture, Shot, shotStart, Source, SquareBox, squareWindow, useHeat, useUploadLevels } from "./parts";
import { type Source as Below, type Feed, FeedCtx, SourceCtx, uploadStep } from "./source";

type DrawProps = { p: Params; shot: ShotName; rate: number };
export type Draw = {
  C: React.FC<DrawProps>;
  /** Speed the footage plays at (Footage's rate), when it is the first of its stack. */
  rate?: number;
  /** Length of the loop, for entries with no footage. */
  frames?: number;
  /** Over a picture that is not the footage, it keeps that picture's colour (the films grey their footage first). */
  colour?: boolean;
  /** Frames of its own cycle, for the length of the loop when there is no shot to time it by. */
  cycle?: (p: Params) => number;
};

/** The footage speed of most entries: between the reel's slow shots (0.55) and its fast ones (1.3). */
export const RATE = 0.8;

const num = (p: Params, key: string) => Number(p[key]);
const str = (p: Params, key: string) => String(p[key]);
/** A toggle: on for true, "true" or "1" (the shell may restore it from the URL as text), off for anything else. */
const on = (p: Params, key: string) => {
  const v = p[key];
  return v === true || v === "true" || v === "1";
};
const SQ_SIZE = 1920;

/** The shot (or the picture under it), treated by Footage with these props, in the baseline frame. */
const treated = (look: (p: Params) => Look, opts: { rate?: number; colour?: boolean } = {}): Draw => ({
  rate: opts.rate,
  colour: opts.colour,
  C: ({ p, shot, rate }) => (
    <Picture>
      <Shot shot={shot} rate={rate} look={look(p)} />
    </Picture>
  ),
});

/** Spectral samples as Reel.tsx sets them for an amount of aberration. */
const stepsFor = (ca: number) => Math.min(25, Math.max(7, Math.ceil((ca * 4) / 7) | 1));

const Tear: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const h = held(useCurrentFrame());
  const amount = num(p, "amount"), bands = num(p, "bands");
  let tear = null;
  if (str(p, "rhythm") === "hits") {
    // as Reel.tsx plays a tear hit: four frames, dying away, a new band layout on the second drawing
    const at = Math.floor(h / BEAT) * BEAT, d = h - at;
    if (d < 4) tear = { amt: amount * (1 - d / 4), seed: at * 3 + Math.floor(d / 2), bands };
  } else tear = { amt: amount, seed: h / 2, bands };
  return (
    <Picture lens={{ tear }}>
      <Source shot={shot} rate={rate} />
    </Picture>
  );
};

const FilmSurface: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const frame = useCurrentFrame();
  // as Reel.tsx: a new crop of the sheet on every beat, a new seed on every bar; the reel's Film as the
  // director's cut's copy draws it (the same surface, at the film's scale, in any shape; see ./dc/Film.tsx)
  const film = <DcFilm grain={num(p, "grain")} dust={num(p, "dust")} sheet={num(p, "sheet")} vignette={num(p, "vignette")} flicker={num(p, "flicker")} mode="dark" plate={Math.floor(frame / BEAT)} seed={1 + (Math.floor(frame / (BEAT * 4)) % 5)} />;
  return (
    <Picture overlay={film}>
      <Source shot={shot} rate={rate} />
    </Picture>
  );
};

const Leak: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const h = held(useCurrentFrame());
  const amount = num(p, "amount");
  // the director's cut plays a leak as a hit: full, half, a fifth, on three drawings; here one every second
  const at = Math.floor(h / FPS) * FPS, d = h - at;
  const leak = str(p, "rhythm") === "held" ? { amount, seed: at } : d < 6 ? { amount: amount * [1, 0.5, 0.2][Math.floor(d / 2)], seed: at } : null;
  return (
    <Picture overlay={<DcFilm grain={0} dust={0} sheet={0} vignette={0} flicker={0} leak={leak} />}>
      <Source shot={shot} rate={rate} />
    </Picture>
  );
};

/**
 * A worn tape whose tracking is lost and then settles, as the director's cut plays it after a TV is
 * switched on (E08's "Worn tape"): on frame t after the loss (the film's clock, drawn on twos), at
 * the defaults
 *   tracking (Footage's glitch)   1 for t < 8, then 1 - 0.1 (t - 8), down to 0.1 from t = 17 on
 *   vertical hold (Footage's roll) 0.34 for 6 <= t < 8, 0.12 for 8 <= t < 10, 0 otherwise
 * `settle`: frames from the loss to the steady picture (18 at the defaults), every time above scaled
 * to it; `worst`: the tracking at its worst (1); `wear`: the tracking once settled (0.1); `slip`: how
 * far the picture slips out of vertical hold as the tracking catches (0.34; the second slip is 0.35
 * of it).
 */
export const TAPE = { worst: 1, wear: 0.1, settle: 18, slip: 0.34 };
export const tapeAt = (t: number, o: typeof TAPE = TAPE): Look => {
  const s = Math.max(1e-3, o.settle / 18);
  const hold = 8 * s;
  const glitch = Math.max(o.wear, t < hold ? o.worst : o.worst * (1 - (t - hold) / (10 * s)));
  const roll = t >= 6 * s && t < 8 * s ? o.slip : t >= 8 * s && t < 10 * s ? o.slip * (0.12 / 0.34) : 0;
  return { mode: "vhs", glitch, roll };
};

/** Frames from one loss of the worn tape's tracking to the next. */
const tapePeriod = (p: Params) => Math.max(2, Math.round(num(p, "every") * FPS));

/**
 * The worn tape on its own (B17): E08's tape, played full frame on any picture, with no set round it.
 * Its tracking is lost every `every` seconds, tears, and settles again (tapeAt); the footage at E08's
 * speed, the level flickering as E08's.
 */
const WornTape: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const t = held(useCurrentFrame()) % tapePeriod(p);
  const look: Look = { flicker: 0.8, ...tapeAt(t, { worst: num(p, "tracking"), wear: num(p, "wear"), settle: Math.round(num(p, "settle") * FPS), slip: num(p, "slip") }) };
  return (
    <Picture>
      <Shot shot={shot} rate={rate} look={look} />
    </Picture>
  );
};

/** Frames the set is off (black) before it is switched on again. */
const OFF = 12;

/** Frames from one switch-on to the next. */
const switchPeriod = (p: Params) => Math.max(OFF + 20, Math.round(num(p, "every") * FPS));

const SwitchOn: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const h = held(useCurrentFrame());
  const period = switchPeriod(p);
  const local = h % period;
  // the set is off: black. (Its clip is unmounted now and in the first drawings after the switch-on, while the
  // beam is a spot and a line: the director's cut's Crt draws no picture then. In the Player it loads again.)
  if (local >= period - OFF) return <Picture>{null}</Picture>;
  // the set as the director's cut's IT ALL GOES BACK card has it; its slow drift is held after the card's 22 frames
  const t = local, drift = Math.min(t, 22);
  // the worn tape (as B17 plays it at its defaults)
  const tape: Look = on(p, "tape") ? tapeAt(t) : {};
  const look: Look = {
    flicker: 0.8,
    ...tape,
    tube: true,
    power: t,
    aspect: str(p, "aspect") === "4:3" ? 4 / 3 : undefined,
    screen: 0.76 + drift * 0.0016,
    bulge: 0.8,
    phosphor: 0.7,
    fringe: 6,
    soft: num(p, "soft"),
    tilt: [1.2, -3.5 + drift * 0.05],
  };
  return (
    <Picture>
      <Shot shot={shot} rate={rate} look={look} />
    </Picture>
  );
};

const AberrationFirst: React.FC<DrawProps> = ({ p, shot, rate }) => (
  <SquareBox>
    <PostFX aberration={num(p, "aberration")}>
      <InSquare>
        <Picture>
          <Source shot={shot} rate={rate} />
        </Picture>
      </InSquare>
    </PostFX>
  </SquareBox>
);

const TextureFirst: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const frame = useCurrentFrame();
  // as Main30: a new crop of the sheet on every beat; haze as in both square films
  const texture = <Texture step={2} plate={Math.floor(frame / BEAT)} grain={num(p, "grain")} dust={num(p, "dust")} sheet={num(p, "sheet")} haze={0.5} mode="dark" />;
  return (
    <SquareBox>
      <PostFX overlay={texture}>
        <InSquare>
          <Picture>
            <Source shot={shot} rate={rate} />
          </Picture>
        </InSquare>
      </PostFX>
    </SquareBox>
  );
};

const ThermalBars: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const h = held(useCurrentFrame());
  const feed = useContext(FeedCtx);
  const upload = feed.kind === "upload" ? feed : null;
  const [clip, t0, t1] = SHOTS[shot];
  const heat = useHeat(upload ? null : clip, "F01");
  // the moment Footage would show on this frame (from 0.05 s into the shot, at this rate; an upload from its start, at its speed)
  const t = Math.max(t0 + 0.05, Math.min(t1 - 0.1, t0 + shotStart(feed) + (h / FPS) * rate));
  const index = Math.floor((Math.round(t * FPS) / FPS) * CLIP_FPS + 1e-6);
  const step = upload ? uploadStep(h + (upload.offset ?? 0), upload.frames) : 0;
  // an upload is measured as it plays (live), or from the moment of the file's frame (offline)
  const liveLevels = useUploadLevels(upload && !upload.moments ? upload.url : null, upload?.aspect ?? 1, step / FPS, "F01");
  const levels = upload ? (upload.moments ? upload.moments.levels({ key: `upload ${step}`, seconds: step / FPS }) : liveLevels) : null;
  const gain = num(p, "gain");
  // the square frame's window is the footage; beyond it, its outermost rows and columns
  const win = squareWindow();
  const at = (x: number, y: number) => [(x - win.WIN_LEFT) / win.WIN_W, (y - win.WIN_TOP) / win.WIN_H];
  const field = (x: number, y: number) => {
    const [u, v] = at(x, y);
    if (upload) return levels ? Math.min(1, heatAt(levels, 0, u, v) * gain) : 0;
    return heat ? Math.min(1, heatAt(heat, index, u, v, heat.frames) * gain) : 0;
  };
  return (
    <SquareBox>
      <svg width={SQ_SIZE} height={SQ_SIZE} viewBox={`0 0 ${SQ_SIZE} ${SQ_SIZE}`} style={{ position: "absolute", inset: 0 }}>
        <Thermal field={field} cols={Math.round(num(p, "cols"))} cell={num(p, "cell")} slip={num(p, "slip")} seed={1} />
      </svg>
    </SquareBox>
  );
};

/** The footage card on the depth rig's subject plane: this share of the window's width (or height), in the footage's shape. */
const CARD = 0.72;
/** The longest round of the depth rig's camera, frames: a shot's loop is shorter; a long upload's is not. */
const RIG_ROUND = 8 * FPS;

const DepthRig: React.FC<DrawProps> = ({ p, shot, rate }) => {
  const h = held(useCurrentFrame());
  const { durationInFrames } = useVideoConfig();
  const turn = (h / Math.min(durationInFrames, RIG_ROUND)) * Math.PI * 2;
  const move = num(p, "move");
  const ease = 0.5 - 0.5 * Math.cos(turn);
  // Main30's shared camera: a small drift and a push in; here one round of it per loop of the shot
  const focus = { pull: -410 * ease, footage: 0, far: 900 }[str(p, "focus")] ?? 0;
  const cam = { x: Math.sin(turn) * 26 * move, y: Math.cos(turn) * 18 * move, z: 30 + 70 * ease * move, focus, aperture: num(p, "aperture") };
  // the card has the picture's shape, 72% of the window across (or down, for a tall one), in its middle
  const win = squareWindow();
  const w = Math.min(win.WIN_W * CARD, win.WIN_H * CARD * (OUT_W / OUT_H));
  const card = { w, x: win.WIN_LEFT + (win.WIN_W - w) / 2, y: win.WIN_TOP + (win.WIN_H - (w * OUT_H) / OUT_W) / 2 };
  return (
    <SquareBox>
      <Camera cam={cam}>
        <Motes t={h} depths={[900, 1500]} count={14} />
        <Plane z={0}>
          <InSquare x={card.x} y={card.y} w={card.w}>
            <Picture>
              <Source shot={shot} rate={rate} />
            </Picture>
          </InSquare>
        </Plane>
        <Motes t={h * 1.3} seed={7} depths={[-520, -300]} count={7} />
      </Camera>
    </SquareBox>
  );
};

const WHEEL_LOOP = 120;
const FIELDS: Record<string, string> = { ink: C.ink, yellow: C.yellow, blue: C.blue };

const RollingShutter: React.FC<DrawProps> = ({ p }) => {
  const h = held(useCurrentFrame());
  const speed = num(p, "speed");
  return (
    <Picture>
      <Stage>
        <Full fill={FIELDS[str(p, "field")] ?? C.ink} />
      </Stage>
      {/* the wheel as the director's cut's Wheel scene shows it whole: 880 design px across, in the middle of the frame */}
      <DcCutout image="wheel" x={RW / 2} y={RH / 2} d={880} rot={h * speed} shutter={speed * num(p, "readout")} contrast={1.12} />
    </Picture>
  );
};

export const DRAW: Record<string, Draw> = {
  B01: treated((p) => ({ mode: "dots", dot: num(p, "dot") })),
  B02: treated((p) => ({ mode: "hard", bright: num(p, "bright") })),
  B03: treated((p) => ({ mode: "grit", bright: num(p, "bright") })),
  B04: treated((p) => ({ mode: "heat", bright: num(p, "bright"), contrast: num(p, "contrast") })),
  B05: treated((p) => ({ mode: "vhs", glitch: num(p, "glitch"), roll: num(p, "roll") }), { colour: true }),
  B06: treated((p) => ({ mode: "crt", bulge: num(p, "bulge"), phosphor: num(p, "phosphor"), tilt: [num(p, "tiltX"), num(p, "tiltY")], screen: num(p, "screen"), fringe: num(p, "fringe") }), { colour: true }),
  B17: { C: WornTape, rate: 0.7, colour: true, cycle: tapePeriod },
  C01: { C: AberrationFirst },
  C02: {
    C: ({ p, shot, rate }) => {
      const ca = num(p, "ca"), steps = Math.round(num(p, "steps"));
      return (
        <Picture lens={{ ca, curve: str(p, "curve") === "scale" ? "scale" : "lens", steps: steps > 0 ? steps : stepsFor(ca) }}>
          <Source shot={shot} rate={rate} />
        </Picture>
      );
    },
  },
  C06: { C: Tear },
  C07: { C: TextureFirst },
  C08: { C: FilmSurface },
  C09: treated((p) => ({ rough: num(p, "rough") }), { colour: true }),
  C10: { C: Leak },
  E08: { C: SwitchOn, rate: 0.7, colour: true, cycle: switchPeriod },
  F01: { C: ThermalBars },
  F03: { C: DepthRig },
  F04: treated((p) => ({ split: num(p, "split") }), { rate: 1 }),
  F05: treated((p) => ({ echo: Math.round(num(p, "echo")), echoGap: num(p, "echoGap") }), { rate: 0.9 }),
  F06: { C: RollingShutter, frames: WHEEL_LOOP },
};

/** One effect of a stack, as the composition gets it. */
export type LayerSpec = { id: string; p: Params };

/** The entries that make their picture from the footage itself or have a subject of their own (meta.ts says why). */
export const FIRST = new Set(EFFECTS.filter((e) => e.first).map((e) => e.id));

/**
 * The entries that make the footage black and white, or paint its brightness in colours of their
 * own: a visitor's video is greyed for them as the films grey their footage. Every other entry keeps
 * the colour of a visitor's video (the films' footage was black and white; a visitor's is not).
 */
export const GREY = new Set(["B01", "B02", "B03", "B04", "F01", "F04"]);

/**
 * Can this effect be drawn here? Unknown, or a `first` one that is not first (or has the engine's
 * picture under it): then it is left out, and the picture under it shown as it is.
 */
export const leftOut = (id: string, i: number, under: boolean) => !DRAW[id] || (FIRST.has(id) && (i > 0 || under));

/** The picture under it, unchanged: what a layer that cannot be drawn shows. */
const PassThrough: React.FC<{ shot: ShotName; rate: number }> = ({ shot, rate }) => (
  <Picture>
    <Source shot={shot} rate={rate} />
  </Picture>
);

/**
 * Layer i of the stack, treating layer i - 1 (or, for the first, the engine's picture or the shot).
 * The frame is read here, outside every Freeze of this layer, and handed to the layer below, which
 * is drawn inside them.
 */
const Layer: React.FC<{ layers: LayerSpec[]; i: number; shot: ShotName; rate: number; under: Under }> = ({ layers, i, shot, rate, under }) => {
  const frame = useCurrentFrame();
  const { id, p } = layers[i];
  const d = DRAW[id];
  const feed = useContext(FeedCtx);
  const below: Below = i > 0 ? { kind: "layer", frame, draw: () => <Layer layers={layers} i={i - 1} shot={shot} rate={rate} under={under} /> } : under ? (typeof under === "string" ? { kind: "still", src: under } : { kind: "canvas", live: under }) : { kind: "footage" };
  return (
    <SourceCtx.Provider value={{ source: below, colour: !!d?.colour, ownColour: feed.kind === "upload" && !GREY.has(id) }}>
      {!d || leftOut(id, i, !!under) ? <PassThrough shot={shot} rate={rate} /> : <d.C p={p} shot={shot} rate={rate} />}
    </SourceCtx.Provider>
  );
};

/** The footage speed of a stack: that of its first effect, the only one that draws the shot. */
export const rateOf = (layers: LayerSpec[]) => DRAW[layers[0]?.id]?.rate ?? RATE;

/** The engine's picture: live (a LivePicture), or in a file an image of the plate (a data URL, see ./source.tsx). */
export type Under = LivePicture | string | null;

/**
 * The Player's composition: the stack `layers` (first applied first), on `shot` (or the visitor's
 * video, FeedCtx) or on the engine's picture `under`. The last layer is the outermost.
 */
export const ReelComp: React.FC<{ layers: LayerSpec[]; shot: ShotName; under: Under; feed?: Feed }> = ({ layers, shot, under, feed }) => {
  if (!layers.length) return <AbsoluteFill style={{ backgroundColor: "#000" }} />;
  const stack = <Layer layers={layers} i={layers.length - 1} shot={shot} rate={rateOf(layers)} under={under} />;
  return feed ? <FeedCtx.Provider value={feed}>{stack}</FeedCtx.Provider> : stack;
};

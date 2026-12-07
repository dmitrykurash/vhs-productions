# Manual for agents

This repository holds 69 analogue video filters and the editor that shows them (the site at vhs.productions). People will hand it to you and ask for one of three things: find or tune a look, put a filter on their own footage or motion design, or change or add a filter. This file tells you where things are and what you can rely on.

## Words used here

| Word | Meaning |
|---|---|
| filter | One of the 69 entries, named by an id such as `A13`. The code also says "effect" and "entry": the same thing. |
| shader filter | One of 49 that are settings of the WebGL 2 engine. The code calls this the **engine side**. |
| browser filter | One of 20 that are React components made of SVG and CSS filters. The code calls this the **reel side**. |
| stack | Filters applied one after another to one picture. |
| address | A stack and its settings written as one line: `#A13+E03?A13.track=0.6`. |
| footage | The picture a stack is applied to: a sample from `public/`, or a video the user brings ("upload"). |
| the films | The short films these filters were first made for (the reel and its director's cut, the square films, the CRT film, the vector film and its choir cut, the grid loop). They are not in this repository. Comments and the catalogue name them to say where a number comes from. |

## Where things are

```
engine/                     the WebGL 2 engine. No dependencies. No React.
  crt/gl/shaders.ts           GLSL: the signal (tape and line faults) and the tube
  crt/gl/look.ts              what each uniform means, as typed settings (Signal, Tube, Lens, Cam, Plate)
  crt/presets.ts              named settings: TAPE, BAD_TAPE, tube kinds, events such as powerOn
  machina/gl/engine.ts        createEngine(): every pass, in order. Start here to follow a frame.
  machina/gl/shaders.ts       GLSL: video instruments, screens in rooms, the warp between two shots, bloom, final
  machina/gl/look.ts          uniformsFor(look, frame): a look as the numbers the engine takes
  machina/gl/scan*.ts         the scan processor (B12)
  machina/gl/pickup*.ts       the overdriven studio chain (B14)
  machina/gl/dub*.ts          a picture copied from one VHS deck to another
  machina/video/              what each instrument is and how its numbers are made
  machina/film.ts             shots, cuts between them, frameAt(shots, frame)
  machina/shots.ts            three shots kept whole from a film, which B12 and B14 play
  machina/places.ts           the photographed rooms and where their screens are
app/                        the editor
  src/types.ts                the contract between the interface and the two sides. Read it before app/src.
  src/stack.ts                rules of a stack, the address, quality and export sizes. Pure, runs in node.
  src/footage.ts              the sample footage
  src/engine/effects.ts       the 49 shader filters: name, settings, and what each sets on the engine
  src/engine/plan.ts          planAt(): frame number in, every uniform out. Pure, runs in node.
  src/engine/frame.ts         inputs(): adds the pictures to a plan; the result goes to engine.render()
  src/engine/offline.ts       the frames of a file, one by one
  src/reel/meta.ts            the 20 browser filters: name and settings
  src/reel/draw.tsx           DRAW: the component that draws each
  src/reel/dc/, fx/, kit/     the components themselves
  src/export/                 video files in and out in the browser (WebCodecs, Mediabunny)
  src/shell/, src/main.tsx    the interface
  tools/                      the checks
public/                     sample footage (reel/clips/*.mp4), frames (machina/clips/*/NNN.jpg), rooms, textures
docs/filters.md, .json      the catalogue. Generated: never edit by hand.
scripts/catalogue.mjs       writes the catalogue from the code
```

## Commands

Node 22 or later.

```bash
npm install
npm start               # media step, build, serve on http://127.0.0.1:5174
npm run build           # the site as a static folder: app/dist
npm run catalogue       # rewrite docs/filters.md and docs/filters.json from the code
npm run check           # types + catalogue + stack rules + engine dry run + export logic. No browser. About 6 minutes.
npm run check:page      # the editor driven in an emulated DOM. Takes more than 3 GB of memory when run whole; see "Checks".
npm run check:reel      # browser filters in an emulated DOM
npm run check:engine    # the engine's WebGL calls in headless Chrome (slow without a GPU)
```

The media step (`npm run media`, part of `start` and `build`) makes lighter copies of the sample footage and thumbnails into `app/.media` with the ffmpeg that comes with `@remotion/renderer`. It skips what is already made.

## Finding a look

Read `docs/filters.json`. For each filter it gives `id`, `name`, `group`, `kind` (`shader` or `browser`), `about` (what it models), `params` (key, label, type, range or options, default, hint), `usedIn` (where the films used it, often with settings that are known to look right) and `source` (the files it lives in).

Describe a look to the user as an address, and give them a link they can open:

```
#<id>+<id>+...?<id>.<key>=<value>&...&footage=<footage id>

https://www.vhs.productions/#A13+E03?A13.track=0.6
http://127.0.0.1:5174/#A13+E03?A13.track=0.6          (their own copy, after npm start)
```

- Ids are in the order applied: the first treats the footage.
- A setting is written only when it differs from its default. With one filter in the stack the id may be left off the key: `#A13?track=0.6`.
- `footage` names a sample (`docs/filters.json`, `sampleFootage`). Leave it out for the filter's own.
- The size of the live picture (Quality) is in the query string, before the `#`: `?w=640&k=0.25` is Fast (`QUALITIES` in `app/src/stack.ts`). It does not change the look or an exported file.
- `parseAddress(catalog, hash)` and `writeAddress(catalog, screen)` in `app/src/stack.ts` read and write it. They run in node. An address that breaks a rule is repaired, not refused, and `whys` says what was changed.

The rules of a stack (enforced by `app/src/stack.ts`, stated in `app/src/types.ts`):

1. All shader filters of a stack make one picture. The engine is one machine: signal, tape, tube, lens, camera. Each shader filter sets part of it; where two set the same part, the later wins. So two tube kinds do not combine, and `idle()` names the layers that do nothing.
2. Shader filters come before browser filters. A browser filter can treat the engine's picture; the engine cannot read a browser-filtered one.
3. A browser filter marked `firstOnly` needs the footage itself. It can only be first, with no shader filter in the stack.
4. A filter is in a stack once.

You cannot see pictures from node. To judge a look, open the address in a browser and look, or ask the user to.

## Putting filters on the user's own video

**The simplest way, and the one that is fully tested: the editor.** Start it (`npm start`) or use the hosted site, open the address, choose "Upload video", then "Export". The file is 30 frames a second, an MP4 where the browser can write one (WebM otherwise), up to 1920 px on the long side and 120 seconds. Nothing leaves the machine. This is also the way to filter a clip that was rendered elsewhere (Remotion, After Effects): render it clean, then run it through a stack.

**From code, in a page built by this repository.** The same things the interface calls:

```ts
import * as engineSide from "./app/src/engine";
import * as reelSide from "./app/src/reel";
import { FOOTAGE } from "./app/src/footage";
import * as S from "./app/src/stack";
import { canExport, probe, exportVideo } from "./app/src/export";
import type { FootageDef, Layer } from "./app/src/types";

const catalog = S.makeCatalog([...engineSide.EFFECTS, ...reelSide.EFFECTS], FOOTAGE);
const { screen } = S.parseAddress(catalog, "#A13+E03?A13.track=0.6")!;
const layersOf = (side: "engine" | "reel"): Layer[] =>
  S.sideIds(catalog, screen.ids, side).map((id) => {
    const effect = catalog.byId.get(id)!;
    return { effect, params: S.settingsOf(effect, screen.params[id]) };
  });

// a video file the user chose
const p = await probe(file);
const footage: FootageDef = {
  id: S.UPLOAD, label: "Your video", kind: "upload", clip: "", fps: p.fps > 0 ? p.fps : 30, aspect: p.width / p.height,
  upload: { file, url: URL.createObjectURL(file), width: p.width, height: p.height, duration: p.duration, audio: p.audio },
};
const engine = layersOf("engine"), reel = layersOf("reel");
const aspect = (engine.length ? engineSide.aspect(engine, footage) : reelSide.aspect(reel, footage));
const { width, height } = S.exportSize(1280, aspect);
const result = await exportVideo(
  { footage, engine, reel, width, height, from: 0, to: Math.min(p.duration, 120), sound: p.audio, onProgress: () => {}, signal: new AbortController().signal },
  { engine: engineSide, reel: reelSide },
);
// result.blob is the file
```

This sketch follows `app/src/main.tsx` and `app/src/shell/exporter.tsx`, which are the tested callers; check your version against them. Two things it depends on:

- The page must be bundled the way `app/build.mjs` does it. The reel side needs the esbuild plugin `app/src/reel/esbuild-plugin.mjs` (it redirects two imports; its header says why), and the files listed in `app/files.mjs` must be served beside the page.
- While an export runs, no live `View` may be mounted: there is one WebGL context, and the export takes it.

**Frame by frame, your own pictures in and canvases out.** Each side has `offline(args)` (`Side.offline` in `app/src/types.ts`). It returns `{ frame(i, picture, before), dispose() }`. You hand it frame `i` of the footage as anything a canvas can draw, and get back a canvas of the size you asked for. `exportVideo` is built on it. The contract: frames `0, 1, 2, …` in order, each once (the engine side throws if asked out of order), `before` is the footage frame shown just before `picture` (the instruments B12 to B16 need it), and the filters' clock is `i` at 30 frames a second.

**Inside a Remotion composition.** The films were rendered this way, but their compositions are not in this repository, and nothing here has been tested under Remotion's renderer. What you can build on:

- The engine keeps nothing from one frame to the next. Every number it is handed comes from the frame number alone: `planAt(built, t, scale)` in `app/src/engine/plan.ts` is a pure function. That is what Remotion needs, since it draws frames in any order.
- So skip `offline` (which insists on order) and call the layer under it: `buildStack(layers, footage)` once (`app/src/engine/effects.ts`), then per frame `pagePlan(built, frame, width, height)` (`app/src/engine/drive.ts`), `inputs(plan, hasPhoto, pictures)` (`app/src/engine/frame.ts`), and `engine.render(input)` on an engine from `createEngine(canvas, width, height, SW, SH)` (`engine/machina/gl/engine.ts`; `SW`, `SH` from `engine/machina/config.ts`). `pictures` is where you supply the footage frame for this frame number and the one before it. `app/src/engine/offline.ts` shows every step, including loading the photographs of rooms with `engine.setPhoto`.
- Hold the frame with Remotion's `delayRender` until the footage frame is decoded and drawn, then `continueRender`. Render with `--gl=angle` (or `--gl=swangle` on a machine without a GPU).
- The filters' clock is 30 frames a second. In a composition at another rate, pass `frame * 30 / fps`.
- Some instruments draw into float buffers (`built.float`). Without `EXT_color_buffer_float` they make a wrong picture; refuse rather than draw.
- The browser filters are already Remotion components (`app/src/reel/dc/Footage.tsx`, `fx/`, `kit/`, `lens.tsx`). They read their frame size from `app/src/reel/config-shim.ts` through a redirected import, and `Footage` gets its video through another. In a Remotion project, which bundles with webpack, you must make the same two redirections yourself. Read the header of `app/src/reel/esbuild-plugin.mjs` first.

If the user only needs the look on a finished shot, prefer the editor's export over building any of this.

## How a shader filter is defined

`app/src/engine/effects.ts`. One entry:

```ts
fault(
  {
    id: "A08",
    name: "Snow",
    about: "Fine noise over the picture, a new grain on every frame, as from a weak or distant signal.",
    source: `${CRT_SIG}: uSnow`,
    film: "CRT film, vector film",
    params: [range("snow", "Amount", 0, 1, 0.3, 0.01, "A clean signal has a trace of it, 0.03.")],
    footage: "wait",
  },
  (p) => ({ snow: num(p, "snow") }),
),
```

The second argument returns what the filter sets on the machine for a frame: a `Recipe` (same file). Its parts are `signal` (line and tape faults: `Signal` in `engine/crt/gl/look.ts`), `tube`, `lens`, `cam`, `plate` (treatment of the footage before the signal), `instrument`, `place`, and a few more. `merge()` lays the recipes of a stack over each other; `stackOf()` turns the result into shots; `planAt()` turns a frame of those into uniforms.

To add one that only needs existing uniforms: add an entry to the right group array, give it the next free id of its letter, and run the checks. To add one that needs new GLSL: add the uniform to the shader, to the typed settings in the matching `look.ts`, and to that file's function that writes uniforms (search for a neighbouring uniform such as `uSnow` and follow it through), with a default that leaves every existing filter's picture unchanged. The dry run will tell you if any number of an existing filter moved.

Group letters: A signal and tape faults, B footage treatments, C lens, camera and print, D transitions, E tube and screens, F one-offs. Ids are never reused or renumbered: they are in people's saved addresses.

## How a browser filter is defined

Its name and settings are an entry in `app/src/reel/meta.ts`; its drawing is the entry of the same id in `DRAW` in `app/src/reel/draw.tsx`, a React component drawn with Remotion's `useCurrentFrame`. The picture it treats comes from `app/src/reel/source.tsx`: the footage when it is first in the stack, otherwise the picture under it. A component must draw the same thing for the same frame number, and must not read the clock.

## What must stay true

- **Same frame number, same picture.** No `Date.now()`, `Math.random()` or state carried between frames in anything that draws. Noise comes from hashes of the frame number.
- **What is exported is what is previewed.** File frame `i` is the picture the page shows `i / 30` seconds after Reset.
- **Model the machine.** A filter here imitates how a real device makes its fault (a head switching, a beam, a lens), with settings in that device's terms. Do not add a filter that is a drawn overlay standing in for one.
- **No font files in the repository.** The editor's typefaces come from the `@fontsource` packages at build time (`app/files.mjs`). Do not commit a font, and do not add outlines traced from one.
- **`docs/filters.*` are generated.** Change the filter's definition, then `npm run catalogue`.
- **`app/src/engine/legacy.ts` is frozen.** It is the baseline the dry run compares against. Do not edit it.
- **English, plain.** Every message a visitor can see is a full sentence that says what happened and what to do.

## Checks

Run what matches what you touched, and say in your report which ones you ran.

| Command | What it proves | Needs |
|---|---|---|
| `npm run typecheck` | Types | node |
| `node app/tools/stack-check.mjs` | The rules of a stack and the address, 2,000 cases | node |
| `node app/tools/dry-run.mjs` | Every number the engine is handed, for every shader filter, setting, pair and hundreds of random stacks; a stack of one filter equals that filter alone | node, about 5 minutes |
| `npm run check:export` | The export's planning and its errors | node |
| `npm run catalogue -- --check` | The catalogue matches the code | node |
| `npm run check:page` | The editor end to end in an emulated DOM | node, more than 3 GB of memory when run whole |
| `npm run check:reel` | Browser filters mount in stacks on every kind of footage, and the frames they write for a file are well-formed | node |
| `npm run check:engine` | The engine's WebGL calls raise no error for every filter | Chrome (set `CHROME` to its path if it is not found); slow on software WebGL |

`npm run check` runs the first five.

On a small machine run the page check in parts. Each part is a separate process: the first builds, the rest reuse the build.

```bash
node app/tools/smoke.mjs --only catalogue,css,page,list,filter,controls,stacks,clicks
node app/tools/smoke.mjs --no-build --only css,effects --share 1/2
node app/tools/smoke.mjs --no-build --only css,effects --share 2/2
node app/tools/smoke.mjs --no-build --only css,rules,addresses,keys,focus,quality,status,footage
node app/tools/smoke.mjs --no-build --only css,random
node app/tools/smoke.mjs --no-build --only css,side,words,upload,export,phone
node app/tools/smoke.mjs --no-build --only css,reel
node app/tools/smoke.mjs --no-build --only css,drawn,live
```

`node app/src/reel/check.mjs --part view|upload|offline` splits the reel check the same way.

None of these checks looks at a picture. They prove that the numbers and the calls are right, not that a filter looks good. After a change to a shader or a component, open the editor and look, or tell the user plainly that nobody has.

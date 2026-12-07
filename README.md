# VHS Productions

69 analogue video filters for the browser, and the editor to try them in: worn VHS tape, picture tubes, video-synth instruments, lens and film faults, tape and glitch transitions. Each one is built as a model of the machine it imitates (a signal, a tube, a deck, a lens), not as an overlay.

**Try it: [vhs.productions](https://www.vhs.productions)**. Upload a video, stack filters, export an MP4. Nothing is uploaded: the file stays in your browser.

Created by [@dmitrykurash](https://x.com/dmitrykurash).

## What is in the box

| Group | What is in it | Filters |
|---|---|---|
| **A** | Signal and tape faults: bandwidth smear, colour lag, line jitter, tear, vertical roll, static and snow, ghosting, degauss, VHS tape, switch-on, dither, digital glitch | 18 |
| **B** | Footage treatments: dots, hard contrast, grit, thermal, mosaic, and the video instruments (a scan processor, a colourizer, an overdriven studio chain, stipple, colour-lock bands) | 17 |
| **C** | Lens, camera and print: RGB split, chromatic aberration, depth of field with bokeh, bloom, grain, dust and scratches, print wear, light leaks | 11 |
| **D** | Transitions: pull through, whip, paint drag, glitch, roll, scan, power, static cut, tape cut | 10 |
| **E** | Tubes and screens: slot mask, aperture grille, a portable set, deep scan lines, a monochrome monitor, a beam shutter, a wall of screens, a TV switching on | 8 |
| **F** | One-offs: thermal bars, a depth rig, time split, echo, rolling shutter | 5 |

Every filter, with what it does, each setting and its range: **[docs/filters.md](docs/filters.md)** (the same as data: [docs/filters.json](docs/filters.json)).

Two kinds of filter:

- **49 shader filters** are settings of one WebGL 2 engine (`engine/`): GLSL passes for the signal, the tape, the tube, the lens and the camera.
- **20 browser filters** are React components made of SVG and CSS filters (`app/src/reel/`), played with [Remotion](https://www.remotion.dev).

## Run the editor

You need Node 22 or later.

```bash
git clone https://github.com/dmitrykurash/vhs-productions.git
cd vhs-productions
npm install
npm start
```

Open http://127.0.0.1:5174. The first start takes about a minute: it makes lighter copies of the sample footage and thumbnails into `app/.media`. After that it takes a few seconds.

`npm run build` writes the whole site to `app/dist`, a static folder any file server can host.

## A look is one line

A stack of filters and all its settings fit in the page address, so a look can be saved, shared, or handed to an agent:

```
#A13                                   VHS tape at its defaults
#A13?track=0.6                         one setting changed
#A13+E03+C08?A13.track=0.6             tape, then a portable set, then film grain
```

Paste it after the site's address: [vhs.productions/#A13+E03+C08](https://www.vhs.productions/#A13+E03+C08). The grammar and the rules of a stack are at the top of [docs/filters.md](docs/filters.md).

## Use it with a coding agent

The repository is written to be handed to an agent (Claude Code, Codex, Cursor and the like). Clone it, open it with your agent, and say what you want:

> Read AGENTS.md. I want my clip to look like a worn VHS tape playing on a small portable TV. Start the editor and give me two or three looks to try, as addresses.

> Read AGENTS.md. I am cutting a video in Remotion in `../my-film`. Put filter A13 with tracking error 0.6 on scene 3.

> Read AGENTS.md. Add a new signal fault that drops every other field, with a slider for how often.

[AGENTS.md](AGENTS.md) is the agent's manual: the map of the code, how a filter is defined, how to draw a stack onto your own frames, and the checks to run. [llms.txt](llms.txt) is the short index.

## The layout

```
engine/        the WebGL 2 engine: shaders and the numbers that drive them
  crt/           the signal and the tube
  machina/       video instruments, tape decks, transitions, screens in rooms
app/           the editor (what runs at vhs.productions)
  src/engine/    the 49 shader filters as the editor offers them, and how a stack drives the engine
  src/reel/      the 20 browser filters
  src/export/    video files in and out, in the browser
  src/shell/     the interface
  tools/         the checks
public/        sample footage, frames and photographs the filters are shown on
docs/          the catalogue of filters (generated from the code)
scripts/       small tools
```

## Checks

```bash
npm run check          # types, the catalogue, the rules of a stack, every number the engine is handed (no browser)
npm run check:page     # the editor driven end to end in an emulated DOM
npm run check:reel     # the browser filters, in headless Chrome
npm run check:engine   # the engine's WebGL calls, in headless Chrome
```

## Good to know

- **Browsers.** The filters need WebGL 2. Export needs WebCodecs: a recent Chrome or Edge, or Safari 16.4 and later. A stack that holds browser filters cannot be exported in Safari yet.
- **Export.** 30 frames a second, up to 1920 px on the long side, up to 120 seconds a file.
- **Remotion.** The browser filters and the editor's player use Remotion, which has its own licence: free for individuals and small teams, paid for larger companies. See [CREDITS.md](CREDITS.md).
- **In your own Remotion film.** The engine draws a frame from its frame number alone, which is what frame-exact rendering needs, but a ready-made Remotion component is not in this repository yet. [AGENTS.md](AGENTS.md) describes the route for an agent to build one; the tested way to put a look on a finished shot is the editor's Export.
- **Typefaces.** The editor here is set in DM Mono and DM Sans, which `npm install` fetches. The hosted site uses a commercial typeface that is not part of this repository, so the two look a little different.
- **The films.** These filters were made for a handful of short films. The films themselves are not here; the catalogue's "Used in" lines say where a filter was used and at what settings, as values known to look right.
- **Your own site.** `npm run build` output can go on any static host. `app/deploy.mjs` builds for Vercel. The page's canonical address is `SITE` in `app/build.mjs`: change it if you host a copy.

## Licence

[MIT](LICENSE), © 2026 Dmitry Kurash. Third-party work and what is not included: [CREDITS.md](CREDITS.md).

Made something with it? Show [@dmitrykurash](https://x.com/dmitrykurash) on X.

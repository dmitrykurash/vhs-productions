# The filters

<!-- Written by scripts/catalogue.mjs from the code. Do not edit: run `npm run catalogue`. -->

69 filters: 49 are shaders that run in the WebGL 2 engine (`engine/`), 20 are browser filters, React components made of SVG and CSS filters (`app/src/reel/`). The same list as data: [filters.json](filters.json).

Every filter has an id, a letter for its group and a number. The id is how a filter is named everywhere: in the editor's list, in a link, in the code and in a request to an agent ("put A13 and E03 on this clip").

| Group | What is in it | Filters |
|---|---|---|
| **A** | Signal and tape faults | 18 |
| **B** | Footage treatments | 17 |
| **C** | Lens, camera and print | 11 |
| **D** | Transitions | 10 |
| **E** | Tube and screens | 8 |
| **F** | One-offs | 5 |

## Stacks and addresses

Filters stack: the first is applied to the footage, the next to the result. A stack and all its settings fit in the page's address, so a look can be saved, shared and handed to an agent as one line:

```
#A13                                        one filter at its defaults
#A13?track=0.6&footage=chase                one filter, a setting changed, on the sample clip "chase"
#A13+C02?A13.track=0.6&C02.amount=40        two filters; settings carry their filter's id
#none                                       the footage as it is
```

Open it as `https://www.vhs.productions/#A13+E03`, or on your own copy as `http://127.0.0.1:5174/#A13+E03`. A setting is written only when it differs from its default. The rules of a stack:

- All the shader filters of a stack make one picture. The engine is one machine (a signal, a tube, a lens, a camera), and each shader filter is a setting of that machine; where two set the same thing, the later one wins.
- Shader filters always come before browser filters, which treat the picture the engine made. A shader cannot read a browser-filtered picture.
- A browser filter marked "first only" below needs the footage itself, so it can only be the first of a stack, with no shader filter in it.

"Used in" says where a filter was used in the short films these were made for, and at what settings: values that are known to look right. The films themselves are not in this repository.

## A. Signal and tape faults

| Id | Name | Kind | What it does |
|---|---|---|---|
| [A01](#a01-bandwidth-smear) | Bandwidth smear | shader | Every edge is smeared sideways along the scan line, as when a signal has too little bandwidth to go from dark to light at once. |
| [A02](#a02-colour-lag) | Colour lag | shader | Colour travels on less bandwidth than brightness and falls out of step with it, so red and blue part either side of every edge, as on a weak analogue signal. On black-and-white footage it shows as red and blue fringes. |
| [A03](#a03-line-jitter) | Line jitter | shader | Every scan line starts a little early or late, by a new amount on every line and every frame, so upright edges fray, as when the sync is unsteady. |
| [A04](#a04-tear) | Tear | shader | Bands of lines let go and are pulled sideways, full of noise, in new places on every frame, as when a picture is switched before the sync has settled. |
| [A05](#a05-vertical-hold-roll) | Vertical-hold roll | shader | The vertical hold has let go and the picture rolls, the black bar between one picture and the next crossing the glass. Alternate lines can trail half a frame apart, as the two fields of a real frame do. |
| [A06](#a06-hook) | Hook | shader | The top lines of the picture are pulled sideways and straighten within a few dozen lines, as when the line oscillator is still catching up after the blanking bar between pictures. |
| [A07](#a07-empty-channel-static) | Empty-channel static | shader | The noise of a receiver tuned to no station, its gain right up, in place of the picture: short dashes rather than dots, now and then a spark, and a level that drifts unevenly down the glass. |
| [A08](#a08-snow) | Snow | shader | Fine noise over the picture, a new grain on every frame, as from a weak or distant signal. |
| [A09](#a09-ghost) | Ghost | shader | A faint second picture a little to the right, as when the signal also arrives a moment late, by a reflection off a building or a hill. |
| [A10](#a10-sway) | Sway | shader | The picture sways from side to side in a slow wave that runs down the glass, as on a weak or badly held signal. |
| [A11](#a11-horizontal-hold-slip) | Horizontal-hold slip | shader | The horizontal hold has lost its place: each line starts later than the one above, so the picture leans over and wraps round, with the black of the blanking between. |
| [A12](#a12-degauss) | Degauss | shader | The degaussing coil thumps: the picture swims, the beams land on the wrong phosphors so patches of false colour drift over it, and it settles. It thumps again about every two seconds. |
| [A13](#a13-vhs-tape) | VHS tape | shader | The picture played off a worn VHS tape: no upright is straight, the top lines lean like a flag, the bottom lines shear where the heads switch, colour is coarse and late, the blacks are cold, and a band of torn, snowy lines climbs the picture where the heads lose the track. |
| [A14](#a14-switch-on) | Switch-on | shader | A set switched on: on the dark tube a spot runs out into a line, the line opens into the picture a little too far and comes back, and the bare grey raster flickers away to black. It repeats, with a dark second before each switch-on. |
| [A15](#a15-ordered-dither) | Ordered dither | shader | The picture as an early home computer would hold it: a few levels per colour, with a 4 x 4 Bayer pattern of dots standing in for the shades between. In full colour or in one tint. |
| [A16](#a16-digital-glitch) | Digital glitch | shader | A digital fault: slices of the picture slide sideways, some smear out from a single column, blocks jump out of place, and some slices part their colours, lose every other pair of lines or carry only noise. |
| [A17](#a17-bare-raster) | Bare raster | shader | The tube's raster lit with no signal on it, a grey field of scan lines, as a set shows for a moment after switch-on. Over the picture it lifts the blacks into lit lines. |
| [A18](#a18-picture-wall) | Picture wall | shader | The picture repeated across and down the tube, as an old video mixer could multiply a picture into a wall of itself. Signal faults in the stack fall across the wall as a whole. |

### A01 Bandwidth smear

Every edge is smeared sideways along the scan line, as when a signal has too little bandwidth to go from dark to light at once.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A01](https://www.vhs.productions/#A01)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uSoft; engine/crt/gl/look.ts Signal.soft
- Used in: CRT film, vector film, grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Smear (px) | `soft` | 0.35 to 10 | `4` | Length of the smear, in pixels of the 1600-wide picture fed to the tube. A clean signal has about 1, and 4 looks like a tape losing its grip. |

### A02 Colour lag

Colour travels on less bandwidth than brightness and falls out of step with it, so red and blue part either side of every edge, as on a weak analogue signal. On black-and-white footage it shows as red and blue fringes.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A02](https://www.vhs.productions/#A02)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uChroma; engine/crt/gl/look.ts Signal.chroma
- Used in: CRT film (2.2 to 2.4 on the set and the archive), vector film (up to 13 in a tape cut)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Lag (px) | `chroma` | 0 to 16 | `6` | How far red and blue are shifted, each to its own side, in pixels of the 1600-wide picture fed to the tube. On a clean signal the shift stops growing at about 3 px: raise Bandwidth smear, A01, to take it further. |

### A03 Line jitter

Every scan line starts a little early or late, by a new amount on every line and every frame, so upright edges fray, as when the sync is unsteady.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A03](https://www.vhs.productions/#A03)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uJit; engine/crt/gl/look.ts Signal.jitter
- Used in: CRT film, vector film (0.4 clean, up to 7 in faults and cuts)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Jitter (px) | `jitter` | 0 to 14 | `4` | Spread of the line starts, in pixels of the 1600-wide picture fed to the tube. A clean signal has 0.4. |

### A04 Tear

Bands of lines let go and are pulled sideways, full of noise, in new places on every frame, as when a picture is switched before the sync has settled.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A04](https://www.vhs.productions/#A04)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uTear; engine/crt/presets.ts cutIn/cutOut
- Used in: CRT film (cuts), vector film (tape edits and faults), grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `tear` | 0 to 1 | `0.6` | How far the bands are pulled and how much noise fills them. |

### A05 Vertical-hold roll

The vertical hold has let go and the picture rolls, the black bar between one picture and the next crossing the glass. Alternate lines can trail half a frame apart, as the two fields of a real frame do.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A05](https://www.vhs.productions/#A05)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uRoll, uRoll2; engine/crt/presets.ts rollOut/rollIn
- Used in: CRT film (channel changes), vector film (faults)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Speed (rolls/s) | `speed` | -3 to 3 | `0.6` | Whole pictures that pass in a second. Below zero the picture rolls down. |
| Split fields | `fields` | on or off | on | On: every other line is half a frame further on, like the two fields of a rolling interlaced picture. Off: all the lines move together. |
| View | `view` | `whole` (whole tube), `fill` (full frame) | `fill` | Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it. |

### A06 Hook

The top lines of the picture are pulled sideways and straighten within a few dozen lines, as when the line oscillator is still catching up after the blanking bar between pictures.

Note: The picture is held part-way through a roll, so that its top edge, the black bar above it and the bend can be seen. Top edge at sets where they stand.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A06](https://www.vhs.productions/#A06)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uHook; engine/machina/presets.ts tuneIn
- Used in: vector film (tuneIn, faults, tape cuts), CRT film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Bend (widths) | `hook` | -0.3 to 0.3 | `0.08` | How far the top line is pulled, as a share of the picture's width. Below zero it bends the other way. |
| Top edge at | `at` | 0 to 0.9 | `0.3` | Where the top of the picture stands: a share of the frame's height in the full frame view, of the picture's on the whole tube, where 0 is a steady picture. |
| View | `view` | `whole` (whole tube), `fill` (full frame) | `fill` | Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it. |

### A07 Empty-channel static

The noise of a receiver tuned to no station, its gain right up, in place of the picture: short dashes rather than dots, now and then a spark, and a level that drifts unevenly down the glass.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A07](https://www.vhs.productions/#A07)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uStatic; engine/machina/film.ts during() (static)
- Used in: vector film (channel-change cuts), CRT film (the tuner), grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `static` | 0 to 1 | `0.6` | How much of the picture is lost to the noise. At 1 none of it is left. |

### A08 Snow

Fine noise over the picture, a new grain on every frame, as from a weak or distant signal.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A08](https://www.vhs.productions/#A08)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uSnow
- Used in: CRT film, vector film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `snow` | 0 to 1 | `0.3` | A clean signal has a trace of it, 0.03. |

### A09 Ghost

A faint second picture a little to the right, as when the signal also arrives a moment late, by a reflection off a building or a hill.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A09](https://www.vhs.productions/#A09)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uGhost
- Used in: CRT film (the archive opening), vector film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `ghost` | 0 to 1 | `0.3` | Strength of the second picture. A clean signal has 0.03, and around 0.12 reads as poor reception. |

### A10 Sway

The picture sways from side to side in a slow wave that runs down the glass, as on a weak or badly held signal.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A10](https://www.vhs.productions/#A10)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uWob; engine/crt/presets.ts ONSET_LINE
- Used in: CRT film (0.5 clean, 0.9 to 1.3 on the set and the archive)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Sway (px) | `wobble` | 0 to 40 | `10` | How far the lines swing, in pixels of the 1600-wide picture fed to the tube. A clean signal has 0.5. |

### A11 Horizontal-hold slip

The horizontal hold has lost its place: each line starts later than the one above, so the picture leans over and wraps round, with the black of the blanking between.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A11](https://www.vhs.productions/#A11)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uSlip; engine/crt/presets.ts slipOut/slipIn
- Used in: CRT film (up to 0.55 in a cut), vector film (faults)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slip (widths) | `slip` | -0.6 to 0.6 | `0.18` | How far the lines are pushed, as a share of the picture's width. Below zero the picture leans the other way. |
| View | `view` | `whole` (whole tube), `fill` (full frame) | `fill` | Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it. |

### A12 Degauss

The degaussing coil thumps: the picture swims, the beams land on the wrong phosphors so patches of false colour drift over it, and it settles. It thumps again about every two seconds.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A12](https://www.vhs.productions/#A12)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uDegauss; engine/crt/presets.ts thump()
- Used in: CRT film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Coil strength | `coil` | 0 to 1 | `0.45` | How far the picture swims and how strong the false colour is. The jitter of each thump stays even at 0. |
| Settle (frames) | `len` | 4 to 60 | `12` | Frames the picture takes to settle after each thump. |

### A13 VHS tape

The picture played off a worn VHS tape: no upright is straight, the top lines lean like a flag, the bottom lines shear where the heads switch, colour is coarse and late, the blacks are cold, and a band of torn, snowy lines climbs the picture where the heads lose the track.

Note: The leaning top and the sheared bottom are at the edges of the picture, which the full frame view crops off. Set View to whole tube to see them.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A13](https://www.vhs.productions/#A13)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uTape, uTrack, uTapeSeed; engine/crt/presets.ts TAPE, BAD_TAPE
- Used in: CRT film, vector film, grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Wear | `tape` | 0 to 1 | `0.9` | How much of the tape's look is laid over the picture. |
| Tracking error | `track` | 0 to 1 | `0.35` | How badly the heads track. About 0.35 is a worn tape, 0.85 one that has nearly lost its track. |
| Hold (frames) | `step` | 1 to 6 | `2` | Frames each pattern of faults is held before a new one. 2 or 3 gives a stepped, less busy look. |
| View | `view` | `whole` (whole tube), `fill` (full frame) | `fill` | Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it. |

### A14 Switch-on

A set switched on: on the dark tube a spot runs out into a line, the line opens into the picture a little too far and comes back, and the bare grey raster flickers away to black. It repeats, with a dark second before each switch-on.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A14](https://www.vhs.productions/#A14)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uOpen, uRaster; engine/crt/presets.ts powerOn()
- Used in: CRT film (its start), vector film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 8 | `1` | How many times longer the switch-on takes. At 1 it lasts 24 frames, under a second. |
| Raster glow | `raster` | 0 to 2 | `1` | Brightness of the grey raster as the picture opens, as a multiple of the usual. |
| View | `view` | `whole` (whole tube), `fill` (full frame) | `fill` | Whole tube: the whole picture, with the rim of the glass round it. Full frame: the picture fills the frame, or keeps the framing another filter in the stack gives it. |

### A15 Ordered dither

The picture as an early home computer would hold it: a few levels per colour, with a 4 x 4 Bayer pattern of dots standing in for the shades between. In full colour or in one tint.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A15](https://www.vhs.productions/#A15)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uDither, uDitherLevels, uDitherMono, uDitherTint; engine/crt/presets.ts DITHER, ONEBIT
- Used in: CRT film, vector film (choir cut), grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Dot size (px) | `size` | 0 to 20 | `5` | Size of one dot, in pixels of the 1600-wide picture fed to the tube. 0 turns the dither off. At 5 or 6 it reads clearly as dots. |
| Levels | `levels` | 2 to 8 | `2` | Shades each colour is cut to before the dots make up the rest. At 2 each colour is on or off. |
| Colour | `tint` | `colour` (full colour), `white` (white), `ice` (ice blue), `orange` (orange) | `colour` | Full colour, or the picture's brightness alone in one tint. |

### A16 Digital glitch

A digital fault: slices of the picture slide sideways, some smear out from a single column, blocks jump out of place, and some slices part their colours, lose every other pair of lines or carry only noise.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A16](https://www.vhs.productions/#A16)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uGlitch, uGlitchSeed; engine/crt/presets.ts GLITCH()
- Used in: CRT film, vector film (choir cut)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `glitch` | 0 to 1 | `0.5` | How many slices and blocks break, and how far they move. |
| Hold (frames) | `step` | 1 to 8 | `2` | Frames each pattern of the fault is held before a new one. |

### A17 Bare raster

The tube's raster lit with no signal on it, a grey field of scan lines, as a set shows for a moment after switch-on. Over the picture it lifts the blacks into lit lines.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A17](https://www.vhs.productions/#A17)
- Code: engine/crt/gl/shaders.ts (SIGNAL): uRaster; engine/crt/presets.ts powerOn()
- Used in: CRT film, vector film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Brightness | `raster` | 0 to 1 | `0.3` | Brightness of the grey field. |
| Show picture | `picture` | on or off | on | Off: the raster alone, without the video. |

### A18 Picture wall

The picture repeated across and down the tube, as an old video mixer could multiply a picture into a wall of itself. Signal faults in the stack fall across the wall as a whole.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#A18](https://www.vhs.productions/#A18)
- Code: engine/machina/gl/shaders.ts (SIGNAL): uTile; engine/machina/gl/look.ts Look.tile
- Used in: vector film (third cut: 2 x 2 to 4 x 4)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Across | `across` | 1 to 8 | `3` |  |
| Down | `down` | 1 to 8 | `3` |  |

## B. Footage treatments

| Id | Name | Kind | What it does |
|---|---|---|---|
| [B01](#b01-dots) | Dots | browser | A halftone screen: bright areas become large dots, dark areas none. The picture is turned grey, softened and laid under a grid of soft round dots, then pushed to hard contrast so every cell is a clean dot. |
| [B02](#b02-hard-contrast) | Hard contrast | browser | Pure black and white with nothing between: the picture turned grey and pushed to a very hard contrast. |
| [B03](#b03-grit) | Grit | browser | Black and white with grain eating the edges: photographed grain is laid over the softened picture before a hard contrast decides every pixel, so each edge falls where the grain puts it. The grain changes every other frame. |
| [B04](#b04-thermal-blocks) | Thermal blocks | browser | A blocky thermal read-out: the picture is cut into small cells in columns, each cell takes one reading, and the readings are painted in 14 stepped colours from black through blue, cyan and white to yellow, orange and red, with dark gaps between the columns. |
| [B05](#b05-vhs) | VHS | browser | A worn VHS copy: soft brightness that rings at edges, coarse late colour with red and blue fringes, lines pulled sideways, sheared lines at the bottom, snow, cold lifted blacks, a bounce and a pumping level. Where the heads lose the track a torn band climbs the picture. |
| [B06](#b06-crt-monitor) | CRT monitor | browser | The picture on an old monitor, as a camera sees it: the bulging glass squeezes it toward the edges and bows its border, red and blue part away from the centre, and the phosphor glows, with scan lines, colour stripes and a dark bar drifting down. |
| [B07](#b07-tube-halftone) | Tube halftone | shader | A halftone screen on the tube: one round dot in every cell of a square grid, sized by the brightness under it, in a cool blue-white. |
| [B08](#b08-mosaic) | Mosaic | shader | The picture as tall tiles in a few steps of grey, with a dark seam between the columns. Now and then a tile flips to the next step as the noise under it changes. |
| [B09](#b09-thermal-camera) | Thermal camera | shader | The picture as a thermal camera's read-out: brightness cut into fifteen steps and coloured on a scale from black through blue, cyan and white to yellow, orange and red. |
| [B10](#b10-hard-threshold) | Hard threshold | shader | Pure black and white: brightness cut at one level, with only a narrow step between, in a cool blue-white. |
| [B11](#b11-saturation) | Saturation | shader | The picture in its own colours on the tube, with a control over how much colour is kept: 1 unchanged, 0 grey, above 1 pushed. On black-and-white footage only the brightness changes. |
| [B12](#b12-scan-processor) | Scan processor | shader | An analogue scan processor: the video does not light the screen, it bends a raster of lines, each pushed out of place by the brightness under it, so the subject becomes a relief drawn in light. The picture comes off a copied tape, and a camera watches the display from a little to one side. |
| [B13](#b13-colourizer) | Colourizer | shader | A video colourizer: brightness is looked up in a wheel of colours that keeps turning, edges are raised and feedback draws rings of interference. With steps set, the colours fall into bands whose thresholds chatter. |
| [B14](#b14-overdriven-studio-chain) | Overdriven studio chain | shader | A picture through a studio chain pushed too far: an overloaded camera tube, a processor and a colourizer switched between ten states, and a VHS deck that drops out in white comets, shown on a coarse 110-line monitor and recorded by an overexposed camera with its lens wide open, so only a band is sharp. |
| [B15](#b15-stipple) | Stipple | shader | The picture as grain: a dot wherever a throw of dice falls under the brightness, thrown again every few frames, over a faint haze. The grains start blue and turn magenta and denser in a cycle that begins again every 40 frames. |
| [B16](#b16-colour-lock-bands) | Colour-lock bands | shader | A tape that has lost its colour lock: bands of the picture in one colour only, red, green, blue or magenta, with a few lines of pure colour, drawn again every two frames. |
| [B17](#b17-worn-tape) | Worn tape | browser | A worn VHS tape whose tracking keeps slipping: every few seconds the picture tears into noise and sheared lines and jumps out of vertical hold, then settles back into a soft, steady but worn copy with late colour, snow and lifted blacks. |

### B01 Dots

A halftone screen: bright areas become large dots, dark areas none. The picture is turned grey, softened and laid under a grid of soft round dots, then pushed to hard contrast so every cell is a clean dot.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B01](https://www.vhs.productions/#B01)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "dots", prop dot (Screened)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Pitch (px) | `dot` | 4 to 48 | `15` | Distance between dots, in pixels of a 1920-wide frame. 13 to 16 gives a fine screen. |

### B02 Hard contrast

Pure black and white with nothing between: the picture turned grey and pushed to a very hard contrast.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B02](https://www.vhs.productions/#B02)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "hard"
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Exposure | `bright` | 0.3 to 2 | `1` | Brightens or darkens the picture before the cut, which moves where black meets white. |

### B03 Grit

Black and white with grain eating the edges: photographed grain is laid over the softened picture before a hard contrast decides every pixel, so each edge falls where the grain puts it. The grain changes every other frame.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B03](https://www.vhs.productions/#B03)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "grit" (Gritty)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Exposure | `bright` | 0.3 to 2 | `1` | Brightens or darkens the picture before the cut, which moves where black meets white. |

### B04 Thermal blocks

A blocky thermal read-out: the picture is cut into small cells in columns, each cell takes one reading, and the readings are painted in 14 stepped colours from black through blue, cyan and white to yellow, orange and red, with dark gaps between the columns.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B04](https://www.vhs.productions/#B04)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "heat" (Heated)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Exposure | `bright` | 0.3 to 2.5 | `1` | Brighter reads hotter. |
| Contrast | `contrast` | 0.4 to 2.5 | `1.08` | Contrast of the picture before it is read. Higher pushes more of it to the ends of the scale. |

### B05 VHS

A worn VHS copy: soft brightness that rings at edges, coarse late colour with red and blue fringes, lines pulled sideways, sheared lines at the bottom, snow, cold lifted blacks, a bounce and a pumping level. Where the heads lose the track a torn band climbs the picture.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B05](https://www.vhs.productions/#B05)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "vhs", props glitch, roll (Vhs)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Tracking | `glitch` | 0 to 1 | `0.3` | How badly the tape tracks: 0 is a steady copy, 1 a torn one. Around 0.15 is worn but watchable. |
| Vertical hold | `roll` | 0 to 1 | `0` | How far the picture has slipped up out of vertical hold. Around 0.3 catches it mid-roll. |

### B06 CRT monitor

The picture on an old monitor, as a camera sees it: the bulging glass squeezes it toward the edges and bows its border, red and blue part away from the centre, and the phosphor glows, with scan lines, colour stripes and a dark bar drifting down.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B06](https://www.vhs.productions/#B06)
- Code: app/src/reel/dc/Footage.tsx: Footage mode "crt", props bulge, phosphor, tilt, screen, fringe (Crt)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Bulge | `bulge` | 0 to 3 | `1.1` | How strongly the glass bulges. 1 is a small old tube, and 0.8 to 1.5 looks natural. |
| Phosphor | `phosphor` | 0 to 1 | `0.9` | Scan lines, colour stripes and the drifting bar. 0 leaves only the glass. |
| Tilt up/down | `tiltX` | -25 to 25 | `2.5` | Degrees the monitor is turned about its level axis. |
| Tilt left/right | `tiltY` | -35 to 35 | `-9` | Degrees the monitor is turned about its upright axis. |
| Screen size | `screen` | 0.5 to 1 | `1` | 1 fills the frame. Below 1 the rounded edge of the tube shows. |
| Colour fringe | `fringe` | 0 to 40 | `7` | How far red and blue part at the corners of the glass, in pixels of a 1920-wide frame. |

### B07 Tube halftone

A halftone screen on the tube: one round dot in every cell of a square grid, sized by the brightness under it, in a cool blue-white.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B07](https://www.vhs.productions/#B07)
- Code: engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate "dots", uPlateCell
- Used in: CRT film (cell 13), grid loop (cells 14 to 22)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Pitch (px) | `cell` | 4 to 48 | `13` | Distance between dots, in pixels of the 1600-wide picture fed to the tube. |
| Brightness | `gain` | 0.1 to 1.5 | `0.6` |  |

### B08 Mosaic

The picture as tall tiles in a few steps of grey, with a dark seam between the columns. Now and then a tile flips to the next step as the noise under it changes.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B08](https://www.vhs.productions/#B08)
- Code: engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate "mosaic", uPlateCell
- Used in: CRT film engine (not used in a cut)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Tile width (px) | `cell` | 4 to 80 | `16` | In pixels of the 1600-wide picture fed to the tube. Tiles are half as tall again as they are wide. |
| Brightness | `gain` | 0.1 to 1.5 | `0.9` |  |

### B09 Thermal camera

The picture as a thermal camera's read-out: brightness cut into fifteen steps and coloured on a scale from black through blue, cyan and white to yellow, orange and red.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B09](https://www.vhs.productions/#B09)
- Code: engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate "heat" (heat())
- Used in: CRT film (gain 0.42 to 0.5), grid loop (0.5)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Heat | `gain` | 0.1 to 2 | `0.5` | Moves the picture along the scale: higher reads hotter. |
| Negative | `negative` | on or off | off | Dark areas read hot. |

### B10 Hard threshold

Pure black and white: brightness cut at one level, with only a narrow step between, in a cool blue-white.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B10](https://www.vhs.productions/#B10)
- Code: engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate "hard"
- Used in: CRT film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Brightness | `gain` | 0.05 to 1.5 | `0.6` | Brightness of the whites. The cut stays where it is. |
| Negative | `negative` | on or off | off | Swaps black and white. |

### B11 Saturation

The picture in its own colours on the tube, with a control over how much colour is kept: 1 unchanged, 0 grey, above 1 pushed. On black-and-white footage only the brightness changes.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B11](https://www.vhs.productions/#B11)
- Code: engine/crt/gl/shaders.ts (SIGNAL, plate()): uPlateFx; engine/crt/gl/look.ts Plate "colour", uPlateSat
- Used in: CRT film (the archive opening: sat 1.2, gain 0.62, gamma 1.25)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Saturation | `sat` | 0 to 3 | `1.2` |  |
| Brightness | `gain` | 0.1 to 1.5 | `0.75` |  |

### B12 Scan processor

An analogue scan processor: the video does not light the screen, it bends a raster of lines, each pushed out of place by the brightness under it, so the subject becomes a relief drawn in light. The picture comes off a copied tape, and a camera watches the display from a little to one side.

Note: It is heavy, about 51 passes a frame: on a slow computer it plays slower, never skipping a frame. It needs a browser that can draw into float buffers, a part of WebGL 2. Where there are none, the picture stays empty and the page says so.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B12](https://www.vhs.productions/#B12)
- Code: engine/machina/video/scan.ts (the machine and its numbers), engine/machina/gl/scan.ts and scan-shaders.ts (its passes), engine/machina/video/looks.ts (LOOKS.hand, LOOKS.profile), engine/machina/gl/dub-deck.ts and dub-stage.ts (the tape at its source); engine/machina/shots.ts hand(), profile()
- Used in: vector film, choir cut (the hand, the face)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Loop | `plays` | `clip` (off), `shot` (40 frames, focus pull) | `clip` | Off: the whole video plays through the machine as it is set up. 40 frames: the machine replays its own 40 frames again and again, the same each time, while the video plays on. On the matching sample clip, the clip's 40 frames repeat with it. |
| Tape copies | `copies` | 0 to 8 | `3` | How many times the video is copied from deck to deck before the processor reads it. 0: no tape, the processor reads the video itself. |
| Lines | `density` | 0.5 to 2.5 | `1` | Number of raster lines, as a multiple of the processor's own: 1 is 156 lines, or 180 on the sample of a head turning. |
| Deflection | `push` | 0 to 3 | `1` | How far full brightness pushes a line out of place, as a multiple of the processor's own. |
| Glass haze | `haze` | 0 to 2 | `0` | A wide haze of light scattered in the display's glass, on top of the lens's own glow. 0: none. |
| Defocus (px) | `focus` | 0 to 9 | `0` | Blur of the display, in pixels of the 1600-wide picture, added to its sharp focus. 9 is far out of focus. |

### B13 Colourizer

A video colourizer: brightness is looked up in a wheel of colours that keeps turning, edges are raised and feedback draws rings of interference. With steps set, the colours fall into bands whose thresholds chatter.

Note: Its colours turn in a loop that starts again every 40 frames. It brings its own tube, lens and camera: tube and lens filters change it only when they come after it.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B13](https://www.vhs.productions/#B13)
- Code: engine/machina/video/treat.ts, engine/machina/video/looks.ts, engine/machina/gl/shaders.ts (VIDEO): kind "synth" (LOOKS.eye)
- Used in: vector film, choir cut (the eye, the faces); grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Wheel | `wheel` | `0` (Spectrum), `1` (Ultraviolet), `2` (Ember), `3` (Magenta and cyan) | `0` | The colours the wheel goes through. |
| Turns | `turns` | 0.1 to 4 | `0.85` | How many times the wheel goes round from black to white: more turns, more bands of colour. |
| Steps | `levels` | 0 to 16 | `0` | Cuts the colours into this many steps, with chattering thresholds. 0 is smooth, and around 7 gives bold bands. |

### B14 Overdriven studio chain

A picture through a studio chain pushed too far: an overloaded camera tube, a processor and a colourizer switched between ten states, and a VHS deck that drops out in white comets, shown on a coarse 110-line monitor and recorded by an overexposed camera with its lens wide open, so only a band is sharp.

Note: Its states switch on a 40-frame schedule, and each round the tape is struck twice, with a different fault each time. Hold one state to stop the switching and, with Loop off, the faults. It is set for a dark subject against a light wall. It is heavy, about 66 passes a frame: on a slow computer it plays slower, never skipping a state. It needs a browser that can draw into float buffers, a part of WebGL 2. Where there are none, the picture stays empty and the page says so.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B14](https://www.vhs.productions/#B14)
- Code: engine/machina/video/treat.ts (Video, kind pickup; Deck), engine/machina/gl/pickup.ts and pickup-engine.ts (its passes), engine/machina/video/looks.ts (FIGURE_CAMERA, FIGURE_STATES, the schedule); engine/machina/shots.ts figure(), FIGURE_CAM; engine/machina/gl/look.ts (Lens.knee, matrix)
- Used in: vector film, choir cut (the figure)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Loop | `plays` | `clip` (off), `shot` (40 frames, same faults) | `clip` | Off: the whole video plays through the machine as it is set up. 40 frames: the machine replays its own 40 frames again and again, the same each time, while the video plays on. On the matching sample clip, the clip's 40 frames repeat with it. |
| State | `state` | `film` (switching on a schedule), `pink` (red subject, cream highlights), `pinklit` (red subject on a blue ground), `blue` (pale blue subject, red outline), `pinkneg` (dark subject on a pink ground), `blueneg` (dark subject on blue, pale edge), `dim` (red beaded outline, comets), `dimlit` (red beaded outline on blue), `dark` (faint dots, bright comets), `darklit` (bright comets on a blue ground), `rows` (subject in dotted blue rows) | `film` | The processor's and the colourizer's switches. Hold one state to look at it. |
| Camera exposure | `exposure` | 1 to 48 | `24` | How far the camera watching the monitor is overexposed, as a multiple of a normal exposure. |
| Tape copies | `copies` | 0 to 8 | `4` | How many times the picture is copied through the VHS deck, between the processor and the colourizer. 0: no tape, and so no comets. |
| Overload | `gain` | 0.5 to 8 | `1.5` | Light on the first camera tube, as a multiple of what it can take. Above 1 the light wall's charge spreads round the subject's edges. |
| Aperture (px) | `aperture` | 0 to 800 | `495` | Size of the blur disc away from the sharp band, in pixels of a 1920-wide frame. 0: everything sharp. |

### B15 Stipple

The picture as grain: a dot wherever a throw of dice falls under the brightness, thrown again every few frames, over a faint haze. The grains start blue and turn magenta and denser in a cycle that begins again every 40 frames.

Note: It brings its own tube, lens and camera: tube and lens filters change it only when they come after it.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B15](https://www.vhs.productions/#B15)
- Code: engine/machina/video/treat.ts, engine/machina/video/looks.ts, engine/machina/gl/shaders.ts (VIDEO): kind "stipple" (LOOKS.hands)
- Used in: vector film, choir cut (the two hands)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Grain size (px) | `grain` | 1 to 20 | `5` |  |
| Density | `density` | 0.1 to 3 | `1.3` | How many dots are thrown: more fills the bright parts. |
| Redraw (frames) | `every` | 1 to 10 | `2` | Frames each throw of dots is held before the next. |

### B16 Colour-lock bands

A tape that has lost its colour lock: bands of the picture in one colour only, red, green, blue or magenta, with a few lines of pure colour, drawn again every two frames.

Note: It is shown over the look of Colourizer, B13, at its default settings, with that filter's own tube, lens and camera. With both in a stack, the later one replaces the other.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#B16](https://www.vhs.productions/#B16)
- Code: engine/machina/video/treat.ts, engine/machina/video/looks.ts, engine/machina/gl/shaders.ts (VIDEO): uBands (Video.bands); LOOKS.eye
- Used in: vector film, choir cut (the eye)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `bands` | 0 to 1 | `0.7` | How much of the picture breaks into bands of one colour. |

### B17 Worn tape

A worn VHS tape whose tracking keeps slipping: every few seconds the picture tears into noise and sheared lines and jumps out of vertical hold, then settles back into a soft, steady but worn copy with late colour, snow and lifted blacks.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#B17](https://www.vhs.productions/#B17)
- Code: app/src/reel/draw.tsx: WornTape and tapeAt (the tape of E08's Worn tape switch), drawn by Footage mode "vhs" (Vhs) in app/src/reel/dc/Footage.tsx
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Every (s) | `every` | 1.5 to 8 | `3` | Seconds from one loss of tracking to the next. |
| Tracking | `tracking` | 0 to 1 | `1` | How badly the picture tears while the tracking is lost: 0 hardly at all, 1 torn right through. |
| Settles in (s) | `settle` | 0.2 to 3 | `0.6` | Seconds from the loss until the picture is steady again. |
| Vertical slip | `slip` | 0 to 1 | `0.34` | How far the picture jumps out of vertical hold as the tracking catches. 0 keeps it still. |
| Wear | `wear` | 0 to 1 | `0.1` | How worn the picture is once it has settled: 0 is a steady copy, still soft and noisy as tape is. Above 0.1 a torn band keeps climbing it. |

## C. Lens, camera and print

| Id | Name | Kind | What it does |
|---|---|---|---|
| [C01](#c01-rgb-split) | RGB split | browser | A simple lens fringe: the picture is split into red, green and blue, each enlarged a slightly different amount about the centre, the outer two softened, and the three added back. Nothing is shifted sideways, so the frame edges get no hard coloured lines. |
| [C02](#c02-chromatic-aberration) | Chromatic aberration | browser | Aberration built the way glass makes it: the picture is resampled at several points along the spectrum, each enlarged a little differently about the centre and added back in its own colour, so every edge smears into a smooth rainbow that widens toward the corners. |
| [C03](#c03-lens-finish) | Lens finish | shader | What the camera's lens and the print add last: barrel distortion, colour fringes toward the corners, a darkening vignette and grain. The defaults are those of a wide lens. |
| [C04](#c04-depth-of-field-with-bokeh) | Depth of field with bokeh | shader | The camera swung to one side of the glass with its lens wide open, so one side of the picture is nearer than the other and only a band is sharp. Out of focus every point becomes a disc with a bright rim, green behind the focus and magenta in front of it. |
| [C05](#c05-bloom) | Bloom | shader | Light spreading in the lens: blurred copies of the picture at growing sizes are added back. The tube works in linear light, where a lit cell can be many times brighter than white, so highlights glow. |
| [C06](#c06-band-tear) | Band tear | browser | The frame torn sideways in bands: its height is cut into a few chunky bands, each pushed left or right, with a new layout every other frame. Always on, or in short hits that die away. |
| [C07](#c07-grain-dust-and-haze) | Grain, dust and haze | browser | A worn surface over the picture: generated grain that changes every other frame, dust, scratches and fibres, some still and some moving, a photographed scratch sheet that shifts every 0.4 seconds, a cloudy haze and a vignette. |
| [C08](#c08-grain-dust-and-scratch-sheet) | Grain, dust and scratch sheet | browser | A worn print's surface over the finished picture: photographed grain, new every other frame and faint even in the blacks, dust, scratches and fibres, a photographed scratch sheet that shifts every 0.4 seconds, a vignette and an exposure that dips now and then. |
| [C09](#c09-rough-print-wear) | Rough print wear | browser | Wear printed into the picture: coarse grain, a scratched sheet lit over the picture and laid dark into it, and scratches down the gate that stay a few frames and then move. A new piece of the sheet every other frame. |
| [C10](#c10-light-leak) | Light leak | browser | Daylight leaking in through a gap in the camera: it floods in from one edge, white where it is strongest, then yellow, orange and deep red as it thins, its edge bent by noise. A new leak comes every second, each from its own side. |
| [C11](#c11-lens-chromatic-aberration) | Lens chromatic aberration | shader | The camera's lens fails to bring every colour to one size: red and blue land apart, not at all in the middle of the frame and most in its corners, so bright edges get a red fringe on one side and a blue one on the other. It acts on the light before exposure and grain. |

### C01 RGB split

A simple lens fringe: the picture is split into red, green and blue, each enlarged a slightly different amount about the centre, the outer two softened, and the three added back. Nothing is shifted sideways, so the frame edges get no hard coloured lines.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C01](https://www.vhs.productions/#C01)
- Code: app/src/reel/fx/PostFX.tsx: PostFX prop aberration
- Used in: The square films (15 s Main and 30 s Main30)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Aberration | `aberration` | 0 to 0.05 | `0.013` | How much larger red is drawn than blue: 0.01 makes red 2% larger. |

### C02 Chromatic aberration

Aberration built the way glass makes it: the picture is resampled at several points along the spectrum, each enlarged a little differently about the centre and added back in its own colour, so every edge smears into a smooth rainbow that widens toward the corners.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C02](https://www.vhs.productions/#C02)
- Code: app/src/reel/lens.tsx: Lens props ca, curve, steps
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Aberration (px) | `ca` | 0 to 60 | `36` | How far the two ends of the spectrum part at the corners, in pixels of a 1920-wide frame: 3 is a quiet lens, 12 a strong one, 30 and up a hit. |
| Curve | `curve` | `lens` (lens: fast toward the corners), `scale` (scale: even from the centre) | `lens` | Lens keeps the middle of the frame almost clean. Scale suits short, strong hits. |
| Colour samples | `steps` | 0 to 25 | `0` | More gives a smoother rainbow, fewer shows steps of colour. 0 chooses for you, from 7 to 25 as the aberration grows. |

### C03 Lens finish

What the camera's lens and the print add last: barrel distortion, colour fringes toward the corners, a darkening vignette and grain. The defaults are those of a wide lens.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#C03](https://www.vhs.productions/#C03)
- Code: engine/crt/gl/shaders.ts (final): uK, uCA, uVig, uGrain; engine/crt/gl/look.ts LENS, engine/crt/presets.ts WIDE_LENS
- Used in: CRT film, vector film, grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Distortion | `distort` | 0 to 0.5 | `0.14` | How much the picture bows outward. A plain lens has 0.05, a wide one about 0.14. |
| Colour fringes | `ca` | 0 to 0.12 | `0.019` | How far colours part toward the corners. A plain lens has 0.012, a wide one about 0.019. |
| Vignette | `vignette` | 0 to 3 | `1.1` |  |
| Grain | `grain` | 0 to 0.4 | `0.06` | A plain finish has 0.045. |

### C04 Depth of field with bokeh

The camera swung to one side of the glass with its lens wide open, so one side of the picture is nearer than the other and only a band is sharp. Out of focus every point becomes a disc with a bright rim, green behind the focus and magenta in front of it.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#C04](https://www.vhs.productions/#C04)
- Code: engine/crt/gl/shaders.ts (focus): uAperture, uFocus, uBokeh, uFringe; engine/crt/gl/look.ts Cam.yaw/aperture/focus; engine/machina/presets.ts side()
- Used in: CRT film (yaw 24 to 40, aperture 110 to 210), vector film

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Angle (degrees) | `yaw` | -45 to 45 | `30` | How far the camera is swung to one side. Below zero it swings to the other side. |
| Blur (px) | `aperture` | 0 to 300 | `150` | Size of the blur disc where the glass is twice or half as far as the focus, in pixels of a 1920-wide frame. 0: all sharp. |
| Focus point | `focus` | 0 to 1 | `0.5` | Where across the picture it is sharp: 0 the left edge, 1 the right. |

### C05 Bloom

Light spreading in the lens: blurred copies of the picture at growing sizes are added back. The tube works in linear light, where a lit cell can be many times brighter than white, so highlights glow.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#C05](https://www.vhs.productions/#C05)
- Code: engine/crt/gl/shaders.ts (down, up, final): uBloom; engine/crt/gl/look.ts Lens.bloom, bloomRadius
- Used in: CRT film, vector film, grid loop

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Bloom | `bloom` | 0 to 3 | `1.1` | Strength of the glow. Around 0.6 is a clean lens, 1.1 a strong glow. |
| Radius (px) | `radius` | 2 to 120 | `34` | How far the glow reaches. A plain lens has 26. |

### C06 Band tear

The frame torn sideways in bands: its height is cut into a few chunky bands, each pushed left or right, with a new layout every other frame. Always on, or in short hits that die away.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C06](https://www.vhs.productions/#C06)
- Code: app/src/reel/lens.tsx: Lens prop tear { amt, seed, bands }
- Used in: Reel (44 s, 4K) and its director's cut; the same tear is in the square films' PostFX

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount (px) | `amount` | 0 to 80 | `30` | Largest sideways shift, in pixels of a 1920-wide frame. 18 to 30 is a strong tear. |
| Bands | `bands` | 1 to 16 | `6` | Roughly how many bands fit the frame's height. 5 to 8 reads well. |
| Rhythm | `rhythm` | `held` (held: always on), `hits` (hits: every 0.4 s) | `held` | Held: always torn, with new bands every other frame. Hits: a tear of 4 frames that dies away, every 0.4 seconds. |

### C07 Grain, dust and haze

A worn surface over the picture: generated grain that changes every other frame, dust, scratches and fibres, some still and some moving, a photographed scratch sheet that shifts every 0.4 seconds, a cloudy haze and a vignette.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C07](https://www.vhs.productions/#C07)
- Code: app/src/reel/fx/Texture.tsx: Texture props grain, dust, sheet (haze 0.5 and vignette 0.35 as in the films)
- Used in: The square films (15 s Main and 30 s Main30)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Grain | `grain` | 0 to 3 | `1` |  |
| Dust and scratches | `dust` | 0 to 3 | `1` | 0.9 to 1 suits dark pictures, about 0.45 bright ones. |
| Scratch sheet | `sheet` | 0 to 2 | `0.6` | Around 0.5 to 0.6 stays in the background. |

### C08 Grain, dust and scratch sheet

A worn print's surface over the finished picture: photographed grain, new every other frame and faint even in the blacks, dust, scratches and fibres, a photographed scratch sheet that shifts every 0.4 seconds, a vignette and an exposure that dips now and then.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C08](https://www.vhs.productions/#C08)
- Code: app/src/reel/dc/Film.tsx: Film props grain, dust, sheet, vignette, flicker
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Grain | `grain` | 0 to 3 | `1` | 0.8 to 1 is an ordinary print. |
| Dust and scratches | `dust` | 0 to 3 | `1` | 0.3 to 1 reads as a used print. |
| Scratch sheet | `sheet` | 0 to 2 | `0.8` | Up to about 0.8 stays in the background. |
| Vignette | `vignette` | 0 to 1 | `0.55` |  |
| Flicker | `flicker` | 0 to 1.5 | `0.6` | How much the exposure wavers. 0.15 to 0.9 stays believable. |

### C09 Rough print wear

Wear printed into the picture: coarse grain, a scratched sheet lit over the picture and laid dark into it, and scratches down the gate that stay a few frames and then move. A new piece of the sheet every other frame.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C09](https://www.vhs.productions/#C09)
- Code: app/src/reel/dc/Footage.tsx: Footage prop rough (Rough)
- Used in: Reel (44 s, 4K) and its director's cut

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Wear | `rough` | 0 to 2 | `0.9` | Around 0.5 to 1 reads as a used print. |

### C10 Light leak

Daylight leaking in through a gap in the camera: it floods in from one edge, white where it is strongest, then yellow, orange and deep red as it thins, its edge bent by noise. A new leak comes every second, each from its own side.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#C10](https://www.vhs.productions/#C10)
- Code: app/src/reel/dc/Film.tsx: Film prop leak { amount, seed } (Leak)
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Amount | `amount` | 0 to 1 | `0.8` | How much of the frame it floods. 0.45 to 0.85 is a strong leak. |
| Rhythm | `rhythm` | `flash` (flash: gone in 6 frames), `held` (held: always on) | `flash` | Flash: each leak flares and fades within 6 frames. Held: always on. Either way a new leak comes every second. |

### C11 Lens chromatic aberration

The camera's lens fails to bring every colour to one size: red and blue land apart, not at all in the middle of the frame and most in its corners, so bright edges get a red fringe on one side and a blue one on the other. It acts on the light before exposure and grain.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#C11](https://www.vhs.productions/#C11)
- Code: engine/crt/gl/shaders.ts (final): uCA; engine/crt/gl/look.ts Lens.ca
- Used in: CRT film, vector film, grid loop (0.016 on the clean picture, less as the camera nears the cells; 0.014 to 0.02 in most shots, 0.035 to 0.05 in a few held ones, about 0.1 on the worst frame of a cut)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Aberration | `ca` | 0 to 0.2 | `0.05` | Without this filter the lens has 0.016, red and blue about 12 px apart in the corners of a 1280-wide frame, and less when the camera is close to the tube. 0.05 is strong, about 36 px, and 0.1 is extreme. |

## D. Transitions

| Id | Name | Kind | What it does |
|---|---|---|---|
| [D01](#d01-pull-through) | Pull through | shader | The camera is pulled through the picture: the outgoing picture rushes at the lens, smearing and splitting into its colours, and on the cut the next one opens small and far in the middle and comes up to meet it. A rim of bent glass marks where the two meet. |
| [D02](#d02-whip) | Whip | shader | The two pictures are one strip pulled through the frame: slowly, very fast across the cut, slowly again. While it moves, its middle runs ahead of its edges and smears, the colours trailing one behind another. |
| [D03](#d03-paint-drag) | Paint drag | shader | A line crosses the frame with the next picture behind it, and that picture's last column is dragged out ahead of the line like wet paint under a blade, ragged at its end, each colour pulled a different length. |
| [D04](#d04-glitch) | Glitch | shader | The frame comes apart into blocks that go over to the next picture: bands thrown sideways, blocks pushed out of place with their colours apart. Two frames before the cut the next picture flashes in, and just after it the old one flashes back. |
| [D05](#d05-roll) | Roll | shader | The vertical hold lets go: the picture slips off the glass, slowly then fast, and the next one follows it in with the black bar between them, runs a little too far and is caught. The lines beside the bar lean. |
| [D06](#d06-scan) | Scan | shader | The next picture is written over the last one line by line from the top, as a slow terminal redraws its screen: a bright line travels down the glass, the new picture above it still shaking into place, the old one below it going dim. |
| [D07](#d07-power) | Power | shader | One picture is switched off and the next switched on, as a tube does it: the outgoing picture is squeezed into a bright line across the glass, and on the cut the next one opens out of that line. |
| [D08](#d08-ring-of-bent-light) | Ring of bent light | shader | A ring of glass runs out from the middle of the frame and bends what lies under it toward the centre, each colour a little more than the last. A new ring starts about once a second, less often when it runs out slowly. |
| [D09](#d09-static-cut) | Static cut | shader | A change of channel: a hard cut in which the old picture is lost to the noise of an empty channel and the new one comes out of it, overbright for a moment. |
| [D10](#d10-tape-cut) | Tape cut | shader | An edit on a worn tape: a hard cut where the heads lose the track of the old picture, which tears, smears and fills with snow, and find the new one overbright, its top lines still leaning. |

### D01 Pull through

The camera is pulled through the picture: the outgoing picture rushes at the lens, smearing and splitting into its colours, and on the cut the next one opens small and far in the middle and comes up to meet it. A rim of bent glass marks where the two meet.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D01](https://www.vhs.productions/#D01)
- Code: engine/machina/gl/shaders.ts (warp): through; engine/machina/film.ts Enter "through"
- Used in: vector film, standard cut (pre 6, post 9)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Amount | `amount` | 0.3 to 2 | `1` | How hard the picture rushes at the lens. |

### D02 Whip

The two pictures are one strip pulled through the frame: slowly, very fast across the cut, slowly again. While it moves, its middle runs ahead of its edges and smears, the colours trailing one behind another.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D02](https://www.vhs.productions/#D02)
- Code: engine/machina/gl/shaders.ts (warp): whip; engine/machina/film.ts Enter "whip"
- Used in: vector film, standard cut (pre 5, post 6)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Direction | `dir` | `right` (right), `left` (left), `down` (down), `up` (up) | `right` |  |

### D03 Paint drag

A line crosses the frame with the next picture behind it, and that picture's last column is dragged out ahead of the line like wet paint under a blade, ragged at its end, each colour pulled a different length.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D03](https://www.vhs.productions/#D03)
- Code: engine/machina/gl/shaders.ts (warp): drag; engine/machina/film.ts Enter "drag"
- Used in: vector film, standard cut (pre 4, post 6)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Direction | `dir` | `right` (right), `left` (left), `down` (down), `up` (up) | `down` |  |

### D04 Glitch

The frame comes apart into blocks that go over to the next picture: bands thrown sideways, blocks pushed out of place with their colours apart. Two frames before the cut the next picture flashes in, and just after it the old one flashes back.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D04](https://www.vhs.productions/#D04)
- Code: engine/machina/gl/shaders.ts (warp): glitch; engine/machina/film.ts Enter "glitch", during()
- Used in: vector film, choir cut (pre 4, post 6)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Amount | `amount` | 0 to 1.5 | `1` | How badly the blocks and the signal break up. |

### D05 Roll

The vertical hold lets go: the picture slips off the glass, slowly then fast, and the next one follows it in with the black bar between them, runs a little too far and is caught. The lines beside the bar lean.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D05](https://www.vhs.productions/#D05)
- Code: engine/machina/gl/shaders.ts (warp): roll; engine/machina/film.ts Enter "roll"
- Used in: vector film, choir cut (its first version: pre 5, post 7)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Direction | `dir` | `down` (down), `up` (up) | `down` |  |

### D06 Scan

The next picture is written over the last one line by line from the top, as a slow terminal redraws its screen: a bright line travels down the glass, the new picture above it still shaking into place, the old one below it going dim.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D06](https://www.vhs.productions/#D06)
- Code: engine/machina/gl/shaders.ts (warp): scan; engine/machina/film.ts Enter "scan"
- Used in: vector film, choir cut (its first version: pre 2, post 6)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |

### D07 Power

One picture is switched off and the next switched on, as a tube does it: the outgoing picture is squeezed into a bright line across the glass, and on the cut the next one opens out of that line.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D07](https://www.vhs.productions/#D07)
- Code: engine/machina/gl/shaders.ts (warp): power; engine/machina/film.ts Enter "power"
- Used in: vector film, choir cut (pre 5, post 7)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Line position | `at` | 0.1 to 0.9 | `0.5` | Where the line forms, as a share of the picture's height from the top. 0.5 is the middle. |

### D08 Ring of bent light

A ring of glass runs out from the middle of the frame and bends what lies under it toward the centre, each colour a little more than the last. A new ring starts about once a second, less often when it runs out slowly.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D08](https://www.vhs.productions/#D08)
- Code: engine/machina/gl/shaders.ts (warp): ring (uRing, uRingAt); engine/machina/film.ts Spec.ring
- Used in: vector film (strength 0.02 to 0.03, ten frames)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Strength | `strength` | 0 to 0.12 | `0.03` | How far the ring bends the picture under it. |
| Duration (frames) | `len` | 4 to 60 | `10` | Frames the ring takes to run out and fade. |
| Width | `width` | 0.01 to 0.2 | `0.05` | Width of the ring, as a share of the frame's width. |

### D09 Static cut

A change of channel: a hard cut in which the old picture is lost to the noise of an empty channel and the new one comes out of it, overbright for a moment.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D09](https://www.vhs.productions/#D09)
- Code: engine/machina/film.ts Enter "static", during(); engine/crt/gl/shaders.ts (SIGNAL) uStatic
- Used in: vector film, choir cut (pre 4, post 6), grid loop (pre 2, post 3)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Flash | `amount` | 0 to 1.5 | `1` | How much the picture brightens round the change. The noise itself stays the same. |

### D10 Tape cut

An edit on a worn tape: a hard cut where the heads lose the track of the old picture, which tears, smears and fills with snow, and find the new one overbright, its top lines still leaning.

Note: It plays in a loop: the chosen video holds, gives way to one of the sample videos, and comes back.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#D10](https://www.vhs.productions/#D10)
- Code: engine/machina/film.ts Enter "tape", during(); engine/crt/gl/shaders.ts (SIGNAL) uTape, uTrack
- Used in: vector film, choir cut (pre 5, post 7)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Slower | `slow` | 1 to 10 | `1` | Stretches the transition: at 1 it takes its natural length, under a second, at 10 ten times as long. |
| Amount | `amount` | 0 to 1.5 | `1` | How hard the lines tear and how bright the new picture lands. |

## E. Tube and screens

| Id | Name | Kind | What it does |
|---|---|---|---|
| [E01](#e01-slot-mask) | Slot mask | shader | A fine colour tube: behind its slot mask every cell is a red, green or blue lamp, in rows staggered like bricks, under 480 scan lines. It is the tube the other filters are shown on, unless another tube is in the stack. |
| [E02](#e02-aperture-grille) | Aperture grille | shader | A colour tube with an aperture grille: unbroken stripes of red, green and blue phosphor run from top to bottom behind fine wires, so close up the stripes pass straight through the scan lines instead of breaking into cells. |
| [E03](#e03-portable-set) | Portable set | shader | A small portable set: few, fat cells and few scan lines, cut deep, so the picture looks coarse even from across the room and its cells show from a little way off. |
| [E04](#e04-deep-scan-lines) | Deep scan lines | shader | The fine slot mask fed a coarse picture: fewer than half the scan lines, cut deep, so from afar the picture is made of horizontal lines with black between them, and close up the cells gather into bands along the lines. |
| [E05](#e05-monochrome-monitor) | Monochrome monitor | shader | A monochrome monitor: one phosphor and no mask, so the picture is in one colour on an even sheet of light, with only its scan lines, a slightly soft trace and more light scattered in the glass. |
| [E06](#e06-beam-shutter) | Beam shutter | shader | The tube as a fast shutter sees it: the beam writes the picture line by line and each line fades almost at once, so the camera catches a bright band where the beam has just been, with afterglow above it. Shown on a tube with deep scan lines, seen from one side. |
| [E07](#e07-wall-of-screens) | Wall of screens | shader | The picture on the screens of a photographed place: a wall of security monitors, a shop window of sets, an oscilloscope, a car's dashboard or an arcade cabinet. Each screen keeps a little of its glass, swells toward its middle, dims toward its rim and throws its light round it. |
| [E08](#e08-tv-switch-on) | TV switch-on | browser | An old television switched on with a tape running: a spot of light in the middle of the glass is drawn out into a line, which opens into a picture far too bright and a little too large that overshoots and steadies. It repeats, the set dark for 0.4 seconds before each switch-on. |

### E01 Slot mask

A fine colour tube: behind its slot mask every cell is a red, green or blue lamp, in rows staggered like bricks, under 480 scan lines. It is the tube the other filters are shown on, unless another tube is in the stack.

Note: Closer takes the camera in to a handful of cells. They are lamps: the glow follows the cells in view, and close up the camera stops down so they stay red, green and blue.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E01](https://www.vhs.productions/#E01)
- Code: engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()
- Used in: CRT film (every shot on the set's own tube), vector film (most of both cuts)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Closer | `closer` | 0 to 1 | `0.6` | Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale. |
| Scale | `scale` | 1 to 8 | `1` | Makes the tube's own cells and scan lines larger, so fewer of them cross the same picture, without moving the camera or the picture. 1 is the tube as it is. With Closer at 0, around 3 the cells show plainly; at Fast quality it takes about 5. |
| Depth | `depth` | 0 to 3 | `1` | How hard the cells and scan lines are cut into the picture: darker gaps and tighter, brighter cells above 1, an even picture at 0. 1 is the tube as it is; 2 makes the structure hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner. |

### E02 Aperture grille

A colour tube with an aperture grille: unbroken stripes of red, green and blue phosphor run from top to bottom behind fine wires, so close up the stripes pass straight through the scan lines instead of breaking into cells.

Note: Closer takes the camera in to a handful of cells. They are lamps: the glow follows the cells in view, and close up the camera stops down so they stay red, green and blue.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E02](https://www.vhs.productions/#E02)
- Code: engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()
- Used in: vector film (the opening chapter, the third, the choir cut and its screens)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Closer | `closer` | 0 to 1 | `0.6` | Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale. |
| Scale | `scale` | 1 to 8 | `1` | Makes the tube's own cells and scan lines larger, so fewer of them cross the same picture, without moving the camera or the picture. 1 is the tube as it is. With Closer at 0, around 3 the cells show plainly; at Fast quality it takes about 5. |
| Depth | `depth` | 0 to 3 | `1` | How hard the cells and scan lines are cut into the picture: darker gaps and tighter, brighter cells above 1, an even picture at 0. 1 is the tube as it is; 2 makes the structure hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner. |

### E03 Portable set

A small portable set: few, fat cells and few scan lines, cut deep, so the picture looks coarse even from across the room and its cells show from a little way off.

Note: Closer takes the camera in to a handful of cells. They are lamps: the glow follows the cells in view, and close up the camera stops down so they stay red, green and blue.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E03](https://www.vhs.productions/#E03)
- Code: engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()
- Used in: vector film engine (KIND.coarse; not used in a cut)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Closer | `closer` | 0 to 1 | `0.6` | Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale. |
| Scale | `scale` | 1 to 4 | `1` | Makes the tube's own cells and scan lines larger, so fewer of them cross the same picture, without moving the camera or the picture. 1 is the tube as it is. With Closer at 0, around 3 the cells show plainly; at Fast quality it takes about 5. |
| Depth | `depth` | 0 to 3 | `1` | How hard the cells and scan lines are cut into the picture: darker gaps and tighter, brighter cells above 1, an even picture at 0. 1 is the tube as it is; 2 makes the structure hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner. |

### E04 Deep scan lines

The fine slot mask fed a coarse picture: fewer than half the scan lines, cut deep, so from afar the picture is made of horizontal lines with black between them, and close up the cells gather into bands along the lines.

Note: Closer takes the camera in to a handful of cells. They are lamps: the glow follows the cells in view, and close up the camera stops down so they stay red, green and blue.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E04](https://www.vhs.productions/#E04)
- Code: engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()
- Used in: CRT film (LINES: its fourth chapter), vector film (its second and fourth chapters, the choir cut's screens)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Closer | `closer` | 0 to 1 | `0.6` | Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale. |
| Scale | `scale` | 1 to 6 | `1` | Makes the scan lines thicker and fewer, and the cells along them larger, without moving the camera or the picture. 1 is the tube as it is. Around 2.5 the lines stand out from across the room. |
| Depth | `depth` | 0 to 3 | `1` | How hard the cells and scan lines are cut into the picture: darker gaps and tighter, brighter cells above 1, an even picture at 0. 1 is the tube as it is; 2 makes the structure hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner. |

### E05 Monochrome monitor

A monochrome monitor: one phosphor and no mask, so the picture is in one colour on an even sheet of light, with only its scan lines, a slightly soft trace and more light scattered in the glass.

Note: Closer takes the camera in until a few scan lines fill the frame. There are no cells, however close it goes, and the glow follows what is in view.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E05](https://www.vhs.productions/#E05)
- Code: engine/crt/gl/shaders.ts (tube); engine/crt/gl/look.ts TUBE; engine/machina/presets.ts KIND, crt(); engine/crt/presets.ts look(), glowFor()
- Used in: CRT film (green and amber), vector film, both cuts (all three; blue-white under the scan processor)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Phosphor | `colour` | `green` (green), `amber` (amber), `white` (blue-white) | `green` |  |
| Closer | `closer` | 0 to 1 | `0.6` | Moves the camera in toward the glass. 0 keeps the framing of the rest of the stack. At 1 a handful of cells or lines fill the frame. To make the cells or lines larger without moving in, use Scale. |
| Scale | `scale` | 1 to 6 | `1` | Makes the scan lines thicker and fewer without moving the camera or the picture. 1 is the monitor as it is. Around 3 the lines show plainly at every quality. |
| Depth | `depth` | 0 to 3 | `1` | How hard the scan lines are cut into the picture: darker gaps and a tighter, brighter trace above 1, an even sheet of light at 0. 1 is the monitor as it is; 2 makes the lines hard to miss. The picture keeps about the same overall brightness, so its brightest parts burn out sooner. |

### E06 Beam shutter

The tube as a fast shutter sees it: the beam writes the picture line by line and each line fades almost at once, so the camera catches a bright band where the beam has just been, with afterglow above it. Shown on a tube with deep scan lines, seen from one side.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E06](https://www.vhs.productions/#E06)
- Code: engine/crt/gl/shaders.ts (tube): uShutter, uShutterAt, uShutterFall; engine/crt/presets.ts SHUTTER()
- Used in: CRT film (speed 0.042 to 0.2 a frame, fall 4.5 to 7)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Beam speed | `speed` | 0 to 0.5 | `0.2` | Share of the picture's height the beam travels each frame. 0 holds the band still. |
| Fade speed | `fall` | 1 to 20 | `7` | How fast the lines above the beam die away. Lower values leave a longer afterglow, like a slower phosphor. |
| Strength | `amount` | 0 to 1 | `1` | 0: an ordinary exposure, the whole picture lit. 1: only the band and its afterglow. |

### E07 Wall of screens

The picture on the screens of a photographed place: a wall of security monitors, a shop window of sets, an oscilloscope, a car's dashboard or an arcade cabinet. Each screen keeps a little of its glass, swells toward its middle, dims toward its rim and throws its light round it.

Note: The frame is 16:9 here, whatever the shape of your video. Span all screens changes only the places with more than one screen.

- Kind: shader filter (WebGL 2 engine)
- Try it: [vhs.productions/#E07](https://www.vhs.productions/#E07)
- Code: engine/machina/gl/shaders.ts (room); engine/machina/gl/look.ts Room, roomUniforms; engine/machina/presets.ts inPlace, onScreens, partsOf; engine/machina/places.ts
- Used in: vector film (both cuts)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Place | `place` | `wall` (16 security monitors), `shop` (9 sets in a shop window), `scope` (oscilloscope), `dash` (car dashboard), `arcade` (arcade cabinet) | `wall` |  |
| Span all screens | `across` | on or off | off | One picture cut across all the screens, instead of the whole picture in each. |

### E08 TV switch-on

An old television switched on with a tape running: a spot of light in the middle of the glass is drawn out into a line, which opens into a picture far too bright and a little too large that overshoots and steadies. It repeats, the set dark for 0.4 seconds before each switch-on.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#E08](https://www.vhs.productions/#E08)
- Code: app/src/reel/dc/Footage.tsx: Footage props tube, power, aspect, soft (Crt, WARM_UP, tubeFace)
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Every (s) | `every` | 1.5 to 8 | `3` | Seconds from one switch-on to the next, the 0.4 seconds of dark included. |
| Set | `aspect` | `4:3` (4:3 television), `frame` (monitor in the frame's shape) | `frame` |  |
| Soft edge | `soft` | 0 to 1 | `1` | How softly the picture fades toward the edge of the glass, and how much light spills into the dark round it. |
| Worn tape | `tape` | on or off | off | Plays the picture off a worn VHS tape, as the Worn tape filter, B17, does, its tracking settling after each switch-on. |

## F. One-offs

| Id | Name | Kind | What it does |
|---|---|---|---|
| [F01](#f01-thermal-bars) | Thermal bars | browser | A thermal read-out built from bars: the frame is cut into columns, each samples the heat with its own vertical slip and stretch, and equal readings merge into bands in 20 heat colours, like stretched pixels. |
| [F03](#f03-depth-rig) | Depth rig | browser | A camera in front of planes at different depths: each is scaled and shifted by true perspective and softened by its distance from the focus, so a camera move gives parallax and a focus pull reads as a real lens. Out-of-focus specks float in front of the picture and behind it. |
| [F04](#f04-time-split) | Time split | browser | The picture recorded twice, a moment before and a moment after: the earlier in orange, the later in blue, added together. Whatever holds still stays grey and whatever moves comes apart into the two colours, like a lens fringe in time instead of space. |
| [F05](#f05-echo) | Echo | browser | Earlier moments of the picture left burning in, as on a long exposure: each is laid over it so only what is brighter shows, and each is fainter than the one after it. Sparks and lights become streaks. |
| [F06](#f06-rolling-shutter) | Rolling shutter | browser | A camera that reads its frame out line by line from the top: each thin band of the picture shows a turning wheel a little later than the band above it, so its spokes bend like blades. |

### F01 Thermal bars

A thermal read-out built from bars: the frame is cut into columns, each samples the heat with its own vertical slip and stretch, and equal readings merge into bands in 20 heat colours, like stretched pixels.

Note: The heat is read from the picture's brightness on a coarse grid, so fine detail does not show.

- Kind: browser filter (SVG and CSS), first only
- Try it: [vhs.productions/#F01](https://www.vhs.productions/#F01)
- Code: app/src/reel/kit/Thermal.tsx: Thermal props field, cols, cell, slip
- Used in: The square films (scene S07 Heat)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Columns | `cols` | 8 to 120 | `48` | 48 to 64 keeps the bars readable. |
| Sample height (px) | `cell` | 3 to 40 | `10` | Height of one reading, in pixels of a 1920-wide frame. Smaller gives finer bands. |
| Slip (px) | `slip` | 0 to 240 | `70` | How far the columns slip up and down against each other, in pixels of a 1920-wide frame. |
| Heat | `gain` | 0.3 to 3 | `1` | The heat is the picture's brightness times this. |

### F03 Depth rig

A camera in front of planes at different depths: each is scaled and shifted by true perspective and softened by its distance from the focus, so a camera move gives parallax and a focus pull reads as a real lens. Out-of-focus specks float in front of the picture and behind it.

Note: The picture is a card smaller than the frame, so the specks behind it can be seen. The camera's move takes one loop of the video, or 8 seconds if the video is longer.

- Kind: browser filter (SVG and CSS)
- Try it: [vhs.productions/#F03](https://www.vhs.productions/#F03)
- Code: app/src/reel/kit/Depth.tsx: Camera, Plane, Motes
- Used in: The 30 s square film (Main30)

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Aperture | `aperture` | 0 to 8 | `2.4` | How quickly things soften away from the focus. 2.4 is gentle, and around 5.5 the depth is shallow. |
| Camera move | `move` | 0 to 4 | `1` | How far the camera drifts and pushes in. 1 is a gentle drift. |
| Focus | `focus` | `pull` (pull to the near specks and back), `footage` (held on the picture), `far` (held on the far specks) | `pull` |  |

### F04 Time split

The picture recorded twice, a moment before and a moment after: the earlier in orange, the later in blue, added together. Whatever holds still stays grey and whatever moves comes apart into the two colours, like a lens fringe in time instead of space.

- Kind: browser filter (SVG and CSS), first only
- Try it: [vhs.productions/#F04](https://www.vhs.productions/#F04)
- Code: app/src/reel/dc/Footage.tsx: Footage prop split
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Split (s) | `split` | 0 to 0.3 | `0.05` | Seconds before and after the moment. Around 0.05 reads as a tremor, and more pulls moving things apart. |

### F05 Echo

Earlier moments of the picture left burning in, as on a long exposure: each is laid over it so only what is brighter shows, and each is fainter than the one after it. Sparks and lights become streaks.

Note: Each echo is another copy of the video playing, so many echoes are heavy on a slow computer.

- Kind: browser filter (SVG and CSS), first only
- Try it: [vhs.productions/#F05](https://www.vhs.productions/#F05)
- Code: app/src/reel/dc/Footage.tsx: Footage props echo, echoGap
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Echoes | `echo` | 0 to 12 | `6` | How many earlier moments stay in the picture. |
| Gap (s) | `echoGap` | 0.02 to 0.4 | `0.1` | Seconds between the moments. |

### F06 Rolling shutter

A camera that reads its frame out line by line from the top: each thin band of the picture shows a turning wheel a little later than the band above it, so its spokes bend like blades.

Note: It has a subject of its own, a spoked wheel, and does not use your video. It plays in a loop of 4 seconds.

- Kind: browser filter (SVG and CSS), first only, has a subject of its own and takes no footage
- Try it: [vhs.productions/#F06](https://www.vhs.productions/#F06)
- Code: app/src/reel/dc/Footage.tsx: Cutout prop shutter
- Used in: Reel, director's cut only

| Setting | Key | Values | Default | |
|---|---|---|---|---|
| Speed (°/frame) | `speed` | 0 to 60 | `24` | Degrees the wheel turns in one frame. |
| Read-out (frames) | `readout` | 0 to 5 | `3.4` | Frames the read-out takes. The longer it takes, the further the wheel turns while the frame is read, and the more the spokes bend. |
| Background | `field` | `ink` (black), `yellow` (yellow), `blue` (blue) | `ink` |  |

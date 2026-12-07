# Credits

Created by Dmitry Kurash: [@dmitrykurash on X](https://x.com/dmitrykurash). The editor runs at [vhs.productions](https://www.vhs.productions).

The code of this repository is under the [MIT licence](LICENSE).

## What the code builds on

| What | Used for | Licence |
|---|---|---|
| [Remotion](https://www.remotion.dev) (`remotion`, `@remotion/player`, `@remotion/renderer`) | The browser filters are Remotion components and play in its Player; the media step uses the ffmpeg that comes with its renderer | Remotion's own licence: free for individuals and small teams, a company licence above that. Read [its terms](https://www.remotion.dev/docs/license) before commercial use. |
| [Mediabunny](https://mediabunny.dev) | Reading and writing video files in the browser, for Export | MPL-2.0 |
| [React](https://react.dev) | The editor | MIT |
| [esbuild](https://esbuild.github.io) | The build | MIT |
| [happy-dom](https://github.com/capricorn86/happy-dom) | The page checks | MIT |
| [TypeScript](https://www.typescriptlang.org) | Type checking | Apache-2.0 |
| DM Mono and DM Sans (Colophon Foundry for Google), from the `@fontsource` packages | The editor's two typefaces | SIL Open Font License 1.1 |

None of these is copied into the repository: `npm install` fetches them.

## Pieces of arithmetic taken from published work

- The float hashes `h11`, `h21`, `h22` in `engine/crt/gl/shaders.ts` and `engine/machina/gl/shaders.ts` are Dave Hoskins' "Hash without Sine" (MIT).
- The integer hash `lowbias32` in `engine/machina/gl/pickup.ts` and `engine/machina/video/scan.ts` is Chris Wellons' (public domain).

## Pictures and footage

The sample clips, frames and photographs in `public/` were generated with AI tools for the short films these filters were first made for, and are here so that every filter can be tried at once. The photographs of rooms with screens in them (`public/machina/places/`) were made with Krea (Nano Banana Pro).

## Not here

The typefaces of the original films and of the hosted site are commercial and are not in this repository, in any form. The films themselves (their artwork, edits, music and voice) are not here either.

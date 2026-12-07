// esbuild plugin for the reel side of the editor (the browser filters). It does two things, and the
// reel side is wrong without it (the picture at 4 times the size, and stacks that show the footage
// where they should show the picture under them).
//
// 1. The reel draws everything at K times its 1920x1080 design space (app/src/reel/config.ts, K = 2,
//    as the film it comes from was drawn). Every import of that file resolves to
//    app/src/reel/config-shim.ts, which re-exports it with a small K (0.5, or ?k= in the page URL)
//    and a frame of any shape, so the components draw the same picture smaller and fast enough to
//    play live. Only the shim itself reads the real file (it re-exports it).
//
// 2. Footage (app/src/reel/dc/Footage.tsx) imports "remotion" from app/src/reel/remotion-footage.ts
//    instead: Remotion with an OffthreadVideo that draws the picture the effect treats, which is the
//    clip only for the first effect of a stack (app/src/reel/source.tsx).
//
// Paths are compared as real paths (symlinks resolved), on both sides, so a checkout reached through
// a link behaves as any other. And the build fails, at its end, if a Footage file was bundled without
// its "remotion" import redirected: the reel's video would then show in place of the picture under it,
// with nothing else to tell.
//
//   import { reelPlugin } from "./src/reel/esbuild-plugin.mjs";
//   await esbuild.build({ ..., plugins: [reelPlugin()] });
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** A path with every symlink resolved (as it is when it does not exist yet: then only made absolute). */
const seen = new Map();
const real = (p) => {
  let r = seen.get(p);
  if (r === undefined) {
    try {
      r = fs.realpathSync(p);
    } catch {
      r = path.resolve(p);
    }
    seen.set(p, r);
  }
  return r;
};

const here = real(path.dirname(fileURLToPath(import.meta.url)));
const CONFIG = real(path.join(here, "config.ts"));
const SHIM = real(path.join(here, "config-shim.ts"));
const KEEP = new Set([SHIM]);
const FOOTAGE = new Set([real(path.join(here, "dc/Footage.tsx"))]);
const REMOTION_FOR_FOOTAGE = real(path.join(here, "remotion-footage.ts"));
const IS_FOOTAGE = /[\\/]Footage\.tsx$/;

export const reelPlugin = () => ({
  name: "reel-config-shim",
  setup(build) {
    // per build: the Footage files bundled, and those whose "remotion" was redirected
    const loaded = new Set();
    const swapped = new Set();
    build.onStart(() => {
      loaded.clear();
      swapped.clear();
    });
    build.onResolve({ filter: /(^|\/)config(\.ts)?$/ }, (args) => {
      if (!args.importer || KEEP.has(real(args.importer)) || !args.path.startsWith(".")) return undefined;
      let p = path.resolve(args.resolveDir, args.path);
      if (!p.endsWith(".ts")) p += ".ts";
      return real(p) === CONFIG ? { path: SHIM } : undefined;
    });
    build.onResolve({ filter: /^remotion$/ }, (args) => {
      const who = real(args.importer);
      if (!FOOTAGE.has(who)) return undefined;
      swapped.add(who);
      return { path: REMOTION_FOR_FOOTAGE };
    });
    // only looks: every file named Footage.tsx that is bundled (esbuild then loads it as usual)
    build.onLoad({ filter: IS_FOOTAGE }, (args) => {
      loaded.add(real(args.path));
      return undefined;
    });
    build.onEnd((result) => {
      const o = build.initialOptions;
      const cwd = o.absWorkingDir ?? process.cwd();
      // the bundle's own list of its files, when there is one, also sees a Footage another plugin loaded
      for (const f of Object.keys(result.metafile?.inputs ?? {})) if (IS_FOOTAGE.test(f) && !/^[\w-]+:/.test(f)) loaded.add(real(path.resolve(cwd, f)));
      const missed = [...loaded].filter((f) => FOOTAGE.has(f) && !swapped.has(f));
      const strangers = [...loaded].filter((f) => !FOOTAGE.has(f));
      const warnings = strangers.map((f) => ({
        text: `reel plugin: ${f} is bundled and is not one of the Footage files this plugin redirects (${[...FOOTAGE].join(", ")}); if it plays the films' video, add it there.`,
      }));
      if (!missed.length) return warnings.length ? { warnings } : undefined;
      // esbuild has written the bundle by now: take it away, so the unswapped video is never served
      const written = o.write === false ? [] : result.metafile ? Object.keys(result.metafile.outputs).map((f) => path.resolve(cwd, f)) : o.outfile ? [path.resolve(cwd, o.outfile), path.resolve(cwd, `${o.outfile}.map`)] : [];
      for (const f of written) fs.rmSync(f, { force: true });
      return {
        warnings,
        errors: missed.map((f) => ({
          text: `reel plugin: ${f} was bundled without its "remotion" import redirected to ${REMOTION_FOR_FOOTAGE} (another plugin resolved or loaded it first?): the reel's video would show in place of the picture under each effect.${written.length ? " The bundle written was removed." : ""}`,
        })),
      };
    });
  },
});

export default reelPlugin;

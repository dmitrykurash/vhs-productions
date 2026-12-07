// The files of the site besides its page and bundle: which are copied into the site, and
// from where. Shared by app/build.mjs (which copies them), app/deploy.mjs (which lets nothing else
// go up) and the checks of a deployed site.
//
// The heaviest files go into the site as the lighter copies app/media.mjs makes in the media folder
// (app/.media; on Vercel the build cache's folder): the reel's five clips, the scratch sheet, the
// four grain tiles, the photographs of places, the frames of five of the vector film's clips and the
// wheel cut-out, at the same paths as their originals; the footage thumbnails app/thumbs.mjs makes in <media folder>/thumbs go in at
// thumbs/<id>.jpg (one per footage, from its list, and nothing else from that folder).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MEDIA, MEDIA_DIR, notReady, SERVED_AS, staleMedia } from "./media.mjs";
import { THUMBS, staleThumbs, thumbsNotReady } from "./thumbs.mjs";

export { notReady, SERVED_AS, staleMedia, staleThumbs, thumbsNotReady };

/** How long a browser may keep a file: the bundle and its CSS, named by their content, a year; the footage, thumbnails, pictures and fonts 30 days (they keep their names when they are made again). */
export const CACHE = { assets: "public, max-age=31536000, immutable", media: "public, max-age=2592000" };
const exactly = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Vercel's .vercel/output/config.json (Build Output API, version 3), as app/deploy.mjs writes it: the
 * cache headers, and the files whose names do not say what they hold (SERVED_AS: the grain tiles,
 * JPEGs under .png names) sent with their own Content-Type, by a header rule naming exactly them and
 * by the API's own override of a static file's type.
 */
export const hostConfig = () => {
  const byType = new Map();
  for (const [file, type] of Object.entries(SERVED_AS)) byType.set(type, [...(byType.get(type) ?? []), file]);
  return {
    version: 3,
    routes: [
      { src: "/assets/(.*)", headers: { "Cache-Control": CACHE.assets }, continue: true },
      { src: "/(reel|machina|textures|reel-heat|fonts|thumbs)/(.*)", headers: { "Cache-Control": CACHE.media }, continue: true },
      ...[...byType].map(([type, files]) => ({ src: `^/(?:${files.map(exactly).join("|")})$`, headers: { "Content-Type": type, "Cache-Control": CACHE.media }, continue: true })),
      { handle: "filesystem" },
    ],
    overrides: Object.fromEntries(Object.entries(SERVED_AS).map(([file, type]) => [file, { contentType: type }])),
  };
};

/** What is not ready of the files media makes (the lighter copies, the thumbnails), as one message; "" when all are. */
export const notReadyAll = () =>
  [
    [staleMedia(), notReady],
    [staleThumbs(), thumbsNotReady],
  ]
    .filter(([stale]) => stale.length)
    .map(([stale, say]) => say(stale))
    .join("\n");

export const DEMO = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.dirname(DEMO);

/**
 * The files of public/ the site needs, as paths under public/: `*` is any part of one name, `**` at
 * the end is everything below a folder. Nothing else is copied.
 */
export const PUBLIC = [
  "reel/clips/*.mp4", //       the reel's five clips: the footage of both sides (from the media folder)
  "reel/img/wheel.png", //     the reel side's wheel cut-out (F06; from the media folder). Not the
  //                           sprocket beside it in public/: the film's own, no page asks for it
  "reel/tex/grain-*.png", //   the reel side's grain (from the media folder: JPEGs under these names)
  "textures/scratch.jpg", //   the reel side's scratches (from the media folder)
  "machina/clips/**", //       the vector film's six clips, frame by frame (five from the media folder)
  "machina/places/*.jpg", //   the photographs of places with screens (E07; from the media folder)
];

/** Files from outside public/: [folder under the repo, pattern in it, folder under the site]. */
export const MORE = [
  ["app", "og.jpg", ""], // the page's picture for shared links, at the site's root (/og.jpg, named in index.html by app/build.mjs)
  ["app/src/reel/heat", "*.png", "reel-heat"], // the reel side's heat maps of its five clips (F01 reads reel-heat/<clip>.png)
  // the page's two typefaces, DM Mono and DM Sans (SIL Open Font License), from their npm packages:
  // no font file is kept in this repository (declared in index.html by app/build.mjs)
  ["node_modules/@fontsource/dm-mono/files", "dm-mono-latin-400-normal.woff2", "fonts"],
  ["node_modules/@fontsource/dm-sans/files", "dm-sans-latin-400-normal.woff2", "fonts"],
  ["app/icons", "*", ""], // the site's icon, at its root: favicon.svg, favicon-32.png, apple-touch-icon.png (drawn by app/icons.mjs, named in index.html by app/build.mjs)
];

/** Every file under `base` a pattern names, as paths under `base`. */
export const expand = (base, pattern) => {
  const parts = pattern.split("/");
  const walk = (dir, i) => {
    const abs = path.join(base, dir);
    if (!fs.existsSync(abs)) return [];
    if (parts[i] === "**") {
      const all = [];
      const deep = (d) => {
        for (const e of fs.readdirSync(path.join(base, d), { withFileTypes: true })) {
          const p = d ? `${d}/${e.name}` : e.name;
          if (e.isDirectory()) deep(p);
          else if (e.isFile() && !e.name.startsWith(".")) all.push(p);
        }
      };
      deep(dir);
      return all;
    }
    const re = new RegExp(`^${parts[i].replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
    const out = [];
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (!re.test(e.name) || e.name.startsWith(".")) continue;
      const p = dir ? `${dir}/${e.name}` : e.name;
      if (i === parts.length - 1) {
        if (e.isFile()) out.push(p);
      } else if (e.isDirectory()) out.push(...walk(p, i + 1));
    }
    return out;
  };
  return walk("", 0);
};

/**
 * Every file the build copies: { from: absolute path of the source, to: path under the site }, with a
 * warning for a pattern that names nothing. A file app/media.mjs makes a lighter copy of comes from
 * that copy (whether it is there and up to date is staleMedia's to say).
 */
export const copiedFiles = (warn = (m) => console.warn(m)) => {
  const lighter = new Set(MEDIA.flatMap((m) => m.files));
  const list = [];
  const jobs = [...PUBLIC.map((pattern) => ["public", pattern, ""]), ...MORE];
  for (const [dir, pattern, into] of jobs) {
    const files = expand(path.join(ROOT, dir), pattern);
    if (!files.length) warn(`warning: nothing in ${dir}/ matches ${pattern}`);
    for (const f of files) {
      const to = into ? `${into}/${f}` : f;
      list.push({ from: lighter.has(to) ? path.join(MEDIA_DIR, to) : path.join(ROOT, dir, f), to });
    }
  }
  // the footage thumbnails, one per footage (whether they are there and up to date is staleThumbs' to say)
  for (const t of THUMBS) list.push({ from: t.file, to: t.site });
  return list;
};

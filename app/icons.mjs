// The site's icon, drawn from the cassette of the top bar: the half of its front with the fuller reel,
// cropped to a square (the cut runs through the centre panel), the spine's cream label laid along the
// top. The shapes are the mark's own (app/src/shell/cassette-shapes.ts), the same ones, the same fills.
// Written to app/icons/, which the build copies to the site's root (MORE in app/files.mjs) and the
// page's head names (app/build.mjs):
//
//   favicon.svg            for the browsers that take an SVG: drawn for 16 px (see the floor below)
//   favicon-32.png         32 x 32, for those that do not
//   apple-touch-icon.png   180 x 180, opaque and square (a phone rounds its corners itself)
//
//   node app/icons.mjs               write them
//   node app/icons.mjs --check       say whether the files there are what this draws now; exit 1 if not
//   node app/icons.mjs --look <dir>  besides, write into <dir> each size 8 times larger, a pixel a block,
//                                     to look at (16 and 32 px; the 180 as it is)
//
// No browser and nothing installed: the PNGs are drawn here, 4 x 4 samples a pixel, each sample the
// colour of the topmost shape over it (none outside the tile's rounded corners), and written with
// node's zlib. The floor: at each size a shape that would show smaller than 1 px (cassette-shapes.ts,
// smallest()) is left out, so the 16 px drawing (the SVG's) has no teeth in the hubs. The square is
// 96 mm, so that at 16 px a pixel is 6 mm and the window's 60 mm are 10 whole pixels; the label and
// the window's top and bottom fall on whole pixels at 16 and 32.
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const DEMO = path.dirname(fileURLToPath(import.meta.url));
export const ICONS_DIR = path.join(DEMO, "icons");

// ------------------------------------------------------------------------------------ the shapes
const built = await esbuild.build({
  entryPoints: [path.join(DEMO, "src/shell/cassette-shapes.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  logLevel: "warning",
});
const { FRONT, TONES, smallest, svgOf } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

// a fill that is a custom property (the label's cream) is the stylesheet's :root value
const root = /:root\s*\{([^}]*)\}/.exec(fs.readFileSync(path.join(DEMO, "src/style.css"), "utf8"))?.[1] ?? "";
const resolve = (v) => {
  const m = /^var\(--([\w-]+)\)$/.exec(v);
  if (!m) return v;
  const got = new RegExp(`(?:^|[;\\s])--${m[1]}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(root)?.[1];
  if (!got) throw new Error(`app/src/style.css has no --${m[1]} (a #rrggbb) in its :root: the icon takes the colour from there`);
  return got.toLowerCase();
};
export const FILL = Object.fromEntries(Object.entries(TONES).map(([k, v]) => [k, resolve(v)]));

/** The square, in the front's millimetres: 0 to 96 across, the front lowered by 2 under the label. */
export const SIDE = 96;
const DROP = 2;
const CORNER = 9; // the tile's corners: 1.5 px at 16, 3 at 32; the apple icon has none
/** The spine's label along the top: a pixel in at 16 px, two pixels tall, running out at the cut like the front. */
const LABEL = { kind: "rect", role: "label", tone: "label", x: 6, y: 6, w: SIDE, h: 12 };

/** What the icon draws at `px` pixels: the tile, then the front's shapes in the square (lowered), then the label; those under the floor left out. */
export const layout = (px, { round = true } = {}) => {
  const mm = SIDE / px; // a pixel, in millimetres
  const tile = { kind: "rect", role: "tile", tone: "shell", x: 0, y: 0, w: SIDE, h: SIDE, r: round ? CORNER : 0 };
  const front = FRONT.shapes
    .filter((s) => s.role !== "shell") // the tile is the shell
    .map((s) => (s.kind === "rect" ? { ...s, y: s.y + DROP, about: s.about && [s.about[0], s.about[1] + DROP] } : { ...s, cy: s.cy + DROP }))
    .filter((s) => {
      const [x0, y0, x1, y1] = s.kind === "rect" ? [s.x, s.y, s.x + s.w, s.y + s.h] : [s.cx - s.r, s.cy - s.r, s.cx + s.r, s.cy + s.r];
      return x0 < SIDE && y0 < SIDE && x1 > 0 && y1 > 0; // in the square
    });
  const all = [...front, LABEL];
  const kept = all.filter((s) => smallest(s) >= mm);
  return { tile, shapes: kept, dropped: all.filter((s) => !kept.includes(s)).map((s) => s.role) };
};

// --------------------------------------------------------------------------------------- the SVG
const svgFile = () => {
  const { tile, shapes } = layout(16);
  const el = (s) => {
    const { tag, attrs } = svgOf(s);
    return `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")} fill="${FILL[s.tone]}"/>`;
  };
  const t = svgOf(tile);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIDE} ${SIDE}">` +
    `<clipPath id="tile"><path d="${t.attrs.d}"/></clipPath>` +
    `<path d="${t.attrs.d}" fill="${FILL.shell}"/>` +
    `<g clip-path="url(#tile)">${shapes.map(el).join("")}</g>` +
    `</svg>\n`
  );
};

// ------------------------------------------------------------------------------- the rasteriser
/** Whether the point (x, y), in millimetres, is in the shape. */
const inside = (s, x, y) => {
  if (s.kind === "circle") return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
  if (s.kind === "ring") {
    const d = (x - s.cx) ** 2 + (y - s.cy) ** 2;
    return d <= s.r ** 2 && d >= s.hole ** 2;
  }
  if (s.turn) {
    // turn the point back about the shape's pivot
    const [px, py] = s.about ?? [s.x + s.w / 2, s.y + s.h / 2];
    const a = (-s.turn * Math.PI) / 180;
    const dx = x - px, dy = y - py;
    x = px + dx * Math.cos(a) - dy * Math.sin(a);
    y = py + dx * Math.sin(a) + dy * Math.cos(a);
  }
  if (x < s.x || x > s.x + s.w || y < s.y || y > s.y + s.h) return false;
  const [a, b, c, d] = !s.r ? [0, 0, 0, 0] : typeof s.r === "number" ? [s.r, s.r, s.r, s.r] : s.r;
  const corner = (r, cx, cy, inX, inY) => !r || !inX || !inY || (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  return (
    corner(a, s.x + a, s.y + a, x < s.x + a, y < s.y + a) &&
    corner(b, s.x + s.w - b, s.y + b, x > s.x + s.w - b, y < s.y + b) &&
    corner(c, s.x + s.w - c, s.y + s.h - c, x > s.x + s.w - c, y > s.y + s.h - c) &&
    corner(d, s.x + d, s.y + s.h - d, x < s.x + d, y > s.y + s.h - d)
  );
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The icon at px x px, RGBA (straight alpha), 4 x 4 samples a pixel. */
export const draw = (px, opts = {}) => {
  const { tile, shapes } = layout(px, opts);
  const out = new Uint8Array(px * px * 4);
  const mm = SIDE / px, N = 4;
  for (let j = 0; j < px; j++)
    for (let i = 0; i < px; i++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++)
        for (let sx = 0; sx < N; sx++) {
          const x = (i + (sx + 0.5) / N) * mm, y = (j + (sy + 0.5) / N) * mm;
          if (!inside(tile, x, y)) continue;
          let tone = tile.tone;
          for (const s of shapes) if (inside(s, x, y)) tone = s.tone;
          const [cr, cg, cb] = rgb(FILL[tone]);
          r += cr; g += cg; b += cb; a += 1;
        }
      const o = (j * px + i) * 4;
      if (a) [out[o], out[o + 1], out[o + 2]] = [Math.round(r / a), Math.round(g / a), Math.round(b / a)];
      out[o + 3] = Math.round((a / (N * N)) * 255);
    }
  return out;
};

// ---------------------------------------------------------------------------------- the PNG file
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const x of buf) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The rows as a PNG stores them: a filter byte (none) and the pixels, RGB when opaque. */
const rows = (rgba, w, h, opaque) => {
  const ch = opaque ? 3 : 4;
  const raw = Buffer.alloc((w * ch + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) raw[y * (w * ch + 1) + 1 + x * ch + k] = rgba[(y * w + x) * 4 + k];
  return raw;
};
const header = (w, h, opaque) => {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(w, 0);
  b.writeUInt32BE(h, 4);
  b[8] = 8; // bits a channel
  b[9] = opaque ? 2 : 6; // RGB, or RGBA
  return b;
};
const pngFile = (rgba, w, h, opaque = false) =>
  Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header(w, h, opaque)), chunk("IDAT", zlib.deflateSync(rows(rgba, w, h, opaque), { level: 9 })), chunk("IEND", Buffer.alloc(0))]);

/** A PNG's header and its rows, unpacked (so that --check compares pixels, not one zlib's bytes). */
const unpack = (buf) => {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let ihdr = null;
  const idat = [];
  for (let o = 8; o + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(o), type = buf.toString("latin1", o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") ihdr = Buffer.from(data);
    if (type === "IDAT") idat.push(data);
    o += 12 + len;
  }
  try {
    return { ihdr, raw: zlib.inflateSync(Buffer.concat(idat)) };
  } catch {
    return null;
  }
};

/** Each pixel a block of k x k. */
const enlarge = (rgba, px, k) => {
  const out = new Uint8Array(px * k * px * k * 4);
  for (let y = 0; y < px * k; y++)
    for (let x = 0; x < px * k; x++) out.set(rgba.subarray(((((y / k) | 0) * px + ((x / k) | 0)) * 4), ((((y / k) | 0) * px + ((x / k) | 0)) * 4) + 4), (y * px * k + x) * 4);
  return out;
};

// ------------------------------------------------------------------------------------ the files
export const FILES = [
  { name: "favicon.svg", make: () => Buffer.from(svgFile()), kind: "svg" },
  { name: "favicon-32.png", make: () => pngFile(draw(32), 32, 32), kind: "png", px: 32, opaque: false },
  { name: "apple-touch-icon.png", make: () => pngFile(draw(180, { round: false }), 180, 180, true), kind: "png", px: 180, opaque: true },
];

/** The contrasts the icon stands on: WCAG's ratio of two #rrggbb. */
const lum = (hex) => {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (p, q) => {
  const [a, b] = [lum(p), lum(q)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

/** Whether the file in app/icons/ is what this draws now: the SVG byte for byte, a PNG its header and pixels. */
const asDrawn = (f) => {
  const file = path.join(ICONS_DIR, f.name);
  if (!fs.existsSync(file)) return false;
  const there = fs.readFileSync(file), made = f.make();
  if (f.kind === "svg") return there.equals(made);
  const [a, b] = [unpack(there), unpack(made)];
  return Boolean(a && b && a.ihdr?.equals(b.ihdr) && a.raw.equals(b.raw));
};
/** The files of app/icons/ that are missing or not what this draws now (the shapes or the label's colour changed since): their names. */
export const staleIcons = () => FILES.filter((f) => !asDrawn(f)).map((f) => f.name);

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const check = process.argv.includes("--check");
  const lookAt = process.argv.includes("--look") ? process.argv[process.argv.indexOf("--look") + 1] : null;
  let wrong = 0;
  if (!check) fs.mkdirSync(ICONS_DIR, { recursive: true });
  for (const f of FILES) {
    const file = path.join(ICONS_DIR, f.name);
    if (!check) {
      const made = f.make();
      fs.writeFileSync(file, made);
      console.log(`  ${f.name}  ${made.length} bytes`);
      continue;
    }
    const same = asDrawn(f);
    if (!same) wrong++;
    console.log(`  ${f.name}  ${fs.existsSync(file) ? `${fs.statSync(file).size} bytes` : "missing"}  ${same ? "as drawn" : "NOT what this draws now: run node app/icons.mjs"}`);
  }
  for (const px of [16, 32, 180]) console.log(`  at ${px} px: ${layout(px).shapes.length} shapes${layout(px).dropped.length ? `, left out under 1 px: ${[...new Set(layout(px).dropped)].join(", ")}` : ""}`);
  const bars = { "a dark tab bar #202124": "#202124", "a light tab bar #f1f3f4": "#f1f3f4" };
  console.log(`  contrast: the tile ${FILL.shell} on ${Object.entries(bars).map(([k, v]) => `${k} ${contrast(FILL.shell, v).toFixed(2)}`).join(", on ")}; on the tile: the label ${FILL.label} ${contrast(FILL.label, FILL.shell).toFixed(2)}, the hub ${FILL.hub} ${contrast(FILL.hub, FILL.shell).toFixed(2)}, the window ${FILL.window} ${contrast(FILL.window, FILL.shell).toFixed(2)}`);
  if (lookAt) {
    fs.mkdirSync(lookAt, { recursive: true });
    for (const [px, k] of [[16, 8], [32, 8]]) fs.writeFileSync(path.join(lookAt, `icon-${px}-x${k}.png`), pngFile(enlarge(draw(px), px, k), px * k, px * k));
    fs.writeFileSync(path.join(lookAt, "icon-32.png"), pngFile(draw(32), 32, 32));
    fs.writeFileSync(path.join(lookAt, "icon-180.png"), pngFile(draw(180, { round: false }), 180, 180, true));
    console.log(`  to look at: ${lookAt}`);
  }
  if (check && wrong) process.exit(1);
}

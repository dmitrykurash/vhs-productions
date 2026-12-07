// Film grain tiles for the reel: four seamless 512 px squares of soft grey noise.
// Usage: node scripts/make-grain.mjs   (rewrites public/reel/tex/grain-N.png)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const N = 512;

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const png = (grey) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((N + 1) * N);
  for (let y = 0; y < N; y++) { raw[y * (N + 1)] = 0; for (let x = 0; x < N; x++) raw[y * (N + 1) + 1 + x] = grey[y * N + x]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

for (let t = 1; t <= 4; t++) {
  let seed = t * 7919 + 17;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += rnd(); return (u - 3) / 0.7071; };
  const a = new Float32Array(N * N);
  for (let i = 0; i < a.length; i++) a[i] = gauss();
  // a small wrapped blur gives the grain body (clumps of about 1.5 px) and keeps the tile seamless
  const b = new Float32Array(N * N);
  const k = [0.18, 0.64, 0.18];
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? a : b, dst = pass === 0 ? b : a;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let s = 0;
      for (let d = -1; d <= 1; d++) s += k[d + 1] * (pass === 0 ? src[y * N + ((x + d + N) % N)] : src[((y + d + N) % N) * N + x]);
      dst[y * N + x] = s;
    }
  }
  let sd = 0; for (const v of a) sd += v * v; sd = Math.sqrt(sd / a.length);
  const grey = new Uint8Array(N * N);
  for (let i = 0; i < grey.length; i++) grey[i] = Math.max(0, Math.min(255, Math.round(128 + (a[i] / sd) * 42)));
  fs.writeFileSync(path.join(root, `public/reel/tex/grain-${t}.png`), png(grey));
}
console.log("wrote 4 grain tiles");

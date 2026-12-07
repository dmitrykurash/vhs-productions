// Cut a monochrome object off a flat green background into a greyscale PNG with straight alpha.
// Usage: node scripts/cut-out.mjs <ffmpeg> <in.png> <out.png> <size>   (size: side of the square output in px)
// Every pixel is unmixed exactly: how much of it is background is read from how green it is, and the
// grey of the object is recovered from its red and blue, which the background does not contain.
import { execFileSync } from 'node:child_process';
const [ffmpeg, src, dst, sizeArg] = process.argv.slice(2);
const N = Number(sizeArg);
const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', src, '-vf', `scale=${N}:${N}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
// background colour: average of the four corners
let r0 = 0, g0 = 0, b0 = 0, n = 0;
for (const [cx, cy] of [[8, 8], [N - 40, 8], [8, N - 40], [N - 40, N - 40]]) for (let y = cy; y < cy + 32; y++) for (let x = cx; x < cx + 32; x++) { const i = (y * N + x) * 3; r0 += raw[i]; g0 += raw[i + 1]; b0 += raw[i + 2]; n++; }
r0 /= n; g0 /= n; b0 /= n;
const k0 = g0 - (r0 + b0) / 2;
const out = Buffer.alloc(N * N * 4);
let solid = 0, clear = 0;
for (let p = 0; p < N * N; p++) {
  const r = raw[p * 3], g = raw[p * 3 + 1], b = raw[p * 3 + 2];
  const m = (r + b) / 2;
  let t = (g - m) / k0;            // share of background in this pixel
  t = Math.max(0, Math.min(1, (t - 0.04) / 0.9));
  let a = 1 - t;
  let v = a > 0.004 ? (m - t * (r0 + b0) / 2) / a : 0;
  v = Math.max(0, Math.min(255, v));
  if (a > 0.985) { a = 1; solid++; } else if (a < 0.02) { a = 0; clear++; }
  out[p * 4] = out[p * 4 + 1] = out[p * 4 + 2] = Math.round(v); out[p * 4 + 3] = Math.round(a * 255);
}
execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${N}x${N}`, '-i', '-', '-frames:v', '1', dst], { input: out, maxBuffer: 1 << 30 });
console.log(src.split('/').pop(), 'bg', r0.toFixed(0), g0.toFixed(0), b0.toFixed(0), 'solid', (solid / N / N * 100).toFixed(1) + '%', 'clear', (clear / N / N * 100).toFixed(1) + '%');

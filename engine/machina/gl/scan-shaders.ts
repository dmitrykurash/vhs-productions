/**
 * The scan processor's passes (see ../video/scan.ts for the machine, ./scan.ts for the order they
 * are run in):
 *
 *   raw       the frame of footage on the deflection map's grid
 *   blur      a Gaussian along one axis of a field, up to four of them at once
 *   down      a field made half as fine along one axis or both (through a 1-3-3-1 filter)
 *   noise     the source camera's noise: white, then made the shape it has (across, then along)
 *   channel   the source camera's bloom and its noise in light, the processor's oscillator and
 *             switch, the black clamp and the white limit
 *   deflect   the deflection's two paths: the large signal's stored copy through its curve, the
 *             small signal AC-coupled and saturating
 *   line*     the noises along each line, sample by sample: the deflection electronics', the
 *             cathode's and the Z amplifier's (white, through an RC, through a band); the Z
 *             amplifier's slow wander, on a coarser row
 *   sample    the deflection's input and the beam's video at every sample of every line
 *   lineState the deflection along the line, causal: its amplifier, overshoot, push and slew rate
 *   line      (in two passes: their state every so many samples, then every sample from there),
 *             and the beam's video through the Z channel's pole
 *   band*     the large-signal band after the slew rate: the steepest slope and the turn at each
 *             sample, the largest of them near it, and the causal kernel they widen
 *   trace     where the beam is at every sample of every line, and its current
 *   beam      the beam itself: for every step of the sweep a quad, lit with the exact integral of the
 *             spot moving along the step, added into one float buffer
 *   phosphor  light from charge: the phosphor saturates
 *   spread    the glass and the rescan lens: the light and the spread copies of it, added
 *   camera    the rescan camera's three tubes, their bloom, their curve: the picture handed over
 *
 * Every pass reads its textures with texelFetch and does its own interpolation (a cubic B-spline,
 * where it reads a coarser field), so what it computes does not depend on how a GPU filters, and
 * a model in JavaScript can do the same sums (the one it was checked against is not in this repository). Noise comes from
 * an integer hash of the cell, the line and the frame, the same bits in both. Sines and cosines are
 * worked out from their series (cisTurns), since a GPU's own are held only to 2^-11.
 *
 * Fields are laid out with x across the lines and y along them on the map; the beam and what
 * follows it are the picture with its top row first.
 */
import { CAUSAL_MAX, DARK, SLEW_CHUNK, SLOW_STEP, SWITCH_EDGE, SWITCH_RING, TA, TC, TRACE_ROW } from "../video/scan";

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** The full-screen passes: one triangle over the whole target, made from the vertex's number alone. */
export const SCAN_VERT = `${HEAD}
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `${HEAD}
out vec4 o;
const float TC = ${TC.toFixed(1)}, TA = ${TA.toFixed(1)};
// a texel, the edges held
vec4 at(sampler2D t, ivec2 p) { return texelFetch(t, clamp(p, ivec2(0), textureSize(t, 0) - 1), 0); }
// cubic B-spline weights: position, slope and bend all continuous
vec4 bsw(float f) {
  float f2 = f * f, f3 = f2 * f;
  return vec4(1.0 - 3.0 * f + 3.0 * f2 - f3, 4.0 - 6.0 * f2 + 3.0 * f3, 1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3, f3) / 6.0;
}
// a field kept 2^k coarser along each axis, read at texel p of the full size with a cubic B-spline (k = 0: as it is)
vec4 up(sampler2D t, ivec2 k, ivec2 p) {
  if (k.x == 0 && k.y == 0) return at(t, p);
  vec2 sc = vec2(float(1 << k.x), float(1 << k.y));
  vec2 c = (vec2(p) + 0.5) / sc - 0.5;
  vec2 i0 = floor(c), f = c - i0;
  vec4 wx = k.x == 0 ? vec4(0.0, 1.0, 0.0, 0.0) : bsw(f.x);
  vec4 wy = k.y == 0 ? vec4(0.0, 1.0, 0.0, 0.0) : bsw(f.y);
  ivec2 b = ivec2(i0) - 1;
  vec4 s = vec4(0.0);
  for (int j = 0; j < 4; j++) {
    if (wy[j] == 0.0) continue;
    vec4 r = vec4(0.0);
    for (int i = 0; i < 4; i++) if (wx[i] != 0.0) r += wx[i] * at(t, b + ivec2(i, j));
    s += wy[j] * r;
  }
  return s;
}
// an integer hash (lowbias32, chained): the same bits in JavaScript
uint mix32(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
uint hash4(uint a, uint b, uint c, uint d) { return mix32(a ^ mix32(b ^ mix32(c ^ mix32(d)))); }
// the soft clamps and the gun's cut-off: log(1 + e^x), opening over a knee, with no ceiling
float softplus(float x) { return max(x, 0.0) + log(1.0 + exp(-abs(x))); }
// a sample of the trace and the noises along the lines: line slot and sample, laid out ${TRACE_ROW} to a row
ivec2 cellOf(int n) { return ivec2(n % ${TRACE_ROW}, n / ${TRACE_ROW}); }
// the sine and cosine of a part of a turn, from their series on the eighth of a turn either side of
// the nearest quarter: to a few parts in 1e8, where the GPU's own sin and cos are held only to 2^-11
vec2 cisTurns(float t) {
  t = fract(t);
  float q = floor(t * 4.0 + 0.5);
  float r = (t - q * 0.25) * 6.283185307179586, r2 = r * r;
  float s = r * (1.0 - r2 * (1.0 / 6.0) * (1.0 - r2 * (1.0 / 20.0) * (1.0 - r2 * (1.0 / 42.0) * (1.0 - r2 * (1.0 / 72.0)))));
  float c = 1.0 - r2 * 0.5 * (1.0 - r2 * (1.0 / 12.0) * (1.0 - r2 * (1.0 / 30.0) * (1.0 - r2 * (1.0 / 56.0) * (1.0 - r2 * (1.0 / 90.0)))));
  int k = int(q) & 3;
  return k == 0 ? vec2(s, c) : k == 1 ? vec2(c, -s) : k == 2 ? vec2(-s, -c) : vec2(-c, s);
}
// a Gaussian of unit variance from a hash (Box and Muller)
float gauss(uint h) {
  uint h2 = mix32(h + 0x9e3779b9u);
  float u1 = (float(h >> 8) + 1.0) * (1.0 / 16777216.0), u2 = float(h2 >> 8) * (1.0 / 16777216.0);
  return sqrt(-2.0 * log(u1)) * cisTurns(u2).y;
}
`;

/**
 * The frame of footage on the map: its brightness at the middle of every cell, between its four
 * nearest pixels. Where a cell lies on the frame is worked out exactly (gl/scan.ts, placement): a
 * px of a frame 752 wide held in one 32-bit float is only good to 6e-5, which across a steep edge
 * of the frame (a tape's blanking) moves what is read by 1e-5 and more. So each axis is whole px
 * and a fraction, from a slope whose product with the cell is exact and an offset split the same way.
 */
export const SCAN_RAW = `${FRAG}
uniform sampler2D uSrc;   // the frame of footage
uniform vec4 uPx;         // the frame's x of a cell: slope (11 bits), the rest of the slope, offset (whole px), its fraction
uniform vec4 uPy;         // and its y
uniform vec2 uSize;       // the frame's size, px
uniform int uUpright;
uniform int uLuma;        // 1: the frame is luma in one channel (a tape's, as it plays back); 0: RGB, its luma taken here
float luma(vec4 c) { return uLuma == 1 ? c.r : 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }
// a cell's place on one axis of the frame: q whole px, a the fraction (0..1)
void place(float c, vec4 P, out float q, out float a) {
  float h = P.x * c, q1 = floor(h);
  float a0 = (h - q1) + P.w + P.y * c;
  float f = floor(a0);
  q = q1 + P.z + f;
  a = a0 - f;
}
// outside the frame (more than half a px beyond its first or last pixel)
bool outside(float q, float a, float n) { return q < -1.0 || (q == -1.0 && a < 0.5) || q > n - 1.0 || (q == n - 1.0 && a > 0.5); }
// held between the first pixel and just short of the last, as clamp(x, 0, n - 1.001)
void inside(inout float q, inout float a, float n) {
  if (q < 0.0) { q = 0.0; a = 0.0; }
  else if (q > n - 2.0 || (q == n - 2.0 && a > 0.999)) { q = n - 2.0; a = 0.999; }
}
void main() {
  vec2 cell = floor(gl_FragCoord.xy) + 0.5;
  vec2 c = uUpright == 1 ? cell : cell.yx;   // the cell along the frame's x and y
  float qx, ax, qy, ay;
  place(c.x, uPx, qx, ax);
  place(c.y, uPy, qy, ay);
  if (outside(qx, ax, uSize.x) || outside(qy, ay, uSize.y)) { o = vec4(0.0); return; }
  inside(qx, ax, uSize.x);
  inside(qy, ay, uSize.y);
  ivec2 q = ivec2(int(qx), int(qy));
  float top = mix(luma(texelFetch(uSrc, q, 0)), luma(texelFetch(uSrc, q + ivec2(1, 0), 0)), ax);
  float bot = mix(luma(texelFetch(uSrc, q + ivec2(0, 1), 0)), luma(texelFetch(uSrc, q + ivec2(1, 1), 0)), ax);
  o = vec4(mix(top, bot, ay), 0.0, 0.0, 0.0);
}`;

/**
 * What a few passes read in place of their source as it is: the charge over the rescan camera's
 * knee in each of its three tubes (1), or what is over the source camera's knee (2).
 */
const SOURCE = `
uniform sampler2D uT;
uniform int uMode;
uniform vec4 uOver;       // 1: each tube's exposure and the knee; 2: the knee in w
vec4 src(ivec2 p) {
  vec4 v = at(uT, p);
  if (uMode == 1) return vec4(max(uOver.rgb * v.r - uOver.w, 0.0), 0.0);
  if (uMode == 2) return vec4(max(v.r - uOver.w, 0.0), 0.0, 0.0, 0.0);
  return v;
}
`;

/** A Gaussian along one axis, for up to four channels at once, each with its own sigma and made of any channel of the source. */
export const SCAN_BLUR = `${FRAG}${SOURCE}
uniform ivec2 uDir;       // (1, 0) across, (0, 1) down
uniform vec4 uSig;        // sigma of each channel, in texels (radius 0: the channel as it is)
uniform ivec4 uRad;
uniform vec4 uNorm;       // one over the sum of each kernel's weights
uniform mat4 uPick;       // which channel of the source each channel is made of
uniform vec4 uKeep;       // the result is keep * the texel itself + (1 - keep) * the blur
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int R = max(max(uRad.x, uRad.y), max(uRad.z, uRad.w));
  vec4 inv = 1.0 / max(2.0 * uSig * uSig, vec4(1e-20));
  vec4 acc = vec4(0.0);
  for (int i = -R; i <= R; i++) {
    float fi = float(i);
    vec4 w = exp(-fi * fi * inv) * vec4(lessThanEqual(ivec4(abs(i)), uRad)) * uNorm;
    acc += w * (uPick * src(p + uDir * i));
  }
  o = uKeep * (uPick * src(p)) + (1.0 - uKeep) * acc;
}`;

/**
 * A field half as fine along x, y or both: each texel the pair it stands for and their two
 * neighbours, weighed 1-3-3-1 (along an axis that is halved), the edges held.
 */
export const SCAN_DOWN = `${FRAG}${SOURCE}
uniform ivec2 uF;         // 2 along an axis that is halved, 1 along one that is not
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * uF;
  const vec4 W = vec4(1.0, 3.0, 3.0, 1.0) / 8.0;
  int nx = uF.x == 2 ? 4 : 1, ny = uF.y == 2 ? 4 : 1;
  ivec2 b = ivec2(uF.x == 2 ? -1 : 0, uF.y == 2 ? -1 : 0);
  vec4 s = vec4(0.0);
  for (int j = 0; j < ny; j++) {
    float wy = ny == 4 ? W[j] : 1.0;
    for (int i = 0; i < nx; i++) s += wy * (nx == 4 ? W[i] : 1.0) * src(p + b + ivec2(i, j));
  }
  o = s;
}`;

/**
 * The source camera's noise, white, and blurred across the map: r new on every line (a little
 * across), g in streaks along the picture's rows. On an upright raster the rows run across the
 * lines; on a level one they run along them, and that blur is the next pass's.
 */
export const SCAN_NOISE = `${FRAG}
uniform ivec2 uMap;
uniform int uSeed;
uniform vec2 uSx;         // sigma across, cells: of the fine noise, of the streaks
uniform ivec2 uRx;
uniform vec2 uNx;         // one over the sums of their weights
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  uint seed = uint(uSeed), a = uint(p.y);
  vec2 inv = 1.0 / max(2.0 * uSx * uSx, vec2(1e-20));
  vec2 acc = vec2(0.0);
  int R = max(uRx.x, uRx.y);
  for (int i = -R; i <= R; i++) {
    uint c = uint(clamp(p.x + i, 0, uMap.x - 1));
    float fi = float(i);
    if (abs(i) <= uRx.x) acc.x += exp(-fi * fi * inv.x) * gauss(hash4(1u, c, a, seed));
    if (abs(i) <= uRx.y) acc.y += exp(-fi * fi * inv.y) * gauss(hash4(2u, c, a, seed));
  }
  o = vec4(acc * uNx, 0.0, 0.0);
}`;

/**
 * The noise along the lines: it has passed the source's video amplifier, one pole (an RC, causal:
 * it trails the way the beam sweeps), so its spectrum falls 6 dB an octave as the reference's
 * restlessness does. On a level raster the streaks are blurred along instead. Each comes out of
 * unit RMS.
 */
export const SCAN_NOISE_ALONG = `${FRAG}
uniform sampler2D uT;
uniform float uQ;         // the pole (0: no RC)
uniform int uTaps;
uniform int uStreakRc;    // 1: the streaks pass the RC too; 0: they are blurred along
uniform float uSa;
uniform int uRa;
uniform float uNa;
uniform vec2 uNorm;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 x = at(uT, p).rg;
  float f = x.r, s = x.g;
  if (uQ > 0.0) {
    f = 0.0;
    if (uStreakRc == 1) s = 0.0;
    float w = 1.0 - uQ;
    for (int j = 0; j < uTaps; j++) {
      if (p.y - j < 0) break;
      vec2 v = texelFetch(uT, ivec2(p.x, p.y - j), 0).rg;
      f += w * v.r;
      if (uStreakRc == 1) s += w * v.g;
      w *= uQ;
    }
  }
  if (uStreakRc == 0 && uRa > 0) {
    s = 0.0;
    float inv = 1.0 / (2.0 * uSa * uSa);
    for (int i = -uRa; i <= uRa; i++) s += exp(-float(i * i) * inv) * at(uT, p + ivec2(0, i)).g;
    s *= uNa;
  }
  o = vec4(f * uNorm.x, s * uNorm.y, 0.0, 0.0);
}`;

/**
 * The video channel. The source camera's picture and its bloom; then its noise, added in light
 * (before its gamma) and growing with the root of the light; then the processor's oscillator and the
 * switch's transient, summed into its video input; then its black clamp and white limit, both soft,
 * and the gamma after them. What it hands on: r the deflection's video (with two paths the clamped
 * video in its linear form, else through the deflection's curve), g the gun's (before the
 * oscillator and the switch, unless they reach it), and with two paths b what the oscillator and the
 * switch add through the clamp and a the video normalised to the clamp's range, not clamped.
 */
export const SCAN_CHANNEL = `${FRAG}
uniform sampler2D uPic;
uniform sampler2D uG;
uniform ivec2 uK;
uniform float uGlow;      // how much of what is over the knee spreads
uniform sampler2D uN;
uniform vec4 uNoise;      // fine, streaks, shot, the source camera's gamma
uniform vec4 uOsc;        // amplitude, period along (u), turns per u across (the lean), phase (turns)
uniform vec4 uSw;         // on from, to (u along), the step, the period of its ringing
uniform vec4 uChan;       // black, white, the drive's gamma, softness
uniform float uGammaD;    // one path: the deflection's curve
uniform int uSplit;       // 1: the deflection's two paths
uniform int uOscZ;        // 1: the oscillator and the switch reach the drive too
// the black clamp and the white limit, soft; then a curve
float clampV(float x, float gm) {
  float k = uChan.w;
  float z = (x - uChan.x) / (uChan.y - uChan.x);
  z = k * softplus(z / k);
  z = 1.0 - k * softplus((1.0 - z) / k);
  z = max(0.0, z);
  return gm == 1.0 ? z : pow(z, gm);
}
float edge(float t) { return 1.0 / (1.0 + exp(-t / ${SWITCH_EDGE.toFixed(2)})); }
float ringOf(float t) { return t > 0.0 ? exp(-t / uSw.w) * cisTurns(t / uSw.w).x : 0.0; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float uc = (float(p.x) + 0.5) * TC, ua = (float(p.y) + 0.5) * TA;
  float pic = at(uPic, p).r;
  if (uGlow > 0.0) pic += uGlow * up(uG, uK, p).r;
  vec2 n = at(uN, p).rg;
  float g = uNoise.w;
  float Ls = pow(max(0.0, pic), g);
  float Lq = Ls + (uNoise.x * n.r + uNoise.y * n.g) * (1.0 + uNoise.z * sqrt(Ls));
  float x0 = pow(max(0.0, Lq), 1.0 / g), x = x0;
  if (uOsc.x != 0.0) x += uOsc.x * cisTurns(mod(ua, uOsc.y) / uOsc.y + uOsc.w + uc * uOsc.z).x;
  if (uSw.z != 0.0) x += uSw.z * (edge(ua - uSw.x) - edge(ua - uSw.y) + ${SWITCH_RING.toFixed(1)} * (ringOf(ua - uSw.x) - ringOf(ua - uSw.y)));
  // r drives the deflection; g the gun, taken before the deflection channel's amplifier where the oscillator and switch come in
  float v, vo = 0.0, vl = 0.0;
  if (uSplit == 1) {
    v = clampV(x0, 1.0);
    vo = clampV(x, 1.0) - v;
    vl = (x0 - uChan.x) / (uChan.y - uChan.x);
  } else v = clampV(x, uGammaD);
  o = vec4(v, uOscZ == 1 ? v : clampV(x0, uChan.z), vo, vl);
}`;

/**
 * The deflection's two paths, on the map. The large signal: the stored copy (the clamped video
 * band-limited both ways, kept coarse and read back with a B-spline) through its curve, a power
 * with a finite slope at black, and the oscillator and the switch on it. The small signal: the
 * video, not clamped, less its own average along the line, saturating (a tanh), at its gain. r is the
 * deflection's input, g the gun's video as the channel gave it.
 */
export const SCAN_DEFLECT = `${FRAG}
uniform sampler2D uC;     // the channel
uniform sampler2D uBl;    // the stored copy, coarse
uniform ivec2 uKb;
uniform sampler2D uVb;    // the video's average along the line, coarse
uniform ivec2 uKv;
uniform vec4 uCurve;      // exponent, offset, offset to the exponent, one over (1 + offset to the exponent less offset to the exponent)
uniform vec3 uFine;       // gain, where it saturates, 1: there is a small signal
float th(float x) { float e = exp(-2.0 * abs(x)); return sign(x) * (1.0 - e) / (1.0 + e); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = at(uC, p);
  float D = (pow(max(0.0, up(uBl, uKb, p).r) + uCurve.y, uCurve.x) - uCurve.z) * uCurve.w + c.b;
  if (uFine.z > 0.0) D += uFine.x * uFine.y * th((c.a - up(uVb, uKv, p).r) / uFine.y);
  o = vec4(D, c.g, 0.0, 0.0);
}`;

/**
 * The noises along the lines, sample by sample (laid out as the trace is): r the deflection
 * electronics', g the cathode's flicker, b the Z amplifier's fast noise. First white, new for every
 * sample of every line on every frame.
 */
export const SCAN_LINE_WHITE = `${FRAG}
uniform int uN;           // samples in all
uniform int uNS;          // samples per line
uniform int uFirst;       // the first line drawn
uniform int uSeed;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int i = uFirst + n / uNS, j = n % uNS;
  uint line = uint(i + 1000), seed = uint(uSeed);
  o = vec4(gauss(hash4(3u, line, uint(j), seed)), gauss(hash4(5u, line, uint(j), seed)), gauss(hash4(7u, line, uint(j), seed)), 0.0);
}`;

/** Then through an RC each (a causal sum of its taps, the line's start holding nothing before it). */
export const SCAN_LINE_RC = `${FRAG}
uniform sampler2D uT;
uniform int uN;
uniform int uNS;
uniform vec3 uQ;          // the poles (0: no RC)
uniform ivec3 uTaps;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int j = n % uNS;
  vec3 acc = vec3(0.0), w = vec3(1.0) - uQ;
  int T = min(max(uTaps.x, max(uTaps.y, uTaps.z)), j + 1);
  for (int t = 0; t < T; t++) {
    vec3 v = texelFetch(uT, cellOf(n - t), 0).rgb;
    if (t < uTaps.x) acc.x += (uQ.x > 0.0 ? w.x : 1.0) * v.r;
    if (t < uTaps.y) acc.y += (uQ.y > 0.0 ? w.y : 1.0) * v.g;
    if (t < uTaps.z) acc.z += (uQ.z > 0.0 ? w.z : 1.0) * v.b;
    w *= uQ;
  }
  o = vec4(acc, 0.0);
}`;

/** Then through a Gaussian band each (the line's ends held), made of unit RMS and scaled: r in u, g relative, b in units of the drive. */
export const SCAN_LINE_BAND = `${FRAG}
uniform sampler2D uT;
uniform int uN;
uniform int uNS;
uniform vec3 uSig;        // sigma, samples
uniform ivec3 uRad;
uniform vec3 uAmp;        // RMS over the kernels' sums
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int j = n % uNS, n0 = n - j;
  vec3 inv = 1.0 / max(2.0 * uSig * uSig, vec3(1e-20)), acc = vec3(0.0);
  int R = max(uRad.x, max(uRad.y, uRad.z));
  for (int k = -R; k <= R; k++) {
    vec3 v = texelFetch(uT, cellOf(n0 + clamp(j + k, 0, uNS - 1)), 0).rgb;
    float fk = float(k * k);
    if (abs(k) <= uRad.x) acc.x += exp(-fk * inv.x) * v.r;
    if (abs(k) <= uRad.y) acc.y += exp(-fk * inv.y) * v.g;
    if (abs(k) <= uRad.z) acc.z += exp(-fk * inv.z) * v.b;
  }
  o = vec4(acc * uAmp, 0.0);
}`;

/**
 * The Z amplifier's slow wander, on a row ${SLOW_STEP} times coarser than the line's samples (uNC of
 * them to a line, laid out ${TRACE_ROW} to a row): white, through a Gaussian there (the row's ends held),
 * scaled to the drive. The trace reads it back with a cubic B-spline.
 */
export const SCAN_LINE_SLOW = `${FRAG}
uniform int uN;           // coarse samples in all
uniform int uNC;          // coarse samples to a line
uniform int uFirst;
uniform int uSeed;
uniform float uSig;       // sigma, coarse samples
uniform int uRad;
uniform float uAmp;       // RMS over the kernel's sum
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int l = n / uNC, c = n % uNC;
  uint line = uint(uFirst + l + 1000), seed = uint(uSeed);
  float inv = 1.0 / max(2.0 * uSig * uSig, 1e-20), acc = 0.0;
  for (int k = -uRad; k <= uRad; k++) acc += exp(-float(k * k) * inv) * gauss(hash4(8u, line, uint(clamp(c + k, 0, uNC - 1)), seed));
  o = vec4(acc * uAmp, 0.0, 0.0, 0.0);
}`;

/**
 * The deflection's input and the gun's video at every sample of every line drawn. A line's own
 * place across the map is read with a cubic B-spline in both directions, so its position, slope and
 * bend are all continuous: there is no corner anywhere for a line to show. Laid out ${TRACE_ROW}
 * samples to a row; line slot n / NS, sample n % NS.
 */
const LINE = `
uniform int uN;           // samples in all
uniform int uNS;          // samples per line
uniform int uFirst;       // the first line drawn
uniform vec3 uRaster;     // spacing of the lines, where line 0 lies less half a spacing (u), push (u)
uniform vec4 uWin;        // the corner of what is drawn (u), px to a unit, where the lines start (u along)
uniform float uStep;
`;
export const SCAN_SAMPLE = `${FRAG}${LINE}
uniform sampler2D uDZ;    // the map: the deflection's input, the gun's video
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int i = uFirst + n / uNS, j = n % uNS;
  float ci = (float(i) + 0.5) * uRaster.x + uRaster.y;
  float ua = uWin.w + float(j) * uStep;
  float tc = ci / TC - 0.5, ta = ua / TA - 0.5;
  float c0 = floor(tc), a0 = floor(ta);
  vec4 wc = bsw(tc - c0), wa = bsw(ta - a0);
  ivec2 b = ivec2(int(c0), int(a0)) - 1;
  vec2 dz = vec2(0.0);
  for (int y = 0; y < 4; y++) {
    vec2 r = vec2(0.0);
    for (int x = 0; x < 4; x++) r += wc[x] * at(uDZ, b + ivec2(x, y)).rg;
    dz += wa[y] * r;
  }
  o = vec4(dz.x, max(0.0, dz.y), 0.0, 0.0);
}`;

/**
 * The deflection along the line, causal, sample by sample: the amplifier's two poles, its
 * overshoot (the output less a slow copy of itself, a pole), the push, the slew rate (the output
 * follows the push but moves at most uM a sample; a sample it does not limit is the push itself).
 * Each pole starts from the line's first sample, as if it had been there for ever. The state is
 * (pole, pole, the overshoot's slow copy, the output). Each sample depends on the whole line before
 * it, so it is done in two passes: first the state just before every ${SLEW_CHUNK}th sample of each
 * line (one texel for each, uCh to a line), worked out from the line's start; then every sample,
 * from the last of those before it.
 */
const REC = `uniform sampler2D uPS;
uniform int uN;
uniform int uNS;
uniform int uCh;          // chunks of ${SLEW_CHUNK} samples to a line
uniform vec4 uQ;          // the amplifier's pole, the overshoot's pole, the overshoot, the push at full video (u)
uniform float uM;         // the most the output moves in a sample (0: no limit)
vec2 ps(int n) { return texelFetch(uPS, cellOf(n), 0).rg; }
vec4 deflect(vec4 st, float x, int k) {
  st.x = uQ.x * st.x + (1.0 - uQ.x) * x;
  st.y = uQ.x * st.y + (1.0 - uQ.x) * st.x;
  float d = st.y;
  if (uQ.z > 0.0) {
    st.z = uQ.y * st.z + (1.0 - uQ.y) * st.y;
    d = st.y + uQ.z * (st.y - st.z);
  }
  float push = uQ.w * d;
  if (k == 0 || !(uM > 0.0)) st.w = push;
  else {
    float e = push - st.w;
    st.w = abs(e) <= uM ? push : st.w + sign(e) * uM;
  }
  return st;
}
`;
export const SCAN_LINE_STATE = `${FRAG}${REC}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int n0 = (n / uCh) * uNS, k1 = (n % uCh) * ${SLEW_CHUNK};
  float x0 = ps(n0).r;
  vec4 st = vec4(x0, x0, x0, 0.0);
  for (int k = 0; k < k1; k++) st = deflect(st, ps(n0 + k).r, k);
  o = st;
}`;
/** Then every sample: r the push through the slew rate (u), g the gun's video through the Z channel's pole (a sum of its taps; the line's first sample held before it). */
export const SCAN_LINE = `${FRAG}${REC}
uniform sampler2D uSt;    // the state just before each chunk
uniform float uZq;        // the Z channel's pole (0: none)
uniform int uZT;          // and its taps
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int i = n / uNS, j = n % uNS, n0 = n - j, c = j / ${SLEW_CHUNK};
  vec4 st = texelFetch(uSt, cellOf(i * uCh + c), 0);
  for (int k = c * ${SLEW_CHUNK}; k <= j; k++) st = deflect(st, ps(n0 + k).r, k);
  float z = 0.0, wq = 1.0;
  int T = min(uZT, j + 1);
  for (int t = 0; t < T; t++) {
    z += (1.0 - uZq) * wq * ps(n - t).g;
    wq *= uZq;
  }
  if (T == j + 1) z += wq * ps(n0).g;
  o = vec4(st.w, z, 0.0, 0.0);
}`;

/**
 * The large-signal band after the slew rate, in three passes. First, at every sample, the slope
 * (r: across per along, from its two neighbours) and how far the trace turns there (g: the angle
 * between its mean slope over uWins.y samples before and after, less uTurn0, not below 0).
 */
const BAND = `uniform int uN;
uniform int uNS;
uniform ivec3 uWins;      // samples: the steepest slope's window, the turn's, the largest turn's
float pushAt(sampler2D t, int n0, int k) { return texelFetch(t, cellOf(n0 + k), 0).r; }
`;
export const SCAN_BAND_SLOPE = `${FRAG}${BAND}
uniform sampler2D uLn;    // the push through the slew rate
uniform vec2 uTurn;       // step (u), the turn under which the band is not widened (radians)
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int j = n % uNS, n0 = n - j;
  float st = uTurn.x, pj = pushAt(uLn, n0, j);
  float sl = j >= 1 && j < uNS - 1 ? abs(pushAt(uLn, n0, j + 1) - pushAt(uLn, n0, j - 1)) / (2.0 * st) : 0.0;
  int kb = max(0, j - uWins.y), ka = min(uNS - 1, j + uWins.y);
  float mb = j > kb ? (pj - pushAt(uLn, n0, kb)) / (float(j - kb) * st) : 0.0;
  float ma = ka > j ? (pushAt(uLn, n0, ka) - pj) / (float(ka - j) * st) : 0.0;
  o = vec4(sl, max(0.0, abs(atan(ma) - atan(mb)) - uTurn.y), 0.0, 0.0);
}`;
/** Then the largest of each near the sample: the slope within uWins.x samples, the turn within uWins.z. */
export const SCAN_BAND_MAX = `${FRAG}${BAND}
uniform sampler2D uA;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int j = n % uNS, n0 = n - j, R = max(uWins.x, uWins.z);
  vec2 m = vec2(0.0);
  for (int k = -R; k <= R; k++) {
    int q = j + k;
    if (q < 0 || q >= uNS) continue;
    vec2 v = texelFetch(uA, cellOf(n0 + q), 0).rg;
    if (abs(k) <= uWins.x) m.x = max(m.x, v.r);
    if (abs(k) <= uWins.z) m.y = max(m.y, v.g);
  }
  o = vec4(m, 0.0, 0.0);
}`;
/**
 * Then the band itself. uMode 2: both largest smoothed (Gaussians, the line's ends held), the band's
 * time constant from them, and the push through the causal kernel t e^(-t/tau) of the past (t = q +
 * 0.5 samples back, the line's first sample held before it), cut at 7 tau with its last tap taken in
 * part, so that the band does not jump as tau crosses a whole number of taps. uMode 1 (no large-signal band): two
 * poles of slewBw, as the sum of their taps (t + 1) q^t.
 */
export const SCAN_BAND = `${FRAG}${BAND}
uniform sampler2D uLn;    // the push through the slew rate
uniform sampler2D uB;     // the largest slope and turn near each sample
uniform int uMode;
uniform vec2 uBS;         // sigma of the two smoothings, samples
uniform ivec2 uBR;        // their radii
uniform vec2 uBN;         // one over the sums of their weights
uniform vec4 uBW;         // slewBw, slewRound, slewTurn, slewMax (u)
uniform float uStep;
uniform float uQb;        // uMode 1: the pole
uniform int uBT;          // and its taps
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int j = n % uNS, n0 = n - j;
  if (uMode == 1) {
    float a = 0.0, w = 0.0, wq = 1.0;
    for (int t = 0; t < uBT; t++) {
      a += float(t + 1) * wq * pushAt(uLn, n0, max(0, j - t));
      w += float(t + 1) * wq;
      wq *= uQb;
    }
    o = vec4(a / w, 0.0, 0.0, 0.0);
    return;
  }
  vec2 inv = 1.0 / max(2.0 * uBS * uBS, vec2(1e-20)), sm = vec2(0.0);
  int R = max(uBR.x, uBR.y);
  for (int k = -R; k <= R; k++) {
    vec2 v = texelFetch(uB, cellOf(n0 + clamp(j + k, 0, uNS - 1)), 0).rg;
    float fk = float(k * k);
    if (abs(k) <= uBR.x) sm.x += exp(-fk * inv.x) * v.r;
    if (abs(k) <= uBR.y) sm.y += exp(-fk * inv.y) * v.g;
  }
  sm *= uBN;
  float tau = min(uBW.w, uBW.x + uBW.y * sm.x + uBW.z * sm.y) / uStep / 1.4142135623730951;
  if (tau < 0.3) {
    o = vec4(pushAt(uLn, n0, j), 0.0, 0.0, 0.0);
    return;
  }
  float cut = 7.0 * tau;
  int T = min(${CAUSAL_MAX - 1}, int(ceil(cut)));
  float a = 0.0, w = 0.0;
  for (int q = 0; q <= T; q++) {
    float t = float(q) + 0.5, g = t * exp(-t / tau) * min(1.0, cut - float(q) + 1.0);
    a += g * pushAt(uLn, n0, max(0, j - q));
    w += g;
  }
  o = vec4(a / w, 0.0, 0.0, 0.0);
}`;

/**
 * Where the beam is at every sample of every line, and its current. The push, through all of the
 * deflection; the deflection's own noise; the gun's drive (black, the mark on this line, the video
 * over the Z channel's threshold, the Z amplifier's noise: the line's own level, its slow wander, its
 * fast noise) through its soft cut-off, times the cathode's flicker.
 */
export const SCAN_TRACE = `${FRAG}${LINE}
uniform sampler2D uPB;    // the push, through all of the deflection
uniform sampler2D uLn;    // g: the gun's video through its pole
uniform sampler2D uL;     // the noises along the lines: the deflection's (u), the cathode's (relative), the Z amplifier's (drive)
uniform sampler2D uZs;    // the Z amplifier's slow wander, coarse (drive)
uniform int uNC;          // coarse samples to a line
uniform int uSeed;
uniform ivec2 uMark;      // the marks' period, and which places in it are marked (bits)
uniform vec4 uGun;        // drive in black, cut-off, its softness, drive added at full video
uniform vec3 uZ;          // drive added on a marked line, the Z channel's threshold, the line's own level (RMS)
uniform int uUpright;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = p.y * ${TRACE_ROW} + p.x;
  if (n >= uN) { o = vec4(0.0); return; }
  int l = n / uNS, i = uFirst + l, j = n % uNS;
  float ci = (float(i) + 0.5) * uRaster.x + uRaster.y;
  float mark = float((uMark.y >> ((i + uMark.x) % uMark.x)) & 1);   // i is never below -period
  float ua = uWin.w + float(j) * uStep;
  float push = texelFetch(uPB, p, 0).r, zv = texelFetch(uLn, p, 0).g;
  vec3 ln = texelFetch(uL, p, 0).rgb;
  float t = (float(j) + 0.5) / ${SLOW_STEP.toFixed(1)} - 0.5, c0 = floor(t);
  vec4 w = bsw(t - c0);
  float zs = 0.0;
  for (int k = 0; k < 4; k++) zs += w[k] * texelFetch(uZs, cellOf(l * uNC + clamp(int(c0) - 1 + k, 0, uNC - 1)), 0).r;
  float zl = uZ.z * gauss(hash4(9u, uint(i + 1000), 0u, uint(uSeed)));
  float C = ci - push + ln.x;
  float drive = uGun.x + uZ.x * mark + uGun.w * max(0.0, zv - uZ.y) + zl + ln.z + zs;
  float I = uGun.z * softplus((drive - uGun.y) / uGun.z) * max(0.0, 1.0 + ln.y);
  vec2 u = uUpright == 1 ? vec2(C, ua) : vec2(ua, C);
  o = vec4((u - uWin.xy) * uWin.z, I, 0.0);
}`;

/**
 * The beam. One quad for every step of the sweep, from one sample of the trace to the next. The
 * spot spends one step's time on that segment, so it leaves the same charge whatever the
 * segment's length: spread over a long one, it is faint. The quad covers the segment and four
 * sigma round it; each pixel in it gets the exact integral of the Gaussian spot moving along the
 * segment (a Gaussian across, the difference of two error functions along), so neighbouring
 * segments join without a seam and light per unit length goes exactly as one over the speed.
 */
export const SCAN_BEAM_VERT = `${HEAD}
uniform sampler2D uTr;
uniform int uNS;
uniform vec2 uOut;        // the buffer, px
uniform vec3 uSpot;       // the spot drawn (sigma, px), how it grows with the current, the charge of one step
flat out vec2 vP;
flat out vec2 vT;
flat out vec4 vK;         // length of the segment, sigma, charge, reach
vec4 traceAt(int n) { return texelFetch(uTr, ivec2(n % ${TRACE_ROW}, n / ${TRACE_ROW}), 0); }
void main() {
  int segs = uNS - 1;
  int i = gl_InstanceID / segs, j = gl_InstanceID - i * segs;
  int n = i * uNS + j;
  vec4 a = traceAt(n), b = traceAt(n + 1);
  vec2 d = b.xy - a.xy;
  float L = max(1e-6, length(d));
  vec2 t = d / L;
  float Ib = 0.5 * (a.z + b.z);
  float s = uSpot.x * (1.0 + uSpot.y * Ib);
  float e = Ib * uSpot.z;
  float R = 4.0 * s;
  // the corners, a hair outside the reach (the fragment shader holds to it exactly)
  float along = (gl_VertexID & 1) == 0 ? -R - 0.05 : L + R + 0.05;
  float across = (gl_VertexID & 2) == 0 ? -R - 0.05 : R + 0.05;
  vec2 pos = a.xy + t * along + vec2(-t.y, t.x) * across;
  // a step dark at both ends is not drawn
  gl_Position = a.z > ${DARK} || b.z > ${DARK} ? vec4(pos / uOut * 2.0 - 1.0, 0.0, 1.0) : vec4(-2.0, -2.0, 0.0, 1.0);
  vP = a.xy;
  vT = t;
  vK = vec4(L, s, e, R);
}`;

export const SCAN_BEAM = `${HEAD}
flat in vec2 vP;
flat in vec2 vT;
flat in vec4 vK;
out vec4 o;
// 1 - erf(x) for x >= 0 (Abramowitz and Stegun 7.1.26), and the share of a Gaussian between two
// points: written so that neither tail is lost to rounding
float erfc0(float x) {
  float t = 1.0 / (1.0 + 0.3275911 * x);
  return ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-x * x);
}
float between(float a, float b) {
  const float R2 = 0.7071067811865476;
  if (b >= 0.0) return 0.5 * (erfc0(b * R2) - erfc0(a * R2));
  if (a <= 0.0) return 0.5 * (erfc0(-a * R2) - erfc0(-b * R2));
  return 1.0 - 0.5 * (erfc0(a * R2) + erfc0(-b * R2));
}
void main() {
  vec2 r = gl_FragCoord.xy - vP;
  float u = r.x * vT.x + r.y * vT.y, d = -r.x * vT.y + r.y * vT.x;
  float L = vK.x, s = vK.y, R = vK.w;
  if (d > R || d < -R || u < -R || u > L + R) discard;
  float g = exp(-d * d / (2.0 * s * s)) / (s * 2.5066282746310002);
  o = vec4(vK.z / L * g * between(u / s, (u - L) / s), 0.0, 0.0, 0.0);
}`;

/** Light from charge: the phosphor saturates. The charge is read through the spread of an unfocused spot, if there is one. */
export const SCAN_PHOSPHOR = `${FRAG}
uniform sampler2D uE;
uniform ivec2 uK;
uniform float uSat;
void main() {
  float e = up(uE, uK, ivec2(gl_FragCoord.xy)).r;
  o = vec4(uSat * (1.0 - exp(-e / uSat)), 0.0, 0.0, 0.0);
}`;

/** The glass and the rescan lens: the light, and spread copies of it (up to four fields of up to four each), added with their shares. */
export const SCAN_SPREAD = `${FRAG}
uniform sampler2D uL;
uniform float uCore;
uniform int uN;
uniform sampler2D uG0;
uniform sampler2D uG1;
uniform sampler2D uG2;
uniform sampler2D uG3;
uniform ivec2 uK0;
uniform ivec2 uK1;
uniform ivec2 uK2;
uniform ivec2 uK3;
uniform vec4 uW0;
uniform vec4 uW1;
uniform vec4 uW2;
uniform vec4 uW3;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float v = uCore * at(uL, p).r;
  if (uN > 0) v += dot(uW0, up(uG0, uK0, p));
  if (uN > 1) v += dot(uW1, up(uG1, uK1, p));
  if (uN > 2) v += dot(uW2, up(uG2, uK2, p));
  if (uN > 3) v += dot(uW3, up(uG3, uK3, p));
  o = vec4(v, 0.0, 0.0, 0.0);
}`;

/**
 * The rescan camera: each of its three tubes exposed to the light in its own measure, the charge
 * over its knee spread round it, and its curve; what it hands over is gamma-encoded video. Outside
 * the shot's band the picture is black.
 */
export const SCAN_CAMERA = `${FRAG}
uniform sampler2D uOut;
uniform int uN;
uniform sampler2D uB0;
uniform sampler2D uB1;
uniform ivec2 uK0;
uniform ivec2 uK1;
uniform vec2 uBW;         // the bloom's share of each
uniform vec3 uExpo;       // exposure of each tube
uniform vec2 uCam;        // overall gamma, toe
uniform vec4 uBand;       // the band (0..1 down the picture); where row 0 is and how many rows a picture height is
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 x = uExpo * at(uOut, p).r;
  if (uN > 0) x += uBW.x * up(uB0, uK0, p).rgb;
  if (uN > 1) x += uBW.y * up(uB1, uK1, p).rgb;
  vec3 v = pow(1.0 - exp(-x), vec3(uCam.x));
  vec3 c = pow(max(v - uCam.y, 0.0) / (1.0 - uCam.y), vec3(1.0 / 2.2));
  float y = uBand.z + (float(p.y) + 0.5) / uBand.w;
  if (y < uBand.x || y > uBand.y) c = vec3(0.0);
  o = vec4(c, 1.0);
}`;

/** Every program of the scan processor: name, vertex shader, fragment shader. */
export const SCAN_PROGRAMS = {
  raw: [SCAN_VERT, SCAN_RAW],
  blur: [SCAN_VERT, SCAN_BLUR],
  down: [SCAN_VERT, SCAN_DOWN],
  noise: [SCAN_VERT, SCAN_NOISE],
  noiseAlong: [SCAN_VERT, SCAN_NOISE_ALONG],
  channel: [SCAN_VERT, SCAN_CHANNEL],
  deflect: [SCAN_VERT, SCAN_DEFLECT],
  lineWhite: [SCAN_VERT, SCAN_LINE_WHITE],
  lineRc: [SCAN_VERT, SCAN_LINE_RC],
  lineBand: [SCAN_VERT, SCAN_LINE_BAND],
  lineSlow: [SCAN_VERT, SCAN_LINE_SLOW],
  sample: [SCAN_VERT, SCAN_SAMPLE],
  lineState: [SCAN_VERT, SCAN_LINE_STATE],
  line: [SCAN_VERT, SCAN_LINE],
  bandSlope: [SCAN_VERT, SCAN_BAND_SLOPE],
  bandMax: [SCAN_VERT, SCAN_BAND_MAX],
  band: [SCAN_VERT, SCAN_BAND],
  trace: [SCAN_VERT, SCAN_TRACE],
  beam: [SCAN_BEAM_VERT, SCAN_BEAM],
  phosphor: [SCAN_VERT, SCAN_PHOSPHOR],
  spread: [SCAN_VERT, SCAN_SPREAD],
  camera: [SCAN_VERT, SCAN_CAMERA],
} as const;
export type ScanProgram = keyof typeof SCAN_PROGRAMS;

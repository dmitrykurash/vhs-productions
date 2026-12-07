/**
 * The picture tube, as five fragment shaders run one after another:
 *
 *   signal  what is sent to the tube: footage and vectors, with the faults of an analogue line
 *   tube    the set seen by a camera: phosphor cells lit one by one, scan lines, the glass, the housing
 *   focus   the camera's depth of field
 *   bloom   light spreading in the lens (a pyramid of blurs)
 *   final   lens distortion, colour fringes, exposure, grain
 *
 * Everything between tube and final is in linear light and unclamped, so a phosphor cell can be
 * many times brighter than paper white and glow accordingly.
 */

export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 o;
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
`;

/** Buffers between passes are float where the GPU allows it; otherwise bright values are packed into 8 bits. */
const store = (hdr: boolean) =>
  hdr
    ? `vec3 load(vec4 t) { return t.rgb; }
vec4 pack(vec3 c) { return vec4(max(c, 0.0), 1.0); }
`
    : `vec3 load(vec4 t) { return t.rgb * t.rgb * 24.0; }
vec4 pack(vec3 c) { return vec4(sqrt(clamp(c / 24.0, 0.0, 1.0)), 1.0); }
`;

// ------------------------------------------------------------------------------------- signal

export const SIGNAL = `${HEAD}
uniform sampler2D uVec;
uniform sampler2D uPlate;
uniform vec2 uRes;
uniform float uTime;
uniform float uLines;
// footage
uniform float uPlateOn;
uniform vec4 uPlateBox;    // centre of the plate in the picture (xy), its size in picture units (zw)
uniform int uPlateFx;      // 0 plain, 1 dots, 2 mosaic, 3 heat, 4 hard, 5 in its own colours
uniform float uPlateSat;   // for 5: how much of the colour is kept
uniform float uPlateCell;  // dot pitch or tile size, signal px
uniform vec3 uPlateTint;
uniform float uPlateGain;
uniform float uPlateGamma;
uniform float uPlateLod;
uniform float uPlateNeg;
// vectors
uniform float uVecGain;
// faults
uniform float uSoft;       // horizontal smear, px
uniform float uChroma;     // red early, blue late, px
uniform float uJit;        // line-to-line jitter, px
uniform float uTear;       // 0..1 bands of lines pulled sideways
uniform float uRoll;       // vertical hold: the picture slipped by this fraction
uniform float uRoll2;      // the same for the second field of the frame: while hold is lost the two fields are not in one place
uniform float uHook;       // the top lines of the picture pulled sideways: the line oscillator has not caught up yet
uniform float uStatic;     // 0..1 the noise of an empty channel in place of the picture
uniform float uSnow;
uniform float uGhost;      // faint echo to the right
uniform float uWob;        // slow sway, px
uniform float uSlip;       // horizontal hold: each line starts later than the one above, the picture leans and wraps
uniform float uDegauss;    // 0..1 the degaussing coil: the picture swims and its colours go impure
uniform float uTape;       // 0..1 the picture comes off a worn video tape
uniform float uTrack;      // 0..1 how badly the tape tracks: a band of torn lines climbing the picture
uniform float uTapeSeed;   // changes with every drawing of the tape
uniform vec2 uOpen;        // switch-on: how far the raster has opened across and down (1 = the whole tube)
uniform float uDither;     // ordered dither: size of one dot, signal px (0 = none)
uniform float uDitherLevels; // levels each colour is cut to
uniform float uDitherMono; // 1: brightness only, in uDitherTint
uniform vec3 uDitherTint;
uniform float uGlitch;     // 0..1 a digital fault: slices slide, blocks jump, colours part
uniform float uGlitchSeed; // changes with every drawing of the fault
uniform float uRaster;     // brightness of the bare raster

float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

float plateLum(vec2 q, float lod) {
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
  float g = lum(textureLod(uPlate, q, lod).rgb);
  g = pow(clamp(g, 0.0, 1.0), uPlateGamma);
  return mix(g, 1.0 - g, uPlateNeg);
}

vec3 heat(float v) {
  v = floor(clamp(v, 0.0, 1.0) * 14.0 + 0.5) / 14.0;
  vec3 c = vec3(0.02);
  c = mix(c, vec3(0.03, 0.07, 0.47), smoothstep(0.0, 0.14, v));
  c = mix(c, vec3(0.09, 0.22, 1.0), smoothstep(0.14, 0.32, v));
  c = mix(c, vec3(0.13, 0.78, 0.95), smoothstep(0.32, 0.5, v));
  c = mix(c, vec3(0.96, 0.98, 1.0), smoothstep(0.5, 0.6, v));
  c = mix(c, vec3(1.0, 0.89, 0.3), smoothstep(0.6, 0.7, v));
  c = mix(c, vec3(1.0, 0.54, 0.1), smoothstep(0.7, 0.84, v));
  c = mix(c, vec3(0.95, 0.16, 0.1), smoothstep(0.84, 1.0, v));
  return c;
}

vec3 plate(vec2 p) {
  if (uPlateOn < 0.5) return vec3(0.0);
  vec2 q = (p - uPlateBox.xy) / uPlateBox.zw + 0.5;
  vec2 px = p * uRes;
  if (uPlateFx == 1) {
    // the brand's dot screen: one dot per cell, its size from the picture under it
    vec2 id = floor(px / uPlateCell);
    vec2 c = (id + 0.5) * uPlateCell;
    vec2 qc = (c / uRes - uPlateBox.xy) / uPlateBox.zw + 0.5;
    float g = plateLum(qc, uPlateLod + 2.0);
    float r = 0.56 * uPlateCell * sqrt(clamp(g * 1.15, 0.0, 1.0));
    float a = smoothstep(r + 0.8, r - 0.8, length(px - c)) * step(0.6, r);
    return uPlateTint * uPlateGain * a * (0.45 + 0.55 * g);
  }
  if (uPlateFx == 2) {
    // tall tiles in a few steps of grey, a dark line between columns
    vec2 cell = vec2(uPlateCell, uPlateCell * 1.5);
    vec2 id = floor(px / cell);
    vec2 qc = ((id + 0.5) * cell / uRes - uPlateBox.xy) / uPlateBox.zw + 0.5;
    float g = plateLum(qc, uPlateLod + 3.0);
    g = floor(g * 6.0 + h21(id + floor(uTime * 0.5)) * 0.9) / 6.0;
    float seam = smoothstep(0.0, 1.2, abs(fract(px.x / cell.x) - 0.5) * cell.x * 2.0 - cell.x + 2.4);
    return uPlateTint * uPlateGain * g * (1.0 - 0.55 * seam);
  }
  if (uPlateFx == 5) {
    // film as it was shot, in its own colours
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec3(0.0);
    vec3 c = pow(clamp(textureLod(uPlate, q, uPlateLod).rgb, 0.0, 1.0), vec3(uPlateGamma));
    c = mix(vec3(lum(c)), c, uPlateSat);
    return clamp(c, 0.0, 1.0) * uPlateTint * uPlateGain;
  }
  float g = plateLum(q, uPlateLod);
  if (uPlateFx == 3) return heat(g * uPlateGain);
  if (uPlateFx == 4) g = smoothstep(0.42, 0.5, g);
  return uPlateTint * uPlateGain * g;
}

const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

vec3 srcRaw(vec2 p);

// the picture as a computer of the time would hold it: few levels, and a pattern of dots for the rest
vec3 src(vec2 p) {
  if (uDither < 0.5) return srcRaw(p);
  vec2 cellp = floor(p * uRes / uDither);
  vec3 c = srcRaw((cellp + 0.5) * uDither / uRes);
  ivec2 bi = ivec2(mod(cellp, 4.0));
  float th = (BAYER[bi.x + bi.y * 4] + 0.5) / 16.0;
  float n = max(uDitherLevels - 1.0, 1.0);
  if (uDitherMono > 0.5) {
    float l = pow(clamp(lum(c), 0.0, 1.0), 0.8);
    return uDitherTint * floor(l * n + th) / n;
  }
  return floor(clamp(c, 0.0, 1.0) * n + th) / n;
}

vec3 srcRaw(vec2 p) {
  float blank = 1.0;
  if (abs(uSlip) > 0.0001) {
    // the line has lost its place: the picture wraps round, with the black of the blanking between
    float e = abs(fract(p.x) - 0.5);
    blank = 1.0 - smoothstep(0.455, 0.47, e);
    p.x = fract(p.x);
  }
  vec3 bg = plate(p);
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return bg * blank;
  vec4 v = texture(uVec, p);
  return (v.rgb * uVecGain + bg * (1.0 - v.a)) * blank;
}

void main() {
  vec2 p = vUv;
  // switch-on: deflection has not built up yet, so the whole raster is a spot, then a line, then a band
  float lit = 1.0;
  if (uOpen.x < 0.999 || uOpen.y < 0.999) {
    vec2 q = (p - 0.5) / max(uOpen, vec2(0.0015)) + 0.5;
    lit = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
    p = clamp(q, 0.0, 1.0);
  }
  float line = floor(p.y * uLines);
  // vertical hold: a frame is two fields a sixtieth of a second apart, and a picture that is
  // rolling is somewhere else by the second one, so the lines of the two do not agree
  float roll = mod(line, 2.0) < 0.5 ? uRoll : uRoll2;
  float rolled = p.y + roll;
  float bar = smoothstep(0.0, 0.012, abs(fract(rolled) - 0.5) - 0.465);
  p.y = fract(rolled);
  // each line starts a little early or late; in a tear whole bands of lines let go
  float n = h21(vec2(line, uTime)) - 0.5;
  float band = 0.0;
  for (int i = 0; i < 3; i++) {
    float c = h11(uTime * 1.31 + float(i) * 7.7);
    float w = 0.02 + 0.07 * h11(uTime * 0.77 + float(i) * 3.1);
    band += smoothstep(w, 0.0, abs(p.y - c)) * (h11(uTime + float(i) * 5.3) - 0.35);
  }
  p.x += (uJit * n + uWob * sin(p.y * 9.0 + uTime * 0.9)) / uRes.x;
  p.x += uTear * band * 0.22 + uTear * n * 0.012;
  p.x += uSlip * (1.0 + 2.6 * (p.y - 0.5));
  // after the bar between two pictures the lines start late, and catch up within a few dozen of them
  p.x += uHook * exp(-p.y * 11.0);
  // ---- a digital fault: slices of the picture slide sideways, some are smeared from one column,
  // blocks jump to another place, and in some slices the colours part or turn over
  float gSplit = 0.0, gInv = 0.0, gStripe = 0.0;
  if (uGlitch > 0.0) {
    float gs = uGlitchSeed;
    for (int i = 0; i < 2; i++) {
      float rows = i == 0 ? 9.0 : 37.0;
      float b = floor(p.y * rows + h11(gs * 1.3 + float(i)) * 5.0);
      float r = h21(vec2(b, gs + float(i) * 11.0));
      if (r < uGlitch * (i == 0 ? 0.5 : 0.28)) {
        p.x += (h21(vec2(b, gs * 1.7 + 3.0)) - 0.5) * (i == 0 ? 0.42 : 0.16) * uGlitch;
        float kind = h21(vec2(b, gs * 2.3 + 5.0));
        if (kind < 0.22) p.x = min(p.x, 0.15 + 0.7 * h21(vec2(b, gs + 7.0)));
        else if (kind < 0.5) gSplit += (h21(vec2(b, gs + 9.0)) - 0.5) * 0.09 * uGlitch;
        else if (kind > 0.9) gInv = 1.0;
        else if (kind > 0.78) gStripe = 1.0;
      }
    }
    vec2 g = floor(p * vec2(11.0, 8.0));
    if (h21(g + gs * 3.3) < uGlitch * 0.16) p += (h22(g + gs) - 0.5) * vec2(0.34, 0.2);
  }
  // ---- a tape: no vertical is straight, the top lines lean like a flag, the bottom lines,
  // recorded while the heads change over, are sheared, and where the heads lose the track a
  // band of lines tears sideways
  float tband = 0.0, heads = 0.0;
  if (uTape > 0.0) {
    float ts = uTapeSeed;
    float tb = h21(vec2(line, ts * 1.7)) - 0.5;
    p.x += uTape * (tb * 0.0022 + 0.0035 * sin(p.y * 23.0 + ts * 0.9) + 0.002 * sin(p.y * 61.0 - ts * 1.3));
    p.x += uTape * 0.045 * exp(-p.y * 26.0) * (0.6 + 0.4 * sin(ts * 2.1));
    heads = smoothstep(0.962, 0.972, p.y);
    p.x += uTape * heads * (0.035 + 0.05 * h11(ts * 3.3) + 0.012 * tb);
    float by = fract(0.83 - ts * 0.061);
    float bh = 0.02 + 0.1 * uTrack;
    tband = smoothstep(bh, bh * 0.35, abs(p.y - by)) * step(0.02, uTrack);
    p.x += tband * uTrack * (0.05 * (h21(vec2(line, ts)) - 0.5) + 0.06 * sin((p.y - by) / bh * 3.0));
  }
  if (uDegauss > 0.0) {
    vec2 c0 = p - 0.5;
    p += uDegauss * 0.03 * vec2(sin(c0.y * 9.0 + uTime * 2.3), cos(c0.x * 7.0 + uTime * 1.9)) * (0.35 + length(c0));
  }

  // bandwidth: the line cannot change faster than this, and colour lags behind brightness
  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  float s = max(uSoft, 0.35);
  float cs = uChroma / s;
  for (int i = -3; i <= 3; i++) {
    float fi = float(i);
    vec3 c = src(p + vec2(fi * s / uRes.x, 0.0));
    vec3 w = exp(-0.5 * vec3((fi + cs) * (fi + cs), fi * fi, (fi - cs) * (fi - cs)) / 1.4);
    acc += c * w;
    wsum += w;
  }
  vec3 col = acc / wsum;
  if (uGhost > 0.0) col += uGhost * src(p - vec2(0.021, 0.0));
  // snow
  float sn = h21(floor(vUv * uRes * vec2(0.5, 1.0)) + uTime * 13.7);
  col += uSnow * (sn - 0.42) * (0.6 + 0.8 * abs(band) * uTear);
  col += uTear * abs(band) * (h21(vec2(floor(vUv.x * 90.0), line + uTime)) - 0.3) * 0.5;
  col *= 1.0 - bar * step(0.001, abs(roll));
  if (uStatic > 0.0) {
    // an empty channel: no picture and no sync, only the noise of the receiver with its gain
    // right up. Every line is its own, and along a line the noise can change no faster than the
    // line itself can, so it is short dashes, not dots
    float sd = line * 1.37 + uTime * 23.9;
    float sx = vUv.x * uRes.x / 3.4 + h11(sd * 0.71) * 53.0;
    float si = floor(sx), sf = fract(sx);
    float v = mix(h21(vec2(si, sd)), h21(vec2(si + 1.0, sd)), sf * sf * (3.0 - 2.0 * sf));
    v = smoothstep(0.2, 0.86, v);
    v *= v;
    // now and then a spark: a dash far brighter than the rest
    v += 0.5 * step(0.988, h21(vec2(floor(vUv.x * uRes.x / 17.0 + h11(sd) * 9.0), sd * 1.9)));
    // the level of it is not even down the picture, and the unevenness drifts
    v *= 0.8 + 0.2 * sin(vUv.y * 8.0 + uTime * 2.1) + 0.1 * sin(vUv.y * 31.0 - uTime * 4.7);
    col = mix(col, vec3(0.93, 0.97, 1.03) * clamp(v, 0.0, 1.0) * 0.74, uStatic);
  }
  if (uGlitch > 0.0) {
    if (abs(gSplit) > 0.0005) { col.r = src(p + vec2(gSplit, 0.0)).r; col.b = src(p - vec2(gSplit, 0.0)).b; }
    // a slice that carries no picture, only the noise of the fault
    col = mix(col, vec3(0.1 + 0.3 * h21(vec2(floor(vUv.x * uRes.x / 9.0), line + uGlitchSeed))) * vec3(0.8, 0.9, 1.0), gInv * 0.8);
    // a slice that has lost every other pair of lines
    col *= 1.0 - gStripe * step(0.5, fract(vUv.y * uRes.y / 6.0));
  }
  if (uTape > 0.0) {
    float ts = uTapeSeed;
    // colour is recorded far more coarsely than brightness and lands late: red on one side of
    // an edge and blue on the other; highlights smear to the right
    float wpx = 5.5 / uRes.x;
    vec3 cl = src(p - vec2(wpx * 1.6, 0.0)), cr = src(p + vec2(wpx * 1.6, 0.0)), cw = (src(p - vec2(wpx * 3.5, 0.0)) + cl + cr + src(p + vec2(wpx * 3.5, 0.0))) * 0.25;
    float y0 = lum(col);
    vec3 chroma = vec3(cl.r, cw.g, cr.b) - lum(vec3(cl.r, cw.g, cr.b));
    vec3 taped = vec3(y0 + 0.35 * (y0 - lum(cw))) + chroma * 1.25;
    taped += max(lum(src(p - vec2(0.012, 0.0))) - 0.75, 0.0) * 0.5;
    // slow blotches of false colour, wide along the lines
    float fc = sin(vUv.y * 37.0 + ts * 0.7 + sin(vUv.x * 2.3 + ts)) * sin(vUv.y * 5.0 - ts * 0.3);
    taped += 0.035 * fc * vec3(1.0, -0.4, -0.9);
    // tape noise in streaks along the lines, drop-outs, the torn band full of snow
    float st = h21(vec2(floor(vUv.x * uRes.x / 14.0), line + ts * 7.0)) - 0.5;
    taped += st * (0.05 + 0.5 * tband * uTrack + 0.3 * heads);
    float dropLine = step(0.9965 - 0.004 * uTrack, h21(vec2(line, ts * 5.1)));
    float dropAt = h21(vec2(line, ts * 9.7));
    taped += dropLine * smoothstep(0.0, 0.01, vUv.x - dropAt) * smoothstep(0.16, 0.02, vUv.x - dropAt) * 0.8;
    // colour noise: coarse speckle of false colour along the lines, and blotches where the oxide is worn
    vec2 cn = vec2(floor(vUv.x * uRes.x / 26.0), floor(line / 2.0));
    taped += (vec3(h21(cn + ts * 3.1), h21(cn + ts * 4.7), h21(cn + ts * 6.3)) - 0.5) * vec3(0.055, 0.025, 0.07);
    vec2 sq = vec2(vUv.x * 5.0, vUv.y * 21.0) + ts * 0.37;
    vec2 si = floor(sq), sf = fract(sq);
    sf = sf * sf * (3.0 - 2.0 * sf);
    float blot = mix(mix(h21(si), h21(si + vec2(1.0, 0.0)), sf.x), mix(h21(si + vec2(0.0, 1.0)), h21(si + vec2(1.0, 1.0)), sf.x), sf.y);
    taped += smoothstep(0.74, 0.92, blot) * (h21(vec2(floor(vUv.x * uRes.x / 5.0), line + ts)) - 0.35) * 0.2 * (0.3 + uTrack);
    // the hue of the whole picture wanders
    float hw = 0.07 * sin(ts * 0.53 + vUv.y * 3.0);
    taped = mix(taped, taped.gbr, max(hw, 0.0)) ;
    taped = mix(taped, taped.brg, max(-hw, 0.0));
    // the blacks of a tape are never black, and they are cold; the level pumps
    taped = taped * (0.93 + 0.07 * sin(ts * 1.9)) + vec3(0.03, 0.032, 0.055);
    col = mix(col, taped, uTape);
  }
  if (uDegauss > 0.0) {
    // the beams land on the wrong phosphors: patches of false colour that drift and die away
    float ph = sin(vUv.x * 4.1 + uTime * 0.9) + sin(vUv.y * 5.3 - uTime * 1.3) + sin((vUv.x + vUv.y) * 3.1 + uTime * 0.5);
    vec3 tint = 0.5 + 0.5 * cos(6.2832 * (ph * 0.33 + vec3(0.0, 0.33, 0.67)));
    col *= mix(vec3(1.0), tint * 1.7, clamp(uDegauss, 0.0, 1.0));
  }
  col = (col + uRaster * vec3(0.9, 0.95, 1.0)) * lit;
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// --------------------------------------------------------------------------------------- tube

/** Where a camera ray meets the glass. Shared by the tube and the focus pass. */
const HIT = `
uniform vec3 uCamPos;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCamF;
uniform float uTan;
uniform float uAspect;   // height of the frame over its width
uniform float uBulge;

// returns distance along the ray (negative: missed); n is the outward normal of the glass there
float hit(vec2 ndc, out vec3 h, out vec3 n, out vec3 rd) {
  rd = normalize(uCamF + ndc.x * uTan * uCamR + ndc.y * uTan * uAspect * uCamU);
  n = vec3(0.0, 0.0, 1.0);
  float t = -1.0;
  if (uBulge > 0.0001) {
    float R = 1.0 / uBulge;
    vec3 oc = uCamPos - vec3(0.0, 0.0, -R);
    float b = dot(oc, rd);
    float disc = b * b - (dot(oc, oc) - R * R);
    if (disc > 0.0) t = -b - sqrt(disc);
    h = uCamPos + rd * t;
    n = normalize(h - vec3(0.0, 0.0, -R));
  } else {
    t = rd.z < -0.00001 ? -uCamPos.z / rd.z : -1.0;
    h = uCamPos + rd * t;
  }
  return t;
}
`;

export const tube = (hdr: boolean) => `${HEAD}
${store(hdr)}
${HIT}
uniform sampler2D uSig;
uniform vec2 uSigRes;
uniform vec2 uHalf;      // half size of the tube face
uniform float uCorner;
uniform float uEdge;     // how softly the picture dies toward the edge of the glass
uniform float uLines;    // scan lines down the picture
uniform float uScan;     // 0..1 how deep the lines are cut
uniform float uScanNear; // 0..1 the same for single cells seen close: lines cut across the cells
uniform vec2 uBeam;      // beam width in lines: dark, bright
uniform float uTriads;   // phosphor triads across the picture
uniform float uRow;      // height of one cell, in triads
uniform vec2 uFill;      // part of a stripe and of a row that is phosphor
uniform float uCore;     // how much hotter the middle of a cell is
uniform vec2 uSkirt;     // glow round a cell: strength, reach (in triads)
uniform float uMask;     // 0..1
uniform int uMaskType;   // 1 slot mask, 2 aperture grille
uniform float uMono;     // 0 colour tube, 1 one-phosphor tube
uniform vec3 uPhos;
uniform float uGain;
uniform float uHalo;     // light scattered in the glass
uniform float uGlare;    // room light on the glass
uniform float uSpill;    // picture light on the housing
uniform float uBevel;    // width of the lip between the glass and the front of the set
uniform float uRoom;     // room light on the front of the set
uniform float uHum;      // the bar that rolls through a tube filmed by a camera
uniform float uCornerDim;
uniform float uRef;      // size of this render relative to a 1920 px frame
uniform float uTime;
// a photograph of a real set, for the shots that show it whole
uniform sampler2D uSet;
uniform float uSetOn;
uniform vec4 uSetMap;    // where the middle of its glass is in the photograph (xy), photograph per unit of the set (zw)
uniform vec2 uGlassHalf; // half size of its glass
uniform float uGlassCorner;
uniform float uSetGain;
uniform float uGlassTone; // how much of the room the photograph shows in the glass is kept
uniform vec3 uBlack;      // the black of a tube that is on: the raster is never quite dark
uniform float uShutter;   // 0..1 a short exposure: the camera catches the beam on its way down the glass
uniform float uShutterAt; // where the beam is, 0..1 down the picture
uniform float uShutterFall; // how fast the lines above it die away

const vec3 PR = vec3(1.0, 0.13, 0.03);
const vec3 PG = vec3(0.16, 1.0, 0.12);
const vec3 PB = vec3(0.05, 0.08, 1.0);
const vec3 WHITE = vec3(0.95, 1.0, 1.12);

vec3 lin(vec3 c) { return pow(max(c, 0.0), vec3(2.4)); }
vec3 sig(vec2 uv, float lod) { return lin(textureLod(uSig, uv, lod).rgb) + uBlack; }
vec3 glow(vec3 c) { return (c.r * PR + c.g * PG + c.b * PB) * WHITE; }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}

// One phosphor cell: a capsule that is a lamp. q is the place in it (triads from its middle),
// v how hard the beam drives it. A cell driven harder is fatter and hotter in the middle; every
// cell throws a skirt of light into the black round it.
float cell(vec2 q, float v, float aa, out float skirt) {
  float e = sqrt(clamp(v, 0.0, 1.0));
  vec2 he = vec2(uFill.x / 6.0, uRow * uFill.y * 0.5) * mix(0.7, 1.06, e);
  float r = min(he.x, he.y);
  vec2 d = abs(q) - he + r;
  float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
  float cov = smoothstep(aa, -aa, sd);
  vec2 u = q / he;
  float core = mix(1.0, exp(-1.5 * dot(u, u)) * 1.75, uCore);
  skirt = exp(-max(sd, 0.0) / uSkirt.y);
  return cov * core;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 h, n, rd;
  float t = hit(ndc, h, n, rd);
  if (t <= 0.0) { o = pack(vec3(0.0)); return; }
  vec2 uv = vec2(h.x / uHalf.x * 0.5 + 0.5, 0.5 - h.y / uHalf.y * 0.5);
  // the face of the tube: a rectangle with round corners
  vec2 dq = abs(h.xy) - uHalf + uCorner;
  float sd = length(max(dq, 0.0)) + min(max(dq.x, dq.y), 0.0) - uCorner;
  float face = 1.0 - smoothstep(-uEdge, uEdge * 0.15, sd);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  float fw = max(length(dx), length(dy));        // picture units per screen pixel
  float lod = log2(max(fw * uSigRes.x, 1.0));
  vec2 cuv = clamp(uv, 0.002, 0.998);

  // ---- the beam: the two nearest scan lines, each a gaussian whose width grows with brightness
  float y = uv.y * uLines;
  float ly = fw * uLines;                         // lines per screen pixel
  float yi = floor(y - 0.5);
  vec3 lines = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float yc = yi + 0.5 + float(k);
    float d = y - yc;
    vec3 s = sig(vec2(cuv.x, clamp(yc / uLines, 0.002, 0.998)), lod);
    vec3 bw = mix(vec3(uBeam.x), vec3(uBeam.y), sqrt(clamp(s, 0.0, 1.0)));
    lines += s * exp(-0.5 * d * d / (bw * bw)) / (bw * 2.5066);
  }
  vec3 even = sig(cuv, lod);
  vec3 col = mix(even, lines, uScan * (1.0 - smoothstep(0.3, 0.75, ly)));

  // ---- phosphor
  vec3 em;
  if (uMono > 0.5) {
    vec3 soft = sig(cuv, lod + 3.5);
    float l = dot(col, vec3(0.3, 0.59, 0.11));
    float grainy = 1.0 + 0.22 * (h21(floor(uv * uSigRes * 1.7)) - 0.5) * (1.0 - smoothstep(0.2, 0.8, fw * uSigRes.x * 1.7));
    em = uPhos * l * grainy + vec3(0.55, 0.6, 0.5) * l * l * 0.5;
    em += uPhos * dot(soft, vec3(0.3, 0.59, 0.11)) * uHalo;
  } else {
    // From far away the tube is a picture with lines in it. From close by it is cells, and each
    // cell is lit as a whole by what the beam gives it: the picture is made of them.
    vec2 m = vec2(uv.x, uv.y * uHalf.y / uHalf.x) * uTriads;
    float mp = fw * uTriads;                       // triads per screen pixel
    float near = smoothstep(0.25, 0.12, mp * uRef); // 0 under 4 px to a triad, 1 over 8
    float lodc = max(log2(uSigRes.x / uTriads) - 0.4, 0.0);
    float aspect = uHalf.x / uHalf.y;
    float stripe = m.x * 3.0;
    float ci = floor(stripe);
    vec3 lit = vec3(0.0);
    vec3 sk = vec3(0.0);
    for (int j = -1; j <= 1; j++) {
      float cj = ci + float(j);
      float ch = mod(cj, 3.0);
      float tri = floor(cj / 3.0);
      float off = uMaskType == 1 ? 0.5 * mod(tri, 2.0) : 0.0;
      float yr = m.y / uRow + off;
      float r0 = floor(yr);
      float side = fract(yr) > 0.5 ? 1.0 : -1.0;
      vec3 sel = vec3(ch < 0.5 ? 1.0 : 0.0, abs(ch - 1.0) < 0.5 ? 1.0 : 0.0, ch > 1.5 ? 1.0 : 0.0);
      float cx = (cj + 0.5) / 3.0;
      for (int k = 0; k < 2; k++) {
        float r = r0 + (k == 0 ? 0.0 : side);
        vec2 q = vec2((stripe - cj - 0.5) / 3.0, (yr - r - 0.5) * uRow);
        if (uMaskType == 2) q.y = 0.0;
        // what the beam gives this cell: the picture at its middle, averaged over its size
        vec2 cc = vec2(cx / uTriads, (r + 0.5 - off) * uRow / uTriads * aspect);
        float own = dot(sig(clamp(uMaskType == 2 ? vec2(cc.x, uv.y) : cc, 0.002, 0.998), lodc), sel);
        if (uScanNear > 0.0) {
          // a coarse picture on a fine tube: each scan line is a band a cell or two high, dark between
          float bwn = mix(uBeam.x, uBeam.y, sqrt(clamp(own, 0.0, 1.0)));
          float d0 = y - yi - 0.5, d1 = d0 - 1.0;
          own *= mix(1.0, (exp(-0.5 * d0 * d0 / (bwn * bwn)) + exp(-0.5 * d1 * d1 / (bwn * bwn))) / (bwn * 2.5066), uScanNear);
        }
        float v = mix(dot(col, sel), own, near);
        float skirt;
        float c = cell(q, v, max(mp * 0.9, 0.01), skirt);
        if (j == 0 && k == 0) lit += sel * v * c;
        sk += sel * v * skirt;
      }
    }
    float avg = uFill.x * (uMaskType == 2 ? 1.0 : uFill.y) * mix(1.0, 0.86, uCore) / 3.0;
    // the crystals of the phosphor, seen only when one cell is tens of pixels wide
    float crystal = 1.0 + 0.2 * (h21(floor(m * vec2(39.0, 13.0))) - 0.5) * smoothstep(0.07, 0.025, mp);
    vec3 cells = (lit * crystal + sk * uSkirt.x) / avg;
    // when a triad is smaller than a pixel the eye, and the camera, see its average
    float away = smoothstep(0.1, 0.42, mp);
    cells = mix(cells, col * (1.0 + 0.45 * uSkirt.x / avg), away);
    vec3 e = mix(col, cells, uMask);
    vec3 soft = sig(cuv, lodc + 3.2);
    em = glow(e) + glow(soft) * uHalo;
  }
  // brightness falls off toward the corners of a tube
  vec2 cq = h.xy / uHalf;
  em *= 1.0 - uCornerDim * dot(cq * cq, cq * cq) * 0.5;
  // a camera does not see a whole field at once: a soft bar of extra light rolls down the picture,
  // and no two frames are quite as bright as each other
  float ph = fract(uv.y * 0.85 - uTime * 0.0131);
  float bar = smoothstep(0.0, 0.07, ph) * smoothstep(0.4, 0.07, ph);
  em *= 1.0 + uHum * (bar - 0.22);
  em *= 1.0 + 0.012 * sin(uTime * 2.7) + 0.014 * (h11(uTime * 0.731) - 0.5);
  if (uShutter > 0.0) {
    // a short exposure: the lines the beam has just written blaze, those above them are dying
    // away, and the rest of the picture is only its afterglow. The edge being written is sharp.
    float behind = fract(uShutterAt - uv.y);
    em *= mix(1.0, exp(-behind * uShutterFall) * 3.4 + 0.085, uShutter);
  }
  em *= uGain * face;

  // ---- the housing: a lip of plastic sloping from the glass up to the front of the set
  vec3 body = vec3(0.0);
  if (sd > -uEdge) {
    float out1 = max(sd, 0.0);
    vec2 gq = (dq.x > 0.0 && dq.y > 0.0) ? normalize(dq) : (dq.x > dq.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    vec2 g = gq * sign(h.xy);                      // away from the picture
    // the lip is lit by the part of the picture next to it, and a little by all of it
    vec3 L = (glow(sig(cuv, 6.0)) * 0.6 + glow(sig(vec2(0.5), 9.0)) * 0.4) * uGain * uSpill;
    vec3 roomc = vec3(0.7, 0.8, 1.0) * uRoom;
    float tb = out1 / max(uBevel, 0.0001);
    vec3 nl = normalize(vec3(-g * 0.8, 0.6));
    float glint = pow(max(dot(reflect(rd, nl), normalize(vec3(-g * 0.5, 0.86))), 0.0), 14.0);
    vec3 lip = L * (0.2 * (1.0 - 0.8 * tb) + 0.55 * glint * (1.0 - tb)) + roomc * 0.6;
    float grainp = 0.55 + 0.3 * vnoise(h.xy * 60.0) + 0.25 * vnoise(h.xy * 260.0);
    vec3 front = roomc * grainp * (0.8 + 0.3 * h.y) + L * 0.016 * exp(-max(out1 - uBevel, 0.0) * 2.2);
    // the rounded edge where the lip turns into the front catches a little of everything
    float rim = exp(-pow((out1 - uBevel) / 0.007, 2.0));
    front += (roomc * 4.0 + L * 0.06) * rim;
    body = mix(lip, front, smoothstep(0.82, 1.0, tb)) * (1.0 - face);
  }

  if (uSetOn > 0.5) {
    // ---- a real set: the photograph is the housing, the desk and the room, and the room in the
    // glass; the picture is added inside the glass, and its light on the walls of the recess
    vec3 hp = uCamPos + rd * (-uCamPos.z / rd.z);
    vec2 suv = uSetMap.xy + vec2(hp.x, -hp.y) * uSetMap.zw;
    vec3 photo = pow(textureLod(uSet, clamp(suv, 0.0, 1.0), 0.0).rgb, vec3(2.2)) * uSetGain;
    vec2 gq = abs(hp.xy) - uGlassHalf + uGlassCorner;
    float sdg = length(max(gq, 0.0)) + min(max(gq.x, gq.y), 0.0) - uGlassCorner;
    float glass = 1.0 - smoothstep(-0.008, 0.008, sdg);
    float outg = max(sdg, 0.0);
    vec3 L = (glow(sig(cuv, 6.0)) * 0.6 + glow(sig(vec2(0.5), 9.0)) * 0.4) * uGain * uSpill;
    float alb = dot(photo, vec3(0.3, 0.59, 0.11)) / max(uSetGain, 0.0001);
    vec3 lit = L * (1.0 - glass) * (alb * 16.0 * exp(-outg * 8.0) + 0.012 * exp(-outg * 1.4));
    o = pack(em * glass + photo * mix(1.0, uGlassTone, glass) + lit);
    return;
  }

  // ---- room light on the glass
  float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 5.0);
  vec3 rf = reflect(rd, n);
  // a window somewhere behind the camera, far out of focus: a soft patch, never an edge
  vec2 wq = (rf.xy - vec2(-0.15, 0.13)) / vec2(0.3, 0.2);
  float win = exp(-dot(wq, wq) * 1.2);
  float lamp = pow(max(dot(rf, normalize(vec3(0.5, 0.35, 0.8))), 0.0), 24.0);
  vec3 room = (vec3(0.75, 0.82, 1.0) * (win * 0.45 + 0.02) + vec3(1.0, 0.9, 0.75) * lamp * 0.5) * fres * uGlare;
  room *= 1.0 - smoothstep(0.0, 0.02, sd);

  o = pack(em + body + room);
}`;

// -------------------------------------------------------------------------------------- focus

export const focus = (hdr: boolean, taps: number) => `${HEAD}
${store(hdr)}
${HIT}
uniform sampler2D uT;
uniform vec2 uPx;
uniform float uFocus;     // depth that is sharp
uniform float uAperture;  // radius of the blur disc, px, where depth is twice or half the focus depth
uniform float uMaxCoc;
uniform float uDefocus;   // blur disc added everywhere, px: the lens racked off the glass
uniform float uSeed;
uniform float uMips;
uniform float uBokeh;     // 0..1 how much the disc of a point out of focus is a disc: bright rim, highlights kept
uniform float uFringe;    // 0..1 colour at the rim of that disc: green behind the plane of focus, magenta before it
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 h, n, rd;
  float t = hit(ndc, h, n, rd);
  float depth = t > 0.0 ? dot(h - uCamPos, uCamF) : uFocus;
  float coc = min(uAperture * abs(depth - uFocus) / max(min(depth, uFocus), 0.0001) + uDefocus, uMaxCoc);
  // Sharp pixels are read from level 0 by name. Left to the GPU, the level is worked out from
  // how the coordinate changes between neighbouring pixels, and where a sharp pixel sits next to
  // a blurred one (two arcs, either side of the plane of focus) that is undefined: on some GPUs
  // those pixels were read from a small blurred level and showed as two thin dashed curves.
  if (coc < 0.5) { o = pack(load(textureLod(uT, vUv, 0.0))); return; }
  float lod = uMips > 0.5 ? max(0.0, log2(coc * mix(0.26, 0.15, uBokeh))) : 0.0;
  float a0 = h21(gl_FragCoord.xy + uSeed) * 6.2831853;
  // A point out of focus is not a soft spot but a disc: even across, a little brighter at its rim,
  // and at the rim the colours part, because a lens does not bring them all to one distance.
  // A bright point keeps its light instead of sinking into its neighbours.
  vec3 rimTint = depth > uFocus ? vec3(0.8, 1.14, 0.84) : vec3(1.14, 0.8, 1.1);
  float soft = smoothstep(0.5, 3.0, coc);
  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  for (int i = 0; i < ${taps}; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / ${taps}.0);
    float a = a0 + fi * 2.39996323;
    vec3 c = load(textureLod(uT, vUv + vec2(cos(a), sin(a)) * r * coc * uPx, lod));
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    float w = (1.0 + uBokeh * 0.8 * smoothstep(0.6, 1.0, r)) * (1.0 + uBokeh * 0.45 * min(l, 3.0));
    vec3 w3 = w * mix(vec3(1.0), rimTint, smoothstep(0.55, 1.0, r) * uFringe * soft);
    acc += c * w3;
    wsum += w3;
  }
  o = pack(acc / wsum);
}`;

// -------------------------------------------------------------------------------------- bloom

export const down = (hdr: boolean) => `${HEAD}
${store(hdr)}
uniform sampler2D uTex;
uniform vec2 uPx;   // one texel of the source
void main() {
  // 13 taps: wide enough that a single hot cell does not flicker as it moves
  vec3 a = load(texture(uTex, vUv + uPx * vec2(-2.0, -2.0)));
  vec3 b = load(texture(uTex, vUv + uPx * vec2(0.0, -2.0)));
  vec3 c = load(texture(uTex, vUv + uPx * vec2(2.0, -2.0)));
  vec3 d = load(texture(uTex, vUv + uPx * vec2(-2.0, 0.0)));
  vec3 e = load(texture(uTex, vUv));
  vec3 f = load(texture(uTex, vUv + uPx * vec2(2.0, 0.0)));
  vec3 g = load(texture(uTex, vUv + uPx * vec2(-2.0, 2.0)));
  vec3 h = load(texture(uTex, vUv + uPx * vec2(0.0, 2.0)));
  vec3 i = load(texture(uTex, vUv + uPx * vec2(2.0, 2.0)));
  vec3 j = load(texture(uTex, vUv + uPx * vec2(-1.0, -1.0)));
  vec3 k = load(texture(uTex, vUv + uPx * vec2(1.0, -1.0)));
  vec3 l = load(texture(uTex, vUv + uPx * vec2(-1.0, 1.0)));
  vec3 m = load(texture(uTex, vUv + uPx * vec2(1.0, 1.0)));
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  o = pack(s);
}`;

export const up = (hdr: boolean) => `${HEAD}
${store(hdr)}
uniform sampler2D uTex;   // the coarser level, already summed
uniform sampler2D uBase;  // this level
uniform vec2 uPx;         // one texel of the coarser level
uniform float uW;         // weight of this level
uniform float uC;         // weight of the coarser level (1 once it is a sum)
void main() {
  vec3 s = load(texture(uTex, vUv)) * 4.0;
  s += (load(texture(uTex, vUv + uPx * vec2(1.0, 0.0))) + load(texture(uTex, vUv + uPx * vec2(-1.0, 0.0))) + load(texture(uTex, vUv + uPx * vec2(0.0, 1.0))) + load(texture(uTex, vUv + uPx * vec2(0.0, -1.0)))) * 2.0;
  s += load(texture(uTex, vUv + uPx * vec2(1.0, 1.0))) + load(texture(uTex, vUv + uPx * vec2(-1.0, 1.0))) + load(texture(uTex, vUv + uPx * vec2(1.0, -1.0))) + load(texture(uTex, vUv + uPx * vec2(-1.0, -1.0)));
  o = pack(s / 16.0 * uC + load(texture(uBase, vUv)) * uW);
}`;

// -------------------------------------------------------------------------------------- final

export const final = (hdr: boolean) => `${HEAD}
${store(hdr)}
uniform sampler2D uD;
uniform sampler2D uBloom;
uniform vec2 uPx;
uniform float uAspect;
uniform float uK;          // barrel distortion of the lens
uniform float uCA;         // colour fringes toward the corners
uniform float uVig;
uniform float uExposure;
uniform float uBloomGain;
uniform float uGrain;
uniform vec3 uLift;        // the black of the camera
uniform vec3 uTint;
uniform float uTime;
uniform float uFade;

vec2 bend(vec2 uv, float k) {
  vec2 c = uv - 0.5;
  vec2 a = c * vec2(1.0, uAspect);
  return 0.5 + c * (1.0 + k * dot(a, a)) / (1.0 + k * 0.25);
}

void main() {
  vec2 uv = bend(vUv, uK);
  vec2 c = uv - 0.5;
  vec2 ca = c * vec2(1.0, uAspect);
  float r2 = dot(ca, ca);
  // a lens focuses each colour at a slightly different size: seven steps along the spectrum
  vec3 col = vec3(0.0);
  vec3 wsum = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    float tt = float(i) / 6.0;
    float sc = 1.0 + uCA * (tt - 0.5) * (0.25 + 3.0 * r2);
    vec3 w = max(vec3(1.0 - abs(tt - 0.0) * 2.2, 1.0 - abs(tt - 0.5) * 2.6, 1.0 - abs(tt - 1.0) * 2.2), 0.0);
    col += load(textureLod(uD, 0.5 + c * sc, 0.0)) * w;
    wsum += w;
  }
  col /= wsum;
  col += load(texture(uBloom, uv)) * uBloomGain;
  col *= uTint;
  col *= mix(1.0, pow(max(1.0 - r2 * 1.25, 0.0), 2.2), uVig);
  col *= uExposure * uFade;
  // shoulder: the brightest channel sets the curve, so a bright cell keeps its colour; a part of
  // each channel rolls off on its own, which is what bleaches the very brightest toward white
  float peak = max(col.r, max(col.g, col.b));
  col = mix(col * ((1.0 - exp(-peak)) / max(peak, 0.0001)), 1.0 - exp(-col), 0.3);
  float top = max(col.r, max(col.g, col.b));
  col = mix(col, vec3(top), smoothstep(0.9, 1.0, top) * 0.22);
  col = pow(col, vec3(1.0 / 2.2));
  // the camera: a black that is not quite black, and the noise of its sensor
  col = col + uLift * (1.0 - col);
  float g1 = h21(gl_FragCoord.xy + uTime * 61.7) - 0.5;
  float g2 = h21(floor(gl_FragCoord.xy * 0.5) + uTime * 17.3) - 0.5;
  vec3 gc = vec3(h21(gl_FragCoord.xy * 1.3 + uTime * 7.1), h21(gl_FragCoord.xy * 1.7 + uTime * 3.3), h21(gl_FragCoord.xy * 0.9 + uTime * 9.9)) - 0.5;
  float lumc = dot(col, vec3(0.3, 0.59, 0.11));
  col += (g1 * 0.7 + g2 * 0.5 + gc * 0.35) * uGrain * (0.55 + 0.45 * (1.0 - lumc));
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

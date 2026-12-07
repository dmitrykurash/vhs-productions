/**
 * What this film adds to the tube of the CRT film (engine/crt/gl/shaders.ts, used here as it is):
 *
 *   foil    the foil of the artwork as a liquid, drawn into a buffer and fed to the tube as footage is
 *   signal  the CRT film's signal, with the picture repeated into a wall of itself when asked
 *   room    a photograph of a place with screens in it, and the tube shown in every screen
 *   warp    what the lens does between two shots: the picture is pulled through itself and the
 *           next one opens out of its middle, or one is whipped off by the next, or the next is
 *           dragged across it like wet paint; or, with the camera left where it is, the frame
 *           comes apart into blocks, the vertical hold lets go, the next picture is written over
 *           the last line by line, or one is switched off and the next switched on; and a ring of
 *           bent light that can run out from a point of a single shot
 *   final   the CRT film's last pass, with a camera's sensor that can be told to saturate each of
 *           its channels on its own, behind a matrix of how it sees the tube's light
 *   focus   the CRT film's focus pass, with what a sensor does not resolve and what a lens wide open
 *           never quite brings to a point
 *
 * The instrument `pickup` has passes of its own, in ./pickup.ts.
 */
import { SIGNAL as CRT_SIGNAL, final as crtFinal, focus as crtFocus } from "../../crt/gl/shaders";

export { VERT, tube, down, up } from "../../crt/gl/shaders";

const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 o;
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
`;

/** The same packing the tube's passes use between them. */
const store = (hdr: boolean) =>
  hdr
    ? `vec3 load(vec4 t) { return t.rgb; }
vec4 pack(vec3 c) { return vec4(max(c, 0.0), 1.0); }
`
    : `vec3 load(vec4 t) { return t.rgb * t.rgb * 24.0; }
vec4 pack(vec3 c) { return vec4(sqrt(clamp(c / 24.0, 0.0, 1.0)), 1.0); }
`;

// -------------------------------------------------------------------------------------- foil

/**
 * Foil as a liquid, as a picture for the tube. The photograph of the artwork's foil is not moved:
 * the place it is read at is carried along by two slow currents, one folded into the other, so
 * its colours run into each other the way oil does on water; the bands of an oil film ride the
 * same currents. It is drawn into a small buffer and given to the signal as footage is, so every
 * treatment of the line (dots, tiles, a tape, a fault) works on it too.
 */
export const FOIL = `${HEAD}
uniform sampler2D uHolo;   // the foil photograph of the artwork
uniform vec4 uFlow;        // size of its currents, how far they carry the colours, oil-film bands 0..1, saturation
uniform float uFlowT;      // how long it has been flowing

vec3 lin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
  return s / 0.9375;
}

void main() {
  vec2 uv = vUv;
  vec2 q = (uv - 0.5) * vec2(1.0, 0.75) * uFlow.x;
  float t = uFlowT;
  vec2 w1 = vec2(fbm(q + vec2(0.0, t)), fbm(q + vec2(5.2, 1.3 - t * 0.7)));
  vec2 w2 = vec2(fbm(q * 1.6 + 3.0 * w1 + vec2(1.7, 9.2) + t * 0.5), fbm(q * 1.6 + 3.0 * w1 + vec2(8.3, 2.8) - t * 0.4));
  vec2 huv = uv * 0.5 + 0.25 + uFlow.y * (w2 - 0.5) + 0.3 * uFlow.y * (w1 - 0.5);
  vec3 c = lin(textureLod(uHolo, huv, 0.0).rgb);
  float ph = w2.x * 2.4 + w1.y * 1.4 + t * 0.15;
  vec3 rain = 0.5 + 0.5 * cos(6.2832 * (ph + vec3(0.0, 0.33, 0.67)));
  c = mix(c, c * (0.35 + 1.5 * rain), uFlow.z);
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = max(mix(vec3(l), c, uFlow.w), 0.0);
  // the signal takes a picture as a camera would hand it over
  o = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

// ------------------------------------------------------------------------------------- video
/**
 * Footage, played through an instrument (see ../video/treat.ts for what each is and what its
 * numbers mean). A frame of film goes in; what comes out is a picture for the tube, drawn into a
 * buffer the size of the signal and given to the signal as footage is, in its own colours.
 * Down the picture is up the numbers here, as in the signal: (0,0) is the top left corner.
 * One instrument is not here: `pickup` (3) is a chain of passes of its own (./pickup.ts).
 */
export const VIDEO = `${HEAD}
uniform sampler2D uSrc;   // the frame of footage, with its smaller copies
uniform int uMode;        // 0 plain, 2 synth, 4 stipple (1, the scan processor, is drawn by scan.ts; 3, pickup, by pickup.ts)
uniform vec4 uFit;        // the footage frame in the picture: its width and height in picture units, its middle
uniform float uFlip;
uniform vec4 uCurve;      // black, white, gamma, invert
uniform vec4 uVA;
uniform vec4 uVB;
uniform vec4 uVC;
uniform vec4 uVD;         // the wheel of colours: which, how many turns, how far turned, parts
uniform vec3 uTint;
uniform vec3 uTint2;
uniform float uBands;
uniform vec2 uBand;
uniform float uVT;

const float SOFT = 1.5;   // which smaller copy of the frame is read for a soft brightness, and for a very soft one
const float WIDE = 4.5;

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}

// the wheels of the colourizer: seven stops each. The first goes round; the others go up and come down again
const vec3 WHEELS[28] = vec3[28](
  vec3(0.05, 0.2, 1.0), vec3(0.0, 0.85, 1.0), vec3(0.1, 1.0, 0.25), vec3(1.0, 0.95, 0.1), vec3(1.0, 0.45, 0.05), vec3(1.0, 0.1, 0.75), vec3(0.45, 0.1, 1.0),
  vec3(0.01, 0.0, 0.04), vec3(0.06, 0.02, 0.4), vec3(0.2, 0.15, 1.0), vec3(0.7, 0.2, 0.95), vec3(1.0, 0.45, 0.75), vec3(0.5, 0.95, 1.0), vec3(0.95, 1.0, 1.0),
  vec3(0.0, 0.0, 0.0), vec3(0.2, 0.01, 0.02), vec3(0.6, 0.1, 0.04), vec3(0.98, 0.41, 0.16), vec3(1.0, 0.7, 0.25), vec3(1.0, 0.9, 0.55), vec3(1.0, 1.0, 0.92),
  vec3(0.02, 0.0, 0.05), vec3(0.3, 0.0, 0.5), vec3(0.75, 0.05, 0.85), vec3(1.0, 0.25, 0.9), vec3(0.45, 0.35, 1.0), vec3(0.2, 0.7, 1.0), vec3(0.5, 1.0, 1.0)
);
vec3 wheel(float ph, float id) {
  int w = int(clamp(floor(id + 0.5), 0.0, 3.0));
  float x = id < 0.5 ? fract(ph) * 7.0 : (1.0 - abs(fract(ph * 0.5) * 2.0 - 1.0)) * 6.0;
  int i = int(floor(x));
  return mix(WHEELS[w * 7 + (i % 7)], WHEELS[w * 7 + ((i + 1) % 7)], x - float(i));
}

// where a point of the picture is in the footage frame, and whether it is in it at all
vec3 fitAt(vec2 p) {
  float fu = (p.x - uFit.z) / uFit.x + 0.5;
  // split: the picture stands in vertical parts, and each part shows the footage from a little to one side, for six frames at a time
  if (uVD.w > 0.0) fu += (h11(floor(p.x * uVD.w) * 7.1 + floor(uVT / 6.0) * 3.7) - 0.5) * 0.3;
  float fv = (p.y - uFit.w) / uFit.y + 0.5;
  float inside = step(0.0, fu) * step(fu, 1.0) * step(0.0, fv) * step(fv, 1.0);
  if (uFlip > 0.5) fu = 1.0 - fu;
  return vec3(fu, fv, inside);
}
float lumAt(vec2 p, float lod) {
  vec3 q = fitAt(p);
  if (q.z < 0.5) return 0.0;
  float l = dot(textureLod(uSrc, q.xy, lod).rgb, vec3(0.299, 0.587, 0.114));
  l = clamp((l - uCurve.x) / max(uCurve.y - uCurve.x, 0.0001), 0.0, 1.0);
  if (uCurve.w > 0.5) l = 1.0 - l;
  return pow(l, uCurve.z);
}
float lumOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

// ---- synth: a colourizer. Brightness is looked up in a wheel of colours; edges are raised. As
// such a machine is built (uVB): it has a row of comparators, so the wheel is gone round in steps,
// and their thresholds chatter with the noise; and colour is carried at a fraction of the
// bandwidth brightness is, so it is smeared along the line and lands late, while the detail of the
// picture stays as fine as it was.
vec3 synth(vec2 p) {
  float l = lumAt(p, SOFT);
  vec2 dd = vec2(3.0 / 1600.0, 3.0 / 1200.0);
  float e = lumAt(p + dd, SOFT) - lumAt(p - dd, SOFT);
  float levels = uVB.x, chatter = uVB.y, smear = uVB.z / 1600.0;
  float lc = l;
  if (smear > 0.0) lc = (lumAt(p - vec2(smear * 1.6, 0.0), 2.6) + lumAt(p - vec2(smear * 0.8, 0.0), 2.6) + lumAt(p, 2.6)) / 3.0;
  float val = clamp(lc + e * uVA.x, 0.0, 1.0);
  if (chatter > 0.0) val += chatter * (h21(vec2(floor(p.x * 400.0), floor(p.y * 300.0) + uVT * 7.3)) - 0.5);
  if (levels > 0.5) val = (floor(clamp(val, 0.0, 0.999) * levels) + 0.5) / levels;
  float ph = val * uVD.y + uVD.z;
  if (uVA.z > 0.0) ph += uVA.z * 0.5 * sin(length(vec2(p.x - 0.5, (p.y - 0.5) * 0.75)) * 60.0 - uVT * 0.35) * (0.3 + 0.7 * l);
  if (uVD.w > 0.0) ph += floor(p.x * uVD.w) * 0.37;
  vec3 c = wheel(ph, uVD.x) * mix(1.0, 0.18 + pow(l, 0.7), uVA.y) + max(e, 0.0) * uVA.x * 0.5 - max(-e, 0.0) * uVA.x * 0.3;
  // below this brightness the colourizer is keyed off: black stays black
  if (uVB.w > 0.0) c *= smoothstep(0.0, uVB.w, l);
  return c * fitAt(p).z;
}

// ---- stipple: a grain where a throw of dice falls under the brightness
vec3 stipple(vec2 p) {
  float cell = uVA.x;
  vec2 px = p * vec2(1600.0, 1200.0) / cell;
  vec2 g = floor(px), f = fract(px) - 0.5;
  float ts = floor(uVT / max(1.0, uVA.z));
  float n = h21(vec2(g.x + ts * 17.3, g.y - ts * 9.1));
  float lc = lumAt((g + 0.5) * cell / vec2(1600.0, 1200.0), SOFT);
  float k = step(n, lc * uVA.y) * step(0.0001, lc) * smoothstep(0.5, 0.2, length(f)) * (0.55 + 0.45 * h21(g + vec2(5.5, 1.5)));
  float haze = pow(lumAt(p, WIDE), 1.3) * 0.22;
  return uTint * (k + haze) + uTint2 * haze;
}

void main() {
  vec2 p = vUv;
  vec3 col;
  if (uMode == 2) col = synth(p);
  else if (uMode == 4) col = stipple(p);
  else {
    float l = lumAt(p, 0.0);
    col = mix(uTint2, uTint, l) * l;
  }
  // ---- a tape that has lost its colour lock: bands of the picture in one colour only
  if (uBands > 0.0) {
    float ts = floor(uVT / 2.0);
    float bn = 5.0 + floor(h11(ts * 1.3) * 6.0);
    float bi = floor(p.y * bn + h11(ts * 2.1) * 2.0);
    float lum = lumOf(col);
    if (h21(vec2(bi, ts)) < uBands * 0.6) {
      float ch = floor(h21(vec2(bi + 9.0, ts)) * 4.0);
      vec3 k = ch < 0.5 ? vec3(1.0, 0.06, 0.12) : ch < 1.5 ? vec3(0.1, 1.0, 0.25) : ch < 2.5 ? vec3(0.12, 0.2, 1.0) : vec3(1.0, 0.1, 0.85);
      col = k * (0.2 + 1.5 * lum);
    }
    float ln = floor(p.y * 300.0);
    if (h21(vec2(ln, ts * 3.3)) < uBands * 0.08 && h21(vec2(floor(p.x * 60.0), ln + ts)) < 0.7) {
      float ch = floor(h21(vec2(ln + 4.0, ts)) * 3.0);
      col += vec3(ch < 0.5 ? 0.7 : 0.1, ch > 0.5 && ch < 1.5 ? 0.7 : 0.1, ch > 1.5 ? 0.7 : 0.1);
    }
  }
  if (p.y < uBand.x || p.y > uBand.y) col = vec3(0.0);
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// -------------------------------------------------------------------------------------- final

const SHOULDER = `  float peak = max(col.r, max(col.g, col.b));
  col = mix(col * ((1.0 - exp(-peak)) / max(peak, 0.0001)), 1.0 - exp(-col), 0.3);
`;
const FADE = "uniform float uFade;\n";
if (!crtFinal(true).includes(SHOULDER) || !crtFinal(true).includes(FADE)) throw new Error("The last pass of the CRT film has changed: the camera's sensor of the vector film no longer fits it.");
/**
 * The last pass of the CRT film with the camera's sensor added. Where `uSensor` is 0 it runs the
 * CRT film's own instructions, untouched, so every shot that does not ask for a sensor is what it
 * was. Above 0 the light is first seen through the camera's matrix (each of its channels sees a
 * mix of the tube's light; a channel cannot see less than none), and then the shoulder is the
 * CRT film's with the share of each channel that rolls off on its own set by `uKnee`: at 1 every
 * channel saturates by itself, so a red that is fifty times too bright is red with its green and
 * blue lifted, and never white.
 */
export const final = (hdr: boolean) =>
  crtFinal(hdr)
    .replace(
      FADE,
      `${FADE}uniform float uSensor;     // 0: the camera of the CRT film; above 0: the matrix and the knee below
uniform vec3 uSeeR;        // the camera's matrix, a row a channel: what each of its channels sees of the light
uniform vec3 uSeeG;
uniform vec3 uSeeB;
uniform float uKnee;       // the share of each channel that saturates on its own (the CRT film's camera: 0.3)
`,
    )
    .replace(
      SHOULDER,
      `  if (uSensor > 0.0) {
    col = max(vec3(dot(uSeeR, col), dot(uSeeG, col), dot(uSeeB, col)), 0.0);
    float peak = max(col.r, max(col.g, col.b));
    col = mix(col * ((1.0 - exp(-peak)) / max(peak, 0.0001)), 1.0 - exp(-col), uKnee);
  } else {
  ${SHOULDER.split("\n").join("\n  ").trimEnd()}
  }
`,
    );

// -------------------------------------------------------------------------------------- focus

const COC = "  float coc = min(uAperture * abs(depth - uFocus) / max(min(depth, uFocus), 0.0001) + uDefocus, uMaxCoc);\n";
const FRINGE = "uniform float uFringe;";
if (!crtFocus(true, 64).includes(COC) || !crtFocus(true, 64).includes(FRINGE)) throw new Error("The focus pass of the CRT film has changed: the camera of the vector film no longer fits it.");
/**
 * The focus pass of the CRT film, with two numbers of the camera that films the tube. A sensor
 * does not resolve a disc smaller than its own pixels: `uResolve` px are taken off every disc, so
 * a band either side of the plane of focus is sharp, not a line. And a lens wide open never quite
 * brings a point to a point: no disc is smaller than `uResidue` px. Where both are 0 the pass runs
 * the CRT film's own instructions, untouched.
 */
export const focus = (hdr: boolean, taps: number) =>
  crtFocus(hdr, taps)
    .replace(
      FRINGE,
      `${FRINGE}
uniform float uResolve;   // the disc the camera's sensor does not resolve, px: taken off every disc
uniform float uResidue;   // the least disc of the lens, px`,
    )
    .replace(COC, `${COC}  if (uResolve > 0.0 || uResidue > 0.0) coc = max(coc - uResolve, uResidue);\n`);

// ------------------------------------------------------------------------------------- signal

const SRC_HEAD = "vec3 srcRaw(vec2 p) {\n  float blank = 1.0;";
if (!CRT_SIGNAL.includes(SRC_HEAD)) throw new Error("The signal shader of the CRT film has changed: the picture wall of the vector film no longer fits it.");
/**
 * The signal of the CRT film with one thing added: the picture can be repeated across the tube,
 * so many times across and down, as a video mixer of the time multiplies a picture into a wall
 * of itself. Everything else the line does (tape, faults, dither) happens to the wall as a whole.
 */
export const SIGNAL = CRT_SIGNAL.replace(SRC_HEAD, `uniform vec2 uTile;    // the picture repeated this many times across and down\nvec3 srcRaw(vec2 p) {\n  if (uTile.x > 1.5 || uTile.y > 1.5) p = fract(p * uTile);\n  float blank = 1.0;`);

// --------------------------------------------------------------------------------------- room

/** How many screens a place can have. */
export const SCREENS = 16;
/**
 * The buffer the tube is drawn into for the screens of a place has this many pixels to a unit of
 * the picture: enough that a screen filling most of the frame is still made of scan lines, each
 * several pixels high.
 */
export const PIC = 1.5;

/**
 * A place: a photograph of something with picture tubes in it, and the film's own tube shown in
 * every one of its screens. The tube is drawn first, square on, into a buffer of its own (by the
 * CRT film's tube shader, cells, lines and all); here it is laid into each screen, which can show
 * the whole picture or a part of it, so that sixteen monitors can show one eye each or one eye
 * between them. A screen that is off is the photograph. One that is on keeps a little of the look
 * its glass has in the photograph, swells toward its middle as glass does, dims toward its rim,
 * and throws its light on what is round it. The camera moves over the photograph: it looks at a
 * point of it and takes in so much of its width.
 */
export const room = (hdr: boolean) => `${HEAD}
${store(hdr)}
uniform sampler2D uPhoto;     // the place
uniform sampler2D uPic;       // the tube, square on: what the screens show
uniform vec2 uAt;             // the point of the photograph the camera looks at (0..1 across, 0..1 down)
uniform float uSpan;          // how much of the photograph's width fits across the frame
uniform float uTurn;          // the camera rolled, radians
uniform float uFrameAspect;   // height of the frame over its width
uniform float uPhotoAspect;   // height of the photograph over its width
uniform float uFrameW;        // width of the frame, px
uniform float uPhotoW;        // width of the photograph, px
uniform float uPicW;          // width of the tube's buffer, px
uniform int uCount;
uniform vec4 uScreen[${16}];  // each screen: its middle (xy) and half its size (zw) in the photograph
uniform vec4 uCrop[${16}];    // the part of the picture it shows: corner (xy) and size (zw), 0..1 across and down
uniform vec4 uLit[${16}];     // x: how brightly it is lit
uniform float uRound;         // roundness of a screen's corners, as a share of half its height
uniform float uPhotoGain;
uniform float uGlass;         // how much of the glass in the photograph stays under a lit picture
uniform float uThrow;         // the screens' light on what is round them
uniform float uSwell;         // how much the glass swells toward its middle
uniform float uRim;           // how far in from its rim a picture dims, as a share of half its height

void main() {
  vec2 n = vUv * 2.0 - 1.0;
  vec2 d = vec2(n.x, -n.y * uFrameAspect);
  float cs = cos(uTurn), sn = sin(uTurn);
  d = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
  vec2 uv = uAt + d * 0.5 * uSpan * vec2(1.0, 1.0 / uPhotoAspect);
  float there = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec3 photo = pow(textureLod(uPhoto, clamp(uv, 0.0, 1.0), max(0.0, log2(uSpan * uPhotoW / uFrameW))).rgb, vec3(2.2)) * uPhotoGain * there;
  float albedo = dot(photo, vec3(0.3, 0.59, 0.11)) / max(uPhotoGain, 0.0001);
  vec3 col = photo;
  // one pixel of the frame, in widths of the photograph
  float px = uSpan / uFrameW;
  for (int i = 0; i < ${16}; i++) {
    if (i >= uCount) break;
    vec4 sc = uScreen[i];
    float lit = uLit[i].x;
    if (lit <= 0.0005) continue;
    vec2 half2 = sc.zw * vec2(1.0, uPhotoAspect);
    vec2 pp = (uv - sc.xy) * vec2(1.0, uPhotoAspect);
    float rad = uRound * half2.y;
    vec2 dq = abs(pp) - half2 + rad;
    float sd = length(max(dq, 0.0)) + min(max(dq.x, dq.y), 0.0) - rad;
    // too far from this screen for any of its light to arrive
    if (sd > half2.y * 6.0) continue;
    float inside = 1.0 - smoothstep(-px * 1.5, px * 1.5, sd);
    vec4 cr = uCrop[i];
    // the picture on glass that swells toward its middle: its corners stay where they are
    vec2 q = (uv - sc.xy) / sc.zw;
    q *= 1.0 - uSwell + uSwell * 0.5 * dot(q, q);
    vec2 puv = cr.xy + clamp(q * 0.5 + 0.5, 0.0, 1.0) * cr.zw;
    // read as small as it is shown
    float lod = max(0.0, log2(cr.z * uPicW * uSpan / max(2.0 * sc.z * uFrameW, 1.0)));
    vec3 pic = load(textureLod(uPic, vec2(puv.x, 1.0 - puv.y), lod)) * lit;
    pic *= smoothstep(0.0, 1.0, -sd / max(half2.y * uRim, 0.00001)) * 0.75 + 0.25;
    col = mix(col, photo * mix(1.0, uGlass, min(lit, 1.0)) + pic, inside);
    // what the screen as a whole gives off falls on what is round it: most just beside it, and more on a pale thing than on a dark one
    vec3 avg = load(textureLod(uPic, vec2(cr.x + cr.z * 0.5, 1.0 - (cr.y + cr.w * 0.5)), max(0.0, log2(cr.z * uPicW / 1.5)))) * lit;
    float fall = exp(-max(sd, 0.0) / (half2.y * 1.2)) * (1.0 - inside);
    col += avg * uThrow * fall * (albedo * 6.0 + 0.01) * there;
  }
  o = pack(col);
}`;

// --------------------------------------------------------------------------------------- warp

export const warp = (hdr: boolean, taps: number) => `${HEAD}
${store(hdr)}
uniform sampler2D uA;     // the shot that is leaving (or the only one)
uniform sampler2D uB;     // the shot that is arriving
uniform vec2 uPx;         // one pixel of the frame
uniform float uAspect;    // height of the frame over its width
uniform float uMips;
uniform float uSeed;
uniform int uKind;        // 0 none, 1 through, 2 whip, 3 drag, 4 glitch, 5 roll, 6 scan, 7 power, 8 static, 9 tape
uniform float uP;         // 0..1 through the transition
uniform float uCut;       // the part of it that lies before the cut
uniform vec2 uC;          // through: the point everything is pulled through
uniform vec2 uDir;        // whip, drag: which way it travels: (1,0), (-1,0), (0,1) or (0,-1)
uniform float uAmt;       // how hard
uniform float uShutter;   // how much of the transition one exposure covers: what moves is smeared over this
uniform float uFlip;      // glitch, static, tape: where the frame stands between the two shots (0 the old, 1 the new)
uniform vec2 uRingAt;     // a ring of bent light running out from a point of the frame
uniform vec3 uRing;       // its radius and width in frame widths, and its strength (0 = none)

const int N = ${taps};
const float PI = 3.14159265;

// the spectrum in three channels: red at 0, green in the middle, blue at 1
vec3 spec(float t) { return max(vec3(1.0 - abs(t) * 2.2, 1.0 - abs(t - 0.5) * 2.6, 1.0 - abs(t - 1.0) * 2.2), 0.0); }
vec3 A(vec2 uv, float lod) { return load(textureLod(uA, uv, uMips > 0.5 ? lod : 0.0)); }
vec3 B(vec2 uv, float lod) { return load(textureLod(uB, uv, uMips > 0.5 ? lod : 0.0)); }

// A ring of glass travelling outward: what lies under it is pushed toward the centre, each
// colour by a little more than the last.
vec2 ring(vec2 uv, float k) {
  if (uRing.z <= 0.0) return uv;
  vec2 d = (uv - uRingAt) * vec2(1.0, uAspect);
  float r = length(d);
  float g = (r - uRing.x) / max(uRing.y, 0.0001);
  return uv - d / max(r, 0.0001) * exp(-g * g) * uRing.z * k * vec2(1.0, 1.0 / uAspect);
}

// ---- through: the camera is pulled through the picture. The shot that is leaving rushes at the
// lens, faster and faster, smeared along its way out and coming apart into its colours; on the
// cut the next shot opens in the middle of it, small and far, and comes up to the lens, slowing.
// Where the two meet there is a rim of glass that bends both.
float zoomA(float p) { return exp(2.7 * uAmt * pow(max(p, 0.0), 2.2)); }
float zoomB(float p) {
  float q = clamp((p - uCut) / max(1.0 - uCut, 0.0001), 0.0, 1.0);
  return mix(0.22, 1.0, 1.0 - pow(1.0 - q, 3.4));
}
float rimR(float p) {
  float q = clamp((p - uCut) / max(1.0 - uCut, 0.0001), 0.0, 1.0);
  return 0.78 * (1.0 - pow(1.0 - q, 2.2));
}
vec3 through(vec2 uv, float jit) {
  vec2 d0 = uv - uC;
  // how long the smear is on this pixel, to choose how soft each sample is read
  float za0 = zoomA(uP), za1 = zoomA(uP - uShutter);
  float zb0 = zoomB(uP), zb1 = zoomB(uP - uShutter);
  float lodA = max(0.0, log2(length(d0 / za0 - d0 / za1) / uPx.x / float(N) + 0.0001));
  float lodB = max(0.0, log2(length(d0 / zb0 - d0 / zb1) / uPx.x / float(N) + 0.0001)) + max(0.0, log2(1.0 / zb0));
  vec3 acc = vec3(0.0), wsum = vec3(0.0);
  float post = clamp((uP - uCut) / max(1.0 - uCut, 0.0001), 0.0, 1.0);
  for (int i = 0; i < N; i++) {
    float fi = (float(i) + jit) / float(N);
    float p = uP - uShutter * fi;
    vec3 w = spec(fi) + 0.08;
    // the rim: a band of glass that pushes what it lies on outward, colours apart
    vec2 dd = d0 * vec2(1.0, uAspect);
    float r = length(dd);
    float R = rimR(p);
    float g = (r - R) / 0.07;
    float bump = exp(-g * g) * step(uCut, p);
    vec2 push = d0 * (1.0 - 0.34 * uAmt * bump * (0.7 + 0.6 * fi) * (1.0 - post));
    // the lens itself bulges as the cut comes and lets go after it
    float bell = p < uCut ? pow(clamp(p / max(uCut, 0.0001), 0.0, 1.0), 2.0) : pow(1.0 - post, 2.0);
    push *= 1.0 - 0.22 * uAmt * bell * r * r * 3.0;
    vec3 ca = A(uC + push / zoomA(p), lodA);
    vec3 c = ca;
    if (p >= uCut) {
      vec3 cb = B(uC + push / zoomB(p), lodB);
      c = mix(cb, ca, smoothstep(R - 0.035, R + 0.035, r));
      c *= 1.0 + 1.4 * bump * (1.0 - post);
    }
    acc += c * w;
    wsum += w;
  }
  return acc / wsum;
}

// ---- whip: the two pictures are one strip that is pulled through the frame, slowly, then very
// fast across the cut, then slowly; while it moves its middle runs ahead of its edges, and it
// is smeared along its way with its colours trailing one behind the other.
float whipE(float p) {
  p = clamp(p, 0.0, 1.0);
  return p < uCut ? 0.5 * pow(p / max(uCut, 0.0001), 3.0) : 1.0 - 0.5 * pow((1.0 - p) / max(1.0 - uCut, 0.0001), 3.0);
}
vec3 whip(vec2 uv, float jit) {
  vec2 ax = abs(uDir);
  float sgn = uDir.x + uDir.y;
  float s = dot(uv, ax), tr = dot(uv, ax.yx);
  float span = abs(whipE(uP) - whipE(uP - uShutter));
  float lod = max(0.0, log2(span / (ax.x > 0.5 ? uPx.x : uPx.y) / float(N) + 0.0001));
  vec3 acc = vec3(0.0), wsum = vec3(0.0);
  for (int i = 0; i < N; i++) {
    float fi = (float(i) + jit) / float(N);
    float p = uP - uShutter * fi;
    float bow = 0.16 * uAmt * sin(PI * clamp(p, 0.0, 1.0)) * (sin(PI * tr) - 0.64);
    float x = s + sgn * (whipE(p) + bow);
    bool first = sgn > 0.0 ? x < 1.0 : x >= 0.0;
    float xl = first ? x : x - sgn;
    vec2 at = ax * clamp(xl, 0.0, 1.0) + ax.yx * tr;
    vec3 c = first ? A(at, lod) : B(at, lod);
    vec3 w = spec(fi) + 0.08;
    acc += c * w;
    wsum += w;
  }
  return acc / wsum;
}

// ---- drag: a line crosses the frame. Behind it is the next shot; its last column is dragged
// out ahead of the line like wet paint under a blade, ragged at its end, each colour pulled a
// different length, until it gives out over the shot that is leaving.
float dragNoise(float v) {
  float i = floor(v), f = fract(v);
  f = f * f * (3.0 - 2.0 * f);
  return mix(h11(i + uSeed), h11(i + 1.0 + uSeed), f);
}
vec3 drag(vec2 uv) {
  vec2 ax = abs(uDir);
  float sgn = uDir.x + uDir.y;
  float s = dot(uv, ax), tr = dot(uv, ax.yx);
  if (sgn < 0.0) s = 1.0 - s;
  float e = uP * uP * (3.0 - 2.0 * uP);
  float line = mix(-0.3, 1.04, e);
  if (s < line) return B(uv, 0.0);
  float reach = (0.05 + 0.3 * uAmt * sin(PI * uP)) * (0.45 + 0.4 * dragNoise(tr * 37.0) + 0.5 * dragNoise(tr * 173.0 + 9.0));
  float sl = max(line, 0.0);
  if (sgn < 0.0) sl = 1.0 - sl;
  vec2 at = ax * sl + ax.yx * tr;
  vec3 paint = B(at, 1.0) * 1.12;
  vec3 under = A(uv, 0.0);
  vec3 k = (s - line) / (reach * vec3(1.16, 1.0, 0.84));
  // thin streaks give out before the body of the paint does
  float streak = 0.75 + 0.25 * dragNoise(tr * 611.0 + 3.0);
  vec3 m = smoothstep(vec3(0.55), vec3(1.0), k / streak);
  return mix(paint, under, m);
}

// ---- glitch: a picture that is sent as blocks, and the blocks are going wrong. Bands of the
// frame are thrown sideways; a block is pushed out of its place with its colours apart, or has
// lost all its lines but one, or is missing. Which of the two shots a block shows is decided by
// uFlip: before the cut the next shot is there for a frame and gone again, after it the last one
// is back for a frame (film.ts), and round each of those a few blocks are late. Nothing is moved
// toward the lens or away from it, and neither picture is uncovered bit by bit.
vec3 glitch(vec2 uv) {
  float fr = floor(uSeed * 61.0);
  float amt = pow(sin(PI * clamp(uP, 0.0, 1.0)), 0.7);
  float bands = mix(6.0, 22.0, h11(fr + 3.0));
  float band = floor(uv.y * bands);
  float slide = (h21(vec2(band, fr)) - 0.5) * step(0.62, h21(vec2(band + 7.0, fr + 1.0))) * 0.16 * uAmt * amt;
  vec2 q = vec2(uv.x + slide, uv.y);
  bool fine = h21(floor(q * vec2(8.0, 5.0)) + 11.0) > 0.5;
  vec2 grid = fine ? vec2(32.0, 20.0) : vec2(8.0, 5.0);
  vec2 cell = floor(q * grid);
  vec2 id = fine ? cell + 100.0 : cell;
  // where between the two shots this block goes over: most of them near the cut
  float when = mix(mix(0.1, 0.9, h21(id + 0.37)), uCut, 0.35);
  float near = 1.0 - smoothstep(0.0, 0.16, abs(uFlip - when));
  float push = (h21(id + fr * 0.13) - 0.5) * 0.12 * uAmt * max(near, 0.6 * amt * step(0.82, h21(id + fr * 0.7)));
  vec2 at = vec2(fract(q.x + push), q.y);
  // a block that has lost its lines: its top one is drawn right down it
  at.y = mix(at.y, (cell.y + 0.97) / grid.y, step(0.93, h21(id * 2.3 + fr)) * step(0.3, amt));
  vec2 split = vec2((0.004 + 0.02 * near) * uAmt * amt, 0.0);
  vec3 c = uFlip > when ? vec3(B(at + split, 0.0).r, B(at, 0.0).g, B(at - split, 0.0).b) : vec3(A(at + split, 0.0).r, A(at, 0.0).g, A(at - split, 0.0).b);
  c *= 1.0 + 0.6 * near * step(0.7, h21(id + fr));
  c *= 1.0 - step(0.93, h21(id * 1.7 + fr)) * amt;
  return c;
}

// ---- roll: the vertical hold lets go. The picture slips off the glass, slowly and then fast;
// the next one follows it in with the black bar of the frame's edge between them, runs a little
// too far and is caught. The lines beside the bar lean.
float rollE(float p) {
  p = clamp(p, 0.0, 1.0);
  float q = p < uCut ? 0.5 * pow(p / max(uCut, 0.0001), 2.4) : 1.0 - 0.5 * pow((1.0 - p) / max(1.0 - uCut, 0.0001), 2.4);
  float after = clamp((p - uCut) / max(1.0 - uCut, 0.0001), 0.0, 1.0);
  return q + 0.03 * uAmt * sin(2.0 * PI * after) * (1.0 - after);
}
vec3 roll(vec2 uv, float jit) {
  const float BAR = 0.07;
  bool down = uDir.y < 0.0;
  float s0 = down ? 1.0 - uv.y : uv.y;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float p = uP - uShutter * 0.4 * (float(i) + jit) / 4.0;
    float sv = s0 - rollE(p) * (1.0 + BAR);
    // how near the bar this line is, and how far it leans for it
    float lean = 0.05 * uAmt * exp(-abs(sv + BAR * 0.5) / 0.06) * sin(PI * clamp(uP, 0.0, 1.0));
    vec3 c;
    if (sv >= 0.0) c = A(vec2(uv.x + lean, down ? 1.0 - sv : sv), 0.0);
    else if (sv >= -BAR) c = vec3(0.012) + 0.05 * step(0.5, h21(vec2(floor(uv.x * 90.0), floor(sv * 400.0) + uSeed))) * step(abs(sv + BAR * 0.5), BAR * 0.12);
    else { float sb = sv + BAR + 1.0; c = B(vec2(uv.x - lean, down ? 1.0 - sb : sb), 0.0); }
    acc += c;
  }
  return acc / 4.0;
}

// ---- scan: the next picture is written over the one that is there, line by line from the top,
// as a slow terminal redraws its screen. A bright line travels down the glass; above it is the
// new picture, its last lines still shaking into place; below it the old one, going dim.
vec3 scan(vec2 uv) {
  float v = 1.0 - uv.y;
  float e = uP * uP * (3.0 - 2.0 * uP);
  float line = mix(-0.06, 1.06, e);
  float d = line - v;
  if (d > 0.0) {
    float fresh = exp(-d / 0.05);
    float shake = (h21(vec2(floor(v * 240.0), uSeed)) - 0.5) * 0.05 * fresh * uAmt;
    vec3 c = B(vec2(uv.x + shake, uv.y), 0.0);
    return c * (1.0 + 1.6 * fresh) + vec3(0.85, 1.0, 0.95) * 0.6 * exp(-d / 0.005);
  }
  return A(uv, 0.0) * mix(1.0, 0.4, e);
}

// ---- power: one picture is switched off and the next switched on, as a tube does it. The one
// that is leaving is squeezed into a bright line across the glass (when uAmt is under a half it
// is left as it is: it is a line already); on the cut the next opens out of that line.
vec3 power(vec2 uv) {
  float lineY = uC.y;
  if (uP < uCut) {
    float q = clamp(uP / max(uCut, 0.0001), 0.0, 1.0);
    if (uAmt < 0.5) return A(uv, 0.0) * (1.0 + 0.6 * q * q);
    float s = mix(1.0, 0.005, 1.0 - pow(1.0 - q, 2.2));
    float mid = mix(lineY, 0.5, s);
    float dy = uv.y - mid;
    float inside = 1.0 - smoothstep(s * 0.5, s * 0.5 + 0.003, abs(dy));
    vec3 c = A(vec2(uv.x, 0.5 + dy / s), max(0.0, log2(1.0 / s) * 0.5));
    return c * inside * (1.0 + 3.0 * (1.0 - s));
  }
  float q = clamp((uP - uCut) / max(1.0 - uCut, 0.0001), 0.0, 1.0);
  float s = mix(0.005, 1.0, 1.0 - pow(1.0 - q, 3.0));
  float mid = mix(lineY, 0.5, s);
  float dy = uv.y - mid;
  float inside = 1.0 - smoothstep(s * 0.5, s * 0.5 + 0.003, abs(dy));
  vec3 b = B(vec2(uv.x, 0.5 + dy / s), max(0.0, log2(1.0 / s) * 0.5)) * (1.0 + 2.0 * (1.0 - s) * (1.0 - s));
  vec3 under = uAmt < 0.5 ? A(uv, 0.0) * (1.0 - q) : vec3(0.0);
  return mix(under, b, inside);
}

// ---- static, tape: a hard cut. What these two transitions are is done to the tube, by the film
// (during, in film.ts): the noise of an empty channel, or a tape whose heads have lost the track.
// Here the frame is one shot or the other.
vec3 hard(vec2 uv) { return uFlip > 0.5 ? B(uv, 0.0) : A(uv, 0.0); }

void main() {
  float jit = h21(gl_FragCoord.xy + uSeed);
  vec3 col;
  if (uKind == 1) col = through(vUv, jit);
  else if (uKind == 2) col = whip(vUv, jit);
  else if (uKind == 3) col = drag(vUv);
  else if (uKind == 4) col = glitch(vUv);
  else if (uKind == 5) col = roll(vUv, jit);
  else if (uKind == 6) col = scan(vUv);
  else if (uKind == 7) col = power(vUv);
  else if (uKind == 8 || uKind == 9) col = hard(vUv);
  else if (uRing.z > 0.0) {
    // a single shot seen through the ring: five samples along the spectrum
    vec3 acc = vec3(0.0), wsum = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float tt = float(i) / 4.0;
      vec3 w = spec(tt) + 0.05;
      acc += A(ring(vUv, 0.75 + 0.5 * tt), 0.0) * w;
      wsum += w;
    }
    vec2 d = (vUv - uRingAt) * vec2(1.0, uAspect);
    float g = (length(d) - uRing.x) / max(uRing.y, 0.0001);
    col = acc / wsum * (1.0 + 6.0 * uRing.z * exp(-g * g));
  } else col = A(vUv, 0.0);
  o = pack(col);
}`;

/**
 * The instrument `pickup` (see ../video/treat.ts) as the passes it runs on the GPU. It is not one
 * shader that paints a look: it is the chain of machines the picture went through, each a pass,
 * and they all work on scan lines. The picture is `lines` lines (the shot's tube has as many),
 * each a row of `samples` samples, held in float:
 *
 *   CAM     the camera tube: the footage read a line at a time through its scanning aperture, from
 *           this frame of footage and from the one before it, and how far each sample is over the
 *           tube's knee
 *   SPREAD  the charge over the knee spreading round a highlight in the tube's target: a gaussian,
 *           run twice, along the lines and across them
 *   PROC    the tube's knee and its lag (it keeps a share of the last picture), and after the
 *           camera a video processor: polarity and level, and an outline from an earlier tap of
 *           its delay line, added above white
 *   (tape)  a seam: what a tape does to the line signal goes here (see pickup-engine.ts). The
 *           instrument's own is a VHS deck the picture is copied through four times; each copy:
 *     SHIFT   the time base: every line a little late or early, a jitter correlated over a few
 *             lines, a slow sway down the picture, the top lines dragged by the head switch
 *     SUM     the recorder's pre-emphasis, a running average of the line, as a prefix scan
 *     TRIP    the FM carrier: where the emphasised signal asks for more deviation than the head's
 *             contact with the tape allows on that line, or the oxide is missing, it is lost
 *     PEAK    the demodulator's hold of that loss, recovering along the line, as a prefix scan
 *     REC     the comet: the output stuck near the top while the carrier is lost
 *     BAND    the playback's bandwidth
 *     SHARP   the deck's sharpening, and the noise along the line
 *   KEY     the colouriser's keyer: where the signal is over the key level, widened along the line
 *           by its border generator
 *   PAINT   the colouriser, and the raster: every row of the picture the signal is given shows its
 *           scan line, linear along it, so the only grid is the real one
 *
 * Every sample is read with texelFetch and every interpolation is done here, by hand, so that the
 * passes give the same numbers on every GPU, and were checked against the same arithmetic written
 * in JavaScript, pass for pass (that model is not in this repository). What is random (the tape's dice) is an
 * integer hash of the frame, the copy and the line, the same on every GPU and in JavaScript, and
 * nothing is kept from one frame to the next.
 *
 * The line buffers are float where the GPU can render to float. Where it cannot, they are 8 bits a
 * channel with the value stored as (v + 0.25) / 1.75, so that the outline and the parts of a line
 * above white (up to 1.5) and a little below black still fit.
 */

/** How the line buffers hold a value: as it is (float), or packed into 8 bits. */
const lineStore = (packed: boolean) =>
  packed
    ? `vec4 get(vec4 t) { return t * 1.75 - 0.25; }
vec4 put(vec4 v) { return clamp((v + 0.25) / 1.75, 0.0, 1.0); }
`
    : `vec4 get(vec4 t) { return t; }
vec4 put(vec4 v) { return v; }
`;

const HEAD = (packed: boolean) => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 o;
${lineStore(packed)}`;

/** The most taps a side the spread is given (the weights come as vec4s: 16 of them). */
export const SPREAD_TAPS = 63;

/**
 * The weights of the spread: a gaussian of `sigma` samples, cut at three sigmas and summed to 1,
 * tap 0 first (it is the same on both sides). Under a third of a sample there is no spread.
 * The passes and the model in JavaScript take them from here, so both use the same numbers.
 */
export const gauss = (sigma: number): { r: number; w: number[] } => {
  if (sigma < 0.3) return { r: 0, w: [1] };
  const r = Math.min(SPREAD_TAPS, Math.max(1, Math.ceil(sigma * 3)));
  const w: number[] = [];
  let n = 0;
  for (let i = 0; i <= r; i++) {
    w.push(Math.exp((-0.5 * i * i) / (sigma * sigma)));
    n += i === 0 ? w[i] : 2 * w[i];
  }
  return { r, w: w.map((x) => x / n) };
};

// ---------------------------------------------------------------------------------------- CAM
/**
 * The camera tube reads the footage a line at a time. Its scanning aperture is as tall as a line:
 * five taps spread evenly down the line's height are averaged, and the footage's levels are then
 * applied (what is black in it, what is white). The footage is read bilinearly by hand. Each
 * sample writes this frame's level, the last frame's, and how far each is over the tube's knee.
 */
export const CAM = (packed: boolean) => `${HEAD(packed)}
uniform sampler2D uSrc;    // the frame of footage
uniform sampler2D uPrev;   // the frame of footage before it
uniform vec4 uFit;         // the footage frame in the picture: its width and height in picture units, its middle
uniform float uFlip;
uniform vec2 uLevels;      // what is black and what is white in the footage
uniform vec4 uTube;        // the light the tube is given (times what it can take), how much of the excess spreads, lag, reach
uniform vec2 uLines;       // samples along a line, lines

float luma(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }
// a point of the footage: its brightness, bilinear between the four nearest pixels, the edge held
float footage(sampler2D s, vec2 q) {
  ivec2 size = textureSize(s, 0);
  vec2 p = clamp(q * vec2(size) - 0.5, vec2(0.0), vec2(size - 1));
  ivec2 a = ivec2(floor(p));
  ivec2 b = min(a + 1, size - 1);
  vec2 f = p - vec2(a);
  float l00 = luma(texelFetch(s, a, 0)), l10 = luma(texelFetch(s, ivec2(b.x, a.y), 0));
  float l01 = luma(texelFetch(s, ivec2(a.x, b.y), 0)), l11 = luma(texelFetch(s, b, 0));
  float top = l00 + (l10 - l00) * f.x, bottom = l01 + (l11 - l01) * f.x;
  return top + (bottom - top) * f.y;
}
// what the aperture of line i takes in at sample x: five taps down the line's height, outside the footage black
float aperture(sampler2D s, float x, float i) {
  float u = (x + 0.5) / uLines.x;
  float fu = (u - uFit.z) / uFit.x + 0.5;
  float sum = 0.0;
  for (int k = 0; k < 5; k++) {
    float v = (i + (float(k) + 0.5) / 5.0) / uLines.y;
    float fv = (v - uFit.w) / uFit.y + 0.5;
    bool inside = fu >= 0.0 && fu <= 1.0 && fv >= 0.0 && fv <= 1.0;
    sum += inside ? footage(s, vec2(uFlip > 0.5 ? 1.0 - fu : fu, fv)) : 0.0;
  }
  return clamp((sum / 5.0 - uLevels.x) / (uLevels.y - uLevels.x), 0.0, 1.0);
}

void main() {
  float x = floor(gl_FragCoord.x), i = floor(gl_FragCoord.y);
  float now = aperture(uSrc, x, i), was = aperture(uPrev, x, i);
  o = put(vec4(now, was, max(now * uTube.x - 1.0, 0.0), max(was * uTube.x - 1.0, 0.0)));
}`;

// ------------------------------------------------------------------------------------- SPREAD
/**
 * The charge over the knee spreads in the tube's target: a gaussian of the excess (the last two
 * channels), along the lines (uDir 1,0) or across them (0,1), the ends of a line and the first and
 * last lines held. The first two channels go through as they are.
 */
export const SPREAD = (packed: boolean) => `${HEAD(packed)}
uniform sampler2D uIn;
uniform vec2 uDir;         // (1,0) along the lines, (0,1) across them
uniform float uTaps;       // taps a side
uniform vec4 uW[16];       // the weights, tap 0 first

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(uIn, 0);
  ivec2 d = ivec2(uDir);
  int r = int(uTaps);
  vec4 c = get(texelFetch(uIn, p, 0));
  vec2 s = c.zw * uW[0].x;
  for (int k = 1; k <= ${SPREAD_TAPS}; k++) {
    if (k > r) break;
    float w = uW[k / 4][k % 4];
    s += (get(texelFetch(uIn, clamp(p - d * k, ivec2(0), size - 1), 0)).zw + get(texelFetch(uIn, clamp(p + d * k, ivec2(0), size - 1), 0)).zw) * w;
  }
  o = put(vec4(c.xy, s));
}`;

// --------------------------------------------------------------------------------------- PROC
/**
 * The camera tube's output, and the video processor after it.
 *
 * The tube: up to its limit a sample is what it was given; what was over it has spread, and a
 * share of it is added round the highlight; then the tube's knee, soft from 0.85. It does not let
 * go of a picture at once: where the last frame was brighter, a share of it stays.
 *
 * The processor: polarity (a dark subject on a light ground comes out lit) and level. Its outline
 * is a differentiator on an earlier tap of its delay line: the rising edges of the picture as it
 * was `edge` samples before (what falls goes below black and is clipped), cored, added to the
 * picture, which comes through the longer path `advance` samples late. So the outline runs ahead
 * of the picture, above white. Then the white clip.
 *
 * Writes the processor's signal (the line signal from here on) and the camera tube's own level.
 */
export const PROC = (packed: boolean) => `${HEAD(packed)}
uniform sampler2D uIn;     // this frame and the last: their levels, and the spread of their excess
uniform vec4 uTube;        // the light the tube is given, how much of the excess spreads, lag, reach
uniform vec4 uProc;        // level, outline (its gain; 0: none), the differentiator's span (samples), coring
uniform vec4 uProc2;       // how late the picture is behind the outline (samples), the white clip, polarity turned (1), 0

float knee(float x) { return x < 0.85 ? x : 0.85 + 0.15 * (1.0 - exp(-(x - 0.85) / 0.15)); }
// the camera tube's output at sample x of line i
float tubeAt(int x, int i) {
  vec4 c = get(texelFetch(uIn, ivec2(x, i), 0));
  float now = knee(min(c.x * uTube.x, 1.0) + uTube.y * c.z);
  float was = knee(min(c.y * uTube.x, 1.0) + uTube.y * c.w);
  return max(now, uTube.z * was);
}
// the processor's input at a point of the line between samples, turned over if it is told to be
float at(float x, int i, int last) {
  float s = clamp(x, 0.0, float(last));
  int x0 = int(floor(s));
  int x1 = min(last, x0 + 1);
  float a = tubeAt(x0, i);
  float v = a + (tubeAt(x1, i) - a) * (s - float(x0));
  return uProc2.z > 0.5 ? 1.0 - v : v;
}

void main() {
  int last = textureSize(uIn, 0).x - 1;
  float x = floor(gl_FragCoord.x);
  int i = int(gl_FragCoord.y);
  bool outline = uProc.y > 0.0;
  float y = uProc.x * at(x - (outline ? uProc2.x : 0.0), i, last);
  if (outline) y += max(at(x, i, last) - at(x - uProc.z, i, last) - uProc.w, 0.0) * uProc.y;
  o = put(vec4(min(y, uProc2.y), tubeAt(int(x), i), 0.0, 1.0));
}`;

// ---------------------------------------------------------------------------------------- KEY
/** The widest border the keyer is given, samples a side. */
export const KEY_BORDER = 16;
/**
 * The colouriser's keyer. A level key: where the signal goes over `key` (from key[0] to key[1]) the
 * colouriser is to switch to its matte. A vision mixer's keyer has a border generator, and so has
 * this one: the key is widened by `border` samples either side, so that the flanks of a thin pulse,
 * which pass through the picture's levels on their way up and down, are filled with the matte too.
 * With no matte (all 0) there is no key. Writes the signal and the key.
 */
export const KEY = (packed: boolean) => `${HEAD(packed)}
uniform sampler2D uIn;     // the line signal, in the red channel
uniform vec3 uSlice;       // the matte (all 0: no key)
uniform vec4 uKey;         // where the key switches over, from and to; its border, samples a side; 0

float over(int x, int i) { return smoothstep(uKey.x, uKey.y, get(texelFetch(uIn, ivec2(x, i), 0)).r); }

void main() {
  int x = int(gl_FragCoord.x), i = int(gl_FragCoord.y);
  int last = textureSize(uIn, 0).x - 1;
  float y = get(texelFetch(uIn, ivec2(x, i), 0)).r;
  float sw = 0.0;
  if (uSlice.r + uSlice.g + uSlice.b > 0.0) {
    sw = over(x, i);
    int b = int(floor(uKey.z + 0.5));
    for (int k = 1; k <= ${KEY_BORDER}; k++) {
      if (k > b) break;
      sw = max(sw, max(over(max(x - k, 0), i), over(min(x + k, last), i)));
    }
  }
  o = put(vec4(y, sw, 0.0, 1.0));
}`;

// -------------------------------------------------------------------------------------- PAINT
/**
 * The colouriser and the raster. Below the key the signal drives one set of guns (`main`), through
 * the colouriser's own level controls (`range`: none of the colour under its first value, all of
 * it over its second); where the key is on, the matte (`slice`) takes over; and the dark can be lit
 * faintly the other way round (`ground`, as the signal falls below the processor's level). Each row
 * of the picture the signal pass is given shows its scan line: the two samples either side are
 * coloured, then the colours are mixed, along the line only.
 */
export const PAINT = (packed: boolean) => `${HEAD(packed)}
uniform sampler2D uIn;     // the line signal and the key (KEY)
uniform vec2 uOut;         // size of the picture written
uniform vec3 uMain;        // the guns below the key
uniform vec3 uSlice;       // the matte
uniform vec3 uGround;      // the guns in the dark
uniform vec2 uRange;       // the colouriser's level controls: no colour under the first, all of it over the second
uniform vec4 uProc;        // the processor's numbers: its level (the first) is where the ground stops being lit

vec3 guns(vec2 c) {
  float y = max(c.x, 0.0), sw = c.y;
  float w = clamp((y - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0);
  float dark = max(1.0 - y / max(uProc.x, 0.001), 0.0);
  return clamp(uMain * w * (1.0 - sw) + uSlice * sw + uGround * dark, 0.0, 1.0);
}

void main() {
  ivec2 size = textureSize(uIn, 0);
  vec2 q = gl_FragCoord.xy / uOut;
  int i = min(size.y - 1, int(floor(q.y * float(size.y))));
  float s = clamp(q.x * float(size.x) - 0.5, 0.0, float(size.x - 1));
  int x0 = int(floor(s));
  int x1 = min(size.x - 1, x0 + 1);
  vec3 a = guns(get(texelFetch(uIn, ivec2(x0, i), 0)).rg);
  vec3 b = guns(get(texelFetch(uIn, ivec2(x1, i), 0)).rg);
  o = vec4(a + (b - a) * (s - float(x0)), 1.0);
}`;

// ======================================================================================= the tape
/**
 * The instrument's own tape: a VHS deck the picture is copied through, `gens` times (each copy is
 * played back into the next recorder), on the line signal alone, before the colouriser. The
 * stages of a copy are the passes below, in order; each writes all of its lines, and none keeps
 * anything from one frame to the next.
 *
 * Where a copy is random (which lines the head touches badly, where it sticks, how fast it lets go)
 * the dice are an integer hash of the kind of throw, the frame, the copy and the line: Wellons'
 * lowbias32, the same bits on every GPU and in JavaScript.
 * Smooth randomness along a line is value noise over such dice.
 */
export const TAPE_DICE = {
  weak: 1, fast: 2, slow: 3, share: 4, stick: 5, drop: 6, dropAt: 7, dropLength: 8,
  wander: 9, recovery: 10, hover: 11, hiss: 12, sway: 13, skew: 14, jitter: 15,
} as const;
/** The prefix scans combine this many samples a pass: 5 passes cover a line of 1024. */
export const SCAN_RADIX = 4;
/** Lines are numbered from this in the jitter's dice, so that the lines above the first are dice too. */
export const JITTER_LINE0 = 16;

const DICE = `
uint lowbias(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
uint mixh(uint h, int v) { return lowbias(h ^ uint(v)); }
float unit(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }
// the dice of one kind k for line i of copy g of frame f
uint lineSeed(int k, int i, int g, int f) { return mixh(mixh(mixh(lowbias(uint(k)), f), g), i); }
float draw(int k, int i, int g, int f) { return unit(lineSeed(k, i, g, f)); }
// value noise: a throw at every whole X, eased between them
float vnoise(float X, uint h) {
  float n = floor(X);
  float t = X - n;
  t = t * t * (3.0 - 2.0 * t);
  float a = unit(mixh(h, int(n))), b = unit(mixh(h, int(n) + 1));
  return a + (b - a) * t;
}
// two octaves of it
float fbm(float X, uint h) { return vnoise(X, h) * 0.66 + vnoise(X * 2.13 + 17.3, lowbias(h ^ 0x9e3779b9u)) * 0.34; }
// where a line's noise starts, so that its whole numbers do not fall at the same place on every line
float phase(uint h) { return unit(lowbias(h ^ 0x85ebca6bu)) * 16.0; }
`;
const D = TAPE_DICE;

// -------------------------------------------------------------------------------------- SHIFT
/**
 * The time base. Every line of the copy starts a little early or late: a slow sway down the
 * picture (from copy to copy and frame to frame), a jitter correlated over three or four lines as
 * a head's is (a normal throw per line, the line's own and its three predecessors' weighed 1, 0.75,
 * 0.45, 0.2), and the top lines dragged by the head switch just before them. The line is read that
 * many samples off, linearly between samples, its ends held.
 *
 * Writes the shifted signal and the pair the recorder's pre-emphasis is summed from (SUM): its
 * running average keeps `c` of itself from one sample to the next and takes 1 - c of the signal,
 * and starts at the line's first sample.
 */
export const TAPE_SHIFT = (packed: boolean) => `${HEAD(packed)}${DICE}
uniform sampler2D uIn;     // the line signal, in the red channel
uniform vec4 uTape;        // copies, the sway, the jitter (samples, as a deviation), the top lines' drag (samples)
uniform vec4 uRec;         // the pre-emphasis's gain and c, the white side's weight, 0
uniform float uVT;         // the frame
uniform float uGen;        // the copy

void main() {
  int x = int(gl_FragCoord.x), i = int(gl_FragCoord.y);
  ivec2 size = textureSize(uIn, 0);
  int f = int(floor(uVT)), g = int(uGen);
  float v = (float(i) + 0.5) / float(size.y);
  uint hs = lineSeed(${D.sway}, 0, g, f);
  float sway = (fbm(v * 5.0 + phase(hs), hs) - 0.5) * 2.0 * uTape.y;
  float jit = 0.0;
  for (int m = 0; m < 4; m++) {
    int j = i - m + ${JITTER_LINE0};
    float n = (draw(${D.jitter}, j, g, f) + draw(${D.jitter + 1}, j, g, f) + draw(${D.jitter + 2}, j, g, f) - 1.5) * 2.0;
    jit += (m == 0 ? 1.0 : m == 1 ? 0.75 : m == 2 ? 0.45 : 0.2) * n;
  }
  jit *= uTape.z / 1.36;
  float drag = uTape.w * exp(-v / 0.035) * (0.6 + 0.4 * draw(${D.skew}, 0, g, f));
  // the line read from x - dx, held at its ends: the place kept as whole samples and a fraction, so
  // that it is as exact at the end of the line as at its start (as one float it would be to a
  // sixteen-thousandth of a sample there)
  float dx = sway + jit + drag;
  float k = floor(dx);
  int last = size.x - 1;
  int base = x - int(k) - 1;
  int x0 = base < 0 ? 0 : min(base, last);
  float t = base < 0 || base >= last ? 0.0 : 1.0 - (dx - k);
  int x1 = min(last, x0 + 1);
  float a = get(texelFetch(uIn, ivec2(x0, i), 0)).r;
  float y = a + (get(texelFetch(uIn, ivec2(x1, i), 0)).r - a) * t;
  float c = uRec.y;
  o = put(x == 0 ? vec4(y, 0.0, y, 0.0) : vec4(y, c, (1.0 - c) * y, 0.0));
}`;

// ---------------------------------------------------------------------------------- SUM, PEAK
/**
 * A prefix scan along the line, exact and without a loop over the line: each pass combines a sample
 * with the three that are `stride`, 2 `stride` and 3 `stride` before it, the stride growing four
 * times a pass (1, 4, 16, 64, 256), so after five passes every sample holds the whole line before it.
 *
 * SUM: the running average, h(x) = A(x) h(x-1) + B(x), from the pairs (A, B) in green and blue
 * (the red channel, the signal, goes through): (A2, B2) after (A1, B1) is (A2 A1, B2 + A2 B1).
 * PEAK: the demodulator's hold, h(x) = max(B(x), A(x) h(x-1)), twice, from the pairs in red and
 * green and in blue and alpha: (A2, B2) after (A1, B1) is (A2 A1, max(B2, A2 B1)).
 */
export const TAPE_SCAN = (packed: boolean, peak: boolean) => `${HEAD(packed)}
uniform sampler2D uIn;
uniform float uStride;

void main() {
  int x = int(gl_FragCoord.x), i = int(gl_FragCoord.y), s = int(uStride);
  vec4 acc = get(texelFetch(uIn, ivec2(x, i), 0));
  for (int j = 1; j < ${SCAN_RADIX}; j++) {
    int k = x - j * s;
    if (k < 0) break;
    vec4 p = get(texelFetch(uIn, ivec2(k, i), 0));
    ${peak ? "acc.y = max(acc.y, acc.x * p.y);\n    acc.x *= p.x;\n    acc.w = max(acc.w, acc.z * p.w);\n    acc.z *= p.z;" : "acc.z += acc.y * p.z;\n    acc.y *= p.y;"}
  }
  o = put(acc);
}`;

// --------------------------------------------------------------------------------------- TRIP
/**
 * The FM recorder. Its pre-emphasis lifts every edge: the signal plus `gain` times how far it is
 * from its running average. The deviation an edge asks for is how far that goes past black (after
 * a fall), and past white (after a rise, weighed less). The head's contact with the tape is good on
 * most lines, so that nothing an edge asks for loses the carrier there, and poor on a share of them,
 * each in its own way: the weaker the line, the less deviation loses it, and its threshold wanders
 * along the line. On a share of lines the oxide is missing for one to six samples somewhere, and
 * the carrier is lost there too. A sample's loss is 0 to 1.
 *
 * Writes the pairs PEAK holds the loss with: how much of the hold is kept from one sample to the
 * next, fast and slow (each line its own speeds, spread over a factor of eight, the slow one
 * varying along the line), and the loss itself, twice.
 */
export const TAPE_TRIP = (packed: boolean) => `${HEAD(packed)}${DICE}
uniform sampler2D uIn;     // the copy's signal (red) and the pre-emphasis's running average (blue)
uniform vec4 uRec;         // the pre-emphasis's gain, its c, the white side's weight, 0
uniform vec4 uCarrier;     // the share of lines touched badly, the least deviation that loses the carrier there, how much more as the contact improves, drop-outs a line
uniform vec4 uComet;       // the hold's fast and slow lengths (samples), the slow one's share, 0
uniform float uVT;
uniform float uGen;

void main() {
  int x = int(gl_FragCoord.x), i = int(gl_FragCoord.y);
  float fx = float(x);
  int W = textureSize(uIn, 0).x;
  int f = int(floor(uVT)), g = int(uGen);
  vec4 c = get(texelFetch(uIn, ivec2(x, i), 0));
  float y = c.x;
  float pe = y + uRec.x * (y - c.z);
  float demand = max(-pe, 0.0) + uRec.z * max(pe - 1.0, 0.0);
  float lost = 0.0;
  float u = draw(${D.weak}, i, g, f);
  if (u < uCarrier.x) {
    float weak = 1.0 - u / uCarrier.x;
    float thr = uCarrier.y + (1.0 - weak) * uCarrier.z;
    uint hw = lineSeed(${D.wander}, i, g, f);
    float tx = thr * (0.7 + 0.6 * fbm(fx / 60.0 + phase(hw), hw));
    lost = smoothstep(tx, tx * 1.15, demand);
  }
  if (draw(${D.drop}, i, g, f) < uCarrier.w) {
    float d0 = draw(${D.dropAt}, i, g, f) * float(W);
    float d1 = d0 + 1.0 + 5.0 * draw(${D.dropLength}, i, g, f);
    if (fx >= d0 && fx < d1) lost = 1.0;
  }
  float l1 = uComet.x * exp2(3.0 * (draw(${D.fast}, i, g, f) - 0.5));
  float l2 = uComet.y * exp2(3.0 * (draw(${D.slow}, i, g, f) - 0.5));
  uint hr = lineSeed(${D.recovery}, i, g, f);
  float e1 = exp(-1.0 / l1);
  float e2 = exp(-1.0 / (l2 * (0.35 + 1.3 * fbm(fx / 120.0 + phase(hr), hr))));
  o = put(vec4(e1, lost, e2, lost));
}`;

// ---------------------------------------------------------------------------------------- REC
/**
 * The demodulator. While the carrier is lost its output sticks near the top (each line's events at
 * their own level, 0.75 to 1.25 of `stick`), and as it comes back the output recovers along the
 * line: the fast hold squared and the slow hold, the slow one's share each line's own. As it
 * recovers the carrier hovers at the limiter's threshold, so the streak breaks in and out: the
 * least of it that comes through, over a span of samples. A comet: pinned at its head, trailing.
 */
export const TAPE_REC = (packed: boolean) => `${HEAD(packed)}${DICE}
uniform sampler2D uIn;     // the copy's signal (red)
uniform sampler2D uH;      // the holds of the carrier's loss: fast (green) and slow (alpha)
uniform vec4 uComet;       // the hold's fast and slow lengths, the slow one's share, 0
uniform vec4 uStick;       // where the output sticks, how much that varies from line to line; the hover's least and its span (samples)
uniform float uVT;
uniform float uGen;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int i = p.y;
  int f = int(floor(uVT)), g = int(uGen);
  float y = get(texelFetch(uIn, p, 0)).r;
  vec4 h = get(texelFetch(uH, p, 0));
  float share = clamp(uComet.z * (0.3 + 1.4 * draw(${D.share}, i, g, f)), 0.0, 1.0);
  float stick = uStick.x * (1.0 + uStick.y * 2.0 * (draw(${D.stick}, i, g, f) - 0.5));
  uint hh = lineSeed(${D.hover}, i, g, f);
  float hover = uStick.z + (1.0 - uStick.z) * smoothstep(0.25, 0.7, fbm(float(p.x) / uStick.w + phase(hh), hh));
  float lift = max((1.0 - share) * h.y * h.y, share * h.w) * (h.y > 0.9 ? 1.0 : hover);
  o = put(vec4(y + (stick - y) * lift, 0.0, 0.0, 1.0));
}`;

// ------------------------------------------------------------------------------- BAND, SHARP
/**
 * Playback. BAND: the deck's bandwidth, a gaussian along the line (`uW`, as the spread's). SHARP:
 * its sharpening, the signal plus `sharpen` times how far it is from a wider gaussian of itself,
 * and the noise along the line; nothing goes below -0.05.
 */
export const TAPE_BLUR = (packed: boolean, sharp: boolean) => `${HEAD(packed)}${sharp ? DICE : ""}
uniform sampler2D uIn;
uniform float uTaps;       // taps a side
uniform vec4 uW[16];       // the weights, tap 0 first
uniform vec4 uPlay;        // the bandwidth's sigma, the sharpening, the noise, 0
uniform float uVT;
uniform float uGen;

void main() {
  int x = int(gl_FragCoord.x), i = int(gl_FragCoord.y);
  int last = textureSize(uIn, 0).x - 1;
  int r = int(uTaps);
  float c = get(texelFetch(uIn, ivec2(x, i), 0)).r;
  float s = c * uW[0].x;
  for (int k = 1; k <= ${SPREAD_TAPS}; k++) {
    if (k > r) break;
    s += (get(texelFetch(uIn, ivec2(max(x - k, 0), i), 0)).r + get(texelFetch(uIn, ivec2(min(x + k, last), i), 0)).r) * uW[k / 4][k % 4];
  }
${
  sharp
    ? `  int f = int(floor(uVT)), g = int(uGen);
  uint hn = lineSeed(${D.hiss}, i, g, f);
  float n = (vnoise(float(x) / 1.7 + phase(hn), hn) - 0.5) * 2.0 * uPlay.z;
  o = put(vec4(max(c + uPlay.y * (c - s) + n, -0.05), 0.0, 0.0, 1.0));`
    : "  o = put(vec4(s, 0.0, 0.0, 1.0));"
}
}`;
/** The sharpening's wider gaussian, samples. */
export const SHARP_SIGMA = 4;

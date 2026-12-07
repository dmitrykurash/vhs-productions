import { DECK, FS, H, P, US, W, tables, type Tables } from "./dub-deck";

/**
 * The dub's shaders: a VHS deck's record and playback, run once per generation, on the signal held
 * in float buffers of the tape's own size (760 samples x 480 lines; x is the sample, y the line,
 * row 0 the top line). The arithmetic is that of a CPU model of the deck, pass for pass, with the
 * same hash, against which it was checked (the model is not in this repository). The deck's filters are
 * written into the source as tables (see dub-deck.ts for the deck and its numbers).
 *
 *   IN    the picture read by the tape's lines through a gaussian aperture     -> Y I Q
 *   IQ    the broadcast's colour bandwidths                                    -> Y I Q
 *   A     record: separation, emphasis, clips, FM noise and clicks, dropouts   -> Y1 E It Qt
 *   B1    playback: de-emphasis, the colour-under filter                       -> Yd0 LI LQ
 *   B2    playback: the comb, the dropout compensator, colour late, hue, gain  -> Y I Q
 *   C     video: low-pass and sharpness, noise canceller, levels               -> Y I Q (the next A's input)
 *   OUT   the two fields as the tube shows them, at the size of the picture   -> RGB (or the luma alone)
 */

const num = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : v.toPrecision(9));
const arr = (name: string, v: number[]) => `const float ${name}[${v.length}] = float[${v.length}](${v.map(num).join(", ")});`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 o;
const int TW = ${W};
const int TH = ${H};
uint hu(uint a, uint b, uint c, uint d) {
  uint h = a * 0x8da6b343u ^ b * 0xd8163841u ^ c * 0xcb1ab31fu ^ d * 0x165667b1u;
  h = h * 747796405u + 2891336453u;
  uint w = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (w >> 22u) ^ w;
}
float u01(uint a, uint b, uint c, uint d) { return float(hu(a, b, c, d) >> 8u) / 16777216.0; }
float gauss(uint a, uint b, uint c, uint d) {
  float u = max(u01(a, b, c, d), 1.0 / 16777216.0);
  float v = u01(a, b, c, d + 1u);
  return sqrt(-2.0 * log(u)) * cos(6.283185307179586 * v);
}
`;

/** What the deck's own passes need of a generation: its numbers, and the hash's salt. */
const DECKU = `
uniform uint uSeed;
uniform uint uG;
uniform uint uNF;
uniform float uF;
uniform float uWear;
uniform float uDrops;     // factors on the rates of dropouts and FM clicks (1; raised on a struck frame)
uniform float uClicks;
uint salt(uint p) { return ((uSeed & 0xffffu) << 16) | ((uG & 0xffu) << 8) | p; }
// the dropout on a row: x start, x end, depth (start < 0: none)
vec3 dropOf(int r) {
  float rate = ${num(DECK.dropRate)} * uDrops * (0.4 + 2.0 * uWear) * uF / 240.0;
  if (u01(0u, uint(r), uNF, salt(${P.DROP}u)) >= rate) return vec3(-1.0, -1.0, 0.0);
  float d0 = floor(u01(1u, uint(r), uNF, salt(${P.DSTART}u)) * ${num(W)});
  float len = max(4.0, floor(-log(max(u01(2u, uint(r), uNF, salt(${P.DLEN}u)), 1e-4)) * ${num(DECK.dropLen * US)} + 0.5));
  return vec3(d0, d0 + len, 0.35 + 0.65 * u01(3u, uint(r), uNF, salt(${P.DDEPTH}u)));
}
bool lost(int r, int x) {
  vec3 d = dropOf(r);
  return d.x >= 0.0 && d.z > ${num(DECK.docAt)} && float(x) >= d.x + ${num(DECK.docDelay)} && float(x) < d.y;
}
`;

/** IN: each sample of each line is the picture under it, through the read-out's aperture. */
export const DUB_IN = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uScale;    // pixels of the source to a pixel of a 1600 x 1200 picture, across and down
uniform int uTurned;
uniform vec3 uGeo;      // row pitch, sample pitch, origin of the line (1600 x 1200 pixels)
uniform vec2 uAp;       // the aperture's sigma: along the line (samples), across it (rows)
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  ivec2 sz = textureSize(uSrc, 0);
  float a = uGeo.z + (float(t.x) + 0.5) * uGeo.y, b = (float(t.y) + 0.5) * uGeo.x;
  vec2 c = (uTurned == 1 ? vec2(b, a) : vec2(a, b)) * uScale;
  float sA = uAp.x * uGeo.y, sR = uAp.y * uGeo.x;
  vec2 sg = (uTurned == 1 ? vec2(sR, sA) : vec2(sA, sR)) * uScale;
  int j0 = int(ceil(c.y - 0.5 - 3.0 * sg.y)), j1 = int(floor(c.y - 0.5 + 3.0 * sg.y));
  int i0 = int(ceil(c.x - 0.5 - 3.0 * sg.x)), i1 = int(floor(c.x - 0.5 + 3.0 * sg.x));
  vec3 acc = vec3(0.0);
  float n = 0.0;
  for (int j = j0; j <= j1; j++) {
    float dy = (float(j) + 0.5 - c.y) / sg.y;
    float wy = exp(-0.5 * dy * dy);
    for (int i = i0; i <= i1; i++) {
      float dx = (float(i) + 0.5 - c.x) / sg.x;
      float w = wy * exp(-0.5 * dx * dx);
      n += w;
      if (i < 0 || j < 0 || i >= sz.x || j >= sz.y) continue;
      acc += w * texelFetch(uSrc, ivec2(i, j), 0).rgb;
    }
  }
  vec3 c3 = acc / max(n, 1e-6);
  o = vec4(dot(c3, vec3(0.299, 0.587, 0.114)), dot(c3, vec3(0.5959, -0.2746, -0.3213)), dot(c3, vec3(0.2115, -0.5227, 0.3112)), 1.0);
}`;

export type DubShaders = { IN: string; IQ: string; A: string; B1: string; B2: string; C: string; OUT: string };

export const dubShaders = (T: Tables = tables()): DubShaders => {
  const IQ = `${HEAD}
uniform sampler2D uS;
${arr("KI", T.IQ.w[0])}
${arr("KQ", T.IQ.w[1])}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  float i = 0.0, q = 0.0;
  for (int j = 0; j < ${T.IQ.w[0].length}; j++) {
    int xx = t.x + (${T.IQ.lo}) + j;
    if (xx < 0 || xx >= TW) continue;
    vec4 v = texelFetch(uS, ivec2(xx, t.y), 0);
    i += KI[j] * v.y;
    q += KQ[j] * v.z;
  }
  o = vec4(texelFetch(uS, t, 0).x, i, q, 0.0);
}`;

  const A = `${HEAD}${DECKU}
uniform sampler2D uS;
uniform float uMismatch;
uniform float uNoise;
uniform int uSwitch;
${arr("KY", T.A.w[0])}
${arr("KB", T.A.w[1])}
${arr("KC", T.A.w[2])}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  int x = t.x, r = t.y;
  int base = 2 * (r >> 1) + 3 * (r & 1) + 2 * int(uNF);
  float y1 = 0.0, b = 0.0, ci = 0.0, cq = 0.0;
  for (int j = 0; j < ${T.A.w[0].length}; j++) {
    int xx = x + (${T.A.lo}) + j;
    if (xx < 0 || xx >= TW) continue;
    vec4 v = texelFetch(uS, ivec2(xx, r), 0);
    int q = (base + xx) & 3;
    float c = q == 0 ? 1.0 : (q == 2 ? -1.0 : 0.0);
    float s = q == 1 ? 1.0 : (q == 3 ? -1.0 : 0.0);
    float comp = v.x + v.y * c + v.z * s;
    y1 += KY[j] * comp;
    b += KB[j] * comp;
    ci += KC[j] * 2.0 * comp * c;
    cq += KC[j] * 2.0 * comp * s;
  }
  vec4 sig = texelFetch(uS, t, 0);
  uint X = uint(x + 1024), R = uint(r);
  float env = (r >> 1) + 21 == uSwitch ? ${num(DECK.switchEnv)} : 1.0;
  vec3 drop = dropOf(r);
  float Y1 = sig.x + uF * (y1 - sig.x);
  float B = uF * b;
  float cB = B / (1.0 + abs(B) / ${num(DECK.subKnee)});
  float En = Y1 + cB;
  float Ec = clamp(En, ${num(DECK.darkClip)}, ${num(DECK.whiteClip)});
  float bd = max(Ec - ${num(DECK.bendFrom)}, 0.0);
  float bend = ${num(DECK.whiteBend / (1 - DECK.bendFrom) ** 2)} * bd * bd;
  float e = Ec - En - uF * bend + uMismatch * (cB - B) * uF;
  bool inDrop = drop.x >= 0.0 && float(x) >= drop.x && float(x) < drop.y;
  float cut = inDrop ? 1.0 - drop.z : 1.0;
  float A = exp(-${num(DECK.headRoll)} * (1.0 + uWear) * max(Ec - 0.2, 0.0)) * env * cut;
  float wn = gauss(X, R, uNF, salt(${P.W}u)), wp = gauss(X - 1u, R, uNF, salt(${P.W}u));
  e += uF * (${num(DECK.fmNoise)} * uNoise / max(A, 0.08)) * (wn - wp) * 0.7071;
  // the threshold: clicks start as the carrier falls under 0.42 and are at their most by 0.1 (written out: smoothstep must rise)
  float th = clamp((A - 0.42) / (0.1 - 0.42), 0.0, 1.0);
  float pc = ${num(DECK.clickRate)} * uClicks * th * th * (3.0 - 2.0 * th) * uF;
  if (u01(X, R, uNF, salt(${P.CLICK}u)) < pc) {
    bool toBlack = u01(X, R, uNF, salt(${P.CSIGN}u)) < (Ec > 0.35 ? 0.85 : 0.15);
    float u = u01(X, R, uNF, salt(${P.CCYC}u));
    float cycles = A >= ${num(DECK.clickDeep)} ? 1.0 : (u < 0.75 ? 1.0 : (u < 0.93 ? 2.0 : 3.0));
    e += (toBlack ? -1.0 : 1.0) * ${num(FS / DECK.fPerUnit)} * cycles * (0.7 + 0.3 * u01(X, R, uNF, salt(${P.CAMP}u)));
  }
  if (inDrop && drop.z > ${num(DECK.docAt)} && float(x) < drop.x + ${num(DECK.docDelay)}) e += uF * gauss(X, R, uNF, salt(${P.DNOISE}u));
  float I = sig.y + uF * (ci - sig.y), Q = sig.z + uF * (cq - sig.z);
  float m = length(vec2(I, Q));
  if (m > ${num(DECK.chromaLimit)}) {
    float k = (${num(DECK.chromaLimit)} + 0.25 * tanh((m - ${num(DECK.chromaLimit)}) / 0.25)) / m;
    I *= 1.0 + uF * (k - 1.0);
    Q *= 1.0 + uF * (k - 1.0);
  }
  float cn = uF * ${num(DECK.chromaNoise)} * uNoise / max(env * cut, 0.15);
  o = vec4(Y1, e, I + cn * gauss(X, R, uNF, salt(${P.NI}u)), Q + cn * gauss(X, R, uNF, salt(${P.NQ}u)));
}`;

  const B1 = `${HEAD}
uniform sampler2D uS;
uniform float uF;
${arr("KD", T.B.w[0])}
${arr("KC", T.B.w[1])}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  float de = 0.0, li = 0.0, lq = 0.0;
  for (int j = 0; j < ${T.B.w[0].length}; j++) {
    int xx = t.x + (${T.B.lo}) + j;
    if (xx < 0 || xx >= TW) continue;
    vec4 v = texelFetch(uS, ivec2(xx, t.y), 0);
    de += KD[j] * v.y;
    li += KC[j] * v.z;
    lq += KC[j] * v.w;
  }
  vec4 v = texelFetch(uS, t, 0);
  o = vec4(v.x + de, v.z + uF * (li - v.z), v.w + uF * (lq - v.w), 0.0);
}`;

  const B2 = `${HEAD}${DECKU}
uniform sampler2D uS;
uniform sampler2D uTB;
uniform float uLate;
uniform float uHue;
uniform float uCg;
float cum(int r) { return texelFetch(uTB, ivec2(r, int(uG)), 0).r; }
vec4 lin(int r, float x) {
  float x0 = floor(x);
  int a = clamp(int(x0), 0, TW - 1), b = clamp(int(x0) + 1, 0, TW - 1);
  return mix(texelFetch(uS, ivec2(a, r), 0), texelFetch(uS, ivec2(b, r), 0), x - x0);
}
vec2 comb(int r, float x) {
  int up = r >= 2 ? r - 2 : r;
  float dT = cum(r) - cum(up);
  return (1.0 - 0.5 * uF) * lin(r, x - uLate).yz + 0.5 * uF * lin(up, x - uLate + dT).yz;
}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  int x = t.x, r = t.y;
  float y = texelFetch(uS, t, 0).x;
  vec2 iq = comb(r, float(x));
  if (r >= 2 && lost(r, x)) {
    int rr = r - 2;
    float xx = float(x) + cum(r) - cum(r - 2);
    for (int k = 0; k < 7; k++) {
      if (rr < 2 || !lost(rr, int(floor(xx + 0.5)))) break;
      xx += cum(rr) - cum(rr - 2);
      rr -= 2;
    }
    y = lin(rr, xx).x;
    iq = comb(rr, xx);
  }
  float ch = cos(uHue), sh = sin(uHue);
  o = vec4(y, uCg * (iq.x * ch - iq.y * sh), uCg * (iq.x * sh + iq.y * ch), 0.0);
}`;

  const C = `${HEAD}
uniform sampler2D uS;
uniform float uF;
uniform float uSharp;
uniform float uGain;
uniform float uBlack;
${arr("K0", T.C.w[0])}
${arr("K1", T.C.w[1])}
${arr("KH", T.C.w[2])}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  float l = 0.0, hf = 0.0;
  for (int j = 0; j < ${T.C.w[0].length}; j++) {
    int xx = t.x + (${T.C.lo}) + j;
    if (xx < 0 || xx >= TW) continue;
    float v = texelFetch(uS, ivec2(xx, t.y), 0).x;
    l += (K0[j] + uSharp * K1[j]) * v;
    hf += KH[j] * v;
  }
  vec4 s = texelFetch(uS, t, 0);
  float y = l - ${num(DECK.nrAmount)} * clamp(hf, -${num(DECK.nrCore)}, ${num(DECK.nrCore)});
  y = y * uGain + uBlack;
  o = vec4(s.x + uF * (y - s.x), s.y, s.z, 0.0);
}`;

  // OUT: each line where the television put it; each field a picture of its own, its lines joined by a cubic; the two added
  const OUT = `${HEAD}
uniform sampler2D uS;
uniform sampler2D uTB;
uniform int uShown;
uniform vec2 uScale;    // pixels of this buffer to a pixel of a 1600 x 1200 picture, across and down
uniform int uTurned;
uniform vec3 uGeo;
uniform int uLuma;      // 1: the luma alone, as it is (not turned into RGB, not clipped), for an instrument that reads it
vec4 cr(float t) { return vec4(((-t + 2.0) * t - 1.0) * t * 0.5, ((3.0 * t - 5.0) * t * t + 2.0) * 0.5, ((-3.0 * t + 4.0) * t + 1.0) * t * 0.5, (t - 1.0) * t * t * 0.5); }
vec3 line(int r, float s) {
  float x = s - texelFetch(uTB, ivec2(r, uShown), 0).r;
  float x0 = floor(x);
  vec4 w = cr(x - x0);
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    int xx = int(x0) - 1 + k;
    if (xx < 0 || xx >= TW) continue;
    acc += w[k] * texelFetch(uS, ivec2(xx, r), 0).xyz;
  }
  return acc;
}
void main() {
  vec2 p = gl_FragCoord.xy / uScale;
  vec2 ab = uTurned == 1 ? p.yx : p;
  float s = (ab.x - uGeo.z) / uGeo.y - 0.5, rc = ab.y / uGeo.x - 0.5;
  vec3 yiq = vec3(0.0);
  for (int fd = 0; fd < 2; fd++) {
    float kc = (rc - float(fd)) / 2.0, k0 = floor(kc);
    vec4 w = cr(kc - k0);
    for (int k = 0; k < 4; k++) {
      int ln = clamp(int(k0) - 1 + k, 0, TH / 2 - 1);
      yiq += 0.5 * w[k] * line(2 * ln + fd, s);
    }
  }
  if (uLuma == 1) {
    o = vec4(yiq.x, 0.0, 0.0, 1.0);
    return;
  }
  vec3 c = vec3(yiq.x + 0.956 * yiq.y + 0.619 * yiq.z, yiq.x - 0.272 * yiq.y - 0.647 * yiq.z, yiq.x - 1.106 * yiq.y + 1.703 * yiq.z);
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

  return { IN: DUB_IN, IQ, A, B1, B2, C, OUT };
};

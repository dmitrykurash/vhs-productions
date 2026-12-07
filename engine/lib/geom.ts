/** Parametric geometry for the micrographics. Everything here returns SVG path data. */

export type Ray = {
  /** Direction in degrees, clockwise from +x (SVG space, y down). */
  angle: number;
  /** Length from the centre to the tip. */
  len: number;
  cap?: "round" | "flat";
};

type StarOpts = {
  cx: number;
  cy: number;
  /** Half the stroke width of every ray. */
  w: number;
  /** How far the webbing between neighbouring rays climbs up each ray, measured from the centre. */
  a: number;
  rays: Ray[];
};

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * A burst of rays whose inner corners are filled with circular fillets: the shape
 * family of the eye-star, the four-point star and every cross junction in the artwork.
 * Rays can grow one by one (len) and the body can swell (a) with no change of topology.
 */
export const starPath = ({ cx, cy, w, a, rays }: StarOpts): string => {
  const rs = [...rays].sort((p, q) => p.angle - q.angle);
  const n = rs.length;
  if (n === 0) return "";
  const pt = (i: number, side: number, t: number): [number, number] => {
    const th = rad(rs[i].angle);
    const ux = Math.cos(th), uy = Math.sin(th);
    return [cx + ux * t - side * w * uy, cy + uy * t + side * w * ux];
  };
  const reach = (i: number) => Math.max(w * 0.5, Math.min(a, rs[i].len));
  let d = "";
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const r = rs[i];
    const len = Math.max(r.len, reach(i));
    const ai = reach(i);
    const p0 = pt(i, -1, ai);
    d += i === 0 ? `M${f(p0[0])} ${f(p0[1])}` : "";
    if (r.cap === "flat" || len - w <= ai) {
      const t1 = pt(i, -1, len), t2 = pt(i, 1, len);
      d += `L${f(t1[0])} ${f(t1[1])}L${f(t2[0])} ${f(t2[1])}`;
    } else {
      const t1 = pt(i, -1, len - w), t2 = pt(i, 1, len - w);
      d += `L${f(t1[0])} ${f(t1[1])}A${f(w)} ${f(w)} 0 0 1 ${f(t2[0])} ${f(t2[1])}`;
    }
    const p1 = pt(i, 1, ai);
    d += `L${f(p1[0])} ${f(p1[1])}`;
    // valley to the next ray: a circular fillet tangent to both edges
    let phi = rs[j].angle - r.angle;
    if (phi <= 0) phi += 360;
    const aj = reach(j);
    const p3 = pt(j, -1, aj);
    if (phi >= 179.5) {
      d += `L${f(p3[0])} ${f(p3[1])}`;
    } else {
      const ph = rad(phi);
      const k = (4 / 3) * Math.tan((Math.PI - ph) / 4) * Math.tan(ph / 2);
      const thi = rad(r.angle), thj = rad(rs[j].angle);
      const hi = k * ai, hj = k * aj;
      const c1: [number, number] = [p1[0] - Math.cos(thi) * hi, p1[1] - Math.sin(thi) * hi];
      const c2: [number, number] = [p3[0] - Math.cos(thj) * hj, p3[1] - Math.sin(thj) * hj];
      d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p3[0])} ${f(p3[1])}`;
    }
  }
  return d + "Z";
};

/** Circle as four cubic segments, so its anchors and handles can be shown. */
export const circlePath = (cx: number, cy: number, r: number): string => {
  const k = 0.5522847498 * r;
  return (
    `M${f(cx)} ${f(cy - r)}` +
    `C${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)}` +
    `C${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)}` +
    `C${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)}` +
    `C${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)}Z`
  );
};

export const ellipsePath = (cx: number, cy: number, rx: number, ry: number): string => {
  const kx = 0.5522847498 * rx, ky = 0.5522847498 * ry;
  return (
    `M${f(cx)} ${f(cy - ry)}` +
    `C${f(cx + kx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ky)} ${f(cx + rx)} ${f(cy)}` +
    `C${f(cx + rx)} ${f(cy + ky)} ${f(cx + kx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)}` +
    `C${f(cx - kx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ky)} ${f(cx - rx)} ${f(cy)}` +
    `C${f(cx - rx)} ${f(cy - ky)} ${f(cx - kx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)}Z`
  );
};

/** Rounded rectangle whose width can grow from one end (pills, tags, bars). */
export const pillPath = (x: number, y: number, w: number, h: number, r: number): string => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return (
    `M${f(x + rr)} ${f(y)}H${f(x + w - rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(x + w)} ${f(y + rr)}V${f(y + h - rr)}` +
    `A${f(rr)} ${f(rr)} 0 0 1 ${f(x + w - rr)} ${f(y + h)}H${f(x + rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(x)} ${f(y + h - rr)}` +
    `V${f(y + rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(x + rr)} ${f(y)}Z`
  );
};

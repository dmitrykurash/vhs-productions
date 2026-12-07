import React, { useId } from "react";
import { BLEED, BLEED_Y, INK, PLATE_H, PLATE_W, RH, RW } from "../config";

/**
 * Full-plate SVG. Coordinates are design px: the visible frame is 0..1920 by 0..1080 and the
 * drawing continues a little past it on every side (the bleed the lens needs).
 */
export const Stage: React.FC<{ children: React.ReactNode; bg?: string; style?: React.CSSProperties }> = ({ children, bg, style }) => (
  <svg viewBox={`${-BLEED} ${-BLEED_Y} ${PLATE_W} ${PLATE_H}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", backgroundColor: bg, ...style }}>
    {children}
  </svg>
);

/** A rectangle that covers the whole plate, bleed included. */
export const Full: React.FC<React.SVGProps<SVGRectElement>> = (props) => <rect x={-BLEED - 4} y={-BLEED_Y - 4} width={PLATE_W + 8} height={PLATE_H + 8} {...props} />;

/**
 * A sheet of flat colour over whatever is below it, with holes cut in it. The children are the
 * holes: draw them in white. Footage or a photograph under the sheet then shows only through
 * the artwork, which is how type and marks become windows.
 */
export const Cover: React.FC<{ children: React.ReactNode; color?: string; opacity?: number }> = ({ children, color = INK, opacity = 1 }) => {
  const id = `cv${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <>
      <mask id={id} maskUnits="userSpaceOnUse" x={-BLEED - 4} y={-BLEED_Y - 4} width={PLATE_W + 8} height={PLATE_H + 8}>
        <Full fill="#fff" />
        <g fill="#000" stroke="none">
          {children}
        </g>
      </mask>
      <Full fill={color} opacity={opacity} mask={`url(#${id})`} />
    </>
  );
};

/** Zoom toward a point: at p=0 nothing changes, at p=1 the point sits at the frame centre scaled by z. */
export const zoomTo = (cx: number, cy: number, z: number, p: number, rot = 0) => {
  const s = 1 + (z - 1) * p;
  const tx = cx + (RW / 2 - cx) * p, ty = cy + (RH / 2 - cy) * p;
  return `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${(rot * p).toFixed(3)}) scale(${s.toFixed(4)}) translate(${-cx} ${-cy})`;
};

export const CX = RW / 2;
export const CY = RH / 2;

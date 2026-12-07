import React, { createContext, useContext } from "react";
import { AbsoluteFill } from "remotion";
import { H, W } from "../square";
import { hash } from "../../../../engine/lib/rand";

/** Where the camera is and what it is focused on. Distances are in px along the lens axis. */
export type Cam = {
  /** Sideways and vertical position: planes at different depths slide against each other. */
  x: number;
  y: number;
  /** How far the camera has travelled forward. */
  z: number;
  /** Depth that is perfectly sharp. */
  focus: number;
  /** How quickly things soften away from the focus depth (0 = everything sharp). */
  aperture: number;
};

export const CAM0: Cam = { x: 0, y: 0, z: 0, focus: 0, aperture: 0 };
const FOCAL = 1500;
const CamContext = createContext<Cam>(CAM0);

export const Camera: React.FC<{ cam: Cam; children: React.ReactNode }> = ({ cam, children }) => <CamContext.Provider value={cam}>{children}</CamContext.Provider>;

/** Size and blur of something at depth z as seen by the camera. */
export const project = (cam: Cam, z: number) => {
  const dist = FOCAL + z - cam.z;
  const scale = dist > 40 ? FOCAL / dist : FOCAL / 40;
  const blur = (cam.aperture * Math.abs(z - cam.focus)) / 100;
  return { scale, blur, behind: dist <= 40 };
};

/**
 * One plane of the scene at depth z (0 = the subject, positive = further away, negative = closer).
 * It is scaled and shifted by true perspective and softened by its distance from the focus depth,
 * so a camera move produces parallax and a focus pull reads as a real lens.
 */
export const Plane: React.FC<{ z: number; children: React.ReactNode; opacity?: number }> = ({ z, children, opacity = 1 }) => {
  const cam = useContext(CamContext);
  const { scale, blur, behind } = project(cam, z);
  if (behind) return null;
  return (
    <AbsoluteFill
      style={{
        transformOrigin: "50% 50%",
        transform: `translate(${(-cam.x * scale).toFixed(2)}px, ${(-cam.y * scale).toFixed(2)}px) scale(${scale.toFixed(5)})`,
        filter: blur > 0.3 ? `blur(${blur.toFixed(2)}px)` : undefined,
        opacity,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/**
 * Out-of-focus specks floating in the air between the camera and the subject and far behind it.
 * They are the only thing in the frame besides the subject; their job is to give the eye depth.
 */
export const Motes: React.FC<{ t: number; seed?: number; color?: string; count?: number; depths?: number[] }> = ({ t, seed = 1, color = "#ffffff", count = 16, depths = [-620, -360, 520, 1100] }) => {
  return (
    <>
      {depths.map((z, li) => (
        <Plane key={z} z={z}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
            {Array.from({ length: count }, (_, i) => {
              const x = hash(i, li, seed) * W * 1.6 - W * 0.3 + Math.sin(t * 0.02 + i) * 30;
              const y = hash(i, li, seed, 2) * H * 1.6 - H * 0.3 - t * (0.4 + hash(i, li, 3) * 0.9);
              const r = 2.5 + hash(i, li, seed, 4) * 6;
              return <circle key={i} cx={x} cy={y} r={r} fill={color} opacity={0.1 + hash(i, li, seed, 5) * 0.35} />;
            })}
          </svg>
        </Plane>
      ))}
    </>
  );
};

/**
 * Gives flat artwork thickness: the drawing is repeated in slices that step away along a tilt
 * direction and darken with depth, so the mark reads as a solid slab seen from an angle.
 * Animate tilt to turn the slab.
 */
export const Extrude: React.FC<{ slices?: number; tilt: [number, number]; depth?: number; side: (i: number, k: number) => React.ReactNode; face: React.ReactNode }> = ({ slices = 14, tilt, depth = 1, side, face }) => (
  <>
    {Array.from({ length: slices }, (_, n) => {
      const i = slices - n; // furthest slice first
      const k = i / slices;
      return (
        <g key={i} transform={`translate(${(tilt[0] * i * depth).toFixed(2)} ${(tilt[1] * i * depth).toFixed(2)})`}>
          {side(i, k)}
        </g>
      );
    })}
    {face}
  </>
);

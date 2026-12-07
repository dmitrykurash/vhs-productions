import React, { useId, useMemo } from "react";
import { AbsoluteFill } from "remotion";
import { H, INK, W } from "../square";
import { mulberry32 } from "../../../../engine/lib/rand";

export type Tear = {
  /** Largest horizontal displacement in px. */
  amt: number;
  /** New value = new band layout. Change it per frame for a live glitch. */
  seed: number;
  /** Roughly how many bands fit the frame height. */
  bands?: number;
};

type Props = {
  /**
   * Lens chromatic aberration, as a fraction of the frame (0.01 = red is magnified 2% more than blue).
   * It grows from the centre to the edges and the fringes are soft, the way a real lens smears colour.
   */
  aberration?: number;
  tear?: Tear | null;
  /** Photographic negative of everything inside. */
  invert?: boolean;
  /** 0..1 glow around bright areas, like light scattering inside the glass. */
  bloom?: number;
  /** Blur in px over the whole picture: a focus pull. */
  defocus?: number;
  background?: string;
  /** Drawn on top of the picture after the lens, e.g. film grain and paper wear. */
  overlay?: React.ReactNode;
  children: React.ReactNode;
};

const ONLY = {
  r: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
  g: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
  b: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
};
const OPAQUE = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1";

/**
 * Finishing pass over the whole frame.
 *
 * Aberration is built like a lens does it: the picture is split into red, green and blue,
 * each colour is magnified by a slightly different amount about the centre, the outer two are
 * softened, and the three are added back together. Nothing is shifted sideways, so there are
 * no hard coloured lines at the frame edges.
 */
export const PostFX: React.FC<Props> = ({ aberration = 0, tear, invert = false, bloom = 0, defocus = 0, background = INK, overlay, children }) => {
  const id = `fx${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const hasCA = aberration > 0.0004;
  const hasTear = !!tear && Math.abs(tear.amt) > 0.5;

  // A short table gives a few chunky bands instead of many hairline slivers.
  const table = useMemo(() => {
    if (!hasTear || !tear) return "";
    const rnd = mulberry32(Math.round(tear.seed * 7919) + 13);
    return Array.from({ length: 7 }, (_, i) => (i % 2 === 1 ? (rnd() < 0.5 ? 0.12 + rnd() * 0.2 : 0.68 + rnd() * 0.2) : 0.5).toFixed(3)).join(" ");
  }, [hasTear, tear]);
  const fy = ((tear?.bands ?? 7) / H).toFixed(5);

  const lensFilter = [bloom > 0.01 ? `url(#${id}glow)` : "", defocus > 0.3 ? `blur(${defocus.toFixed(2)}px)` : ""].filter(Boolean).join(" ");

  const plate = (
    <AbsoluteFill style={{ backgroundColor: background }}>{children}</AbsoluteFill>
  );

  const picture = hasCA ? (
    <AbsoluteFill style={{ isolation: "isolate", backgroundColor: "#000" }}>
      {(["r", "g", "b"] as const).map((ch, i) => {
        const scale = 1 + aberration * (2 - i);
        const soft = ch === "g" ? 0 : aberration * W * (ch === "r" ? 0.3 : 0.42);
        return (
          <AbsoluteFill
            key={ch}
            style={{
              mixBlendMode: "screen",
              filter: `url(#${id}${ch})${soft > 0.2 ? ` blur(${soft.toFixed(2)}px)` : ""}`,
              transform: `scale(${scale.toFixed(5)})`,
            }}
          >
            {plate}
          </AbsoluteFill>
        );
      })}
    </AbsoluteFill>
  ) : (
    plate
  );

  return (
    <AbsoluteFill style={{ filter: invert ? "invert(1)" : undefined, backgroundColor: background }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          {hasCA
            ? (["r", "g", "b"] as const).map((ch) => (
                <filter key={ch} id={`${id}${ch}`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                  <feColorMatrix type="matrix" values={ONLY[ch]} />
                </filter>
              ))
            : null}
          {bloom > 0.01 ? (
            <filter id={`${id}glow`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation="26" result="soft" />
              <feColorMatrix in="soft" type="matrix" values={`${bloom} 0 0 0 0  0 ${bloom} 0 0 0  0 0 ${bloom} 0 0  0 0 0 1 0`} result="glow" />
              <feBlend in="SourceGraphic" in2="glow" mode="screen" />
            </filter>
          ) : null}
          {hasTear && tear ? (
            <filter id={`${id}t`} x="0" y="0" width="100%" height="100%" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency={`0.00001 ${fy}`} numOctaves={1} seed={Math.round(tear.seed)} result="n0" />
              <feColorMatrix in="n0" type="matrix" values={OPAQUE} result="n1" />
              <feComponentTransfer in="n1" result="map">
                <feFuncR type="discrete" tableValues={table} />
                <feFuncG type="discrete" tableValues="0.5" />
              </feComponentTransfer>
              <feDisplacementMap in="SourceGraphic" in2="map" scale={tear.amt * 2} xChannelSelector="R" yChannelSelector="G" />
            </filter>
          ) : null}
        </defs>
      </svg>
      {/* slightly enlarged while tearing so displaced bands never pull in the frame edge */}
      <AbsoluteFill style={hasTear ? { filter: `url(#${id}t)`, transform: "scale(1.09, 1.0)" } : undefined}>
        {/* the lens: glow and focus act on the picture, before grain and wear are laid over it */}
        <AbsoluteFill style={lensFilter ? { filter: lensFilter } : undefined}>{picture}</AbsoluteFill>
        {overlay}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

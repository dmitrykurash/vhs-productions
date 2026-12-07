import React from "react";
import { FACES, TONES, svgOf, type Face } from "./cassette-shapes";

/**
 * The site's mark: a classic VHS cassette turning slowly beside the wordmark. A real box, not a
 * picture: six faces in a cassette's proportions (187 x 103 x 25 mm), each an element placed in 3D by
 * the stylesheet (.cassette: the perspective; .cassette-body: preserve-3d, the tilt and the turn, a CSS
 * animation; .cassette-face: one side each, its back hidden). Nothing runs per frame and nothing is
 * drawn by script: each face is an inline SVG of its shapes (cassette-shapes.ts), and the browser turns
 * the lot itself. Decoration only: hidden from assistive
 * tech, nothing in it to focus, no pointer.
 *
 * Each shape carries its role (data-role) and its fill as a style, so that the label's cream can be a
 * custom property of the stylesheet (--cass-label).
 */

const Drawing: React.FC<{ face: Face }> = ({ face }) => (
  <svg viewBox={`0 0 ${face.w} ${face.h}`} width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    {face.shapes.map((s, i) => {
      const { tag, attrs } = svgOf(s);
      return React.createElement(tag, { key: i, ...attrs, style: { fill: TONES[s.tone] }, "data-role": s.role });
    })}
  </svg>
);

const NAMES = Object.keys(FACES) as (keyof typeof FACES)[];

export const Cassette: React.FC = () => (
  <span className="cassette" aria-hidden="true" data-cassette="">
    <span className="cassette-body">
      {NAMES.map((name) => (
        <span key={name} className={`cassette-face cassette-${name}`} data-face={name}>
          <Drawing face={FACES[name]} />
        </span>
      ))}
    </span>
  </span>
);

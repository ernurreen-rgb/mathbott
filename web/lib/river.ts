// Geometry for the river that links lesson nodes on the module page (ModuleLessonJourney).
// Pure functions: the component measures node centres and draws what this returns.

export type RiverPoint = { x: number; y: number };

export type RiverDecoration =
  | { kind: "glyph"; x: number; y: number; glyph: string; delay: number }
  | { kind: "stone"; x: number; y: number; size: number }
  | { kind: "lily"; x: number; y: number; size: number; turn: number };

export type RiverGeometry = {
  /** SVG path data through every node, from `top` to `bottom`. */
  d: string;
  /** Distance along the path to each node centre, in px. */
  nodeLengths: number[];
  totalLength: number;
  decorations: RiverDecoration[];
};

export type RiverOptions = {
  /** y where the river starts (may be negative to tuck under the section banner). */
  top: number;
  /** y where the river ends. */
  bottom: number;
  /** Sideways swing of each bend, in px. */
  amplitude: number;
  /** Width of the water, used to place stones on the bank. */
  width: number;
  /** Varies the bend direction and decorations between sections. */
  seed: number;
  /** Leave the water before this node clear of decorations (the boat waits there). */
  clearBefore?: number;
};

type Segment = [RiverPoint, RiverPoint, RiverPoint, RiverPoint];

const GLYPHS = ["α", "π", "θ", "β", "φ"];

const round = (value: number) => Math.round(value * 10) / 10;

export function pointOnSegment(segment: Segment, t: number): RiverPoint {
  const m = 1 - t;
  const a = m * m * m;
  const b = 3 * m * m * t;
  const c = 3 * m * t * t;
  const e = t * t * t;
  return {
    x: a * segment[0].x + b * segment[1].x + c * segment[2].x + e * segment[3].x,
    y: a * segment[0].y + b * segment[1].y + c * segment[2].y + e * segment[3].y,
  };
}

function segmentLength(segment: Segment, steps = 32): number {
  let length = 0;
  let previous = segment[0];
  for (let i = 1; i <= steps; i++) {
    const point = pointOnSegment(segment, i / steps);
    length += Math.hypot(point.x - previous.x, point.y - previous.y);
    previous = point;
  }
  return length;
}

export function buildRiver(nodes: RiverPoint[], options: RiverOptions): RiverGeometry | null {
  if (nodes.length === 0) return null;
  const seed = Math.abs(Math.trunc(options.seed));
  const points: RiverPoint[] = [
    { x: nodes[0].x, y: Math.min(options.top, nodes[0].y) },
    ...nodes,
    { x: nodes[nodes.length - 1].x, y: Math.max(options.bottom, nodes[nodes.length - 1].y) },
  ];

  // Each segment bends to one side and the next to the other, so the river meanders
  // and crosses every node centre.
  const segments: Segment[] = [];
  const sides: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    const side = (i + seed) % 2 === 0 ? 1 : -1;
    const half = (to.y - from.y) / 2;
    const swing = options.amplitude * side;
    segments.push([
      from,
      { x: from.x + swing, y: from.y + half },
      { x: to.x + swing, y: to.y - half },
      to,
    ]);
    sides.push(side);
  }

  const first = segments[0][0];
  const d = [
    `M${round(first.x)} ${round(first.y)}`,
    ...segments.map(
      ([, c1, c2, end]) =>
        `C${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(end.x)} ${round(end.y)}`
    ),
  ].join(" ");

  const lengths = segments.map((segment) => segmentLength(segment));
  const nodeLengths: number[] = [];
  let travelled = 0;
  for (let i = 0; i < nodes.length; i++) {
    travelled += lengths[i];
    nodeLengths.push(round(travelled));
  }
  const totalLength = round(lengths.reduce((sum, value) => sum + value, 0));

  // One quiet decoration per gap between two lessons, plus one past the last lesson.
  const decorations: RiverDecoration[] = [];
  for (let i = 1; i < segments.length; i++) {
    if (i === options.clearBefore) continue;
    const middle = pointOnSegment(segments[i], 0.5);
    const side = sides[i];
    const pick = (i + seed) % 3;
    if (pick === 0) {
      decorations.push({
        kind: "glyph",
        x: round(middle.x),
        y: round(middle.y),
        glyph: GLYPHS[(i + seed) % GLYPHS.length],
        delay: round(((i * 0.7) % 2.4) * 10) / 10,
      });
    } else if (pick === 1) {
      decorations.push({
        kind: "stone",
        x: round(middle.x + side * (options.width / 2 + 8)),
        y: round(middle.y),
        size: options.width > 40 ? 9 : 6,
      });
    } else {
      decorations.push({
        kind: "lily",
        x: round(middle.x - side * options.width * 0.22),
        y: round(middle.y + 6),
        size: options.width > 40 ? 8 : 6,
        turn: (i * 47 + seed * 31) % 360,
      });
    }
  }

  return { d, nodeLengths, totalLength, decorations };
}

/**
 * Where the boat waits and where it sails in from. It waits just upstream of the current
 * lesson (the lessons before it are finished and have no circle on the river) and sails in
 * from further upstream, never from before the river starts.
 */
export function boatStops(
  river: RiverGeometry,
  activeIndex: number,
  gap: number
): { from: number; park: number } | null {
  if (activeIndex < 0 || activeIndex >= river.nodeLengths.length) return null;
  const park = Math.max(0, river.nodeLengths[activeIndex] - gap);
  const from = Math.max(0, park - 96);
  return { from: round(from), park: round(park) };
}

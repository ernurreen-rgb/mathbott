"use client";

import { useEffect, useState, type CSSProperties, type RefObject } from "react";

import {
  boatSailSeconds,
  boatStops,
  buildRiver,
  type BoatStart,
  type RiverDecoration,
  type RiverGeometry,
} from "@/lib/river";
import styles from "./ModuleLessonJourney.module.css";

type LessonRiverProps = {
  /** The lesson list; its `[data-river-node]` elements are the river's stops. */
  trailRef: RefObject<HTMLElement | null>;
  /** Index of the current lesson in this section, or -1 when it is elsewhere. */
  activeIndex: number;
  seed: number;
  /** Set when the student comes back after finishing lessons: the boat sails from there. */
  voyageStart?: BoatStart | null;
};

type Layout = {
  river: RiverGeometry;
  width: number;
  height: number;
  top: number;
  bottom: number;
  water: number;
  boatGap: number;
};

// The list is at least this wide when cards sit on both sides of the river.
const WIDE_TRAIL = 640;
const TOP_OVERLAP = 20;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function measure(trail: HTMLElement, seed: number, activeIndex: number): Layout | null {
  const box = trail.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const nodeEls = Array.from(trail.querySelectorAll<HTMLElement>("[data-river-node]"));
  const nodes = nodeEls.map((node) => {
    const rect = node.getBoundingClientRect();
    return { x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 };
  });
  const wide = box.width >= WIDE_TRAIL;
  const nodeSize = nodeEls[0]?.getBoundingClientRect().height || (wide ? 52 : 46);
  const avgStep =
    nodes.length > 1 ? (nodes[nodes.length - 1].y - nodes[0].y) / (nodes.length - 1) : 104;
  const water = wide ? Math.round(clamp(avgStep * 0.54, 44, 60)) : 32;
  const amplitude = wide ? Math.round(clamp(avgStep * 0.32, 20, 38)) : 8;
  const bottomTail = Math.round(clamp(avgStep * 0.25, 18, 30));
  const top = -TOP_OVERLAP;
  const bottom = box.height + bottomTail;
  const river = buildRiver(nodes, {
    top,
    bottom,
    amplitude,
    width: water,
    seed,
    clearBefore: activeIndex,
  });
  if (!river) return null;
  const boatGap = wide
    ? Math.round(clamp(nodeSize * 0.5 + 22, 44, 66))
    : Math.round(clamp(nodeSize * 0.5 + 18, 38, 52));
  return { river, width: box.width, height: box.height, top, bottom, water, boatGap };
}

function Decoration({ item }: { item: RiverDecoration }) {
  if (item.kind === "glyph") {
    return (
      <text
        x={item.x}
        y={item.y}
        className={styles.riverGlyph}
        style={{ animationDelay: `${item.delay}s` }}
      >
        {item.glyph}
      </text>
    );
  }
  if (item.kind === "stone") {
    const r = item.size;
    return (
      <g>
        <ellipse cx={item.x} cy={item.y + r * 0.35} rx={r * 1.25} ry={r * 0.75} className={styles.riverStone} />
        <ellipse cx={item.x - r * 0.15} cy={item.y} rx={r} ry={r * 0.6} className={styles.riverStoneTop} />
        <ellipse cx={item.x + r * 1.5} cy={item.y + r * 0.7} rx={r * 0.55} ry={r * 0.35} className={styles.riverStoneTop} />
      </g>
    );
  }
  const r = item.size;
  const notch = (22 * Math.PI) / 180;
  const x1 = item.x + r * Math.cos(notch);
  const y1 = item.y - r * Math.sin(notch);
  const y2 = item.y + r * Math.sin(notch);
  return (
    <g transform={`rotate(${item.turn} ${item.x} ${item.y})`}>
      <path
        d={`M${item.x} ${item.y} L${x1} ${y1} A${r} ${r} 0 1 0 ${x1} ${y2} Z`}
        className={styles.riverLily}
      />
      <path d={`M${item.x} ${item.y} L${item.x - r * 0.7} ${item.y}`} className={styles.riverLilyVein} />
    </g>
  );
}

function PaperBoat() {
  return (
    <svg viewBox="0 0 48 36" width="100%" height="100%" focusable="false">
      <ellipse cx="24" cy="33" rx="19" ry="2.6" className={styles.boatRipple} />
      <path
        d="M3 21h42l-7.2 10.2a3 3 0 0 1-2.5 1.3H12.7a3 3 0 0 1-2.5-1.3z"
        className={styles.boatHull}
      />
      <path d="M24 3 24 21H9z" className={styles.boatSail} />
      <path d="M24 3 39 21H24z" className={styles.boatSailShade} />
    </svg>
  );
}

/** A meandering river behind one section's lesson nodes, with a paper boat at the current lesson. */
export default function LessonRiver({ trailRef, activeIndex, seed, voyageStart = null }: LessonRiverProps) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const trail = trailRef.current;
    if (!trail) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setLayout(measure(trail, seed, activeIndex)));
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(trail);
    window.addEventListener("resize", update);
    // Animations pause while the section is off screen.
    const visibility = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      rootMargin: "160px 0px",
    });
    visibility.observe(trail);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("resize", update);
      visibility.disconnect();
    };
  }, [trailRef, seed, activeIndex]);

  if (!layout) return null;
  const { river, width, top, bottom, water } = layout;
  const viewHeight = bottom - top;
  const boat = boatStops(river, activeIndex, layout.boatGap, voyageStart);
  const boatStyle = boat
    ? ({
        offsetPath: `path("${river.d}")`,
        "--boat-from": `${boat.from}px`,
        "--boat-park": `${boat.park}px`,
        "--boat-sail": `${boatSailSeconds(boat.from, boat.park)}s`,
      } as CSSProperties)
    : undefined;

  return (
    <div
      aria-hidden="true"
      className={styles.river}
      data-paused={inView ? undefined : ""}
      data-wide={water > 40 ? "" : undefined}
    >
      <svg
        className={styles.riverSvg}
        style={{ top, height: viewHeight }}
        width={width}
        height={viewHeight}
        viewBox={`0 ${top} ${width} ${viewHeight}`}
        focusable="false"
      >
        <path d={river.d} className={styles.riverBank} strokeWidth={water + 18} />
        <path d={river.d} className={styles.riverWater} strokeWidth={water} />
        <path
          d={river.d}
          className={styles.riverSheen}
          strokeWidth={Math.round(water * 0.28)}
          transform={`translate(${-Math.round(water * 0.17)} 0)`}
        />
        <path d={river.d} className={styles.riverFlow} transform={`translate(${Math.round(water * 0.16)} 0)`} />
        <path
          d={river.d}
          className={`${styles.riverFlow} ${styles.riverFlowSlow}`}
          transform={`translate(${-Math.round(water * 0.2)} 0)`}
        />
        {river.decorations.map((item, index) => (
          <Decoration key={index} item={item} />
        ))}
      </svg>
      {boat && (
        // Keyed by the start, so a new voyage restarts the sail instead of jumping.
        <span
          key={boat.from}
          className={styles.boat}
          style={boatStyle}
          data-voyage={voyageStart === null ? undefined : ""}
        >
          {voyageStart !== null && <span className={styles.boatWake} />}
          <span className={styles.boatBob}>
            <PaperBoat />
          </span>
        </span>
      )}
    </div>
  );
}

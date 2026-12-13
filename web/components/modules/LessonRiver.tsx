"use client";

import { useEffect, useState, type CSSProperties, type RefObject } from "react";

import { boatStops, buildRiver, type RiverDecoration, type RiverGeometry } from "@/lib/river";
import styles from "./ModuleLessonJourney.module.css";

type LessonRiverProps = {
  /** The lesson list; its `[data-river-node]` elements are the river's stops. */
  trailRef: RefObject<HTMLElement | null>;
  /** Index of the current lesson in this section, or -1 when it is elsewhere. */
  activeIndex: number;
  seed: number;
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
const TOP_OVERLAP = 24;
const BOTTOM_TAIL = 48;

function measure(trail: HTMLElement, seed: number, activeIndex: number): Layout | null {
  const box = trail.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const nodes = Array.from(trail.querySelectorAll<HTMLElement>("[data-river-node]")).map((node) => {
    const rect = node.getBoundingClientRect();
    return { x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 };
  });
  const wide = box.width >= WIDE_TRAIL;
  const water = wide ? 60 : 36;
  const top = -TOP_OVERLAP;
  const bottom = box.height + BOTTOM_TAIL;
  const river = buildRiver(nodes, {
    top,
    bottom,
    amplitude: wide ? 38 : 9,
    width: water,
    seed,
    clearBefore: activeIndex,
  });
  if (!river) return null;
  return { river, width: box.width, height: box.height, top, bottom, water, boatGap: wide ? 76 : 58 };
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
export default function LessonRiver({ trailRef, activeIndex, seed }: LessonRiverProps) {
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
    // Animations pause while the section is off screen.
    const visibility = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      rootMargin: "160px 0px",
    });
    visibility.observe(trail);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
    };
  }, [trailRef, seed, activeIndex]);

  if (!layout) return null;
  const { river, width, top, bottom, water } = layout;
  const viewHeight = bottom - top;
  const boat = boatStops(river, activeIndex, layout.boatGap);
  const boatStyle = boat
    ? ({
        offsetPath: `path("${river.d}")`,
        "--boat-from": `${boat.from}px`,
        "--boat-park": `${boat.park}px`,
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
        <span className={styles.boat} style={boatStyle}>
          <span className={styles.boatBob}>
            <PaperBoat />
          </span>
        </span>
      )}
    </div>
  );
}

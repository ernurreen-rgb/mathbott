import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { boatSailSeconds, boatStops, buildRiver, planBoatVoyage, type RiverPoint } from "@/lib/river";

const options = { top: -24, bottom: 600, amplitude: 38, width: 60, seed: 0 };
const nodes: RiverPoint[] = [
  { x: 200, y: 60 },
  { x: 200, y: 200 },
  { x: 200, y: 340 },
  { x: 200, y: 480 },
];

describe("buildRiver", () => {
  it("returns nothing for a section without lessons", () => {
    expect(buildRiver([], options)).toBeNull();
  });

  it("runs from the top through every node centre to the bottom", () => {
    const river = buildRiver(nodes, options)!;
    expect(river.d.startsWith("M200 -24 ")).toBe(true);
    for (const node of nodes) expect(river.d).toContain(`${node.x} ${node.y}`);
    expect(river.d.endsWith("200 600")).toBe(true);
    // One curve into each node plus the tail below the last one.
    expect(river.d.match(/C/g)).toHaveLength(nodes.length + 1);
  });

  it("measures increasing distances to the nodes, all within the river", () => {
    const river = buildRiver(nodes, options)!;
    expect(river.nodeLengths).toHaveLength(nodes.length);
    for (let i = 1; i < river.nodeLengths.length; i++) {
      // A bend is longer than the straight drop between two nodes.
      expect(river.nodeLengths[i] - river.nodeLengths[i - 1]).toBeGreaterThan(140);
    }
    expect(river.totalLength).toBeGreaterThan(river.nodeLengths[nodes.length - 1]);
  });

  it("bends the other way when the seed changes", () => {
    const even = buildRiver(nodes, options)!;
    const odd = buildRiver(nodes, { ...options, seed: 1 })!;
    expect(even.d).not.toBe(odd.d);
    expect(even.d).toContain("C238 ");
    expect(odd.d).toContain("C162 ");
  });

  it("places one decoration per gap and one below the last lesson", () => {
    const river = buildRiver(nodes, options)!;
    expect(river.decorations).toHaveLength(nodes.length);
    for (const item of river.decorations) {
      expect(item.y).toBeGreaterThan(nodes[0].y);
      expect(Math.abs(item.x - 200)).toBeLessThan(80);
    }
  });
});

describe("decorations near the boat", () => {
  it("keeps the water before the current lesson clear", () => {
    const all = buildRiver(nodes, options)!;
    const clear = buildRiver(nodes, { ...options, clearBefore: 2 })!;
    expect(clear.decorations).toHaveLength(all.decorations.length - 1);
    const gapTop = 200;
    const gapBottom = 340;
    expect(clear.decorations.some((item) => item.y > gapTop && item.y < gapBottom)).toBe(false);
  });
});

describe("boatStops", () => {
  const river = buildRiver(nodes, options)!;

  it("has no boat when the current lesson is in another section", () => {
    expect(boatStops(river, -1, 62)).toBeNull();
    expect(boatStops(river, nodes.length, 62)).toBeNull();
  });

  it("waits just upstream of the current lesson and sails in from further up", () => {
    const stops = boatStops(river, 2, 76)!;
    expect(stops.park).toBeCloseTo(river.nodeLengths[2] - 76, 0);
    expect(stops.from).toBeCloseTo(stops.park - 96, 0);
  });

  it("never sails from before the river starts", () => {
    const stops = boatStops(river, 0, 76)!;
    expect(stops.park).toBeCloseTo(river.nodeLengths[0] - 76, 0);
    expect(stops.from).toBe(0);
  });

  it("sails all the way from the lesson it waited at last time", () => {
    const stops = boatStops(river, 3, 76, 1)!;
    expect(stops.from).toBeCloseTo(river.nodeLengths[1] - 76, 0);
    expect(stops.park).toBeCloseTo(river.nodeLengths[3] - 76, 0);
  });

  it("sails from the head of the river when it waited in an earlier section", () => {
    expect(boatStops(river, 2, 76, "head")!.from).toBe(0);
  });

  it("ignores a start that is not upstream of the current lesson", () => {
    expect(boatStops(river, 1, 76, 2)).toEqual(boatStops(river, 1, 76));
    expect(boatStops(river, 1, 76, 1)).toEqual(boatStops(river, 1, 76));
  });

  it("takes longer for a longer sail, within limits", () => {
    expect(boatSailSeconds(0, 96)).toBe(2.4);
    expect(boatSailSeconds(0, 400)).toBeGreaterThan(2.4);
    expect(boatSailSeconds(0, 5000)).toBe(4.2);
  });
});

describe("planBoatVoyage", () => {
  const sections = [
    { id: 1, lessons: [{ id: 10 }, { id: 11 }] },
    { id: 2, lessons: [{ id: 20 }, { id: 21 }, { id: 22 }] },
  ];

  it("plans nothing on the first visit or when the current lesson has not moved", () => {
    expect(planBoatVoyage(sections, null, 21)).toBeNull();
    expect(planBoatVoyage(sections, 21, 21)).toBeNull();
    expect(planBoatVoyage(sections, 21, null)).toBeNull();
  });

  it("sails on within a section from the lesson finished since last time", () => {
    expect(planBoatVoyage(sections, 20, 22)).toEqual({ sectionId: 2, start: 0, finishedLessonId: 20 });
  });

  it("sails in from the head when the student moved on to the next section", () => {
    expect(planBoatVoyage(sections, 11, 20)).toEqual({ sectionId: 2, start: "head", finishedLessonId: 11 });
  });

  it("stays put when the current lesson moved back or the old one is gone", () => {
    expect(planBoatVoyage(sections, 22, 20)).toBeNull();
    expect(planBoatVoyage(sections, 20, 11)).toBeNull();
    expect(planBoatVoyage(sections, 99, 21)).toBeNull();
  });
});

describe("river styles", () => {
  const css = fs.readFileSync(
    path.resolve(__dirname, "../components/modules/ModuleLessonJourney.module.css"),
    "utf8"
  );
  const theme = fs.readFileSync(path.resolve(__dirname, "../app/qarqyn.css"), "utf8");

  it("stops every river animation for people who ask for reduced motion", () => {
    const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const name of [".river", ".riverFlow", ".riverGlyph", ".boat", ".boatBob", ".justDone", ".boatWake"]) {
      expect(block).toContain(name);
    }
    expect(block).toContain("animation: none");
  });

  it("defines every river colour for the light and the dark theme", () => {
    const used = Array.from(new Set(css.match(/--qmu-(?:river|boat)[a-z-]*/g) ?? []));
    expect(used.length).toBeGreaterThan(8);
    const dark = theme.slice(theme.indexOf('[data-theme="dark"]'));
    const light = theme.slice(0, theme.indexOf('[data-theme="dark"]'));
    for (const token of used) {
      expect(light).toContain(`${token}:`);
      expect(dark).toContain(`${token}:`);
    }
  });
});

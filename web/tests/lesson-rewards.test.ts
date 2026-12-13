import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import LessonTaskFooter, { type LessonVerdict } from "@/app/lessons/[id]/_components/LessonTaskFooter";
import MiniLessonSummary from "@/app/lessons/[id]/_components/MiniLessonSummary";
import DonutRing from "@/components/ui/DonutRing";
import { confettiPieces } from "@/lib/celebrate";

const css = readFileSync(join(__dirname, "..", "app", "qarqyn.css"), "utf8");

const noop = () => {};

const summary = (celebrate: boolean, mistakes: number | null = 0) =>
  renderToStaticMarkup(
    createElement(MiniLessonSummary, {
      miniIndex: 2,
      totalTasks: 6,
      mistakes,
      pendingReview: 0,
      primary: { label: "Next", onClick: noop },
      onPrevTask: noop,
      onBackToSection: noop,
      email: null,
      celebrate,
    }),
  );

const footer = (verdict: LessonVerdict) =>
  renderToStaticMarkup(
    createElement(LessonTaskFooter, {
      taskId: 1,
      verdict,
      hasPrev: false,
      canGoNext: true,
      showCheck: true,
      checkDisabled: false,
      checking: false,
      onCheck: noop,
      onNext: noop,
    }),
  );

describe("confetti pieces", () => {
  it("are the same on every render, so server and client markup agree", () => {
    expect(confettiPieces(16, false)).toEqual(confettiPieces(16, false));
    expect(confettiPieces(16, false)).toHaveLength(16);
    expect(confettiPieces(0, true)).toEqual([]);
  });

  it("stay near the trophy", () => {
    for (const piece of confettiPieces(22, true)) {
      expect(Math.hypot(piece.dx, piece.dy)).toBeLessThan(160);
      expect(piece.delay).toBeGreaterThanOrEqual(0);
      expect(piece.delay).toBeLessThan(0.2);
    }
  });

  it("fly further and later for a second, wider wave", () => {
    const near = confettiPieces(10, true);
    const far = confettiPieces(10, true, { spread: 1.5, delay: 0.3 });
    far.forEach((piece, i) => {
      expect(Math.abs(piece.dx)).toBeGreaterThanOrEqual(Math.abs(near[i].dx));
      expect(piece.delay).toBeCloseTo(near[i].delay + 0.3, 2);
    });
  });

  it("are mostly gold after a run without mistakes", () => {
    const gold = confettiPieces(20, true).filter((piece) => piece.color.includes("gold"));
    expect(gold.length).toBeGreaterThanOrEqual(8);
  });
});

describe("mini-lesson summary", () => {
  it("celebrates a mini-lesson finished during this visit", () => {
    const markup = summary(true);
    expect(markup).toContain("qmu-confetti");
    expect(markup.match(/data-shape=/g)).toHaveLength(22);
    expect(markup).toContain("qmu-fill-in");
  });

  it("opens still when the student comes back to a finished mini-lesson", () => {
    const markup = summary(false);
    expect(markup).not.toContain("qmu-confetti");
    expect(markup).not.toContain("qmu-fill-in");
  });

  it("puts the final numbers in the markup, before any counting", () => {
    const markup = summary(true, 2);
    expect(markup).toContain(">6<");
    expect(markup).toContain("4/6");
  });
});

describe("answer verdict footer", () => {
  it("sends sparks only after a right answer checked just now", () => {
    expect(footer("correct")).toContain("qmu-sparkles");
    expect(footer("solved")).not.toContain("qmu-sparkles");
    expect(footer("wrong")).not.toContain("qmu-sparkles");
  });

  it("shakes the mark after a wrong answer", () => {
    expect(footer("wrong")).toContain("qmu-verdict-shake");
    expect(footer("correct")).not.toContain("qmu-verdict-shake");
  });
});

describe("progress ring", () => {
  it("fills from empty only when asked, starting from its full circumference", () => {
    const still = renderToStaticMarkup(createElement(DonutRing, { percent: 40, size: 40, stroke: 4 }));
    const moving = renderToStaticMarkup(createElement(DonutRing, { percent: 40, size: 40, stroke: 4, fillDelayMs: 260 }));
    expect(still).not.toContain("qmu-ring-fill");
    expect(moving).toContain("qmu-ring-fill");
    expect(moving).toContain(`--ring-empty:${2 * Math.PI * 18}`);
    expect(moving).toContain("--fill-delay:260ms");
  });
});

describe("answer and reward styles", () => {
  it("animate only answers checked just now", () => {
    expect(css).toMatch(/\[data-answer-verdict="correct"\] \.qmu-choice\[data-state="correct"\]/);
    expect(css).toMatch(/\[data-answer-verdict="wrong"\] \.qmu-choice\[data-state="wrong"\]/);
  });

  it("switch everything off for reduced motion", () => {
    const blocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    const rewards = blocks.find((block) => block.includes("qmu-confetti"));
    expect(rewards).toBeDefined();
    for (const name of [
      "[data-answer-verdict] .qmu-choice",
      ".qmu-verdict-shake",
      ".qmu-fill-in",
      ".qmu-ring-fill",
      ".qmu-modal-in",
    ]) {
      expect(rewards).toContain(name);
    }
    expect(rewards).toMatch(/animation: none !important/);
    expect(rewards).toMatch(/\.qmu-sparkles,\s*\.qmu-confetti \{\s*display: none;/);
  });
});

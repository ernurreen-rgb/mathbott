import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ModuleLessonJourney from "@/components/modules/ModuleLessonJourney";
import type { LessonSummary, Section } from "@/types";

const lesson = (id: number, order: number, doneMini: number): LessonSummary => ({
  id,
  lesson_number: order + 1,
  title: `Сабақ ${id}`,
  sort_order: order,
  progress: {
    completed: doneMini === 4,
    total_mini_lessons: 4,
    completed_mini_lessons: doneMini,
    progress: doneMini / 4,
  },
});

const section = (id: number, order: number, lessons: LessonSummary[]): Section => ({
  id,
  name: `Бөлім ${id}`,
  sort_order: order,
  lessons,
});

const render = (sections: Section[]) => renderToStaticMarkup(createElement(ModuleLessonJourney, { sections }));

/** The opening tag of each section's lesson list. */
const trails = (markup: string) => [...markup.matchAll(/<ol\s[^>]*>/g)].map(([tag]) => tag);

describe("module lesson journey", () => {
  it("leaves room for the boat when the current lesson opens a section", () => {
    const markup = render([
      section(1, 1, [lesson(10, 0, 1), lesson(11, 1, 0)]),
      section(2, 2, [lesson(20, 0, 0)]),
    ]);
    const [first, second] = trails(markup);
    expect(first).toContain("data-boat-head");
    expect(second).not.toContain("data-boat-head");
  });

  it("adds no extra room when the current lesson is further down", () => {
    const markup = render([section(1, 1, [lesson(10, 0, 4), lesson(11, 1, 2), lesson(12, 2, 0)])]);
    expect(trails(markup)[0]).not.toContain("data-boat-head");
  });

  it("draws no circle on the river for finished lessons", () => {
    const markup = render([section(1, 1, [lesson(10, 0, 4), lesson(11, 1, 0)])]);
    const finished = markup.slice(markup.indexOf('data-status="completed"'), markup.indexOf('data-status="active"'));
    // The finished lesson keeps an empty stop for the river, with nothing drawn in it.
    expect(finished).toMatch(/<span data-river-node=""[^>]*><\/span>/);
    expect(markup).toContain("Бастау");
  });
});

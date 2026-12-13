import { describe, expect, it } from "vitest";
import { selectHeroModuleId } from "@/lib/modules-hero";
import type { Module } from "@/types";

function makeModule(
  id: number,
  name: string,
  progress?: Partial<NonNullable<Module["progress"]>>,
): Module {
  return {
    id,
    name,
    sort_order: id,
    progress: {
      completed: false,
      total_sections: 3,
      completed_sections: 0,
      total_lessons: 30,
      completed_lessons: 0,
      progress: 0,
      ...progress,
    },
  };
}

describe("selectHeroModuleId", () => {
  it("picks the most recently practiced incomplete module over earlier modules in curriculum order", () => {
    const modules = [
      makeModule(1, "Арифметика", { progress: 0.03, last_activity_at: "2026-12-12 10:00:00", last_solution_id: 10 }),
      makeModule(2, "Тригонометрия", { progress: 0.03, last_activity_at: "2026-12-13 14:30:00", last_solution_id: 25 }),
      makeModule(3, "Бөлшектер", { progress: 0.5, last_activity_at: "2026-12-11 09:00:00", last_solution_id: 5 }),
    ];
    expect(selectHeroModuleId(modules)).toBe(2);
  });

  it("uses last_solution_id to break ties within the same second", () => {
    const modules = [
      makeModule(1, "Арифметика", { progress: 0.1, last_activity_at: "2026-12-13 15:00:00", last_solution_id: 41 }),
      makeModule(2, "Тригонометрия", { progress: 0.0, last_activity_at: "2026-12-13 15:00:00", last_solution_id: 42 }),
    ];
    expect(selectHeroModuleId(modules)).toBe(2);
  });

  it("promotes a module with a recent attempt even when lesson progress is still 0%", () => {
    const modules = [
      makeModule(1, "Арифметика", { progress: 0.2, last_activity_at: "2026-12-10 08:00:00", last_solution_id: 12 }),
      makeModule(4, "Дәреже", { progress: 0.0, last_activity_at: "2026-12-13 18:00:00", last_solution_id: 30 }),
    ];
    expect(selectHeroModuleId(modules)).toBe(4);
  });

  it("skips completed modules and promotes the next most recently practiced incomplete module", () => {
    const modules = [
      makeModule(1, "Арифметика", { completed: true, progress: 1, last_activity_at: "2026-12-13 18:10:00", last_solution_id: 99 }),
      makeModule(2, "Тригонометрия", { progress: 0.03, last_activity_at: "2026-12-13 17:00:00", last_solution_id: 80 }),
      makeModule(3, "Бөлшектер", { progress: 0.03, last_activity_at: "2026-12-12 10:00:00", last_solution_id: 50 }),
    ];
    expect(selectHeroModuleId(modules)).toBe(2);
  });

  it("falls back to first started incomplete or first incomplete when no activity timestamps exist", () => {
    const startedWithoutTs = [
      makeModule(1, "Арифметика", { progress: 0 }),
      makeModule(2, "Тригонометрия", { progress: 0.1 }),
    ];
    expect(selectHeroModuleId(startedWithoutTs)).toBe(2);

    const brandNew = [
      makeModule(1, "Арифметика", { progress: 0 }),
      makeModule(2, "Тригонометрия", { progress: 0 }),
    ];
    expect(selectHeroModuleId(brandNew)).toBe(1);
  });

  it("returns null when all modules are completed or only one module exists", () => {
    expect(selectHeroModuleId([makeModule(1, "Арифметика", { progress: 0.1 })])).toBeNull();
    expect(
      selectHeroModuleId([
        makeModule(1, "Арифметика", { completed: true, progress: 1 }),
        makeModule(2, "Тригонометрия", { completed: true, progress: 1 }),
      ]),
    ).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  addTasksUpToLimit,
  removeTasksByIds,
  summarizeVisibleSelection,
} from "@/lib/constructor-selection";
import type { ConstructorTask } from "@/types/constructor";

function makeTask(id: number): ConstructorTask {
  return {
    id,
    text: `Task ${id}`,
    text_scale: "md",
    question_type: "input",
    answer_mode: "written",
    difficulty: "B",
    topics: ["Бөлінгіштік"],
    sources: ["ҰБТ есебі"],
    image_filename: null,
    options: [],
    subquestions: [],
  };
}

describe("constructor bulk selection helpers", () => {
  it("adds all unseen visible tasks while preserving order and deduplicating existing ones", () => {
    const existing = [makeTask(10), makeTask(2)];
    const visible = [makeTask(1), makeTask(2), makeTask(3), makeTask(4)];
    const result = addTasksUpToLimit(existing, visible, 100);
    expect(result.map((t) => t.id)).toEqual([10, 2, 1, 3, 4]);
  });

  it("caps added tasks cleanly at the collection maxTasks limit", () => {
    const existing = [makeTask(100), makeTask(101), makeTask(102)];
    const visible = [makeTask(1), makeTask(101), makeTask(2), makeTask(3), makeTask(4)];
    const result = addTasksUpToLimit(existing, visible, 5);
    expect(result.map((t) => t.id)).toEqual([100, 101, 102, 1, 2]);
  });

  it("removes only the currently visible task ids without touching tasks from other filters", () => {
    const current = [makeTask(10), makeTask(1), makeTask(20), makeTask(2)];
    const result = removeTasksByIds(current, new Set([1, 2, 999]));
    expect(result.map((t) => t.id)).toEqual([10, 20]);
  });

  it("summarizes visible selection counts and remaining capacity accurately", () => {
    const visible = [makeTask(1), makeTask(2), makeTask(3), makeTask(4)];

    expect(summarizeVisibleSelection(visible, new Set(), 0, 100)).toEqual({
      visibleCount: 4,
      selectedInView: 0,
      unselectedInView: 4,
      canAddCount: 4,
      allVisibleSelected: false,
    });

    // Partially selected and near collection cap (98/100 -> only 2 more can fit out of 3 unselected)
    expect(summarizeVisibleSelection(visible, new Set([2, 50]), 98, 100)).toEqual({
      visibleCount: 4,
      selectedInView: 1,
      unselectedInView: 3,
      canAddCount: 2,
      allVisibleSelected: false,
    });

    // All visible selected
    expect(summarizeVisibleSelection(visible, new Set([1, 2, 3, 4, 99]), 5, 100)).toEqual({
      visibleCount: 4,
      selectedInView: 4,
      unselectedInView: 0,
      canAddCount: 0,
      allVisibleSelected: true,
    });
  });

  it("supports unlimited admin mode (Infinity) without capping past 100 tasks", () => {
    const existing = Array.from({ length: 120 }, (_, i) => makeTask(i + 1));
    const candidates = Array.from({ length: 40 }, (_, i) => makeTask(111 + i)); // 10 overlap, 30 new
    const merged = addTasksUpToLimit(existing, candidates, Number.POSITIVE_INFINITY);
    expect(merged).toHaveLength(150);
    expect(merged[149].id).toBe(150);

    const selectedIds = new Set(existing.map((task) => task.id));
    expect(summarizeVisibleSelection(candidates, selectedIds, existing.length, Number.POSITIVE_INFINITY)).toEqual({
      visibleCount: 40,
      selectedInView: 10,
      unselectedInView: 30,
      canAddCount: 30,
      allVisibleSelected: false,
    });
  });
});

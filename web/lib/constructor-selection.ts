import type { ConstructorTask } from "@/types/constructor";

export interface VisibleSelectionSummary {
  visibleCount: number;
  selectedInView: number;
  unselectedInView: number;
  /** How many unselected visible tasks can still fit before reaching `maxTasks`. */
  canAddCount: number;
  allVisibleSelected: boolean;
}

/**
 * Append tasks from `candidates` that are not already in `current`, preserving order
 * and stopping once the collection reaches `maxTasks`.
 */
export function addTasksUpToLimit(
  current: readonly ConstructorTask[],
  candidates: readonly ConstructorTask[],
  maxTasks: number,
): ConstructorTask[] {
  if (current.length >= maxTasks || candidates.length === 0) {
    return [...current];
  }
  const existingIds = new Set(current.map((task) => task.id));
  const next = [...current];
  for (const task of candidates) {
    if (next.length >= maxTasks) break;
    if (existingIds.has(task.id)) continue;
    existingIds.add(task.id);
    next.push(task);
  }
  return next;
}

/** Remove all tasks whose ids are in `idsToRemove`, keeping other selected tasks intact. */
export function removeTasksByIds(
  current: readonly ConstructorTask[],
  idsToRemove: ReadonlySet<number>,
): ConstructorTask[] {
  if (idsToRemove.size === 0 || current.length === 0) {
    return [...current];
  }
  return current.filter((task) => !idsToRemove.has(task.id));
}

/** Compute counts for bulk select / deselect actions on the currently filtered visible tasks. */
export function summarizeVisibleSelection(
  visible: readonly ConstructorTask[],
  selectedIds: ReadonlySet<number>,
  totalSelected: number,
  maxTasks: number,
): VisibleSelectionSummary {
  let selectedInView = 0;
  for (const task of visible) {
    if (selectedIds.has(task.id)) selectedInView += 1;
  }
  const visibleCount = visible.length;
  const unselectedInView = visibleCount - selectedInView;
  const remainingCapacity = Math.max(0, maxTasks - totalSelected);
  return {
    visibleCount,
    selectedInView,
    unselectedInView,
    canAddCount: Math.min(unselectedInView, remainingCapacity),
    allVisibleSelected: visibleCount > 0 && unselectedInView === 0,
  };
}

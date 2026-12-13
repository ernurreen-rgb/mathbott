import type { Module } from "@/types";

export function clampModulePercent(progress?: number): number {
  const n = Number.isFinite(progress) ? Number(progress) : 0;
  return Math.max(0, Math.min(100, Math.round(n * 100)));
}

function parseActivityTimestamp(value?: string | null): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes("T") ? trimmed : `${trimmed.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Pick the hero ("Қазіргі модуль") module for /modules:
 * 1. Most recently practiced incomplete module (by last_activity_at DESC, then last_solution_id DESC).
 * 2. Fallback when no activity timestamps are present: first started & incomplete module in curriculum order.
 * 3. Fallback for brand-new learners: first incomplete module in curriculum order.
 * Returns null when there is at most one module or every module is already completed.
 */
export function selectHeroModuleId(modules: readonly Module[]): number | null {
  if (modules.length <= 1) return null;

  const incomplete = modules
    .map((mod, idx) => ({
      mod,
      idx,
      pct: clampModulePercent(mod.progress?.progress),
      done: Boolean(mod.progress?.completed),
      activityMs: parseActivityTimestamp(mod.progress?.last_activity_at),
      activityRaw: typeof mod.progress?.last_activity_at === "string" ? mod.progress.last_activity_at.trim() : "",
      solutionId:
        typeof mod.progress?.last_solution_id === "number" && Number.isFinite(mod.progress.last_solution_id)
          ? mod.progress.last_solution_id
          : -1,
    }))
    .filter((entry) => !entry.done);

  if (incomplete.length === 0) return null;

  const practiced = incomplete.filter((entry) => entry.activityRaw.length > 0 || entry.solutionId > 0);
  if (practiced.length > 0) {
    practiced.sort((a, b) => {
      if (a.activityMs !== null && b.activityMs !== null && a.activityMs !== b.activityMs) {
        return b.activityMs - a.activityMs;
      }
      if (a.activityRaw !== b.activityRaw) {
        return b.activityRaw.localeCompare(a.activityRaw);
      }
      if (a.solutionId !== b.solutionId) {
        return b.solutionId - a.solutionId;
      }
      return a.idx - b.idx;
    });
    return practiced[0].mod.id;
  }

  const activeInProgress = incomplete.find((entry) => entry.pct > 0);
  return (activeInProgress ?? incomplete[0]).mod.id;
}

import { apiPath, fetchWithErrorHandling, type FetchResult } from "./client";
import type { QuizSessionAnalysis, StatisticsByTab, StatisticsPeriodKey, StatisticsStudentActivity, StatisticsTab } from "@/types";

export type AdminStatisticsQuery = {
  period: StatisticsPeriodKey;
  excludeAdmins: boolean;
  /** Skips the short client-side GET cache, for an explicit refresh. */
  fresh?: boolean;
};

/** One tab of the statistics workspace, for the viewer's own time zone. */
export async function getAdminStatistics<Tab extends StatisticsTab>(
  tab: Tab,
  email: string,
  { period, excludeAdmins, fresh = false }: AdminStatisticsQuery,
): Promise<FetchResult<StatisticsByTab[Tab]>> {
  const params = new URLSearchParams({
    email,
    period,
    tz_offset: String(-new Date().getTimezoneOffset()),
  });
  // Quiz hosts are teachers, so the quizzes tab has no admin filter.
  if (excludeAdmins && tab !== "quizzes") params.set("exclude_admins", "true");
  return fetchWithErrorHandling<StatisticsByTab[Tab]>(
    `${apiPath(`admin/statistics/${tab}`)}?${params.toString()}`,
    fresh ? { cache: "no-store" } : undefined,
  );
}

export async function getAdminStudentActivity(
  userId: number,
  email: string,
): Promise<FetchResult<StatisticsStudentActivity>> {
  const params = new URLSearchParams({ email });
  return fetchWithErrorHandling<StatisticsStudentActivity>(
    `${apiPath(`admin/statistics/students/${userId}/activity`)}?${params.toString()}`,
    { cache: "no-store" },
  );
}

/** One live quiz game, question by question and player by player. */
export async function getAdminQuizSessionAnalysis(
  sessionId: number,
  email: string,
): Promise<FetchResult<QuizSessionAnalysis>> {
  const params = new URLSearchParams({ email });
  return fetchWithErrorHandling<QuizSessionAnalysis>(
    `${apiPath(`admin/statistics/quiz-sessions/${sessionId}`)}?${params.toString()}`,
    { cache: "no-store" },
  );
}

/** Closes a game its host left open; returns the game's breakdown afterwards. */
export async function finishAdminQuizSession(
  sessionId: number,
  email: string,
): Promise<FetchResult<QuizSessionAnalysis>> {
  const params = new URLSearchParams({ email });
  return fetchWithErrorHandling<QuizSessionAnalysis>(
    `${apiPath(`admin/statistics/quiz-sessions/${sessionId}/finish`)}?${params.toString()}`,
    { method: "POST" },
  );
}

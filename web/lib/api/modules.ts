import { apiPath, fetchWithErrorHandling } from "./client";
import { normalizeModulesMap } from "../announcements";
import { Module, ModuleDetails, LessonDetails, MiniLessonReview, MiniLessonReviewAnswerResult, ModulesMapResponse } from "@/types";


// Module System API. The admin announcement banner rides on this request (include=announcement),
// so the modules map needs no second request for it.
export async function getModulesMap(email?: string): Promise<{ data: ModulesMapResponse | null; error: string | null }> {
  const query = email
    ? `email=${encodeURIComponent(email)}&include=announcement`
    : "include=announcement";
  const { data, error } = await fetchWithErrorHandling<ModulesMapResponse | Module[]>(`${apiPath('modules/map')}?${query}`);
  return { data: data === null ? null : normalizeModulesMap(data), error };
}


export async function getModuleDetails(moduleId: number, email?: string): Promise<{ data: ModuleDetails | null; error: string | null }> {
  const url = email
    ? `${apiPath(`modules/${moduleId}`)}?email=${encodeURIComponent(email)}`
    : apiPath(`modules/${moduleId}`);
  return fetchWithErrorHandling<ModuleDetails>(url);
}


// Progress, reviews and the next-lesson lock change with every answer, so the lesson is never served
// from the short GET cache: a refresh right after a check (or after a review) must see the result.
export async function getLessonDetails(lessonId: number, email?: string): Promise<{ data: LessonDetails | null; error: string | null }> {
  const url = email
    ? `${apiPath(`lessons/${lessonId}`)}?email=${encodeURIComponent(email)}`
    : apiPath(`lessons/${lessonId}`);
  return fetchWithErrorHandling<LessonDetails>(url, { cache: "no-store" });
}


// Mistake review (Қателерді талдау): the proxy replaces the email with the signed-in account.
export async function getMiniLessonReview(miniLessonId: number, email: string) {
  return fetchWithErrorHandling<MiniLessonReview>(
    `${apiPath(`mini-lessons/${miniLessonId}/review`)}?email=${encodeURIComponent(email)}`,
    { cache: "no-store" }
  );
}


export async function submitMiniLessonReviewAnswer(
  miniLessonId: number,
  payload: { task_id: number; bank_task_id: number; answer: string },
  email: string
) {
  return fetchWithErrorHandling<MiniLessonReviewAnswerResult>(
    `${apiPath(`mini-lessons/${miniLessonId}/review/answers`)}?email=${encodeURIComponent(email)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
  );
}

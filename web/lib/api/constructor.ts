import { apiPath, fetchWithErrorHandling as fetchBase, type FetchResult } from "./client";
import type {
  ConstructorQuestionType,
  ConstructorTask,
  ConstructorTaskPage,
  ConstructorTopicsResponse,
  TaskCollection,
  TaskCollectionImageKind,
  TaskCollectionList,
  TaskCollectionSummary,
} from "@/types/constructor";

// Collections change with every save: never answer from the short GET cache.
const LARGE_COLLECTION_TIMEOUT_MS = 60_000;
const KEEPALIVE_MAX_BYTES = 55_000;
const request = <T>(url: string, options?: RequestInit & { timeoutMs?: number }) =>
  fetchBase<T>(url, { ...options, cache: "no-store" });
const withEmail = (path: string, email: string, params?: URLSearchParams) => {
  const query = new URLSearchParams(params);
  query.set("email", email);
  return `${apiPath(path)}?${query}`;
};
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export interface ConstructorTaskQuery {
  search?: string;
  difficulty?: "A" | "B" | "C";
  topics?: string[];
  excludeTopics?: string[];
  sources?: string[];
  hasSources?: boolean;
  topicMatch?: "any" | "all";
  /** "all": tasks in every chosen source (their intersection); "any": in at least one. */
  sourceMatch?: "any" | "all";
  questionType?: ConstructorQuestionType;
  limit?: number;
  offset?: number;
}

export function getConstructorTasks(query: ConstructorTaskQuery, email: string): Promise<FetchResult<ConstructorTaskPage>> {
  const params = new URLSearchParams();
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.difficulty) params.set("difficulty", query.difficulty);
  if (query.topics?.length) params.set("topics", query.topics.join(","));
  if (query.excludeTopics?.length) params.set("exclude_topics", query.excludeTopics.join(","));
  if (query.sources?.length) params.set("sources", query.sources.join(","));
  if (query.hasSources !== undefined) params.set("has_sources", String(query.hasSources));
  if (query.topicMatch && query.topicMatch !== "any") params.set("topic_match", query.topicMatch);
  if (query.sourceMatch && query.sourceMatch !== "any") params.set("source_match", query.sourceMatch);
  if (query.questionType) params.set("question_type", query.questionType);
  params.set("limit", String(query.limit ?? 100));
  if (query.offset) params.set("offset", String(query.offset));
  return request<ConstructorTaskPage>(withEmail("constructor/tasks", email, params));
}

export function getConstructorTaskTwins(taskId: number, email: string): Promise<FetchResult<{ items: ConstructorTask[] }>> {
  return request<{ items: ConstructorTask[] }>(withEmail(`constructor/tasks/${taskId}/twins`, email));
}

export function getConstructorTopics(email: string): Promise<FetchResult<ConstructorTopicsResponse>> {
  return request<ConstructorTopicsResponse>(withEmail("constructor/topics", email));
}

export function getConstructorSources(email: string): Promise<FetchResult<{ items: string[] }>> {
  return request<{ items: string[] }>(withEmail("constructor/sources", email));
}

const pendingCollectionUpdates = new Set<Promise<unknown>>();

export function trackCollectionMutation<T>(promise: Promise<T>): Promise<T> {
  pendingCollectionUpdates.add(promise);
  void promise.finally(() => pendingCollectionUpdates.delete(promise));
  return promise;
}

export async function waitForPendingCollectionUpdates(): Promise<void> {
  while (pendingCollectionUpdates.size > 0) {
    await Promise.allSettled(Array.from(pendingCollectionUpdates));
  }
}

export async function listTaskCollections(email: string): Promise<FetchResult<TaskCollectionList>> {
  await waitForPendingCollectionUpdates();
  return request<TaskCollectionList>(withEmail("constructor/collections", email));
}

export function createTaskCollection(
  title: string,
  email: string,
  options?: { keepalive?: boolean },
): Promise<FetchResult<TaskCollection>> {
  return trackCollectionMutation(
    request<TaskCollection>(
      withEmail("constructor/collections", email),
      { ...json("POST", { title }), ...(options?.keepalive ? { keepalive: true } : {}) },
    ),
  );
}

export async function getTaskCollection(id: number, email: string): Promise<FetchResult<TaskCollection>> {
  await waitForPendingCollectionUpdates();
  return request<TaskCollection>(withEmail(`constructor/collections/${id}`, email), {
    timeoutMs: LARGE_COLLECTION_TIMEOUT_MS,
  });
}

export function updateTaskCollection(
  id: number,
  change: { title?: string; header_text?: string; task_ids?: number[]; pptx_font?: string },
  email: string,
  options?: { keepalive?: boolean },
): Promise<FetchResult<TaskCollection>> {
  const body = JSON.stringify(change);
  // Browser fetch keepalive enforces a 64 KiB body limit; omit it for very large admin collections.
  const useKeepalive = Boolean(options?.keepalive) && body.length <= KEEPALIVE_MAX_BYTES;
  return trackCollectionMutation(
    request<TaskCollection>(
      withEmail(`constructor/collections/${id}`, email),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        timeoutMs: LARGE_COLLECTION_TIMEOUT_MS,
        ...(useKeepalive ? { keepalive: true } : {}),
      },
    ),
  );
}

export function deleteTaskCollection(
  id: number,
  email: string,
  options?: { keepalive?: boolean },
): Promise<FetchResult<{ deleted: boolean }>> {
  return trackCollectionMutation(
    request<{ deleted: boolean }>(withEmail(`constructor/collections/${id}`, email), {
      method: "DELETE",
      ...(options?.keepalive ? { keepalive: true } : {}),
    }),
  );
}

/** The collection with answers, for the answer key of a download. */
export function exportTaskCollection(
  id: number,
  email: string,
  options?: { format?: "pdf" | "pptx"; includeAnswers?: boolean },
): Promise<FetchResult<TaskCollection>> {
  const params = new URLSearchParams();
  if (options?.format) params.set("format", options.format);
  if (options?.includeAnswers !== undefined) params.set("include_answers", String(options.includeAnswers));
  return request<TaskCollection>(withEmail(`constructor/collections/${id}/export`, email, params), {
    timeoutMs: LARGE_COLLECTION_TIMEOUT_MS,
  });
}

export function uploadTaskCollectionImage(
  id: number,
  kind: TaskCollectionImageKind,
  file: Blob,
  email: string,
): Promise<FetchResult<TaskCollectionSummary>> {
  const form = new FormData();
  form.append("image", file, kind === "title" ? "title.jpg" : "background.jpg");
  return request<TaskCollectionSummary>(withEmail(`constructor/collections/${id}/images/${kind}`, email), {
    method: "POST",
    body: form,
  });
}

export function deleteTaskCollectionImage(
  id: number,
  kind: TaskCollectionImageKind,
  email: string,
): Promise<FetchResult<TaskCollectionSummary>> {
  return request<TaskCollectionSummary>(withEmail(`constructor/collections/${id}/images/${kind}`, email), {
    method: "DELETE",
  });
}

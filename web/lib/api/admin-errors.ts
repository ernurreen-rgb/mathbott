import { apiPath, fetchWithErrorHandling, type FetchResult } from "./client";
import type { ErrorLogList, ErrorLogSource, ErrorLogStatus } from "@/types";

/** Grouped API and browser errors for the «Қателер» tab of /admin/ops; limit 1 gives just the counts. */
export async function getAdminErrors(
  email: string,
  { source, status, limit }: { source: ErrorLogSource; status: ErrorLogStatus; limit?: number },
): Promise<FetchResult<ErrorLogList>> {
  const params = new URLSearchParams({ email, source, status });
  if (limit) params.set("limit", String(limit));
  return fetchWithErrorHandling<ErrorLogList>(`${apiPath("admin/errors")}?${params.toString()}`, { cache: "no-store" });
}

export async function setAdminErrorResolved(
  fingerprint: string,
  resolved: boolean,
  email: string,
): Promise<FetchResult<{ fingerprint: string; resolved: boolean }>> {
  const params = new URLSearchParams({ email });
  return fetchWithErrorHandling<{ fingerprint: string; resolved: boolean }>(
    `${apiPath(`admin/errors/${fingerprint}/${resolved ? "resolve" : "reopen"}`)}?${params.toString()}`,
    { method: "POST" },
  );
}

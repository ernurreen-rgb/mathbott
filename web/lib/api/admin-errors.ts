import { apiPath, fetchWithErrorHandling, type FetchResult } from "./client";
import type { ErrorLogList, ErrorLogSource, ErrorLogStatus } from "@/types";

/** Grouped API and browser errors for /admin/errors. */
export async function getAdminErrors(
  email: string,
  { source, status }: { source: ErrorLogSource; status: ErrorLogStatus },
): Promise<FetchResult<ErrorLogList>> {
  const params = new URLSearchParams({ email, source, status });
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

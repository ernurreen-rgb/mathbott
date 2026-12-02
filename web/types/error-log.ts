/** One group of identical errors in the admin error log (/admin/ops?tab=errors). */
export interface ErrorLogEntry {
  fingerprint: string;
  source: "server" | "client";
  name: string;
  message: string;
  path: string;
  method: string;
  stack: string;
  user_agent: string;
  release: string;
  last_request_id: string;
  last_user_nickname: string | null;
  count: number;
  today: number;
  last_7_days: number;
  /** Occurrences per UTC day, oldest first, matching `ErrorLogList.days`. */
  series: number[];
  first_seen_at: string | null;
  last_seen_at: string | null;
  resolved_at: string | null;
}

export interface ErrorLogList {
  /** False until migration 0028_error_log is applied to the database. */
  ready: boolean;
  days: string[];
  errors: ErrorLogEntry[];
  totals: { open: number; resolved: number };
}

export type ErrorLogSource = "all" | "server" | "client";
export type ErrorLogStatus = "open" | "resolved" | "all";

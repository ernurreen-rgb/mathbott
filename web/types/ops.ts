
export type OpsTimeseriesRange = "1h" | "24h" | "7d";


export type OpsTimeseriesStep = "1m" | "5m" | "1h";


export interface OpsHealthSummary {
  service_status: "healthy" | "degraded" | "down";
  database_status: "ok" | "error";
  window: "5m";
  requests_5m: number;
  errors_5m: number;
  error_rate_5m: number;
  p95_ms_5m: number;
  avg_ms_5m: number;
  open_incidents: number;
  updated_at: string;
}


export interface OpsHealthTimeseriesPoint {
  ts: string;
  requests: number;
  errors: number;
  error_rate: number;
  p95_ms: number;
  avg_ms: number;
  db_ok: number;
}


export interface OpsHealthTimeseriesResponse {
  range: OpsTimeseriesRange;
  step: OpsTimeseriesStep;
  items: OpsHealthTimeseriesPoint[];
}


export interface OpsIncident {
  id: number;
  kind: string;
  severity: "critical" | "high" | "medium";
  title: string;
  message: string;
  status: "open" | "resolved";
  first_seen_at: string;
  last_seen_at: string;
  occurrences: number;
  metadata: Record<string, any>;
  resolved_at?: string | null;
}


export interface OpsIncidentListResponse {
  items: OpsIncident[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}


/** One run of the nightly backup workflow (GET /api/admin/ops/backups). */
export interface BackupRun {
  id: number | null;
  run_number: number | null;
  result: "success" | "failure" | "running" | "cancelled";
  status: string | null;
  conclusion: string | null;
  event: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_seconds: number | null;
  html_url: string | null;
}


export type BackupWarning = "latest_failed" | "no_recent_success" | "no_runs";


export type BackupSourceError = "unreachable" | "rate_limited" | "not_found" | "bad_response";


export interface BackupStatus {
  /** "unknown": GitHub gave no usable answer and there is nothing recent to show. */
  state: "ok" | "warning" | "unknown";
  warnings: BackupWarning[];
  latest_run: BackupRun | null;
  last_success: BackupRun | null;
  hours_since_success: number | null;
  stale_after_hours: number;
  runs_checked: number;
  workflow_url: string;
  /** The Google Drive folder the backups are uploaded to (BACKUP_DRIVE_FOLDER_URL); null when not set. */
  drive_folder_url?: string | null;
  /** Set when the last call to GitHub failed; the rest is then from the call before (checked_at). */
  source_error: BackupSourceError | null;
  checked_at: string | null;
}

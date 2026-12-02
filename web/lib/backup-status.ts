// Texts of the nightly backup block on /admin/ops (admin pages are in Kazakh).
import type { BackupRun, BackupSourceError, BackupStatus } from "@/types";

export const BACKUP_RESULT_LABELS: Record<BackupRun["result"], string> = {
  success: "Сәтті",
  failure: "Сәтсіз",
  running: "Орындалуда",
  cancelled: "Тоқтатылды",
};

const EVENT_LABELS: Record<string, string> = {
  schedule: "кесте бойынша",
  workflow_dispatch: "қолмен іске қосылған",
};

const SOURCE_ERROR_TEXTS: Record<BackupSourceError, string> = {
  unreachable: "GitHub-қа қосылу мүмкін болмады.",
  rate_limited: "GitHub сұраулар шегіне жетті, кейінірек қайта сұралады.",
  not_found: "GitHub-та көшірме жұмыс процесі табылмады.",
  bad_response: "GitHub түсініксіз жауап берді.",
};

/** "45 с", "5 мин 30 с", "1 сағ 5 мин". */
export function formatBackupDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return minutes > 0 ? `${hours} сағ ${minutes} мин` : `${hours} сағ`;
  if (minutes > 0) return rest > 0 ? `${minutes} мин ${rest} с` : `${minutes} мин`;
  return `${rest} с`;
}

/** "40 минут бұрын", "17 сағат бұрын", "2 күн бұрын". */
export function formatHoursAgo(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} минут бұрын`;
  if (hours < 48) return `${Math.floor(hours)} сағат бұрын`;
  return `${Math.floor(hours / 24)} күн бұрын`;
}

export function backupEventLabel(event: string | null | undefined): string {
  return (event && EVENT_LABELS[event]) || "";
}

export function backupSourceErrorText(code: BackupSourceError | null | undefined): string {
  return code ? SOURCE_ERROR_TEXTS[code] || SOURCE_ERROR_TEXTS.bad_response : "";
}

/** The warnings to show at the top of the block, most urgent first. */
export function backupWarningTexts(status: BackupStatus): string[] {
  const texts: string[] = [];
  if (status.warnings.includes("no_runs")) {
    texts.push("Көшірме әлі бірде-бір рет жасалмаған.");
  }
  if (status.warnings.includes("latest_failed")) {
    texts.push("Соңғы көшірме сәтсіз аяқталды. GitHub-тағы журналды қараңыз.");
  }
  if (status.warnings.includes("no_recent_success")) {
    texts.push(
      status.last_success
        ? `${status.stale_after_hours} сағаттан астам уақыт сәтті көшірме жасалмады.`
        : `Соңғы ${status.runs_checked} іске қосудың ішінде сәтті көшірме жоқ.`
    );
  }
  return texts;
}

/** Only links to github.com are rendered (the API already drops anything else). */
export function safeGithubUrl(url: string | null | undefined): string | null {
  return typeof url === "string" && url.startsWith("https://github.com/") ? url : null;
}

const DRIVE_FOLDER_URL = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]{10,100}(?:\?usp=[a-z_]+)?$/;

/** Only a Google Drive folder link becomes the «Google Drive» button. */
export function safeDriveFolderUrl(url: string | null | undefined): string | null {
  return typeof url === "string" && DRIVE_FOLDER_URL.test(url) ? url : null;
}

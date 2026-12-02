import Icon from "@/components/ui/Icon";
import {
  BACKUP_RESULT_LABELS,
  backupEventLabel,
  backupSourceErrorText,
  backupWarningTexts,
  formatBackupDuration,
  formatHoursAgo,
  safeDriveFolderUrl,
  safeGithubUrl,
} from "@/lib/backup-status";
import { formatShortDateTime } from "@/lib/date-format";
import type { BackupRun, BackupStatus } from "@/types";

const RESULT_BADGE: Record<BackupRun["result"], string> = {
  success: "bg-green-100 text-green-700 border-green-200",
  failure: "bg-red-100 text-red-700 border-red-200",
  running: "bg-blue-100 text-blue-700 border-blue-200",
  cancelled: "bg-gray-100 text-gray-700 border-gray-200",
};

function when(value: string | null | undefined, now: Date): string {
  return value ? formatShortDateTime(value, "kk", now) : "—";
}

/**
 * «Резервтік көшірме»: the nightly database backup (GitHub Actions, .github/workflows/db-backup.yml).
 * The page loads it once and on «Жаңарту», not on the 30-second refresh: the API asks GitHub at
 * most every 10 minutes anyway.
 */
export default function BackupStatusCard({
  status,
  error,
  loading,
  now = new Date(),
}: {
  status: BackupStatus | null;
  error: string | null;
  loading: boolean;
  now?: Date;
}) {
  const latest = status?.latest_run ?? null;
  const lastSuccess = status?.last_success ?? null;
  const warnings = status ? backupWarningTexts(status) : [];
  const workflowUrl = safeGithubUrl(status?.workflow_url);
  const driveUrl = safeDriveFolderUrl(status?.drive_folder_url);
  const latestUrl = safeGithubUrl(latest?.html_url);

  return (
    <section className="glass rounded-2xl border border-white/30 p-4" aria-labelledby="backup-status-title">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="backup-status-title" className="text-xl font-semibold text-gray-900">
            Резервтік көшірме
          </h2>
          <p className="text-sm text-gray-600">
            Дерекқордың түнгі көшірмесі: GitHub Actions, күн сайын 02:30 (Алматы уақыты)
          </p>
        </div>
        {workflowUrl || driveUrl ? (
          <div className="flex flex-wrap gap-2">
            {driveUrl ? (
              <a
                href={driveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-gray-200 bg-white/70 px-3 py-2 text-sm text-gray-700 hover:bg-white"
                title="Көшірмелер сақталатын қалта: QazMath backups"
              >
                Google Drive-тағы қалта
              </a>
            ) : null}
            {workflowUrl ? (
              <a
                href={workflowUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-gray-200 bg-white/70 px-3 py-2 text-sm text-gray-700 hover:bg-white"
              >
                Барлық іске қосулар
              </a>
            ) : null}
          </div>
        ) : null}
      </div>

      {loading && !status ? (
        <div className="rounded-xl border border-gray-200 bg-white/60 p-4 text-sm text-gray-600" data-testid="backup-loading">
          Көшірме күйі жүктелуде...
        </div>
      ) : null}

      {error && !status ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
          Көшірме күйін жүктеу мүмкін болмады: {error}
        </div>
      ) : null}

      {status?.state === "unknown" ? (
        <div className="rounded-xl border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800" role="status">
          <Icon name="alert" /> Көшірме күйі белгісіз. {backupSourceErrorText(status.source_error)} Соңғы
          көшірмені GitHub-тан тікелей тексеріңіз.
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-red-700" role="alert">
          {warnings.map((text) => (
            <p key={text} className="flex items-start gap-2 font-semibold">
              <Icon name="alert" className="mt-0.5" /> <span>{text}</span>
            </p>
          ))}
        </div>
      ) : null}

      {status && status.state !== "unknown" ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-white/30 bg-white/70 p-4">
              <div className="text-xs uppercase tracking-wide text-gray-500">Соңғы іске қосу</div>
              {latest ? (
                <>
                  <div className="mt-2">
                    <span
                      className={`inline-flex rounded border px-2 py-1 text-lg font-bold ${RESULT_BADGE[latest.result]}`}
                      data-result={latest.result}
                    >
                      {BACKUP_RESULT_LABELS[latest.result]}
                    </span>
                  </div>
                  <div className="mt-2 text-sm text-gray-700">
                    {when(latest.started_at, now)}
                    {backupEventLabel(latest.event) ? `, ${backupEventLabel(latest.event)}` : ""}
                  </div>
                  {latestUrl ? (
                    <a
                      href={latestUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-block text-sm font-medium text-blue-700 underline hover:text-blue-800"
                    >
                      GitHub-та ашу
                    </a>
                  ) : null}
                </>
              ) : (
                <div className="mt-2 text-2xl font-bold text-gray-900">—</div>
              )}
            </div>

            <div className="rounded-xl border border-white/30 bg-white/70 p-4">
              <div className="text-xs uppercase tracking-wide text-gray-500">Ұзақтығы</div>
              <div className="mt-2 text-2xl font-bold text-gray-900">
                {formatBackupDuration(latest?.duration_seconds)}
              </div>
              {latest?.result === "running" ? (
                <div className="mt-2 text-sm text-gray-600">Әлі орындалып жатыр</div>
              ) : null}
            </div>

            <div className="rounded-xl border border-white/30 bg-white/70 p-4">
              <div className="text-xs uppercase tracking-wide text-gray-500">Соңғы сәтті көшірме</div>
              <div
                className={`mt-2 text-2xl font-bold ${
                  status.warnings.includes("no_recent_success") ? "text-red-700" : "text-gray-900"
                }`}
              >
                {lastSuccess ? when(lastSuccess.finished_at, now) : "Табылмады"}
              </div>
              {lastSuccess && status.hours_since_success !== null ? (
                <div className="mt-2 text-sm text-gray-600">{formatHoursAgo(status.hours_since_success)}</div>
              ) : null}
            </div>
          </div>

          <p className="mt-3 text-xs text-gray-500">
            {status.source_error
              ? `GitHub-тан жаңарту мүмкін болмады: ${backupSourceErrorText(status.source_error)} Деректер ${when(
                  status.checked_at,
                  now
                )} күйінде.`
              : `Тексерілді: ${when(status.checked_at, now)}. GitHub деректері 10 минутқа сақталады.`}
          </p>
        </>
      ) : null}
    </section>
  );
}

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
  success: "bg-qmu-success-soft text-qmu-success border-qmu-success-line",
  failure: "bg-qmu-danger-soft text-qmu-danger border-qmu-danger-line",
  running: "bg-qmu-brand-soft text-qmu-brand-ink border-qmu-brand-line",
  cancelled: "bg-qmu-surface-2 text-qmu-fg-2 border-qmu-border",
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
    <section className="qmu-card p-5" aria-labelledby="backup-status-title">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="backup-status-title" className="qmu-display text-xl font-bold text-qmu-fg">
            Резервтік көшірме
          </h2>
          <p className="text-sm text-qmu-muted mt-0.5">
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
                className="qmu-btn-secondary px-3 py-1.5 text-sm"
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
                className="qmu-btn-secondary px-3 py-1.5 text-sm"
              >
                Барлық іске қосулар
              </a>
            ) : null}
          </div>
        ) : null}
      </div>

      {loading && !status ? (
        <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-4 text-sm text-qmu-muted" data-testid="backup-loading">
          Көшірме күйі жүктелуде...
        </div>
      ) : null}

      {error && !status ? (
        <div className="rounded-xl border border-qmu-danger-line bg-qmu-danger-soft p-4 text-sm text-qmu-danger" role="alert">
          Көшірме күйін жүктеу мүмкін болмады: {error}
        </div>
      ) : null}

      {status?.state === "unknown" ? (
        <div className="rounded-xl border border-qmu-gold-line bg-qmu-gold-soft p-4 text-sm text-qmu-gold" role="status">
          <Icon name="alert" /> Көшірме күйі белгісіз. {backupSourceErrorText(status.source_error)} Соңғы
          көшірмені GitHub-тан тікелей тексеріңіз.
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="mb-4 rounded-xl border border-qmu-danger-line bg-qmu-danger-soft p-4 text-qmu-danger" role="alert">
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
            <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-4">
              <div className="text-xs font-bold uppercase tracking-wide text-qmu-muted">Соңғы іске қосу</div>
              {latest ? (
                <>
                  <div className="mt-2">
                    <span
                      className={`inline-flex rounded-lg border px-2.5 py-1 text-base font-bold ${RESULT_BADGE[latest.result]}`}
                      data-result={latest.result}
                    >
                      {BACKUP_RESULT_LABELS[latest.result]}
                    </span>
                  </div>
                  <div className="mt-2 text-sm text-qmu-fg-2">
                    {when(latest.started_at, now)}
                    {backupEventLabel(latest.event) ? `, ${backupEventLabel(latest.event)}` : ""}
                  </div>
                  {latestUrl ? (
                    <a
                      href={latestUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-block text-sm font-semibold text-qmu-brand-ink underline hover:opacity-80"
                    >
                      GitHub-та ашу
                    </a>
                  ) : null}
                </>
              ) : (
                <div className="mt-2 text-2xl font-extrabold text-qmu-fg">—</div>
              )}
            </div>

            <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-4">
              <div className="text-xs font-bold uppercase tracking-wide text-qmu-muted">Ұзақтығы</div>
              <div className="mt-2 text-2xl font-extrabold text-qmu-fg">
                {formatBackupDuration(latest?.duration_seconds)}
              </div>
              {latest?.result === "running" ? (
                <div className="mt-2 text-sm text-qmu-muted">Әлі орындалып жатыр</div>
              ) : null}
            </div>

            <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-4">
              <div className="text-xs font-bold uppercase tracking-wide text-qmu-muted">Соңғы сәтті көшірме</div>
              <div
                className={`mt-2 text-2xl font-extrabold ${
                  status.warnings.includes("no_recent_success") ? "text-qmu-danger" : "text-qmu-fg"
                }`}
              >
                {lastSuccess ? when(lastSuccess.finished_at, now) : "Табылмады"}
              </div>
              {lastSuccess && status.hours_since_success !== null ? (
                <div className="mt-2 text-sm text-qmu-muted">{formatHoursAgo(status.hours_since_success)}</div>
              ) : null}
            </div>
          </div>

          <p className="mt-3 text-xs text-qmu-muted">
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

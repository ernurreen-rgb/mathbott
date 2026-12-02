import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// «Резервтік көшірме» on /admin/ops: the nightly backup status from GET /api/admin/ops/backups.

import BackupStatusCard from "@/app/admin/ops/_components/BackupStatusCard";
import {
  backupWarningTexts,
  formatBackupDuration,
  formatHoursAgo,
  safeGithubUrl,
} from "@/lib/backup-status";
import type { BackupRun, BackupStatus } from "@/types";

const RUNS = "https://github.com/ernurreen-rgb/mathbott/actions/runs/";
const NOW = new Date("2026-12-02T06:00:00Z");

const run = (fields: Partial<BackupRun>): BackupRun => ({
  id: 1003,
  run_number: 3,
  result: "success",
  status: "completed",
  conclusion: "success",
  event: "schedule",
  started_at: "2026-12-01T21:31:05Z",
  finished_at: "2026-12-01T21:35:47Z",
  duration_seconds: 282,
  html_url: `${RUNS}1003`,
  ...fields,
});

const status = (fields: Partial<BackupStatus>): BackupStatus => ({
  state: "ok",
  warnings: [],
  latest_run: run({}),
  last_success: run({}),
  hours_since_success: 8.4,
  stale_after_hours: 36,
  runs_checked: 2,
  workflow_url: "https://github.com/ernurreen-rgb/mathbott/actions/workflows/db-backup.yml",
  source_error: null,
  checked_at: "2026-12-02T05:58:00Z",
  ...fields,
});

const render = (props: { status: BackupStatus | null; error?: string | null; loading?: boolean }) =>
  renderToStaticMarkup(
    createElement(BackupStatusCard, { error: null, loading: false, now: NOW, ...props })
  );
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("backup status texts", () => {
  it("formats durations", () => {
    expect(formatBackupDuration(45)).toBe("45 с");
    expect(formatBackupDuration(282)).toBe("4 мин 42 с");
    expect(formatBackupDuration(300)).toBe("5 мин");
    expect(formatBackupDuration(3900)).toBe("1 сағ 5 мин");
    expect(formatBackupDuration(null)).toBe("—");
    expect(formatBackupDuration(-1)).toBe("—");
  });

  it("says how long ago", () => {
    expect(formatHoursAgo(0.3)).toBe("18 минут бұрын");
    expect(formatHoursAgo(8.4)).toBe("8 сағат бұрын");
    expect(formatHoursAgo(50)).toBe("2 күн бұрын");
    expect(formatHoursAgo(null)).toBe("");
  });

  it("only trusts github.com links", () => {
    expect(safeGithubUrl(`${RUNS}1`)).toBe(`${RUNS}1`);
    expect(safeGithubUrl("javascript:alert(1)")).toBeNull();
    expect(safeGithubUrl("https://github.com.evil.example/x")).toBeNull();
    expect(safeGithubUrl(null)).toBeNull();
  });

  it("names every warning", () => {
    expect(backupWarningTexts(status({ warnings: ["no_runs"], latest_run: null, last_success: null }))).toEqual([
      "Көшірме әлі бірде-бір рет жасалмаған.",
    ]);
    expect(backupWarningTexts(status({ warnings: ["latest_failed", "no_recent_success"] }))).toEqual([
      "Соңғы көшірме сәтсіз аяқталды. GitHub-тағы журналды қараңыз.",
      "36 сағаттан астам уақыт сәтті көшірме жасалмады.",
    ]);
    expect(backupWarningTexts(status({ warnings: ["no_recent_success"], last_success: null, runs_checked: 10 }))).toEqual([
      "Соңғы 10 іске қосудың ішінде сәтті көшірме жоқ.",
    ]);
  });
});

describe("BackupStatusCard", () => {
  it("shows last night's successful run, its length, link and the last good backup", () => {
    const markup = render({ status: status({}) });
    const words = text(markup);
    expect(words).toContain("Резервтік көшірме");
    expect(markup).toContain('data-result="success"');
    expect(words).toContain("Сәтті");
    expect(words).toContain("кесте бойынша");
    expect(words).toContain("4 мин 42 с");
    expect(words).toContain("8 сағат бұрын");
    expect(markup).toContain(`href="${RUNS}1003"`);
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(words).toContain("GitHub деректері 10 минутқа сақталады.");
    expect(markup).not.toContain('role="alert"');
  });

  it("warns loudly when the latest run failed and no backup is recent", () => {
    const failed = run({ id: 1004, result: "failure", conclusion: "failure", html_url: `${RUNS}1004`, duration_seconds: 70 });
    const markup = render({
      status: status({
        state: "warning",
        warnings: ["latest_failed", "no_recent_success"],
        latest_run: failed,
        last_success: run({ id: 1002, finished_at: "2026-11-30T21:34:02Z" }),
        hours_since_success: 37,
      }),
    });
    const words = text(markup);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('data-result="failure"');
    expect(words).toContain("Сәтсіз");
    expect(words).toContain("Соңғы көшірме сәтсіз аяқталды.");
    expect(words).toContain("36 сағаттан астам уақыт сәтті көшірме жасалмады.");
    expect(words).toContain("37 сағат бұрын");
    expect(markup).toContain(`href="${RUNS}1004"`);
  });

  it("shows a run in progress", () => {
    const running = run({ result: "running", status: "in_progress", conclusion: null, finished_at: null, duration_seconds: 150, event: "workflow_dispatch" });
    const words = text(render({ status: status({ latest_run: running }) }));
    expect(words).toContain("Орындалуда");
    expect(words).toContain("қолмен іске қосылған");
    expect(words).toContain("2 мин 30 с");
    expect(words).toContain("Әлі орындалып жатыр");
  });

  it("shows a cancelled run without a warning", () => {
    const cancelled = run({ result: "cancelled", conclusion: "cancelled" });
    const markup = render({ status: status({ latest_run: cancelled }) });
    expect(text(markup)).toContain("Тоқтатылды");
    expect(markup).not.toContain('role="alert"');
  });

  it("says the status is unknown when GitHub could not be asked", () => {
    const markup = render({
      status: status({ state: "unknown", latest_run: null, last_success: null, hours_since_success: null, source_error: "rate_limited", checked_at: null }),
    });
    const words = text(markup);
    expect(words).toContain("Көшірме күйі белгісіз.");
    expect(words).toContain("GitHub сұраулар шегіне жетті");
    expect(words).not.toContain("Соңғы іске қосу");
  });

  it("keeps showing the last answer when the latest call to GitHub failed", () => {
    const words = text(render({ status: status({ source_error: "unreachable" }) }));
    expect(words).toContain("Сәтті");
    expect(words).toContain("GitHub-тан жаңарту мүмкін болмады: GitHub-қа қосылу мүмкін болмады.");
  });

  it("shows the request error and the loading state", () => {
    expect(text(render({ status: null, error: "HTTP 500" }))).toContain("Көшірме күйін жүктеу мүмкін болмады: HTTP 500");
    expect(render({ status: null, loading: true })).toContain('data-testid="backup-loading"');
  });

  it("links the Google Drive folder with the backups when the API gives one", () => {
    const markup = render({ status: status({ drive_folder_url: "https://drive.google.com/drive/folders/1AbC-dEf_GhIjKlMnOpQrStUvWxYz0123" }) });
    expect(text(markup)).toContain("Google Drive-тағы қалта");
    expect(markup).toContain('href="https://drive.google.com/drive/folders/1AbC-dEf_GhIjKlMnOpQrStUvWxYz0123"');
    expect(markup).toMatch(/href="https:\/\/drive[^"]*" target="_blank" rel="noopener noreferrer"/);
    expect(text(render({ status: status({ drive_folder_url: null }) }))).not.toContain("Google Drive");
    const unknown = render({ status: status({ state: "unknown", latest_run: null, last_success: null, drive_folder_url: "https://drive.google.com/drive/folders/1AbC-dEf_GhIjKlMnOpQrStUvWxYz0123" }) });
    expect(text(unknown)).toContain("Google Drive-тағы қалта");
  });

  it("drops a Drive link that is not a Drive folder", () => {
    for (const url of ["javascript:alert(1)", "https://drive.google.com.evil.example/drive/folders/1AbC-dEf_GhIjKlMn",
      "https://drive.google.com/file/d/1AbC-dEf_GhIjKlMn/view"]) {
      expect(render({ status: status({ drive_folder_url: url }) })).not.toContain("Google Drive");
    }
  });

  it("drops links that do not go to github.com", () => {
    const markup = render({ status: status({ latest_run: run({ html_url: "javascript:alert(1)" }), workflow_url: "https://evil.example" }) });
    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain("evil.example");
  });
});

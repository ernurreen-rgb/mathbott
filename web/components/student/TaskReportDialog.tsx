"use client";

import { useEffect, useRef, useState } from "react";
import { MIN_TASK_REPORT_LENGTH } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

const MAX_TASK_REPORT_LENGTH = 500;

type SendTaskReport = (taskId: number, message: string) => Promise<{ error: string | null }>;

/** State and submit flow for the "Шағым" dialog. `send` is null while the user is unknown. */
export function useTaskReport(send: SendTaskReport | null) {
  const [taskId, setTaskId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const open = (id: number) => {
    setTaskId(id);
    setMessage("");
  };

  const submit = async () => {
    const trimmed = message.trim();
    if (submittingRef.current || !send || taskId === null || trimmed.length < MIN_TASK_REPORT_LENGTH) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { error } = await send(taskId, trimmed);
      if (error) {
        showToast.error(tr("report.errorPrefix", { error }));
        return;
      }
      showToast.success(tr("report.sent"));
      setTaskId(null);
      setMessage("");
    } catch (e: any) {
      showToast.error(tr("report.errorPrefix", { error: e?.message || tr("lesson.networkError") }));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return {
    open,
    dialog: {
      open: taskId !== null,
      message,
      onMessageChange: setMessage,
      submitting,
      onCancel: () => {
        if (!submittingRef.current) setTaskId(null);
      },
      onSubmit: submit,
    },
  };
}

type TaskReportDialogProps = ReturnType<typeof useTaskReport>["dialog"];

export function TaskReportDialog({ open, message, onMessageChange, submitting, onCancel, onSubmit }: TaskReportDialogProps) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting, onCancel]);

  if (!open) return null;
  const canSubmit = message.trim().length >= MIN_TASK_REPORT_LENGTH && !submitting;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel();
      }}
    >
      <div
        className="qmu-page qmu-card w-full max-w-md p-6"
        style={{
          backgroundColor: "var(--qmu-surface)",
          boxShadow: "0 8px 0 var(--qmu-card-edge), 0 24px 60px rgba(0, 0, 0, 0.28)",
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-report-title"
      >
        <h3
          id="task-report-title"
          className="qmu-display text-xl font-extrabold mb-2"
          style={{ color: "var(--qmu-fg)" }}
        >
          {t("report.title")}
        </h3>
        <p className="text-sm font-semibold mb-4" style={{ color: "var(--qmu-fg-2)" }}>
          {t("report.body")}
        </p>
        <textarea
          value={message}
          onChange={(e) => onMessageChange(e.target.value)}
          placeholder={t("report.placeholder")}
          className="w-full rounded-2xl px-3.5 py-2.5 text-base font-medium min-h-[108px] resize-none mb-2 focus:outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)]"
          style={{
            backgroundColor: "var(--qmu-surface-2)",
            color: "var(--qmu-fg)",
            border: "2px solid var(--qmu-border-strong)",
          }}
          maxLength={MAX_TASK_REPORT_LENGTH}
        />
        <div className="qmu-mono text-xs font-semibold mb-5" style={{ color: "var(--qmu-muted)" }}>
          {t("report.counter", { length: message.length, max: MAX_TASK_REPORT_LENGTH, min: MIN_TASK_REPORT_LENGTH })}
        </div>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="qmu-btn-secondary px-4 py-2.5 text-sm"
            disabled={submitting}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={!canSubmit}
            className="qmu-btn-warm px-5 py-2.5 text-sm"
          >
            {submitting ? t("report.sending") : t("report.send")}
          </button>
        </div>
      </div>
    </div>
  );
}

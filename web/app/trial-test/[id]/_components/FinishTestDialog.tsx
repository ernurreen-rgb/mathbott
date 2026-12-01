"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n/provider";
import styles from "../TrialTestWorkspace.module.css";

type FinishTestDialogProps = {
  open: boolean;
  /** 1-based numbers of the tasks without any answer. */
  unanswered: number[];
  /** 1-based numbers of the tasks answered only in part (one of two parts, some of the fields). */
  partial: number[];
  onCancel: () => void;
  onConfirm: () => void;
  onGoToTask: (taskNumber: number) => void;
};

/**
 * Asked before the test is sent. Tasks still without an answer, or with only part of one, are
 * listed by number, and each number goes back to its task.
 */
export default function FinishTestDialog({ open, unanswered, partial, onCancel, onConfirm, onGoToTask }: FinishTestDialogProps) {
  const { t } = useI18n();
  const backRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    // The safe choice has the focus, so Enter does not send a test by accident.
    backRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onCancel]);

  if (!open) return null;
  const unfinished = unanswered.length + partial.length > 0;

  const numbers = (label: string, items: number[]) =>
    items.length > 0 && (
      <div className={styles.finishList}>
        <p className={styles.finishListTitle}>{label}</p>
        <div className={styles.finishNumbers}>
          {items.map((n) => (
            <button
              key={n}
              type="button"
              className={styles.finishNumber}
              aria-label={t("trial.goToTaskAria", { n })}
              onClick={() => onGoToTask(n)}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    );

  return (
    <div
      className={styles.finishBackdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="finish-test-title"
        aria-describedby="finish-test-summary"
        className={styles.finishDialog}
      >
        <h2 id="finish-test-title" className={styles.finishTitle}>{t("trial.finishConfirmTitle")}</h2>
        {unfinished ? (
          <div id="finish-test-summary" className={styles.finishWarning}>
            {numbers(t("trial.finishUnanswered", { count: unanswered.length }), unanswered)}
            {numbers(t("trial.finishPartial", { count: partial.length }), partial)}
            <p className={styles.finishHint}>{t("trial.finishGoHint")}</p>
          </div>
        ) : (
          <p id="finish-test-summary" className={styles.finishText}>{t("trial.finishAllAnswered")}</p>
        )}
        <p className={styles.finishText}>{t("trial.finishFinal")}</p>
        <div className={styles.finishActions}>
          <button ref={backRef} type="button" onClick={onCancel} className={styles.finishBack}>
            {t("trial.finishBack")}
          </button>
          <button type="button" onClick={onConfirm} className={styles.finishConfirm}>
            {unfinished ? t("trial.finishAnyway") : t("trial.finishConfirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

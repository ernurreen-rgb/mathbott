"use client";

import type { CSSProperties } from "react";

import CountUp from "@/components/student/CountUp";
import Icon from "@/components/ui/Icon";
import { confettiPieces } from "@/lib/celebrate";

import StreakReminderPrompt from "./StreakReminderPrompt";
import { useI18n } from "@/lib/i18n/provider";

type Action = { label: string; onClick: () => void; disabled?: boolean };

type Props = {
  miniIndex: number;
  totalTasks: number;
  /** First-attempt mistakes; unknown until the server has counted the finished mini-lesson. */
  mistakes: number | null;
  pendingReview: number;
  primary: Action;
  onPrevTask: () => void;
  /** Null when the primary action already goes back to the section. */
  onBackToSection: (() => void) | null;
  /** Signed-in student: offers the daily streak reminder. */
  email?: string | null;
  /** Finished during this visit: confetti and counting numbers. A revisit opens it still. */
  celebrate?: boolean;
};

export default function MiniLessonSummary({
  miniIndex,
  totalTasks,
  mistakes,
  pendingReview,
  primary,
  onPrevTask,
  onBackToSection,
  email,
  celebrate = false,
}: Props) {
  const { t } = useI18n();
  const firstTry = mistakes === null ? null : Math.max(0, totalTasks - mistakes);
  const share = firstTry === null || totalTasks === 0 ? null : Math.round((firstTry / totalTasks) * 100);
  const flawless = firstTry !== null && firstTry === totalTasks && totalTasks > 0;

  return (
    <div className="flex flex-col items-center py-5 text-center md:py-8">
      <span aria-hidden="true" className="relative flex">
        {celebrate && (
          <span className="qmu-confetti">
            {confettiPieces(flawless ? 22 : 16, flawless).map((piece, index) => (
              <span
                key={index}
                data-shape={piece.shape}
                style={
                  {
                    "--dx": `${piece.dx}px`,
                    "--dy": `${piece.dy}px`,
                    "--rot": `${piece.rotate}deg`,
                    "--delay": `${piece.delay}s`,
                    "--c": piece.color,
                  } as CSSProperties
                }
              />
            ))}
          </span>
        )}
        <span
          className="relative flex h-20 w-20 items-center justify-center rounded-3xl animate-pop-in motion-reduce:animate-none"
          style={
            flawless
              ? {
                  backgroundColor: "var(--qmu-gold-soft)",
                  color: "var(--qmu-gold)",
                  border: "2px solid var(--qmu-gold-line)",
                  boxShadow: "0 5px 0 var(--qmu-gold-line)",
                }
              : {
                  backgroundColor: "var(--qmu-brand-soft)",
                  color: "var(--qmu-brand-ink)",
                  border: "2px solid var(--qmu-brand-line)",
                  boxShadow: "0 5px 0 var(--qmu-brand-line)",
                }
          }
        >
          <Icon name={flawless ? "crown" : "trophy"} className="h-10 w-10" />
        </span>
      </span>

      <h2
        className="qmu-display mt-5 text-2xl sm:text-3xl font-extrabold tracking-tight"
        style={{ color: "var(--qmu-fg)" }}
      >
        {t("summary.miniDone", { n: miniIndex })}
      </h2>
      {flawless && (
        <p className="qmu-display mt-1.5 text-sm font-extrabold" style={{ color: "var(--qmu-gold)" }}>
          {t("summary.flawless")}
        </p>
      )}

      <dl className="mt-6 grid w-full max-w-sm grid-cols-2 gap-3.5">
        <div
          className="rounded-2xl p-4"
          style={{
            backgroundColor: "var(--qmu-surface-2)",
            border: "2px solid var(--qmu-border)",
          }}
        >
          <dt
            className="qmu-display text-[11px] font-extrabold uppercase tracking-wider"
            style={{ color: "var(--qmu-muted)" }}
          >
            {t("summary.tasks")}
          </dt>
          <dd
            className="qmu-mono mt-1.5 text-2xl font-bold"
            style={{ color: "var(--qmu-fg)" }}
          >
            <CountUp value={totalTasks} durationMs={celebrate ? 700 : 0} />
          </dd>
        </div>

        <div
          className="rounded-2xl p-4"
          style={{
            backgroundColor: "var(--qmu-surface-2)",
            border: "2px solid var(--qmu-border)",
          }}
        >
          <dt
            className="qmu-display text-[11px] font-extrabold uppercase tracking-wider"
            style={{ color: "var(--qmu-muted)" }}
          >
            {t("summary.firstTry")}
          </dt>
          <dd
            className="qmu-mono mt-1.5 text-2xl font-bold"
            style={{ color: "var(--qmu-success)" }}
          >
            {firstTry === null ? "—" : <CountUp value={firstTry} format={(n) => `${n}/${totalTasks}`} durationMs={celebrate ? 700 : 0} />}
          </dd>
          {share !== null && (
            <div
              className="mt-2.5 h-2 overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--qmu-surface)" }}
              aria-hidden="true"
            >
              <div
                className={`${celebrate ? "qmu-fill-in " : ""}h-full rounded-full`}
                style={{ width: `${share}%`, backgroundColor: "var(--qmu-success-solid)" }}
              />
            </div>
          )}
        </div>
      </dl>

      {pendingReview > 0 && (
        <p className="mt-4 max-w-sm text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
          {t("summary.pendingReview", { count: pendingReview })}
        </p>
      )}

      {/* Above the buttons, so a phone shows it without scrolling before "next" is tapped. */}
      {email && <StreakReminderPrompt email={email} />}

      <div className="mt-6 w-full max-w-sm space-y-2.5">
        <button
          type="button"
          onClick={primary.onClick}
          disabled={primary.disabled}
          className="qmu-btn-primary h-12 w-full px-5 text-base inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
        >
          {primary.label} <Icon name="arrowRight" size={18} />
        </button>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onPrevTask}
            className="qmu-btn-secondary h-11 flex-1 px-3 text-sm inline-flex items-center justify-center gap-1.5 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
          >
            <Icon name="arrowLeft" size={16} /> {t("summary.lastTask")}
          </button>
          {onBackToSection && (
            <button
              type="button"
              onClick={onBackToSection}
              className="qmu-btn-secondary h-11 flex-1 px-3 text-sm inline-flex items-center justify-center focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              {t("lesson.backToSection")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

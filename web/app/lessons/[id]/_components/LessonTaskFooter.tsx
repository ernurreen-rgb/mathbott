"use client";

import type { CSSProperties, ReactNode } from "react";
import Icon from "@/components/ui/Icon";
import MathRender from "@/components/ui/MathRender";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey, Translate } from "@/lib/i18n/translate";

/** correct/wrong: checked in this visit; solved: completed earlier, opened again. */
export type LessonVerdict = "correct" | "wrong" | "solved";

const PRAISE: MessageKey[] = ["footer.praise.0", "footer.praise.1", "footer.praise.2", "footer.praise.3"];

type Props = {
  taskId: number;
  questionType?: string;
  verdict: LessonVerdict | null;
  /** Right answer to show after a wrong check: option texts or the raw stored answer. */
  correctMath?: string[];
  correctText?: string | null;
  /** The check itself failed (network, rate limit): not a verdict on the answer. */
  errorText?: string | null;
  hasPrev: boolean;
  canGoNext: boolean;
  /** True/false tasks submit on tap, so they have no check button. */
  showCheck: boolean;
  checkDisabled: boolean;
  checking: boolean;
  /** Main button after a check; "Келесі" unless the page has a better word for the next step. */
  nextLabel?: string;
  /** One short line under the verdict, e.g. "Бұл қате түзетілді." */
  detail?: ReactNode;
  onCheck: () => void;
  onNext: () => void;
  onPrev?: () => void;
  /** Without it there is no "Шағым" button (mistake review twins cannot be reported). */
  onReport?: () => void;
};

/** Directions of the little sparks around the check after a correct answer. */
const SPARKLE_ANGLES = [0, 60, 120, 180, 240, 300];

const formatStoredAnswer = (value: string, t: Translate, questionType?: string): string => {
  const trimmed = value.trim();
  if (questionType === "tf") {
    const lowered = trimmed.toLowerCase();
    if (lowered === "true" || lowered === "1") return `\\text{${t("footer.tfTrue")}}`;
    if (lowered === "false" || lowered === "0") return `\\text{${t("footer.tfFalse")}}`;
  }
  if (
    (questionType === "select" || questionType === "mcq" || questionType === "mcq6" || questionType === "context") &&
    trimmed.startsWith("[")
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String).join(", ");
    } catch {
      // Not JSON: show it as stored.
    }
  }
  return trimmed;
};

export default function LessonTaskFooter({
  taskId,
  questionType,
  verdict,
  correctMath = [],
  correctText,
  errorText,
  hasPrev,
  canGoNext,
  showCheck,
  checkDisabled,
  checking,
  nextLabel: nextLabelProp,
  detail,
  onCheck,
  onNext,
  onPrev,
  onReport,
}: Props) {
  const { t } = useI18n();
  const nextLabel = nextLabelProp ?? t("common.next");
  if (verdict === null) {
    return (
      <div
        className="shrink-0 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:rounded-b-3xl md:px-6 md:py-4"
        style={{
          backgroundColor: "var(--qmu-surface)",
          borderTop: "2px solid var(--qmu-border)",
        }}
      >
        {errorText && (
          <p
            role="alert"
            className="mb-2.5 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold"
            style={{
              backgroundColor: "var(--qmu-warm-soft)",
              color: "var(--qmu-warm)",
              border: "1.5px solid var(--qmu-warm-line)",
            }}
          >
            <Icon name="alert" className="shrink-0" />
            <span>{errorText}</span>
          </p>
        )}
        {/*
          The full row (Алдыңғы, Шағым, Тексеру) sits cleanly on desktop;
          on phones the Check button takes a full-width tactile row above Back & Report.
        */}
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2.5">
          {hasPrev && onPrev ? (
            <button
              type="button"
              onClick={onPrev}
              className="qmu-btn-secondary order-2 lg:order-1 px-3.5 py-2.5 text-sm inline-flex items-center gap-1.5 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              <Icon name="arrowLeft" size={16} /> {t("footer.prev")}
            </button>
          ) : (
            <div
              className="hidden lg:inline-flex lg:order-1 invisible px-3.5 py-2.5 text-sm font-bold items-center gap-1.5 select-none"
              aria-hidden="true"
            >
              <Icon name="arrowLeft" size={16} /> {t("footer.prev")}
            </div>
          )}

          {onReport && (
            <button
              type="button"
              onClick={onReport}
              className="order-3 lg:order-2 ml-auto lg:ml-0 min-h-10 inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold transition-colors hover:bg-[var(--qmu-warm-soft)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
              style={{ color: "var(--qmu-warm)" }}
            >
              <Icon name="report" size={16} /> {t("footer.report")}
            </button>
          )}

          {showCheck ? (
            <button
              type="button"
              onClick={onCheck}
              disabled={checkDisabled || checking}
              className="qmu-btn-primary order-1 lg:order-3 w-full lg:w-auto lg:min-w-[160px] px-6 py-3 text-base inline-flex items-center justify-center focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              {checking ? t("review.checking") : t("review.check")}
            </button>
          ) : (
            <div
              className="hidden lg:inline-flex lg:order-3 invisible lg:min-w-[160px] px-6 py-3 text-base font-bold items-center justify-center select-none"
              aria-hidden="true"
            >
              {t("review.check")}
            </div>
          )}
        </div>
      </div>
    );
  }

  const wrong = verdict === "wrong";
  const title = wrong ? t("lesson.wrong") : verdict === "solved" ? t("footer.solvedBefore") : t(PRAISE[taskId % PRAISE.length]);
  const shownText = correctMath.length === 0 && correctText ? formatStoredAnswer(correctText, t, questionType) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 px-4 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] md:rounded-b-3xl md:px-6 md:py-4 animate-slide-up motion-reduce:animate-none"
      style={{
        backgroundColor: wrong ? "var(--qmu-danger-soft)" : "var(--qmu-success-soft)",
        borderTop: `2px solid ${wrong ? "var(--qmu-danger-line)" : "var(--qmu-success-line)"}`,
      }}
    >
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span aria-hidden="true" className="relative shrink-0">
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-2xl text-static-white ${
                wrong ? "qmu-verdict-shake" : "animate-pop-in motion-reduce:animate-none"
              }`}
              style={{
                backgroundColor: wrong ? "var(--qmu-danger-solid)" : "var(--qmu-success-solid)",
                boxShadow: `0 3px 0 ${wrong ? "var(--qmu-danger-edge)" : "var(--qmu-success-edge)"}`,
              }}
            >
              <Icon name={wrong ? "close" : "check"} variant="outline" className="h-6 w-6" />
            </span>
            {verdict === "correct" && (
              <span className="qmu-sparkles">
                {SPARKLE_ANGLES.map((angle) => (
                  <span key={angle} style={{ "--angle": `${angle}deg` } as CSSProperties} />
                ))}
              </span>
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div
              className="qmu-display text-lg font-extrabold leading-tight pt-0.5"
              style={{ color: wrong ? "var(--qmu-danger)" : "var(--qmu-success)" }}
            >
              {title}
            </div>
            {wrong && (correctMath.length > 0 || shownText) && (
              <div className="mt-1 text-sm font-semibold" style={{ color: "var(--qmu-fg)" }}>
                <span className="font-bold" style={{ color: "var(--qmu-danger)" }}>
                  {t("quizPlay.correctAnswerLabel")}
                </span>{" "}
                {correctMath.length > 0 ? (
                  correctMath.map((answer, index) => (
                    <span key={`${taskId}-correct-${index}`} className="mr-2 inline-block font-bold">
                      <MathRender inline latex={answer} />
                    </span>
                  ))
                ) : (
                  <span className="font-bold">
                    <MathRender inline latex={shownText!} />
                  </span>
                )}
              </div>
            )}
            {detail && (
              <div className="mt-0.5 text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
                {detail}
              </div>
            )}
          </div>

          {onReport && (
            <button
              type="button"
              onClick={onReport}
              aria-label={t("footer.report")}
              title={t("footer.report")}
              className="sm:hidden flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-[var(--qmu-surface)]"
              style={{ color: "var(--qmu-warm)" }}
            >
              <Icon name="report" size={18} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onReport && (
            <button
              type="button"
              onClick={onReport}
              aria-label={t("footer.report")}
              title={t("footer.report")}
              className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors hover:bg-[var(--qmu-surface)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
              style={{ color: "var(--qmu-warm)" }}
            >
              <Icon name="report" size={18} />
            </button>
          )}
          {hasPrev && onPrev && (
            <button
              type="button"
              onClick={onPrev}
              aria-label={t("footer.prevTask")}
              title={t("footer.prevTask")}
              className="qmu-btn-secondary flex h-12 w-12 shrink-0 items-center justify-center focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              <Icon name="arrowLeft" size={18} />
            </button>
          )}
          {canGoNext && (
            <button
              type="button"
              onClick={onNext}
              className={`${
                wrong ? "qmu-btn-danger" : "qmu-btn-success"
              } h-12 flex-1 sm:flex-none sm:min-w-[164px] px-6 text-base inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]`}
            >
              {nextLabel} <Icon name="arrowRight" size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

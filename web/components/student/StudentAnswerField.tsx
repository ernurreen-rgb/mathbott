"use client";

import Icon from "@/components/ui/Icon";
import StudentChoiceAnswerFields from "./StudentChoiceAnswerFields";
import StudentMathAnswerInput from "./StudentMathAnswerInput";
import StudentWrittenAnswerFields, { type WrittenAnswerLabel } from "./StudentWrittenAnswerFields";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import { getTaskMcqCorrectCount } from "@/lib/question-options";
import type { LessonTask } from "@/types";
import { useI18n } from "@/lib/i18n/provider";
import type { Translate } from "@/lib/i18n/translate";

/** The checked answer: the controls lock and show what was right. */
export type StudentAnswerResult = {
  correct: boolean;
  /** The graded key; when the answer is correct, the student's own answer stands in for it. */
  correctAnswer?: string | null;
};

interface StudentAnswerFieldProps {
  task: LessonTask;
  value: string;
  onChange: (value: string) => void;
  /** Practice screens pass the checked result; the trial test and the admin preview never do. */
  result?: StudentAnswerResult | null;
  /** True/false is answered with one tap: given this, the tap also checks it (lesson, review). */
  onSubmit?: (value: string) => void;
  /** A check is running: the true/false buttons wait for it. */
  checking?: boolean;
  /** Option layout for choice tasks ("auto" uses 2x2 grid for short math options on desktop). */
  choiceLayout?: "grid" | "stack" | "auto";
}

const TF_CHOICES = [
  { value: "true", label: "footer.tfTrue", icon: "check" as const },
  { value: "false", label: "footer.tfFalse", icon: "close" as const },
] as const;

const normalizeTf = (value?: string | null) => {
  const normalized = value?.toLowerCase().trim();
  if (normalized === "true" || normalized === "1") return "true";
  if (normalized === "false" || normalized === "0") return "false";
  return "";
};

const selectLabels = (task: LessonTask, t: Translate): WrittenAnswerLabel[] =>
  [0, 1].map((index) => ({
    prefix: `${String.fromCharCode(65 + index)})`,
    text: task.subquestions?.[index]?.text || t("answer.subquestionN", { n: index + 1 }),
  }));

/**
 * The answer controls of one task, picked by its type and answer mode. The lesson, the mistake
 * review, the trial test and the admin preview all use it, so a student sees the same field
 * everywhere and the admin preview shows exactly that.
 */
export default function StudentAnswerField({
  task,
  value,
  onChange,
  result,
  onSubmit,
  checking = false,
  choiceLayout = "auto",
}: StudentAnswerFieldProps) {
  const { t } = useI18n();
  const answered = !!result;
  const correct = !!result?.correct;
  const key = result ? result.correctAnswer || (correct ? value : "") : "";
  const questionType = task.question_type || "input";

  if (questionType === "tf") {
    const selected = normalizeTf(value);
    const keyTf = normalizeTf(key);
    // A tap that checks straight away shows no separate "selected" state before the result.
    const showSelection = !onSubmit;
    return (
      <div className="grid grid-cols-2 gap-3" role="group" aria-label={t("answer.chooseGroupAria")}>
        {TF_CHOICES.map((choice) => {
          const isSelected = selected === choice.value;
          const isKey = keyTf === choice.value;
          const state = answered
            ? isSelected
              ? isKey
                ? "correct"
                : "wrong"
              : isKey
                ? "missed-correct"
                : "muted"
            : isSelected && showSelection
              ? "selected"
              : "idle";

          const badgeStyle =
            state === "correct" || state === "missed-correct"
              ? { backgroundColor: "var(--qmu-success-solid)", color: "#ffffff" }
              : state === "wrong"
                ? { backgroundColor: "var(--qmu-danger-solid)", color: "#ffffff" }
                : state === "selected"
                  ? { backgroundColor: "var(--qmu-brand)", color: "var(--qmu-brand-fg)" }
                  : state === "muted"
                    ? { backgroundColor: "var(--qmu-surface-3)", color: "var(--qmu-muted)" }
                    : choice.value === "true"
                      ? { backgroundColor: "var(--qmu-success-soft)", color: "var(--qmu-success)" }
                      : { backgroundColor: "var(--qmu-danger-soft)", color: "var(--qmu-danger)" };

          return (
            <button
              key={choice.value}
              type="button"
              disabled={checking || answered}
              aria-label={t("answer.chooseAria", { label: t(choice.label) })}
              aria-pressed={isSelected && (answered || showSelection)}
              data-state={state}
              onClick={() => {
                onChange(choice.value);
                onSubmit?.(choice.value);
              }}
              className={`qmu-choice min-h-[58px] px-4 py-3.5 font-extrabold text-base flex items-center justify-center gap-2.5 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)] ${
                checking || answered ? "cursor-default" : "cursor-pointer"
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={badgeStyle}
              >
                <Icon name={choice.icon} variant="outline" className="h-4 w-4" />
              </span>
              <span className="qmu-display">{t(choice.label)}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (questionType === "select" || questionType === "mcq" || questionType === "mcq6" || questionType === "context") {
    const isSelect = questionType === "select";
    const count = isSelect ? 2 : getTaskMcqCorrectCount(task);

    if (getTaskAnswerMode(task) === "choices") {
      return (
        <StudentChoiceAnswerFields
          task={task}
          value={value}
          onChange={onChange}
          layout={choiceLayout}
          disabled={answered || checking}
          isAnswered={answered}
          isCorrect={correct}
          correctAnswer={key || undefined}
          selectedAnswer={value}
        />
      );
    }

    return (
      <div className="space-y-3">
        {!isSelect && count > 1 && (
          <p className="text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
            {t("answer.writeN", { count })}
          </p>
        )}
        <div
          className={answered ? "qmu-answer-box rounded-2xl p-1.5" : ""}
          style={
            answered
              ? {
                  backgroundColor: correct ? "var(--qmu-success-soft)" : "var(--qmu-danger-soft)",
                  border: `2px solid ${correct ? "var(--qmu-success-solid)" : "var(--qmu-danger-solid)"}`,
                }
              : undefined
          }
        >
          <StudentWrittenAnswerFields
            value={value}
            onChange={onChange}
            count={count}
            disabled={answered || checking}
            labels={isSelect ? selectLabels(task, t) : []}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={answered ? "qmu-answer-box rounded-2xl p-1.5" : ""}
      style={
        answered
          ? {
              backgroundColor: correct ? "var(--qmu-success-soft)" : "var(--qmu-danger-soft)",
              border: `2px solid ${correct ? "var(--qmu-success-solid)" : "var(--qmu-danger-solid)"}`,
            }
          : undefined
      }
    >
      <StudentMathAnswerInput
        value={value}
        onChange={onChange}
        disabled={answered || checking}
        placeholder={t("answer.placeholder")}
      />
    </div>
  );
}

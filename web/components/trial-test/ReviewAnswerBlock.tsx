"use client";

import type { CSSProperties } from "react";
import MathRender from "@/components/ui/MathRender";
import { hasEmptyMcqOptionTexts } from "@/lib/comparison-task";
import { getTaskMcqCorrectCount, parseMcqAnswerLabels } from "@/lib/question-options";
import { parseWrittenAnswerSlots } from "@/lib/written-answer";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import { TrialTestDetails } from "@/types";
import type { ReviewAnswer } from "@/lib/trial-test-review";
import { useI18n } from "@/lib/i18n/provider";

type QuestionType = "input" | "tf" | "mcq" | "mcq6" | "select" | "context";

export type TrialTestReviewAnswer = ReviewAnswer;

const parseSelectAnswerPair = (value?: string): [string, string] => {
  if (!value) return ["", ""];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return [String(parsed[0] || ""), String(parsed[1] || "")];
    }
  } catch {
    // Ignore malformed historic payloads.
  }
  return ["", ""];
};

const normalizeTfValue = (value?: string | null): "true" | "false" | "" => {
  const lowered = String(value ?? "").trim().toLowerCase();
  if (lowered === "true" || lowered === "1") return "true";
  if (lowered === "false" || lowered === "0") return "false";
  return "";
};

const renderMathOrText = (value: string, emptyLabel: string) => {
  if (!value) return <span>{emptyLabel}</span>;
  return <MathRender inline latex={value} />;
};

export const isReviewResultActuallyCorrect = (
  _task: TrialTestDetails["tasks"][number],
  result?: TrialTestReviewAnswer | null
) => result?.correct ?? false;

const renderSelectChoice = (
  options: NonNullable<TrialTestDetails["tasks"][number]["options"]>,
  label: string,
  noAnswer: string,
  preferWritten = false
) => {
  const trimmed = label.trim();
  const upper = trimmed.toUpperCase();
  if (!upper) return <span>{noAnswer}</span>;
  if (preferWritten) return <MathRender inline latex={trimmed} />;
  const option = options.find((item) => (item.label || "").trim().toUpperCase() === upper);
  if (!option) return <MathRender inline latex={trimmed} />;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="qmu-display font-extrabold">{option.label}</span>
      <MathRender inline latex={option.text} />
    </span>
  );
};

function toneBoxStyle(tone: "correct" | "partial" | "wrong" | "neutral"): CSSProperties {
  if (tone === "correct") {
    return {
      backgroundColor: "var(--qmu-success-soft)",
      borderColor: "var(--qmu-success-line)",
      color: "var(--qmu-success)",
    };
  }
  if (tone === "partial") {
    return {
      backgroundColor: "var(--qmu-warm-soft)",
      borderColor: "var(--qmu-warm-line)",
      color: "var(--qmu-warm)",
    };
  }
  if (tone === "wrong") {
    return {
      backgroundColor: "var(--qmu-danger-soft)",
      borderColor: "var(--qmu-danger-line)",
      color: "var(--qmu-danger)",
    };
  }
  return {
    backgroundColor: "var(--qmu-surface)",
    borderColor: "var(--qmu-border)",
    color: "var(--qmu-fg)",
  };
}

function optionBadgeStyle(tone: "correct" | "wrong" | "neutral"): CSSProperties {
  if (tone === "correct") {
    return {
      backgroundColor: "var(--qmu-success-solid)",
      color: "#ffffff",
    };
  }
  if (tone === "wrong") {
    return {
      backgroundColor: "var(--qmu-danger-solid)",
      color: "#ffffff",
    };
  }
  return {
    backgroundColor: "var(--qmu-surface-2)",
    color: "var(--qmu-fg-2)",
  };
}

/** Read-only view of one answered task: the student's choice and, when wrong, the right answer. */
export function ReviewAnswerBlock({
  task,
  result,
}: {
  task: TrialTestDetails["tasks"][number];
  result?: TrialTestReviewAnswer | null;
}) {
  const { t } = useI18n();
  const noAnswer = t("review.noAnswer");
  const resultAnswer = result && typeof result === "object" ? result : undefined;
  const userAnswerRaw = resultAnswer?.answer ?? "";
  const userAnswer = userAnswerRaw || noAnswer;
  const correctAnswer = resultAnswer?.correct_answer ?? task.answer ?? "";
  const qt: QuestionType = (task.question_type || "input") as QuestionType;
  const isCorrect = isReviewResultActuallyCorrect(task, resultAnswer);
  const userMcqLabels = parseMcqAnswerLabels(userAnswerRaw);
  const correctMcqLabels = parseMcqAnswerLabels(correctAnswer);

  if (qt === "mcq" || qt === "mcq6" || qt === "context") {
    const options = task.options || [];
    const isWrittenAnswer = getTaskAnswerMode(task) === "written";
    const writtenAnswers = parseWrittenAnswerSlots(userAnswerRaw, getTaskMcqCorrectCount(task)).filter((item) => item.trim());
    const isPartial =
      typeof resultAnswer?.score === "number" &&
      typeof resultAnswer?.max_score === "number" &&
      resultAnswer.score > 0 &&
      resultAnswer.score < resultAnswer.max_score;
    const writtenTone = isCorrect ? "correct" : isPartial ? "partial" : "wrong";

    return (
      <div className="mt-2 space-y-3">
        {isWrittenAnswer && (
          <div className="rounded-2xl border-2 p-3.5" style={toneBoxStyle(writtenTone)}>
            <div className="qmu-display mb-1.5 text-xs font-extrabold uppercase tracking-wide">
              {t("reviewBlock.yourAnswer")}
            </div>
            <div className="flex flex-wrap gap-3 font-semibold" style={{ color: "var(--qmu-fg)" }}>
              {writtenAnswers.length > 0 ? (
                writtenAnswers.map((answer, index) => (
                  <MathRender key={`written-review-${index}`} inline latex={answer} />
                ))
              ) : (
                <span className="text-sm" style={{ color: "var(--qmu-muted)" }}>{noAnswer}</span>
              )}
            </div>
          </div>
        )}
        <div className={`grid gap-2.5 ${hasEmptyMcqOptionTexts(options) ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-1"}`}>
          {options.map((option) => {
            const labelUpper = (option.label || "").trim().toUpperCase();
            const isUserChoice = !isWrittenAnswer && userMcqLabels.includes(labelUpper as any);
            const isCorrectOption = correctMcqLabels.includes(labelUpper as any);
            const labelOnly = hasEmptyMcqOptionTexts(options);

            let tone: "correct" | "wrong" | "neutral" = "neutral";
            if ((isUserChoice && (isCorrect || isCorrectOption)) || (!isUserChoice && isCorrectOption)) {
              tone = "correct";
            } else if (isUserChoice && !isCorrectOption) {
              tone = "wrong";
            }

            return (
              <div
                key={option.label}
                className={`rounded-2xl border-2 p-3.5 ${labelOnly ? "flex items-center justify-center text-center" : "text-left"}`}
                style={toneBoxStyle(tone)}
              >
                {labelOnly ? (
                  <span
                    className="qmu-display inline-flex h-8 w-8 items-center justify-center rounded-xl text-sm font-extrabold"
                    style={optionBadgeStyle(tone)}
                  >
                    {option.label}
                  </span>
                ) : (
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
                    <span
                      className="qmu-display inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold"
                      style={optionBadgeStyle(tone)}
                    >
                      {option.label}
                    </span>
                    <div
                      className="min-w-0 break-words whitespace-normal font-semibold"
                      style={{ color: "var(--qmu-fg)" }}
                    >
                      <MathRender inline latex={option.text} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (qt === "tf") {
    const options = [
      { label: t("footer.tfTrue"), value: "true" },
      { label: t("footer.tfFalse"), value: "false" },
    ] as const;
    const userTf = normalizeTfValue(userAnswerRaw);
    const correctTf = normalizeTfValue(correctAnswer);

    return (
      <div className="mt-2 grid grid-cols-2 gap-3">
        {options.map((option) => {
          const isUserChoice = userTf === option.value;
          const isCorrectOption = correctTf === option.value;

          let tone: "correct" | "wrong" | "neutral" = "neutral";
          if ((isUserChoice && (isCorrect || isCorrectOption)) || (!isCorrect && isCorrectOption)) {
            tone = "correct";
          } else if (isUserChoice && !isCorrect) {
            tone = "wrong";
          }

          return (
            <div
              key={option.value}
              className="qmu-display rounded-2xl border-2 p-3.5 text-center text-sm sm:text-base font-extrabold"
              style={toneBoxStyle(tone)}
            >
              {option.label}
            </div>
          );
        })}
      </div>
    );
  }

  if (qt === "select") {
    const options = task.options || [];
    const subquestions = task.subquestions || [];
    const userChoices = parseSelectAnswerPair(userAnswerRaw);
    const correctChoices = parseSelectAnswerPair(correctAnswer);
    const isWrittenSelectAnswer = getTaskAnswerMode(task) === "written";

    return (
      <div className="mt-2 space-y-3">
        {[0, 1].map((index) => {
          const subquestion = subquestions[index];
          const userChoice = userChoices[index];
          const correctChoice = correctChoices[index];
          const correctOptionText = options.find(
            (item) => (item.label || "").trim().toUpperCase() === correctChoice.trim().toUpperCase()
          )?.text;
          const rowCorrect = Boolean(
            isCorrect ||
            (!isWrittenSelectAnswer &&
              userChoice.trim().toUpperCase() &&
              userChoice.trim().toUpperCase() === correctChoice.trim().toUpperCase()) ||
            (isWrittenSelectAnswer &&
              userChoice.trim() &&
              (userChoice.trim() === correctChoice.trim() ||
                (correctOptionText && userChoice.trim() === correctOptionText.trim())))
          );

          return (
            <div
              key={`select-${task.id}-${index}`}
              className="rounded-2xl border-2 p-4 space-y-2"
              style={{
                backgroundColor: "var(--qmu-surface-2)",
                borderColor: "var(--qmu-border)",
              }}
            >
              <div className="text-sm font-bold" style={{ color: "var(--qmu-fg)" }}>
                <span className="qmu-display font-extrabold">{String.fromCharCode(65 + index)}.</span>{" "}
                {subquestion?.text ? <MathRender inline latex={subquestion.text} /> : t("reviewBlock.questionNth", { n: index + 1 })}
              </div>
              <div className="text-sm font-semibold">
                <span style={{ color: "var(--qmu-muted)" }}>{t("reviewBlock.yourAnswer")}: </span>
                <span style={{ color: rowCorrect ? "var(--qmu-success)" : "var(--qmu-danger)" }}>
                  {renderSelectChoice(options, userChoice, noAnswer, isWrittenSelectAnswer)}
                </span>
              </div>
              {!rowCorrect && correctChoice && (
                <div className="text-sm font-semibold">
                  <span style={{ color: "var(--qmu-muted)" }}>{t("quizPlay.correctAnswerLabel")} </span>
                  <span style={{ color: "var(--qmu-success)" }}>
                    {renderSelectChoice(options, correctChoice, noAnswer, isWrittenSelectAnswer && !correctOptionText)}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2.5">
      <div
        className="rounded-2xl border-2 p-3.5 font-semibold"
        style={toneBoxStyle(isCorrect ? "correct" : "wrong")}
      >
        <span className="qmu-display font-extrabold">{t("reviewBlock.yourAnswer")}: </span>
        <span style={{ color: "var(--qmu-fg)" }}>{renderMathOrText(userAnswerRaw, userAnswer)}</span>
      </div>
      {!isCorrect && correctAnswer && (
        <div className="rounded-2xl border-2 p-3.5 font-semibold" style={toneBoxStyle("correct")}>
          <span className="qmu-display font-extrabold">{t("quizPlay.correctAnswerLabel")} </span>
          <span style={{ color: "var(--qmu-fg)" }}>{renderMathOrText(correctAnswer, noAnswer)}</span>
        </div>
      )}
    </div>
  );
}

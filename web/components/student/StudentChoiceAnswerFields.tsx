"use client";

import MathRender from "@/components/ui/MathRender";
import Icon from "@/components/ui/Icon";
import { hasEmptyMcqOptionTexts } from "@/lib/comparison-task";
import {
  getMcqSelectableCount,
  parseMcqAnswerLabels,
  toggleMcqAnswerLabel,
  type McqOptionLabel,
} from "@/lib/question-options";
import type { LessonTask } from "@/types";
import { useI18n } from "@/lib/i18n/provider";

interface StudentChoiceAnswerFieldsProps {
  task: LessonTask;
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  layout?: "grid" | "stack" | "auto";
  isAnswered?: boolean;
  isCorrect?: boolean;
  correctAnswer?: string;
  selectedAnswer?: string;
}

type ChoiceVisualState = "idle" | "selected" | "correct" | "wrong" | "missed-correct" | "muted";

function resolveChoiceState({
  isAnswered,
  isSelected,
  isCorrect,
  isCorrectOption,
}: {
  isAnswered: boolean;
  isSelected: boolean;
  isCorrect: boolean;
  isCorrectOption: boolean;
}): ChoiceVisualState {
  if (isAnswered) {
    if (isSelected && (isCorrect || isCorrectOption)) return "correct";
    if (isSelected && !isCorrectOption && !isCorrect) return "wrong";
    if (!isSelected && isCorrectOption) return "missed-correct";
    return "muted";
  }
  return isSelected ? "selected" : "idle";
}

function keycapStyle(state: ChoiceVisualState): { backgroundColor: string; color: string } {
  switch (state) {
    case "selected":
      return { backgroundColor: "var(--qmu-brand)", color: "var(--qmu-brand-fg)" };
    case "correct":
    case "missed-correct":
      return { backgroundColor: "var(--qmu-success-solid)", color: "#ffffff" };
    case "wrong":
      return { backgroundColor: "var(--qmu-danger-solid)", color: "#ffffff" };
    case "muted":
      return { backgroundColor: "var(--qmu-surface-3)", color: "var(--qmu-muted)" };
    default:
      return { backgroundColor: "var(--qmu-surface-2)", color: "var(--qmu-fg-2)" };
  }
}

const parseSelectAnswer = (value?: string): string[] => {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? [String(parsed[0] || ""), String(parsed[1] || "")] : ["", ""];
  } catch {
    return ["", ""];
  }
};

export default function StudentChoiceAnswerFields({
  task,
  value,
  onChange,
  disabled = false,
  layout = "stack",
  isAnswered = false,
  isCorrect = false,
  correctAnswer,
  selectedAnswer,
}: StudentChoiceAnswerFieldsProps) {
  const { t } = useI18n();
  const options = task.options || [];
  const labelOnlyOptions = hasEmptyMcqOptionTexts(options);
  const autoGrid =
    layout === "auto" &&
    options.length >= 4 &&
    options.length <= 6 &&
    options.every((opt) => (opt.text || "").trim().length <= 42);
  const optionLayoutClass = labelOnlyOptions
    ? "grid grid-cols-2 gap-3 sm:grid-cols-4"
    : layout === "grid" || autoGrid
      ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
      : "grid grid-cols-1 gap-3";

  if (task.question_type === "select") {
    const effectiveSelectValue = value || selectedAnswer || "";
    const selected = parseSelectAnswer(effectiveSelectValue);
    const correctArr = parseSelectAnswer(
      correctAnswer || (isCorrect && effectiveSelectValue ? effectiveSelectValue : task.answer || "")
    );
    return (
      <div className="space-y-4">
        {[0, 1].map((index) => {
          const subqCorrect = task.subquestions?.[index]?.correct || correctArr[index];
          return (
            <div key={`${task.id}-select-${index}`} className="space-y-2.5">
              <div
                className="qmu-display text-base font-bold"
                style={{ color: "var(--qmu-fg)" }}
              >
                {String.fromCharCode(65 + index)}){" "}
                <MathRender inline latex={task.subquestions?.[index]?.text || t("answer.subquestionN", { n: index + 1 })} />
              </div>
              <div className={optionLayoutClass}>
                {options.map((option) => {
                  const isSelected = selected[index].trim().toUpperCase() === option.label.trim().toUpperCase();
                  const isCorrectOption = Boolean(subqCorrect && subqCorrect.toUpperCase() === option.label.toUpperCase());
                  const state = resolveChoiceState({ isAnswered, isSelected, isCorrect, isCorrectOption });

                  return (
                    <button
                      key={`${task.id}-${index}-${option.label}`}
                      type="button"
                      disabled={disabled || isAnswered}
                      aria-pressed={isSelected}
                      data-state={state}
                      onClick={() => {
                        if (isAnswered) return;
                        const next = [...selected];
                        next[index] = option.label;
                        onChange(JSON.stringify(next));
                      }}
                      className={`qmu-choice min-h-[56px] px-4 py-3 text-base text-left flex items-center justify-between gap-3 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)] ${
                        disabled || isAnswered ? "cursor-default" : "cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="qmu-display flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold"
                          style={keycapStyle(state)}
                        >
                          {option.label}
                        </span>
                        <MathRender
                          inline
                          latex={option.text}
                          className="min-w-0 font-semibold"
                        />
                      </div>
                      {state === "correct" && (
                        <Icon name="check" className="w-5 h-5 shrink-0" style={{ color: "var(--qmu-success)" }} />
                      )}
                      {state === "wrong" && (
                        <Icon name="close" className="w-5 h-5 shrink-0" style={{ color: "var(--qmu-danger)" }} />
                      )}
                      {state === "missed-correct" && (
                        <span
                          className="qmu-display text-xs font-extrabold shrink-0 flex items-center gap-1"
                          style={{ color: "var(--qmu-success)" }}
                        >
                          <Icon name="check" className="w-3.5 h-3.5" /> {t("answer.correctBadge")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const maxSelectableCount = getMcqSelectableCount(task);
  const effectiveSelected = value || selectedAnswer || "";
  const selectedLabels = parseMcqAnswerLabels(effectiveSelected);
  const effectiveCorrect =
    correctAnswer || (isCorrect && effectiveSelected ? effectiveSelected : task.answer || "");
  const correctLabels = parseMcqAnswerLabels(effectiveCorrect);

  return (
    <div className="space-y-2">
      <div className={optionLayoutClass}>
        {options.map((option) => {
          const label = option.label.toUpperCase() as McqOptionLabel;
          const isSelected = selectedLabels.includes(label);
          const isCorrectOption = correctLabels.includes(label);
          const state = resolveChoiceState({ isAnswered, isSelected, isCorrect, isCorrectOption });

          return (
            <button
              key={`${task.id}-${option.label}`}
              type="button"
              disabled={disabled || isAnswered}
              aria-pressed={isSelected}
              data-state={state}
              onClick={() => {
                if (isAnswered) return;
                onChange(toggleMcqAnswerLabel(value, label, maxSelectableCount));
              }}
              className={`qmu-choice min-h-[56px] px-4 py-3 text-base flex items-center gap-3 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)] ${
                labelOnlyOptions ? "justify-center text-center" : "justify-between text-left"
              } ${disabled || isAnswered ? "cursor-default" : "cursor-pointer"}`}
            >
              {labelOnlyOptions ? (
                <>
                  <span
                    className="qmu-display flex h-9 w-9 items-center justify-center rounded-xl text-base font-extrabold"
                    style={keycapStyle(state)}
                  >
                    {option.label}
                  </span>
                  {state === "correct" && (
                    <Icon name="check" className="w-4 h-4 shrink-0" style={{ color: "var(--qmu-success)" }} />
                  )}
                  {state === "wrong" && (
                    <Icon name="close" className="w-4 h-4 shrink-0" style={{ color: "var(--qmu-danger)" }} />
                  )}
                  {state === "missed-correct" && (
                    <Icon name="check" className="w-4 h-4 shrink-0" style={{ color: "var(--qmu-success)" }} />
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="qmu-display flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold"
                      style={keycapStyle(state)}
                    >
                      {option.label}
                    </span>
                    <MathRender
                      inline
                      latex={option.text}
                      className="min-w-0 font-semibold"
                    />
                  </div>
                  {state === "correct" && (
                    <Icon name="check" className="w-5 h-5 shrink-0" style={{ color: "var(--qmu-success)" }} />
                  )}
                  {state === "wrong" && (
                    <Icon name="close" className="w-5 h-5 shrink-0" style={{ color: "var(--qmu-danger)" }} />
                  )}
                  {state === "missed-correct" && (
                    <span
                      className="qmu-display text-xs font-extrabold shrink-0 flex items-center gap-1"
                      style={{ color: "var(--qmu-success)" }}
                    >
                      <Icon name="check" className="w-3.5 h-3.5" /> {t("answer.correctBadge")}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

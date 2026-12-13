"use client";
import MathRender from "@/components/ui/MathRender";
import { hasEmptyMcqOptionTexts } from "@/lib/comparison-task";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import {
  getMcqCorrectOptionLimit,
  McqOptionLabel,
  parseMcqAnswerLabels,
  toggleMcqAnswerLabel
} from "@/lib/question-options";
import { BankPlacementTask } from "@/types";
import { getPlacementOptions, getPlacementQuestionType, getPlacementSubquestions, parseSelectAnswer } from "./model";

type Props = {
  currentPlacement: BankPlacementTask | null;
  previewAnswers: Record<number, string>;
  currentSlotIndex: number;
  setPreviewAnswer: (slotIndex: number, value: string) => void;
};

export default function CurrentSlotControls({ currentPlacement, previewAnswers, currentSlotIndex, setPreviewAnswer }: Props) {
  if (!currentPlacement) return null;

  const questionType = getPlacementQuestionType(currentPlacement);
  const answerMode = getTaskAnswerMode({
    question_type: questionType,
    answer_mode: currentPlacement.answer_mode || currentPlacement.bank_task?.answer_mode,
  });
  const options = getPlacementOptions(currentPlacement);
  const subquestions = getPlacementSubquestions(currentPlacement);
  const value = previewAnswers[currentSlotIndex] || "";

  if (questionType === "tf") {
    const isTrue = value === "true" || value === "1";
    const isFalse = value === "false" || value === "0";
    return (
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={isTrue} onClick={() => setPreviewAnswer(currentSlotIndex, "true")}
          className={`font-bold py-2.5 px-3 rounded-xl border-2 transition-colors ${isTrue
            ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
            : "bg-qmu-success-soft border-qmu-success-line text-qmu-success hover:bg-qmu-success-solid hover:text-white"
            }`}
        >
          Шын
        </button>
        <button
          type="button"
          aria-pressed={isFalse} onClick={() => setPreviewAnswer(currentSlotIndex, "false")}
          className={`font-bold py-2.5 px-3 rounded-xl border-2 transition-colors ${isFalse
            ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
            : "bg-qmu-danger-soft border-qmu-danger-line text-qmu-danger hover:bg-qmu-danger-solid hover:text-white"
            }`}
        >
          Жалған
        </button>
      </div>
    );
  }

  if (questionType === "select" && answerMode !== "written") {
    const selected = parseSelectAnswer(value);
    const subLabels = ["A", "B"];
    return (
      <div className="space-y-3">
        {[0, 1].map((subIndex) => {
          const subText = subquestions[subIndex]?.text || `${subIndex + 1}-қосымша сұрақ`;
          return (
            <div key={`slot-${currentSlotIndex}-sub-${subIndex}`} className="space-y-2">
              <div className="font-bold text-qmu-fg-2">{subLabels[subIndex]})</div>
              <div className="text-qmu-fg">
                <MathRender latex={subText} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {options.map((option, optionIndex) => {
                  const label = String(option?.label || "");
                  const isSelected = selected[subIndex] === label;
                  return (
                    <button
                      key={`slot-${currentSlotIndex}-sub-${subIndex}-option-${optionIndex}`}
                      aria-pressed={isSelected}
                      type="button"
                      onClick={() => {
                        const next = [...selected] as [string, string];
                        next[subIndex] = label;
                        setPreviewAnswer(currentSlotIndex, JSON.stringify(next));
                      }}
                      className={`text-left border-2 rounded-xl p-2.5 transition-colors ${isSelected
                        ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                        : "bg-qmu-surface border-qmu-border text-qmu-fg hover:border-qmu-brand-line hover:bg-qmu-surface-2"
                        }`}
                    >
                      <div className="font-bold">{label || `#${optionIndex + 1}`}</div>
                      <div className={isSelected ? "text-qmu-brand-fg" : "text-qmu-fg-2"}>
                        <MathRender inline latex={String(option?.text || "")} />
                      </div>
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

  if ((questionType === "mcq" || questionType === "mcq6" || questionType === "context") && answerMode !== "written") {
    const selectedLabels = parseMcqAnswerLabels(value);
    const labelOnly = hasEmptyMcqOptionTexts(options);
    return (
      <div className={labelOnly ? "grid grid-cols-2 sm:grid-cols-4 gap-2" : "grid grid-cols-1 gap-2"}>
        {options.map((option, optionIndex) => {
          const label = String(option?.label || "");
          const isSelected = selectedLabels.includes(label as McqOptionLabel);
          return (
            <button
              key={`slot-${currentSlotIndex}-option-${optionIndex}`}
              aria-pressed={isSelected}
              type="button"
              onClick={() =>
                setPreviewAnswer(
                  currentSlotIndex,
                  toggleMcqAnswerLabel(value, label as McqOptionLabel, getMcqCorrectOptionLimit(questionType, options.length))
                )
              }
              className={`border-2 rounded-xl p-3 transition-colors ${
                labelOnly ? "text-center flex items-center justify-center" : "text-left"
              } ${isSelected
                ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                : "border-qmu-border bg-qmu-surface text-qmu-fg hover:border-qmu-brand-line hover:bg-qmu-surface-2"
                }`}
            >
              <div className={`font-bold ${isSelected ? "text-qmu-brand-fg" : "text-qmu-fg"}`}>{label}</div>
              {!labelOnly && (
                <div className={isSelected ? "text-qmu-brand-fg" : "text-qmu-fg-2"}>
                  <MathRender inline latex={String(option?.text || "")} />
                </div>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <input
      aria-label="Алдын ала жауап"
      value={value}
      onChange={(e) => setPreviewAnswer(currentSlotIndex, e.target.value)}
      className="w-full border-2 border-qmu-border bg-qmu-surface rounded-xl px-3 py-2 text-qmu-fg placeholder:text-qmu-muted focus:border-qmu-brand focus:outline-none"
      placeholder="Жауапты енгізіңіз"
    />
  );
}

"use client";

import { useId, useRef } from "react";

import MathFieldInput from "@/components/ui/MathFieldInput";
import MathRender from "@/components/ui/MathRender";
import {
  getMcqCorrectOptionLimit,
  McqOptionLabel,
  getMcqEditorLabels,
  isMcqQuestionType,
  parseMcqAnswerLabels,
  toggleMcqAnswerLabel,
} from "@/lib/question-options";
import { LessonTask, QuestionType } from "@/types";

type Props = {
  qt: QuestionType;
  isEditing: boolean;
  taskData: Partial<LessonTask>;
  editingField: string | null;
  updateTempTask: (updates: Partial<LessonTask>) => void;
  setEditingField: React.Dispatch<React.SetStateAction<string | null>>;
};

export default function McqAnswerFields({ qt, isEditing, taskData, editingField, updateTempTask, setEditingField }: Props) {
  const instructionsId = useId();
  const firstClick = useRef<{ label: string; answer: string } | null>(null);
  const correctLimit = getMcqCorrectOptionLimit(qt);

  return (
    <>
      {isMcqQuestionType(qt) && (
        <div className="grid grid-cols-1 gap-2">
          {isEditing && <p id={instructionsId} className="mb-1 text-xs text-qmu-muted">
            Дұрыс жауапты бір рет басып белгілеңіз. Мәтінін өңдеу үшін екі рет басыңыз (F2).
            {" "}{correctLimit === 1 ? "Тек бір дұрыс жауап таңдаңыз." : `1–${correctLimit} дұрыс жауап таңдауға болады.`}
          </p>}
          {(isEditing
            ? getMcqEditorLabels(qt)
            : (taskData.options || []).map((option: any) => option.label).filter(Boolean)
          ).map((label: string) => {
            const option = taskData.options?.find((o: any) => o.label === label);
            const optionText = option?.text || "";
            const correctLabels = parseMcqAnswerLabels(String(taskData.answer || ""));
            const isCorrect = correctLabels.includes(label as McqOptionLabel);
            const isEditingOption = isEditing && editingField === `option-${label}`;
            const toggleCorrectAnswer = () => {
              const current = String(taskData.answer || "");
              updateTempTask({
                answer: toggleMcqAnswerLabel(current, label as McqOptionLabel, correctLimit),
              });
            };

            return (
              <div key={label}>
                {isEditingOption ? (
                  <div className="border-2 border-qmu-brand rounded-xl p-3 bg-qmu-surface">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-bold text-qmu-fg">{label}</span>
                      <button type="button" onClick={() => setEditingField(null)}
                        aria-label={`${label} нұсқасын өңдеуді аяқтау`}
                        className="rounded-lg border border-qmu-border bg-qmu-surface px-2.5 py-1 text-xs font-semibold text-qmu-fg-2 hover:bg-qmu-surface-2">
                        Дайын
                      </button>
                    </div>
                    <MathFieldInput
                      ariaLabel={`${label} жауап нұсқасы`}
                      value={optionText}
                      onChange={(value) => {
                        const newOptions = [...(taskData.options || [])];
                        const existingIndex = newOptions.findIndex((o: any) => o.label === label);
                        if (existingIndex >= 0) {
                          newOptions[existingIndex] = { label, text: value };
                        } else {
                          newOptions.push({ label, text: value });
                        }
                        updateTempTask({ options: newOptions });
                      }}
                      className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 mb-2"
                      placeholder="Жауап нұсқасы"
                      autoFocus
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-pressed={isEditing ? isCorrect : undefined}
                    aria-describedby={isEditing ? instructionsId : undefined}
                    aria-keyshortcuts={isEditing ? "F2" : undefined}
                    onClick={(event) => {
                      if (!isEditing || event.detail > 1) return;
                      firstClick.current = event.detail === 1 ? { label, answer: String(taskData.answer || "") } : null;
                      toggleCorrectAnswer();
                    }}
                    onDoubleClick={() => {
                      if (!isEditing) return;
                      // A double click also fires a first click; restore its selection before editing.
                      if (firstClick.current?.label === label) {
                        updateTempTask({ answer: firstClick.current.answer });
                      }
                      firstClick.current = null;
                      setEditingField(`option-${label}`);
                    }}
                    onKeyDown={(event) => {
                      if (!isEditing || event.key !== "F2") return;
                      event.preventDefault();
                      firstClick.current = null;
                      setEditingField(`option-${label}`);
                    }}
                    className={`text-left border-2 rounded-xl p-3 transition-colors w-full ${isCorrect
                      ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                      : isEditing
                        ? "border-qmu-border bg-qmu-surface hover:border-qmu-brand-line hover:bg-qmu-brand-soft cursor-pointer"
                        : "border-qmu-border bg-qmu-surface"
                      }`}
                  >
                    <div className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 ${isCorrect ? "text-qmu-brand-fg" : "text-qmu-fg-2"}`}>
                      <span className={`font-bold shrink-0 ${isCorrect ? "text-qmu-brand-fg" : "text-qmu-fg"}`}>
                        {label}
                      </span>
                      <div className="min-w-0 break-words whitespace-normal">
                        {optionText ? (
                          <MathRender latex={optionText} inline className={isCorrect ? "text-qmu-brand-fg" : "text-qmu-fg-2"} />
                        ) : (
                          isEditing ? "Мәтінін енгізу үшін екі рет басыңыз" : ""
                        )}
                      </div>
                    </div>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

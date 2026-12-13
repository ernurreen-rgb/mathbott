"use client";
import MathFieldInput from "@/components/ui/MathFieldInput";
import MathRender from "@/components/ui/MathRender";
import { LessonTask, QuestionType } from "@/types";

type Props = {
  qt: QuestionType;
  taskData: Partial<LessonTask>;
  isEditing: boolean;
  editingField: string | null;
  updateTempTask: (updates: Partial<LessonTask>) => void;
  setEditingField: React.Dispatch<React.SetStateAction<string | null>>;
};

const buildDenseSubquestions = (
  current: LessonTask["subquestions"] | undefined,
  idx: number,
  nextItem: { text: string; correct: string }
): Array<{ text: string; correct: string }> => {
  const dense: Array<{ text: string; correct: string }> = [
    { text: current?.[0]?.text || "", correct: current?.[0]?.correct || "A" },
    { text: current?.[1]?.text || "", correct: current?.[1]?.correct || "A" },
  ];
  dense[idx] = nextItem;
  return dense;
};

export default function MatchingAnswerFields({ qt, taskData, isEditing, editingField, updateTempTask, setEditingField }: Props) {
  return (
    <>
      {qt === "select" && (
        <div className="space-y-3">
          {/* Options for select type */}
          <div className="mb-4">
            <div className="text-sm font-bold text-qmu-fg-2 mb-2">Жауап нұсқалары:</div>
            <div className="grid grid-cols-1 gap-2">
              {["A", "B", "C", "D"].map((label) => {
                const option = taskData.options?.find((o: any) => o.label === label);
                const optionText = option?.text || "";
                const isEditingOption = isEditing && editingField === `select-option-${label}`;

                return (
                  <div key={label}>
                    {isEditingOption ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-qmu-fg-2">Нұсқа {label}</span>
                          <button
                            type="button"
                            onClick={() => setEditingField(null)}
                            className="rounded-lg border border-qmu-border bg-qmu-surface px-2.5 py-0.5 text-xs font-semibold text-qmu-fg-2 hover:bg-qmu-surface-2"
                          >
                            Дайын
                          </button>
                        </div>
                        <MathFieldInput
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
                          className="w-full border-2 border-qmu-brand bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5"
                          placeholder={`Нұсқа ${label}`}
                          autoFocus
                        />
                      </div>
                    ) : (
                      <div
                        onClick={() => {
                          if (isEditing) {
                            setEditingField(`select-option-${label}`);
                          }
                        }}
                        className={`border rounded-xl px-2.5 py-1.5 text-sm text-qmu-fg ${isEditing ? "cursor-pointer hover:bg-qmu-surface-2 border-qmu-border" : "border-qmu-border"
                          }`}
                      >
                        <span className="font-bold">{label}:</span> {optionText ? (
                          <MathRender latex={optionText} inline />
                        ) : (
                          isEditing ? "Өңдеу үшін басыңыз" : ""
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Subquestions */}
          {[0, 1].map((idx) => {
            const subquestion = taskData.subquestions?.[idx];
            const subText = subquestion?.text || "";
            const correctAnswer = subquestion?.correct || "A";
            const isEditingSub = isEditing && editingField === `subquestion-${idx}`;

            return (
              <div key={idx} className="flex items-center gap-3">
                <div className="w-6 text-qmu-fg-2 font-bold">{idx === 0 ? "A)" : "B)"}</div>
                <div className="flex-1">
                  {isEditingSub ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => setEditingField(null)}
                          className="rounded-lg border border-qmu-border bg-qmu-surface px-2.5 py-0.5 text-xs font-semibold text-qmu-fg-2 hover:bg-qmu-surface-2"
                        >
                          Дайын
                        </button>
                      </div>
                      <MathFieldInput
                        value={subText}
                        onChange={(value) => {
                          updateTempTask({
                            subquestions: buildDenseSubquestions(taskData.subquestions, idx, {
                              text: value,
                              correct: correctAnswer,
                            }),
                          });
                        }}
                        className="w-full border-2 border-qmu-brand bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2"
                        placeholder="Қосымша сұрақ мәтіні"
                        autoFocus
                      />
                      <select
                        value={correctAnswer}
                        onChange={(e) => {
                          updateTempTask({
                            subquestions: buildDenseSubquestions(taskData.subquestions, idx, {
                              text: subText,
                              correct: e.target.value,
                            }),
                          });
                        }}
                        className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm"
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="C">C</option>
                        <option value="D">D</option>
                      </select>
                    </div>
                  ) : (
                    <div>
                      <div
                        onClick={() => {
                          if (isEditing) {
                            setEditingField(`subquestion-${idx}`);
                          }
                        }}
                        className={`text-qmu-fg mb-2 ${isEditing ? "cursor-pointer hover:bg-qmu-surface-2 rounded-xl p-2" : ""
                          }`}
                      >
                        {subText ? (
                          <MathRender latex={subText} inline />
                        ) : (
                          isEditing ? "Қосымша сұрақты өңдеу үшін басыңыз" : ""
                        )}
                      </div>
                      <select
                        value={correctAnswer}
                        onChange={(e) => {
                          if (isEditing) {
                            updateTempTask({
                              subquestions: buildDenseSubquestions(taskData.subquestions, idx, {
                                text: subText,
                                correct: e.target.value,
                              }),
                            });
                          }
                        }}
                        className="w-full border border-qmu-border rounded-xl px-3 py-2 text-sm text-qmu-fg bg-qmu-surface disabled:bg-qmu-surface-2"
                        disabled={!isEditing}
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="C">C</option>
                        <option value="D">D</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

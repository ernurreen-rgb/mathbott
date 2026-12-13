"use client";
import Icon from "@/components/ui/Icon";

import { LessonTask } from "@/types";

type Props = {
  isEditing: boolean;
  showBankMetadata: boolean;
  context: "trial-test" | "mini-lesson";
  taskData: Partial<LessonTask>;
  updateTempTask: (updates: Partial<LessonTask>) => void;
  isNewTask: boolean;
  bankTopicInput: string;
  setBankTopicInput: React.Dispatch<React.SetStateAction<string>>;
  appendTopic: (topics: string[], rawTopic: string) => string[];
};

export default function BankMetadataFields({ isEditing, showBankMetadata, context, taskData, updateTempTask, isNewTask, bankTopicInput, setBankTopicInput, appendTopic }: Props) {
  return (
    <>
      {isEditing && showBankMetadata && (
        <div className="mb-4 p-3.5 bg-qmu-surface-2 rounded-xl border border-qmu-border">
          <div className="text-sm font-bold text-qmu-fg mb-2">БАНК параметрлері</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-qmu-muted mb-1">Күрделілік</label>
              <select
                value={(taskData.bank_difficulty || "B") as string}
                onChange={(e) => updateTempTask({ bank_difficulty: e.target.value as any })}
                className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm disabled:bg-qmu-surface-2 disabled:text-qmu-muted"
                disabled={!isNewTask && !taskData.bank_task_id}
              >
                <option value="A">A (оңай)</option>
                <option value="B">B (орташа)</option>
                <option value="C">C (қиын)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-qmu-muted mb-1">Тақырыптар</label>
              <div className="flex flex-wrap gap-2 mb-2">
                {(Array.isArray(taskData.bank_topics) ? taskData.bank_topics : []).map((topic) => (
                  <span key={topic} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-qmu-brand-line bg-qmu-brand-soft text-qmu-brand-ink text-xs font-semibold">
                    {topic}
                    <button aria-label="Тақырыпты алып тастау"
                      type="button"
                      onClick={() => {
                        const prevTopics = Array.isArray(taskData.bank_topics) ? taskData.bank_topics : [];
                        updateTempTask({ bank_topics: prevTopics.filter((value) => value.toLowerCase() !== topic.toLowerCase()) });
                      }}
                      className="text-qmu-brand-ink hover:opacity-75 disabled:opacity-40"
                      disabled={!isNewTask && !taskData.bank_task_id}
                    >
                      <Icon name="close" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={bankTopicInput}
                  onChange={(e) => setBankTopicInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const prevTopics = Array.isArray(taskData.bank_topics) ? taskData.bank_topics : [];
                      updateTempTask({ bank_topics: appendTopic(prevTopics, bankTopicInput) });
                      setBankTopicInput("");
                    }
                  }}
                  placeholder="Тақырып қосу"
                  className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg placeholder:text-qmu-muted rounded-xl px-3 py-2 text-sm disabled:bg-qmu-surface-2 disabled:text-qmu-muted"
                  disabled={!isNewTask && !taskData.bank_task_id}
                />
                <button aria-label="Тақырып қосу"
                  type="button"
                  onClick={() => {
                    const prevTopics = Array.isArray(taskData.bank_topics) ? taskData.bank_topics : [];
                    updateTempTask({ bank_topics: appendTopic(prevTopics, bankTopicInput) });
                    setBankTopicInput("");
                  }}
                  className="px-3 py-2 rounded-xl border border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-3 disabled:opacity-50"
                  disabled={!isNewTask && !taskData.bank_task_id}
                >
                  <Icon name="plus" />
                </button>
              </div>
              <div className="text-xs text-qmu-muted mt-1">Ең көбі 10 тақырып, әрқайсысы 64 таңбаға дейін</div>
            </div>
          </div>
          {!isNewTask && !taskData.bank_task_id && (
            <div className="mt-2 text-xs text-qmu-gold bg-qmu-gold-soft border border-qmu-gold-line rounded-xl px-3 py-2">
              Бұл ескі тапсырма БАНК-пен байланыспаған. Тегтер өшірулі, БАНК-пен синхрондау орындалмайды.
            </div>
          )}
        </div>
      )}
    </>
  );
}

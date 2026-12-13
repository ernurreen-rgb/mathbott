"use client";
import Icon from "@/components/ui/Icon";
import AcceptedAnswersEditor from "@/components/admin/AcceptedAnswersEditor";
import StudentTaskPreview from "@/components/admin/StudentTaskPreview";
import MathFieldInput from "@/components/ui/MathFieldInput";
import { getTaskAnswerMode, supportsAnswerModeSwitch } from "@/lib/answer-mode";
import {
  getMcqCorrectOptionLimit,
  MCQ_OPTION_LABELS,
  getMcqEditorLabels,
  isMcqQuestionType,
  parseMcqAnswerLabels,
  serializeMcqAnswerLabels,
  toggleMcqAnswerLabel
} from "@/lib/question-options";
import type { LessonTaskOption, LessonTaskSubquestion } from "@/types";
import {
  AnswerMode,
  BankDifficulty,
  QuestionType,
  TaskTextScale
} from "@/types";
import type { Dispatch, SetStateAction } from "react";
import { BankFormState, getBankFormOptionValue, setBankFormOptionValue } from "./model";

type Props = {
  tab: "active" | "trash" | "answers";
  showForm: boolean;
  editingTaskId: number | null;
  form: BankFormState;
  handleSubmitForm: (e: React.FormEvent) => Promise<void>;
  setForm: Dispatch<SetStateAction<BankFormState>>;
  removeFormTopic: (topic: string) => void;
  formTopicInput: string;
  setFormTopicInput: Dispatch<SetStateAction<string>>;
  addFormTopic: (rawTopic: string) => void;
  formTopicSuggestions: string[];
  removeFormSource?: (source: string) => void;
  formSourceInput?: string;
  setFormSourceInput?: Dispatch<SetStateAction<string>>;
  addFormSource?: (rawSource: string) => void;
  formSourceSuggestions?: string[];
  formPreviewTask: { id: number; text: string; answer?: string; accepted_answers?: string[] | null; question_type: QuestionType; answer_mode?: AnswerMode | null; correct_count?: number | null; text_scale?: TaskTextScale | null; options?: LessonTaskOption[] | null; subquestions?: LessonTaskSubquestion[] | null; image_filename?: string | null; solution_filename?: string | null; bank_task_id?: number | null; bank_difficulty?: BankDifficulty | null; bank_topics?: string[]; sort_order: number; status?: "not_started" | "in_progress" | "completed"; };
  formImagePreview: string | null;
  saving: boolean;
  versionConflict: boolean;
  reloading: boolean;
  reloadTask: () => Promise<void>;
  resetAndHideForm: () => void;
  className?: string;
  hidePreview?: boolean;
  /** Twins must keep their source's question type. */
  lockQuestionType?: boolean;
};

type LabelListFieldProps = {
  label: string;
  placeholder: string;
  addAriaLabel: string;
  pillClassName: string;
  items: string[];
  inputValue: string;
  onInputChange: (value: string) => void;
  onAdd: (rawValue: string) => void;
  onRemove: (value: string) => void;
  suggestions: string[];
};

function LabelListField({
  label,
  placeholder,
  addAriaLabel,
  pillClassName,
  items,
  inputValue,
  onInputChange,
  onAdd,
  onRemove,
  suggestions,
}: LabelListFieldProps) {
  return (
    <div>
      <label className="block text-sm font-bold text-qmu-fg-2 mb-1">{label}</label>
      <div className="flex flex-wrap gap-2 mb-2">
        {items.map((item) => (
          <button key={item} type="button" onClick={() => onRemove(item)} className={pillClassName}>
            {item} <Icon name="close" />
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd(inputValue);
            }
          }}
          placeholder={placeholder}
          className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg placeholder:text-qmu-muted rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
        />
        <button aria-label={addAriaLabel} type="button" onClick={() => onAdd(inputValue)} className="border border-qmu-border bg-qmu-surface-2 hover:bg-qmu-surface-3 text-qmu-fg rounded-xl px-3">
          <Icon name="plus" />
        </button>
      </div>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {suggestions.map((item) => (
            <button key={item} type="button" onClick={() => onAdd(item)} className="text-xs border border-qmu-border bg-qmu-surface-2 hover:bg-qmu-surface-3 text-qmu-fg-2 px-2.5 py-1 rounded-lg font-medium">
              {item}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function BankTaskForm({
  tab,
  showForm,
  editingTaskId,
  form,
  handleSubmitForm,
  setForm,
  removeFormTopic,
  formTopicInput,
  setFormTopicInput,
  addFormTopic,
  formTopicSuggestions,
  removeFormSource,
  formSourceInput = "",
  setFormSourceInput,
  addFormSource,
  formSourceSuggestions = [],
  formPreviewTask,
  formImagePreview,
  saving,
  versionConflict,
  reloading,
  reloadTask,
  resetAndHideForm,
  className = "",
  hidePreview = false,
  lockQuestionType = false,
}: Props) {
  return (
    <>
      {tab === "active" && showForm && (
        <div className={`mb-6 p-5 bg-qmu-surface rounded-2xl border border-qmu-border space-y-4 ${className}`}>
          <h2 className="qmu-display text-xl font-bold text-qmu-fg">{editingTaskId ? `Өңдеу #${editingTaskId}` : "Жаңа тапсырма"}</h2>
          {editingTaskId && (
            <div className="text-sm text-qmu-muted">
              Нұсқа: v{form.currentVersion ?? "?"}
            </div>
          )}
          {versionConflict && (
            <div role="alert" className="space-y-2 rounded-xl border border-qmu-gold-line bg-qmu-gold-soft p-3.5 text-sm text-qmu-gold">
              <p>Тапсырманы басқа редактор өзгертті. Өзгерістеріңіз сақталмады.</p>
              <p>Жаңа нұсқаны жүктегенде осы пішіндегі сақталмаған өзгерістер алмастырылады.</p>
              <button
                type="button"
                onClick={() => void reloadTask()}
                disabled={saving || reloading}
                className="rounded-xl bg-qmu-warm-solid hover:bg-qmu-warm-hover px-3.5 py-2 font-bold text-white disabled:opacity-60"
              >
                {reloading ? "Жүктелуде..." : "Жаңа нұсқаны жүктеу"}
              </button>
            </div>
          )}
          <form onSubmit={handleSubmitForm} className="space-y-4">
            <fieldset disabled={saving || reloading} className="contents">
            <div data-bank-task-text>
              <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Тапсырма мәтіні</label>
              <MathFieldInput
                value={form.text}
                onChange={(value) => setForm((prev) => ({ ...prev, text: value }))}
                className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2"
                ariaLabel="Тапсырма мәтіні"
                openVirtualKeyboardOnFocus={false}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Түрі</label>
                <select
                  aria-label="Тапсырма түрі"
                  disabled={lockQuestionType}
                  title={lockQuestionType ? "Егіз бастапқы есеппен бірдей түрде болады" : undefined}
                  value={form.legacyOptionCount != null ? "" : form.question_type}
                  onChange={(e) => {
                    const questionType = e.target.value as QuestionType;
                    setForm((prev) => ({
                      ...prev,
                      question_type: questionType,
                      legacyOptionCount: null,
                      correctOptions: prev.correctOptions.filter((label) => getMcqEditorLabels(questionType).includes(label)).slice(0, getMcqCorrectOptionLimit(questionType)),
                      answer_mode: getTaskAnswerMode({ question_type: questionType }),
                    }));
                  }}
                  className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                >
                  {form.legacyOptionCount != null && <option value="" disabled>4 немесе 6 жауапты таңдаңыз</option>}
                  <option value="input">Енгізу</option>
                  <option value="tf">Шын/Жалған</option>
                  <option value="mcq">Көп таңдаулы (4 жауап)</option>
                  <option value="mcq6">Көп таңдаулы (6 жауап)</option>
                  <option value="context">Контекст</option>
                  <option value="select">Сәйкестендіру</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Күрделілік</label>
                <select
                  value={form.difficulty}
                  onChange={(e) => setForm((prev) => ({ ...prev, difficulty: e.target.value as BankDifficulty }))}
                  className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                  aria-label="Есептің күрделілігі"
                >
                  <option value="A">A (оңай)</option>
                  <option value="B">B (орташа)</option>
                  <option value="C">C (қиын)</option>
                </select>
              </div>
            </div>
            {supportsAnswerModeSwitch(form.question_type) && (
              <div>
                <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Оқушының жауап беру тәсілі</label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    { value: "choices", label: "Нұсқаларды таңдайды" },
                    { value: "written", label: "Жауапты өзі жазады" },
                  ].map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, answer_mode: mode.value as AnswerMode }))}
                      className={`rounded-xl border-2 px-3 py-2 text-left text-sm font-bold transition-colors ${form.answer_mode === mode.value
                        ? "border-qmu-brand bg-qmu-brand-soft text-qmu-brand-ink"
                        : "border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-2"
                        }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <LabelListField
              label="Тақырыптар"
              placeholder="Тақырып қосу"
              addAriaLabel="Тақырып қосу"
              pillClassName="inline-flex items-center gap-1 text-sm font-semibold border border-qmu-brand-line bg-qmu-brand-soft text-qmu-brand-ink px-2.5 py-1 rounded-lg"
              items={form.topics}
              inputValue={formTopicInput}
              onInputChange={setFormTopicInput}
              onAdd={addFormTopic}
              onRemove={removeFormTopic}
              suggestions={formTopicSuggestions}
            />
            {addFormSource && removeFormSource && setFormSourceInput && (
              <LabelListField
                label="Дереккөздер (источник)"
                placeholder="Дереккөз қосу (мыс. Рустюмова, ҰБТ есебі)"
                addAriaLabel="Дереккөз қосу"
                pillClassName="inline-flex items-center gap-1 text-sm font-semibold border border-qmu-gold-line bg-qmu-gold-soft text-qmu-gold px-2.5 py-1 rounded-lg"
                items={form.sources}
                inputValue={formSourceInput}
                onInputChange={setFormSourceInput}
                onAdd={addFormSource}
                onRemove={removeFormSource}
                suggestions={formSourceSuggestions}
              />
            )}

            {form.question_type === "input" && (
              <div>
                <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Дұрыс жауап</label>
                <MathFieldInput
                  value={form.answer}
                  ariaLabel="Дұрыс жауап"
                  onChange={(value) => setForm((prev) => ({ ...prev, answer: value }))}
                  className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2"
                />
              </div>
            )}

            {form.question_type === "input" && (
              <AcceptedAnswersEditor
                value={form.acceptedAnswers}
                onChange={(acceptedAnswers) => setForm((prev) => ({ ...prev, acceptedAnswers }))}
              />
            )}

            {(isMcqQuestionType(form.question_type) || form.question_type === "select") && (
              <>
                <div data-bank-options className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(isMcqQuestionType(form.question_type) ? getMcqEditorLabels(form.question_type) : MCQ_OPTION_LABELS.slice(0, 4)).map((label) => (
                    <div key={label}>
                      <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                        {label}
                      </label>
                      <MathFieldInput
                        value={getBankFormOptionValue(form, label)}
                        onChange={(value) => setForm((prev) => setBankFormOptionValue(prev, label, value))}
                        className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2"
                        ariaLabel={`${label} нұсқасының мәтіні`}
                      />
                    </div>
                  ))}
                </div>

                {isMcqQuestionType(form.question_type) && (
                  <div>
                    <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Дұрыс жауап</label>
                    <div className="flex flex-wrap gap-2">
                      {getMcqEditorLabels(form.question_type).map((label) => {
                        const isSelected = form.correctOptions.includes(label);
                        return (
                          <button
                            key={label}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() =>
                              setForm((prev) => {
                                if (prev.correctOptions.includes(label) && prev.correctOptions.length <= 1) {
                                  return prev;
                                }
                                return {
                                  ...prev,
                                  correctOptions: parseMcqAnswerLabels(
                                    toggleMcqAnswerLabel(
                                      serializeMcqAnswerLabels(prev.correctOptions),
                                      label,
                                      getMcqCorrectOptionLimit(prev.question_type)
                                    )
                                  ),
                                };
                              })
                            }
                            className={`h-10 min-w-10 rounded-xl border-2 px-3 text-sm font-bold transition-colors ${isSelected
                              ? "border-qmu-brand bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                              : "border-qmu-border bg-qmu-surface text-qmu-fg hover:border-qmu-brand-line hover:bg-qmu-brand-soft"
                              }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1 text-xs text-qmu-muted">{getMcqCorrectOptionLimit(form.question_type) === 1 ? "Тек бір дұрыс жауап таңдаңыз." : "1-ден 3-ке дейін дұрыс жауап таңдауға болады."}</p>
                  </div>
                )}
              </>
            )}

            {form.question_type === "select" && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <MathFieldInput value={form.subQuestion1} onChange={(value) => setForm((prev) => ({ ...prev, subQuestion1: value }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2" />
                  <MathFieldInput value={form.subQuestion2} onChange={(value) => setForm((prev) => ({ ...prev, subQuestion2: value }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2" />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <select value={form.correctSub1} onChange={(e) => setForm((prev) => ({ ...prev, correctSub1: e.target.value as BankFormState["correctSub1"] }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm">
                    <option value="A">Сәйкестендіру-1: A</option>
                    <option value="B">Сәйкестендіру-1: B</option>
                    <option value="C">Сәйкестендіру-1: C</option>
                    <option value="D">Сәйкестендіру-1: D</option>
                  </select>
                  <select value={form.correctSub2} onChange={(e) => setForm((prev) => ({ ...prev, correctSub2: e.target.value as BankFormState["correctSub2"] }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm">
                    <option value="A">Сәйкестендіру-2: A</option>
                    <option value="B">Сәйкестендіру-2: B</option>
                    <option value="C">Сәйкестендіру-2: C</option>
                    <option value="D">Сәйкестендіру-2: D</option>
                  </select>
                </div>
              </>
            )}

            {form.question_type === "tf" && (
              <div>
                <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Дұрыс жауап</label>
                <select value={form.correctTf} onChange={(e) => setForm((prev) => ({ ...prev, correctTf: e.target.value as "true" | "false" }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm">
                  <option value="true">Ш/Ж: Шын</option>
                  <option value="false">Ш/Ж: Жалған</option>
                </select>
              </div>
            )}

            <div>
              <label className="block text-sm font-bold text-qmu-fg-2 mb-1">Сурет</label>
              <input type="file" accept="image/*" onChange={(e) => setForm((prev) => ({ ...prev, imageFile: e.target.files?.[0] || null, removeImage: false }))} className="w-full border border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm" />
            </div>

            {form.existingImageFilename && (
              <label className="inline-flex items-center gap-2 text-sm text-qmu-fg-2">
                <input type="checkbox" checked={form.removeImage} onChange={(e) => setForm((prev) => ({ ...prev, removeImage: e.target.checked, imageFile: null }))} className="accent-qmu-brand" />
                Ағымдағы суретті жою ({form.existingImageFilename})
              </label>
            )}

            {!hidePreview && <StudentTaskPreview
              task={formPreviewTask}
              imageSrc={form.removeImage ? null : formImagePreview || undefined}
              onTextScaleChange={(text_scale) => setForm((prev) => ({ ...prev, text_scale }))}
            />}

            <div data-bank-form-actions className="flex gap-2">
              <button type="submit" disabled={saving || reloading || versionConflict} className="qmu-btn-primary py-2 px-4 text-sm disabled:opacity-60">
                {saving ? "Сақталуда..." : editingTaskId ? "Сақтау" : "Құру"}
              </button>
              <button type="button" onClick={resetAndHideForm} className="qmu-btn-secondary py-2 px-4 text-sm">
                Бас тарту
              </button>
            </div>
            </fieldset>
          </form>
        </div>
      )}
    </>
  );
}

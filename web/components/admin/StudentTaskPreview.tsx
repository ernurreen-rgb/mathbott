"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import StudentAnswerField from "@/components/student/StudentAnswerField";
import TaskStatement from "@/components/student/TaskStatement";
import { checkAdminTaskAnswerPreview } from "@/lib/api";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import {
  MAX_TASK_FONT_SIZE,
  MIN_TASK_FONT_SIZE,
  WORD_FONT_SIZES,
  formatTaskTextScalePair,
  getTaskFontSizes,
  getTaskTextScaleFontSizePx,
  normalizeTaskTextScale,
} from "@/lib/task-text-scale";
import { isTaskAnswerComplete } from "@/lib/task-answer";
import type { LessonTask, TaskTextScale } from "@/types";

interface StudentTaskPreviewProps {
  task: Partial<LessonTask>;
  imageSrc?: string | null;
  className?: string;
  onTextScaleChange?: (scale: TaskTextScale) => void;
  initialViewport?: PreviewViewport;
}

type PreviewViewport = "mobile" | "desktop";
type PreviewFeedback = { kind: "correct" | "incorrect" | "error"; message: string };

const asPreviewTask = (task: Partial<LessonTask>): LessonTask => ({
  id: task.id ?? -1,
  text: task.text || "",
  question_type: task.question_type || "input",
  answer_mode: task.answer_mode,
  answer: task.answer || "",
  accepted_answers: Array.isArray(task.accepted_answers) ? task.accepted_answers : [],
  correct_count: task.correct_count,
  text_scale: normalizeTaskTextScale(task.text_scale),
  options: Array.isArray(task.options) ? task.options : [],
  subquestions: Array.isArray(task.subquestions) ? task.subquestions : [],
  image_filename: task.image_filename || null,
  sort_order: task.sort_order ?? 0,
});

export default function StudentTaskPreview({
  task,
  imageSrc,
  className = "",
  onTextScaleChange,
  initialViewport = "mobile",
}: StudentTaskPreviewProps) {
  const [viewport, setViewport] = useState<PreviewViewport>(initialViewport);
  const [localTextScale, setLocalTextScale] = useState<TaskTextScale>(() =>
    normalizeTaskTextScale(task.text_scale)
  );
  const [fontSizeDraft, setFontSizeDraft] = useState<string>(() =>
    String(getTaskTextScaleFontSizePx(normalizeTaskTextScale(task.text_scale), initialViewport))
  );
  const [answer, setAnswer] = useState("");
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<PreviewFeedback | null>(null);
  const checkRequestId = useRef(0);

  useEffect(() => {
    setLocalTextScale(normalizeTaskTextScale(task.text_scale));
  }, [task.text_scale]);

  useEffect(() => {
    setFontSizeDraft(String(getTaskTextScaleFontSizePx(localTextScale, viewport)));
  }, [localTextScale, viewport]);

  const applyFontSizeForViewport = (nextPx: number, targetViewport: PreviewViewport = viewport) => {
    const currentSizes = getTaskFontSizes(localTextScale);
    const clamped = Math.min(MAX_TASK_FONT_SIZE, Math.max(MIN_TASK_FONT_SIZE, Math.round(nextPx)));
    const nextScale =
      targetViewport === "mobile"
        ? formatTaskTextScalePair(clamped, currentSizes.desktop)
        : formatTaskTextScalePair(currentSizes.mobile, clamped);
    setLocalTextScale(nextScale);
    setFontSizeDraft(String(clamped));
    onTextScaleChange?.(nextScale);
  };

  const previewTask = useMemo(
    () => asPreviewTask({ ...task, text_scale: localTextScale }),
    [task, localTextScale]
  );
  const activeViewportFontSize = getTaskTextScaleFontSizePx(previewTask.text_scale, viewport);
  const answerMode = getTaskAnswerMode(previewTask);
  const answerDefinitionSignature = JSON.stringify({
    questionType: previewTask.question_type,
    answerMode,
    answer: previewTask.answer,
    acceptedAnswers: previewTask.accepted_answers,
    options: previewTask.options,
    subquestions: previewTask.subquestions,
  });

  useEffect(() => {
    checkRequestId.current += 1;
    setAnswer("");
    setChecking(false);
    setFeedback(null);
  }, [answerDefinitionSignature]);

  const answerComplete = isTaskAnswerComplete(previewTask, answer);
  const updateAnswer = (value: string) => {
    setAnswer(value);
    setFeedback(null);
  };

  const checkAnswer = async () => {
    if (!answerComplete || checking) return;
    const requestId = checkRequestId.current + 1;
    checkRequestId.current = requestId;
    setChecking(true);
    setFeedback(null);

    const { data, error } = await checkAdminTaskAnswerPreview(previewTask, answer);
    if (checkRequestId.current !== requestId) return;
    setChecking(false);
    if (error || !data) {
      setFeedback({
        kind: "error",
        message: error || "Жауапты тексеру мүмкін болмады",
      });
      return;
    }
    setFeedback(
      data.correct
        ? { kind: "correct", message: "Жауап дұрыс" }
        : { kind: "incorrect", message: "Жауап дұрыс емес" }
    );
  };

  return (
    <section className={`rounded-2xl border-2 border-qmu-brand-line bg-qmu-brand-soft/60 p-4 ${className}`.trim()}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="qmu-display font-bold text-qmu-fg">Оқушы көрінісі</h3>
          <p className="text-xs text-qmu-muted">Өзгерістер сақтамай-ақ бірден көрсетіледі</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-qmu-border bg-qmu-surface p-1" aria-label="Қаріп өлшемі">
            <span className="px-1.5 text-[11px] font-bold text-qmu-brand-ink">
              {viewport === "mobile" ? "Тел:" : "Комп:"}
            </span>
            <button
              type="button"
              onClick={() => applyFontSizeForViewport(activeViewportFontSize - 1)}
              disabled={activeViewportFontSize <= MIN_TASK_FONT_SIZE}
              aria-label="Қаріп өлшемін кішірейту"
              className="rounded-lg px-2 py-1 text-xs font-bold text-qmu-fg-2 hover:bg-qmu-surface-2 disabled:opacity-40"
            >
              −
            </button>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Қаріп өлшемі (px)"
              value={fontSizeDraft}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d]/g, "");
                setFontSizeDraft(raw);
                const parsed = Number(raw);
                if (raw !== "" && Number.isFinite(parsed) && parsed >= MIN_TASK_FONT_SIZE && parsed <= MAX_TASK_FONT_SIZE) {
                  applyFontSizeForViewport(parsed);
                }
              }}
              onBlur={() => {
                const parsed = Number(fontSizeDraft);
                if (Number.isFinite(parsed) && fontSizeDraft.trim() !== "") {
                  applyFontSizeForViewport(parsed);
                } else {
                  setFontSizeDraft(String(activeViewportFontSize));
                }
              }}
              className="w-12 rounded-lg border border-qmu-border bg-qmu-surface px-2 py-1 text-center text-xs font-bold text-qmu-fg focus:border-qmu-brand focus:outline-none"
            />
            <select
              aria-label="Стандартты қаріп өлшемдері"
              value={
                WORD_FONT_SIZES.includes(activeViewportFontSize as (typeof WORD_FONT_SIZES)[number])
                  ? String(activeViewportFontSize)
                  : ""
              }
              onChange={(e) => {
                if (e.target.value) {
                  applyFontSizeForViewport(Number(e.target.value));
                }
              }}
              className="rounded-lg border border-qmu-border bg-qmu-surface-2 px-1.5 py-1 text-xs font-semibold text-qmu-fg-2 hover:bg-qmu-surface-3 focus:border-qmu-brand focus:outline-none"
            >
              {!WORD_FONT_SIZES.includes(activeViewportFontSize as (typeof WORD_FONT_SIZES)[number]) && (
                <option value="">{activeViewportFontSize} px</option>
              )}
              {WORD_FONT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} px
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => applyFontSizeForViewport(activeViewportFontSize + 1)}
              disabled={activeViewportFontSize >= MAX_TASK_FONT_SIZE}
              aria-label="Қаріп өлшемін үлкейту"
              className="rounded-lg px-2 py-1 text-xs font-bold text-qmu-fg-2 hover:bg-qmu-surface-2 disabled:opacity-40"
            >
              +
            </button>
          </div>
          <div className="flex rounded-xl border border-qmu-border bg-qmu-surface p-1 gap-0.5" aria-label="Алдын ала қарау өлшемі">
            {[
              { value: "mobile", label: "Телефон" },
              { value: "desktop", label: "Компьютер" },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setViewport(option.value as PreviewViewport)}
                aria-pressed={viewport === option.value}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  viewport === option.value
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "text-qmu-fg-2 hover:bg-qmu-surface-2"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        data-testid="student-task-preview-viewport"
        data-viewport={viewport}
        className={`mx-auto transition-[max-width] ${viewport === "mobile" ? "max-w-[390px]" : "max-w-4xl"}`}
      >
        <div className="overflow-hidden rounded-3xl border-2 border-qmu-border bg-qmu-surface shadow-qmu-card">
          <div className="h-1.5 bg-qmu-brand" />
          <div className={viewport === "mobile" ? "space-y-5 p-4" : "space-y-6 p-6"}>
            <TaskStatement task={previewTask} imageSrc={imageSrc} viewport={viewport} />

            <StudentAnswerField task={previewTask} value={answer} onChange={updateAnswer} />

            <div className="border-t border-qmu-border pt-4">
              {feedback && (
                <div
                  role="status"
                  className={`mb-3 rounded-xl border px-3 py-2 text-sm font-bold ${
                    feedback.kind === "correct"
                      ? "border-qmu-success-line bg-qmu-success-soft text-qmu-success"
                      : feedback.kind === "incorrect"
                        ? "border-qmu-danger-line bg-qmu-danger-soft text-qmu-danger"
                        : "border-qmu-gold-line bg-qmu-gold-soft text-qmu-gold"
                  }`}
                >
                  {feedback.message}
                </div>
              )}
              <div className="flex justify-end">
              <button
                type="button"
                onClick={checkAnswer}
                disabled={!answerComplete || checking}
                className="qmu-btn-primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-45"
              >
                {checking ? "Тексерілуде..." : "Жауапты тексеру"}
              </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

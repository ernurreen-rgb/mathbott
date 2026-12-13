"use client";
import Icon from "@/components/ui/Icon";
import styles from "./VisualTaskEditor.module.css";

import BankMetadataFields from "./visual-task-editor/BankMetadataFields";
import MatchingAnswerFields from "./visual-task-editor/MatchingAnswerFields";
import McqAnswerFields from "./visual-task-editor/McqAnswerFields";
import { CropPercent, HANDLES, MIN_CROP_PCT, VisualTaskEditorProps } from "./visual-task-editor/model";
import TaskImageCrop from "./visual-task-editor/TaskImageCrop";
import TaskImageUpload from "./visual-task-editor/TaskImageUpload";

import AcceptedAnswersEditor, { normalizeAcceptedAnswers } from "@/components/admin/AcceptedAnswersEditor";
import StudentTaskPreview from "@/components/admin/StudentTaskPreview";
import MathFieldInput from "@/components/ui/MathFieldInput";
import MathRender from "@/components/ui/MathRender";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import { getMcqEditorLabels, getMcqEditorQuestionType, isMcqQuestionType, parseMcqAnswerLabels, serializeMcqAnswerLabels } from "@/lib/question-options";
import { createCroppedImageFile } from "@/lib/imageCrop";
import { getTaskTextScaleClass, getTaskTextScaleStyle, normalizeTaskTextScale } from "@/lib/task-text-scale";
import { normalizeSelectOptions, normalizeSelectSubquestions, normalizeTaskForQuestionType, normalizeTfAnswer } from "@/lib/task-type-transition";
import { LessonTask, QuestionType } from "@/types";
import { useCallback, useEffect, useRef, useState } from "react";

export default function VisualTaskEditor({
  tasks,
  onSave,
  onAdd,
  onDelete,
  onReorder,
  context,
  showBankMetadata = false,
  testIdOrMiniLessonId,
  email,
  appearance = "default",
  showAddButton = true,
}: VisualTaskEditorProps) {
  const plain = appearance === "plain";
  const [currentTaskIndex, setCurrentTaskIndex] = useState(0);
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const [tempTaskData, setTempTaskData] = useState<Partial<LessonTask>>({});
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draggedTaskIndex, setDraggedTaskIndex] = useState<number | null>(null);
  const [dragOverTaskIndex, setDragOverTaskIndex] = useState<number | null>(null);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [tempImageFile, setTempImageFile] = useState<File | null>(null);
  const [tempImagePreview, setTempImagePreview] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [inlineCropActive, setInlineCropActive] = useState(false);
  const [inlineCropSrc, setInlineCropSrc] = useState<string | null>(null);
  const [cropPercent, setCropPercent] = useState<CropPercent>({ left: 0, top: 0, width: 100, height: 100 });
  const [draggingHandle, setDraggingHandle] = useState<typeof HANDLES[number] | null>(null);
  const [inlineCropApplying, setInlineCropApplying] = useState(false);
  const [bankTopicInput, setBankTopicInput] = useState("");
  const [legacyOptionCount, setLegacyOptionCount] = useState<number | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const imageWrapperRef = useRef<HTMLDivElement>(null);
  const cropImageRef = useRef<HTMLImageElement>(null);

  const isNewTask = editingTaskId === null && Object.keys(tempTaskData).length > 0;
  const currentTask = isNewTask ? null : (tasks[currentTaskIndex] || null);
  const currentTaskId = currentTask?.id ?? null;
  const editingTask = isNewTask ? tempTaskData : (editingTaskId ? tasks.find(t => t.id === editingTaskId) : null);

  useEffect(() => {
    if (isNewTask && currentTaskIndex === tasks.length) return;
    if (currentTaskId !== null) {
      setEditingTaskId(null);
      setTempTaskData({});
      setIsDirty(false);
      setEditingField(null);
      setTempImageFile(null);
      setRemoveImage(false);
      setInlineCropActive(false);
      setInlineCropSrc(null);
      setBankTopicInput("");
    }
  }, [currentTaskIndex, currentTaskId, isNewTask, tasks.length]);

  useEffect(() => {
    if (isNewTask) return;
    if (tasks.length === 0) {
      if (currentTaskIndex !== 0) {
        setCurrentTaskIndex(0);
      }
      return;
    }
    if (currentTaskIndex > tasks.length - 1) {
      setCurrentTaskIndex(tasks.length - 1);
    }
  }, [tasks.length, currentTaskIndex, isNewTask]);

  // Inline crop: handle drag
  const applyCropFromHandle = useCallback((handle: typeof HANDLES[number], xPct: number, yPct: number) => {
    setCropPercent((prev) => {
      const { left, top, width, height } = prev;
      const right = left + width;
      const bottom = top + height;
      let nLeft = left, nTop = top, nWidth = width, nHeight = height;
      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      switch (handle) {
        case "tl":
          nLeft = clamp(xPct, 0, right - MIN_CROP_PCT);
          nTop = clamp(yPct, 0, bottom - MIN_CROP_PCT);
          nWidth = right - nLeft;
          nHeight = bottom - nTop;
          break;
        case "t":
          nTop = clamp(yPct, 0, bottom - MIN_CROP_PCT);
          nHeight = bottom - nTop;
          break;
        case "tr":
          nTop = clamp(yPct, 0, bottom - MIN_CROP_PCT);
          nWidth = clamp(xPct - left, MIN_CROP_PCT, 100 - left);
          nHeight = bottom - nTop;
          break;
        case "r":
          nWidth = clamp(xPct - left, MIN_CROP_PCT, 100 - left);
          break;
        case "br":
          nWidth = clamp(xPct - left, MIN_CROP_PCT, 100 - left);
          nHeight = clamp(yPct - top, MIN_CROP_PCT, 100 - top);
          break;
        case "b":
          nHeight = clamp(yPct - top, MIN_CROP_PCT, 100 - top);
          break;
        case "bl":
          nLeft = clamp(xPct, 0, right - MIN_CROP_PCT);
          nWidth = right - nLeft;
          nHeight = clamp(yPct - top, MIN_CROP_PCT, 100 - top);
          break;
        case "l":
          nLeft = clamp(xPct, 0, right - MIN_CROP_PCT);
          nWidth = right - nLeft;
          break;
      }
      return { left: nLeft, top: nTop, width: nWidth, height: nHeight };
    });
  }, []);

  useEffect(() => {
    if (!draggingHandle) return;
    const onMove = (e: MouseEvent) => {
      const el = imageWrapperRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const xPct = ((e.clientX - r.left) / r.width) * 100;
      const yPct = ((e.clientY - r.top) / r.height) * 100;
      applyCropFromHandle(draggingHandle, xPct, yPct);
    };
    const onUp = () => setDraggingHandle(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [draggingHandle, applyCropFromHandle]);

  useEffect(() => {
    if (!tempImageFile) {
      setTempImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(tempImageFile);
    setTempImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [tempImageFile]);

  const handleStartEdit = (task: LessonTask) => {
    setValidationError(null);
    setLegacyOptionCount(isMcqQuestionType(task.question_type) && ![4, 6].includes(task.options?.length || 0) ? task.options?.length || 0 : null);
    setEditingTaskId(task.id);
    setTempTaskData({
      ...task,
      question_type: getMcqEditorQuestionType(task.question_type, task.options),
      accepted_answers: normalizeAcceptedAnswers(task.accepted_answers),
      answer_mode: getTaskAnswerMode(task),
      options: task.options ? [...task.options] : undefined,
      subquestions: task.subquestions ? [...task.subquestions] : undefined,
      bank_topics: Array.isArray(task.bank_topics) ? [...task.bank_topics] : [],
      bank_difficulty: task.bank_difficulty || "B",
      bank_task_id: typeof task.bank_task_id === "number" ? task.bank_task_id : null,
    });
    setIsDirty(false);
    setTempImageFile(null);
    setRemoveImage(false);
    setBankTopicInput("");
  };

  const handleStartNewTask = () => {
    setLegacyOptionCount(null);
    setValidationError(null);
    setEditingTaskId(null);
    setTempTaskData({
      text: "",
      question_type: "mcq",
      answer_mode: "choices",
      text_scale: "md",
      answer: "A",
      accepted_answers: [],
      sort_order: tasks.length,
      options: undefined,
      subquestions: undefined,
      bank_difficulty: "B",
      bank_topics: [],
      bank_task_id: null,
    });
    setIsDirty(false);
    setTempImageFile(null);
    setRemoveImage(false);
    setEditingField("text");
    setCurrentTaskIndex(tasks.length);
    setBankTopicInput("");
  };

  const handleSave = async () => {
    if (!isDirty && !isNewTask) return;
    if (legacyOptionCount !== null) { setValidationError("Сақтаудан бұрын 4 немесе 6 жауап нұсқасын таңдаңыз."); return; }

    // Prepare data for saving
    const taskToSave: Partial<LessonTask> & { imageFile?: File | null; removeImage?: boolean } = { ...tempTaskData };
    if (isMcqQuestionType(taskToSave.question_type)) {
      const labels = getMcqEditorLabels(taskToSave.question_type);
      taskToSave.options = labels.map((label) => ({ label, text: taskToSave.options?.find((option) => option.label === label)?.text || "" }));
      taskToSave.answer = serializeMcqAnswerLabels(parseMcqAnswerLabels(taskToSave.answer).filter((label) => labels.includes(label)));
      if (labels.length === 4 && parseMcqAnswerLabels(taskToSave.answer).length !== 1) {
        setValidationError("4 жауапты есепте тек бір дұрыс жауап болуы керек."); return;
      }
      if (taskToSave.options.some((option) => !option.text.trim()) || !taskToSave.answer) {
        setValidationError("Барлық жауап нұсқаларын толтырып, дұрыс жауапты белгілеңіз."); return;
      }
    }
    setValidationError(null);
    taskToSave.accepted_answers = normalizeAcceptedAnswers(taskToSave.accepted_answers);
    let effectiveImageFile = tempImageFile;
    if (inlineCropActive && inlineCropSrc && cropImageRef.current) {
      // Auto-apply pending inline crop on Save so user adjustments are never silently discarded (H-35).
      setInlineCropApplying(true);
      try {
        const img = cropImageRef.current;
        const pixelCrop = {
          x: (cropPercent.left / 100) * img.naturalWidth,
          y: (cropPercent.top / 100) * img.naturalHeight,
          width: (cropPercent.width / 100) * img.naturalWidth,
          height: (cropPercent.height / 100) * img.naturalHeight,
        };
        effectiveImageFile = await createCroppedImageFile(inlineCropSrc, pixelCrop, 0);
        setTempImageFile(effectiveImageFile);
        setRemoveImage(false);
        setInlineCropActive(false);
        setInlineCropSrc(null);
      } catch (cropErr) {
        console.error("Failed to apply pending crop before save:", cropErr);
        setValidationError("Суретті қиюды қолдану мүмкін болмады. Алдымен қиюды қолданыңыз немесе бас тартыңыз.");
        return;
      } finally {
        setInlineCropApplying(false);
      }
    }
    if (effectiveImageFile) {
      taskToSave.imageFile = effectiveImageFile;
      taskToSave.removeImage = false;
    } else if (removeImage) {
      taskToSave.removeImage = true;
    }

    // For select, clamp to 4 options (A-D) and derive answer from normalized subquestions
    if (taskToSave.question_type === "select") {
      taskToSave.options = normalizeSelectOptions(taskToSave.options);
      const normalizedSubs = normalizeSelectSubquestions(taskToSave.subquestions);
      taskToSave.subquestions = normalizedSubs;
      taskToSave.answer = JSON.stringify(normalizedSubs.map((sq) => sq.correct));
    } else if (taskToSave.question_type === "tf") {
      taskToSave.answer = normalizeTfAnswer(taskToSave.answer);
      taskToSave.options = undefined;
      taskToSave.subquestions = undefined;
    } else if (!isMcqQuestionType(taskToSave.question_type)) {
      taskToSave.options = undefined;
      taskToSave.subquestions = undefined;
    } else {
      taskToSave.subquestions = undefined;
    }

    setSaving(true);
    try {
      await onSave(taskToSave);
      setEditingTaskId(null);
      setTempTaskData({});
      setIsDirty(false);
      setEditingField(null);
      setTempImageFile(null);
      setRemoveImage(false);
      setInlineCropActive(false);
      setInlineCropSrc(null);
      setBankTopicInput("");
      // Refresh tasks list after save
      await onAdd();
    } catch (error) {
      console.error("Error saving task:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (taskId: number) => {
    if (!confirm("Тапсырманы жойғыңыз келе ме?")) return;
    try {
      const deleted = await onDelete(taskId);
      if (deleted !== false && currentTaskIndex >= tasks.length - 1) {
        setCurrentTaskIndex(Math.max(0, tasks.length - 2));
      }
    } catch (error) {
      console.error("Error deleting task:", error);
    }
  };

  const handleTaskDrop = async (targetIndex: number) => {
    if (draggedTaskIndex === null || draggedTaskIndex === targetIndex) {
      setDraggedTaskIndex(null);
      setDragOverTaskIndex(null);
      return;
    }
    const sourceIndex = draggedTaskIndex;
    setDraggedTaskIndex(null);
    setDragOverTaskIndex(null);

    const reordered = [...tasks];
    const [movedTask] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, movedTask);

    const withUpdatedOrder = reordered.map((t, idx) => ({
      ...t,
      sort_order: idx,
    }));

    setCurrentTaskIndex(targetIndex);

    if (onReorder) {
      try {
        await onReorder(withUpdatedOrder);
      } catch (err) {
        setValidationError(err instanceof Error ? err.message : "Тапсырмалар ретін сақтау мүмкін болмады");
      }
    }
  };

  const handleCancelEdit = () => {
    setValidationError(null);
    setLegacyOptionCount(null);
    setEditingTaskId(null);
    setTempTaskData({});
    setIsDirty(false);
    setEditingField(null);
    setTempImageFile(null);
    setRemoveImage(false);
    setBankTopicInput("");
  };

  const handleStartInlineCrop = (src: string) => {
    setInlineCropSrc(src);
    setCropPercent({ left: 0, top: 0, width: 100, height: 100 });
    setInlineCropActive(true);
  };

  const handleApplyInlineCrop = async () => {
    if (!inlineCropSrc || !cropImageRef.current) return;
    const img = cropImageRef.current;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const pixelCrop = {
      x: (cropPercent.left / 100) * nw,
      y: (cropPercent.top / 100) * nh,
      width: (cropPercent.width / 100) * nw,
      height: (cropPercent.height / 100) * nh,
    };
    setInlineCropApplying(true);
    try {
      const file = await createCroppedImageFile(inlineCropSrc, pixelCrop, 0);
      setTempImageFile(file);
      setIsDirty(true);
      setRemoveImage(false);
      setInlineCropActive(false);
      setInlineCropSrc(null);
    } catch (e) {
      console.error(e);
    } finally {
      setInlineCropApplying(false);
    }
  };

  const handleCancelInlineCrop = () => {
    setInlineCropActive(false);
    setInlineCropSrc(null);
  };

  const updateTempTask = (updates: Partial<LessonTask>) => {
    setTempTaskData(prev => ({ ...prev, ...updates }));
    setIsDirty(true);
  };

  const normalizeTopic = (rawTopic: string): string => rawTopic.trim().replace(/\s+/g, " ");
  const appendTopic = (topics: string[], rawTopic: string): string[] => {
    const topic = normalizeTopic(rawTopic);
    if (!topic) return topics;
    const exists = topics.some((value) => value.toLowerCase() === topic.toLowerCase());
    if (exists || topics.length >= 10 || topic.length > 64) return topics;
    return [...topics, topic];
  };

  const renderTaskCard = (task: LessonTask | Partial<LessonTask>, isEditing: boolean) => {
    const taskData = isEditing ? tempTaskData : task;
    const qt: QuestionType = (taskData.question_type || "input") as QuestionType;
    const handlePasteImage = (e: React.ClipboardEvent) => {
      if (!isEditing) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (!item.type.startsWith("image/")) continue;
        const file = item.getAsFile();
        if (!file) return;
        e.preventDefault();
        const ext = file.type.split("/")[1] || "png";
        const namedFile = new File([file], `pasted-${Date.now()}.${ext}`, { type: file.type });
        setTempImageFile(namedFile);
        setRemoveImage(false);
        setIsDirty(true);
        return;
      }
    };

    return (
      <div
        className={plain ? styles.surface : "qmu-card p-6"}
        onPaste={handlePasteImage}
      >
        <div className={plain ? "min-w-0" : "bg-qmu-surface-2 rounded-2xl p-4 border border-qmu-border"}>
          {/* Question Text */}
          <div className="mb-4">
            {isEditing && editingField === "text" ? (
              <div className="space-y-1.5">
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
                  ariaLabel="Тапсырма мәтіні"
                  value={taskData.text || ""}
                  onChange={(value) => updateTempTask({ text: value })}
                  className="w-full border border-qmu-border bg-qmu-surface rounded-xl px-3 py-2 text-lg font-semibold text-qmu-fg"
                  autoFocus
                />
              </div>
            ) : (
              <div
                role={isEditing ? "button" : undefined}
                aria-label={isEditing ? "Тапсырма мәтінін өңдеу" : undefined}
                tabIndex={isEditing ? 0 : undefined}
                onKeyDown={(event) => {
                  if (isEditing && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setEditingField("text"); }
                }}
                onClick={() => {
                  if (isEditing) {
                    setEditingField("text");
                  }
                }}
                className={`font-semibold text-qmu-fg min-h-[3rem] ${getTaskTextScaleClass(normalizeTaskTextScale(taskData.text_scale))} ${isEditing ? "cursor-pointer hover:bg-qmu-surface-2 rounded-xl p-2" : ""
                  }`}
                style={getTaskTextScaleStyle(taskData.text_scale)}
              >
                {taskData.text ? (
                  <MathRender latex={taskData.text} />
                ) : (
                  "Мәтіні жоқ тапсырма (өңдеу үшін басыңыз)"
                )}
              </div>
            )}
          </div>

          <BankMetadataFields
            isEditing={isEditing}
            showBankMetadata={showBankMetadata}
            context={context}
            taskData={taskData}
            updateTempTask={updateTempTask}
            isNewTask={isNewTask}
            bankTopicInput={bankTopicInput}
            setBankTopicInput={setBankTopicInput}
            appendTopic={appendTopic}
          />

          {/* Тапсырма суреті */}
          <TaskImageCrop
            tempImagePreview={tempImagePreview}
            taskData={taskData}
            removeImage={removeImage}
            isEditing={isEditing}
            imageWrapperRef={imageWrapperRef}
            inlineCropActive={inlineCropActive}
            handleStartInlineCrop={handleStartInlineCrop}
            cropImageRef={cropImageRef}
            inlineCropSrc={inlineCropSrc}
            cropPercent={cropPercent}
            setDraggingHandle={setDraggingHandle}
            handleCancelInlineCrop={handleCancelInlineCrop}
            handleApplyInlineCrop={handleApplyInlineCrop}
            inlineCropApplying={inlineCropApplying}
          />

          <TaskImageUpload
            isEditing={isEditing}
            tempImagePreview={tempImagePreview}
            taskData={taskData}
            removeImage={removeImage}
            tempImageFile={tempImageFile}
            setTempImageFile={setTempImageFile}
            setRemoveImage={setRemoveImage}
            setIsDirty={setIsDirty}
          />

          {/* Тапсырмаға арналған басқару элементтері */}
          <McqAnswerFields
            qt={qt}
            isEditing={isEditing}
            taskData={taskData}
            editingField={editingField}
            updateTempTask={updateTempTask}
            setEditingField={setEditingField}
          />

          {qt === "input" && (
            <div>
              {isEditing && editingField === "answer" ? (
                <div className="space-y-1.5">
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
                    ariaLabel="Дұрыс жауап"
                    value={taskData.answer || ""}
                    onChange={(value) => updateTempTask({ answer: value })}
                    className="w-full border border-qmu-border bg-qmu-surface rounded-xl px-3 py-2 text-qmu-fg"
                    placeholder="Дұрыс жауап"
                    autoFocus
                  />
                </div>
              ) : (
                <div
                  role={isEditing ? "button" : undefined}
                  aria-label={isEditing ? "Дұрыс жауапты өңдеу" : undefined}
                  tabIndex={isEditing ? 0 : undefined}
                  onKeyDown={(event) => {
                    if (isEditing && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setEditingField("answer"); }
                  }}
                  onClick={() => {
                    if (isEditing) {
                      setEditingField("answer");
                    }
                  }}
                  className={`flex-1 border border-qmu-border bg-qmu-surface rounded-xl px-3 py-2 text-qmu-fg placeholder:text-qmu-muted ${isEditing ? "cursor-pointer hover:bg-qmu-surface-2" : ""
                    }`}
                >
                  {taskData.answer ? (
                    <MathRender latex={taskData.answer} inline />
                  ) : (
                    isEditing ? "Дұрыс жауапты өңдеу үшін басыңыз" : "Дұрыс жауап"
                  )}
                </div>
              )}
            </div>
          )}

          {qt === "input" && isEditing && (
            <AcceptedAnswersEditor
              value={taskData.accepted_answers}
              onChange={(acceptedAnswers) => updateTempTask({ accepted_answers: acceptedAnswers })}
            />
          )}

          {qt === "tf" && (
            <div className="flex gap-2">
              {["true", "false"].map((value) => {
                const isSelected = taskData.answer === value;
                return (
                  <button
                    key={value}
                    onClick={() => {
                      if (isEditing) {
                        updateTempTask({ answer: value });
                      }
                    }}
                    className={`flex-1 font-bold py-2 px-3 rounded-xl border-2 transition-colors ${isSelected
                      ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                      : value === "true"
                        ? "bg-qmu-success-soft border-qmu-success-line text-qmu-success hover:bg-qmu-success-solid hover:text-white"
                        : "bg-qmu-danger-soft border-qmu-danger-line text-qmu-danger hover:bg-qmu-danger-solid hover:text-white"
                      }`}
                  >
                    {value === "true" ? "Дұрыс" : "Жалған"}
                  </button>
                );
              })}
            </div>
          )}

          <MatchingAnswerFields
            qt={qt}
            taskData={taskData}
            isEditing={isEditing}
            editingField={editingField}
            updateTempTask={updateTempTask}
            setEditingField={setEditingField}
          />
        </div>

        {/* Action buttons */}
        {isEditing && (
          <div className="flex gap-2 mt-4">
            <button
              onClick={handleSave}
              disabled={saving}
              className={plain ? styles.primary : "rounded-xl bg-qmu-success-solid hover:bg-qmu-success-hover disabled:opacity-50 text-white font-bold py-2 px-4 text-sm shadow-qmu-success"}
            >
              {saving ? "Сақталуда..." : "Сақтау"}
            </button>
            <button
              onClick={handleCancelEdit}
              disabled={saving}
              className={plain ? styles.button : "qmu-btn-secondary py-2 px-4 text-sm"}
            >
              Болдырмау
            </button>
          </div>
        )}
      </div>
    );
  };

  const displayTask = editingTask || currentTask;
  const isEditing = !!editingTask || isNewTask;

  return (
    <div className={plain ? styles.plain : "w-full"} role={plain ? "region" : undefined} aria-label={plain ? "Тапсырма редакторы" : undefined}>
      {validationError && <p role="alert" className="mb-4 rounded-xl border border-qmu-danger-line bg-qmu-danger-soft px-4 py-3 text-sm text-qmu-danger">{validationError}</p>}
      {isEditing && legacyOptionCount !== null && <p className="mb-4 text-sm text-qmu-gold">Бұл ескі тапсырмада {legacyOptionCount} жауап нұсқасы бар. Сұрақ түрінен 4 немесе 6 жауапты таңдағанға дейін тапсырма сақталмайды.</p>}
      {/* Navigation buttons at top */}
      <nav aria-label="Тапсырма нөмірлері" className={plain ? styles.navigation : "mb-6 overflow-x-auto pb-2"}>
        <div className={plain ? styles.numbers : "flex gap-2 min-w-full w-max justify-center"}>
          {tasks.map((task, idx) => {
            const isCurrent = idx === currentTaskIndex && !isEditing;
            const canDrag = !isEditing && !saving && tasks.length > 1;
            const isDragging = draggedTaskIndex === idx;
            const isDragOver = dragOverTaskIndex === idx && draggedTaskIndex !== idx;

            const buttonClassName = plain
              ? [
                  styles.number,
                  canDrag ? styles.numberDraggable : "",
                  idx === currentTaskIndex ? styles.numberActive : "",
                  isDragging ? styles.numberDragging : "",
                  isDragOver ? styles.numberDragOver : "",
                ]
                  .filter(Boolean)
                  .join(" ")
              : [
                  "shrink-0 w-10 h-10 rounded-xl border-2 flex items-center justify-center font-bold transition-all",
                  isCurrent
                    ? "bg-qmu-brand border-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "bg-qmu-surface border-qmu-border text-qmu-fg-2 hover:border-qmu-brand-line",
                  canDrag ? "cursor-grab" : "",
                  isDragging ? "opacity-35 cursor-grabbing" : "",
                  isDragOver ? "ring-2 ring-qmu-brand scale-105 border-qmu-brand" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

            return (
              <button
                key={task.id}
                type="button"
                aria-label={`${idx + 1}-тапсырма`}
                aria-current={idx === currentTaskIndex ? "step" : undefined}
                disabled={saving}
                draggable={canDrag}
                title={canDrag ? "Тапсырма ретін өзгерту үшін сүйреңіз" : undefined}
                onDragStart={(e) => {
                  if (!canDrag) return;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", String(idx));
                  setDraggedTaskIndex(idx);
                }}
                onDragOver={(e) => {
                  if (!canDrag) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverTaskIndex !== idx) {
                    setDragOverTaskIndex(idx);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverTaskIndex === idx) {
                    setDragOverTaskIndex(null);
                  }
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  if (!canDrag) return;
                  await handleTaskDrop(idx);
                }}
                onDragEnd={() => {
                  setDraggedTaskIndex(null);
                  setDragOverTaskIndex(null);
                }}
                onClick={() => {
                  if (!isDirty || confirm("Сақталмаған өзгерістер бар. Жалғастыру керек пе?")) {
                    handleCancelEdit();
                    setCurrentTaskIndex(idx);
                  }
                }}
                className={buttonClassName}
              >
                {idx + 1}
              </button>
            );
          })}
          {isNewTask && (
            <button
              className="shrink-0 w-10 h-10 rounded-xl border-2 border-qmu-brand bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge flex items-center justify-center font-bold"
            >
              {tasks.length + 1}
            </button>
          )}
        </div>
      </nav>

      {/* Current task card */}
      {plain && currentTask && <div className={styles.taskToolbar}>
        <h3 className={styles.taskHeading}>{currentTaskIndex + 1}-тапсырма</h3>
        {!isEditing && <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={() => handleStartEdit(currentTask)}>Өңдеу</button>
          <button type="button" className={styles.danger} onClick={() => void handleDelete(currentTask.id)}>Жою</button>
        </div>}
      </div>}
      {displayTask ? (
        <div key={isNewTask ? "new-task" : editingTaskId ? `editing-${editingTaskId}` : `view-${(currentTask as LessonTask).id}-${currentTaskIndex}`}>
          {renderTaskCard(displayTask as LessonTask, isEditing)}
        </div>
      ) : (
        <div className={plain ? styles.empty : "qmu-card p-6 text-center text-qmu-muted"}>
          Тапсырмалар жоқ
        </div>
      )}

      {/* Bottom navigation and actions */}
      {(!plain || showAddButton || (tasks.length > 1 && !isEditing)) && <div className={plain ? styles.toolbar : "flex justify-between items-center mt-6"}>
        <div className={plain ? styles.actions : "flex gap-2"}>
          {currentTaskIndex > 0 && !isEditing && (
            <button
              onClick={() => setCurrentTaskIndex(currentTaskIndex - 1)}
              className={plain ? styles.button : "qmu-btn-secondary py-2 px-4 text-sm"}
            >
              <Icon name="arrowLeft" /> Алдыңғы
            </button>
          )}
          {!isEditing && showAddButton && (
            <button
              onClick={handleStartNewTask}
              className={plain ? styles.primary : "rounded-xl bg-qmu-success-solid hover:bg-qmu-success-hover text-white font-bold py-2 px-4 text-sm shadow-qmu-success"}
            >
              <Icon name="plus" /> Жаңа тапсырма
            </button>
          )}
          {!plain && currentTask && !isEditing && (
            <button
              onClick={() => handleStartEdit(currentTask)}
              className={plain ? styles.button : "qmu-btn-primary py-2 px-4 text-sm"}
            >
              Өңдеу
            </button>
          )}
          {!plain && currentTask && !isEditing && (
            <button
              onClick={() => handleDelete(currentTask.id)}
              className={plain ? styles.danger : "rounded-xl bg-qmu-danger-solid hover:bg-qmu-danger-hover text-white font-bold py-2 px-4 text-sm shadow-qmu-danger"}
            >
              Жою
            </button>
          )}
        </div>
        <div>
          {currentTaskIndex < tasks.length - 1 && !isEditing && (
            <button
              onClick={() => setCurrentTaskIndex(currentTaskIndex + 1)}
              className={plain ? styles.button : "qmu-btn-primary py-2 px-4 text-sm"}
            >
              Келесі <Icon name="arrowRight" />
            </button>
          )}
        </div>
      </div>}

      {/* Question type selector when editing */}
      {isEditing && (
        <div className="mt-4 p-4 bg-qmu-surface-2 border border-qmu-border rounded-xl">
          <label className="block text-sm font-bold text-qmu-fg-2 mb-2">
            Сұрақ түрі
          </label>
          <select
            aria-label="Сұрақ түрі"
            value={legacyOptionCount !== null ? "" : tempTaskData.question_type || "input"}
            onChange={(e) => {
              const questionType = e.target.value as QuestionType;
              setLegacyOptionCount(null); setValidationError(null); setEditingField(null);
              updateTempTask(normalizeTaskForQuestionType(tempTaskData, questionType));
            }}
            className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
          >
            {legacyOptionCount !== null && <option value="" disabled>4 немесе 6 жауапты таңдаңыз</option>}
            <option value="input">Енгізу</option>
            <option value="tf">Дұрыс / Жалған</option>
            <option value="mcq">Көп таңдаулы (4 жауап)</option>
            <option value="mcq6">Көп таңдаулы (6 жауап)</option>
            <option value="context">Контекст</option>
            <option value="select">Сәйкестендіру</option>
          </select>
        </div>
      )}

      {isEditing && (
        <StudentTaskPreview
          task={{ ...tempTaskData, id: editingTaskId ?? -1, sort_order: tempTaskData.sort_order ?? tasks.length }}
          imageSrc={removeImage ? null : tempImagePreview || undefined}
          onTextScaleChange={(text_scale) => updateTempTask({ text_scale })}
          className="mt-4"
        />
      )}

    </div>
  );
}


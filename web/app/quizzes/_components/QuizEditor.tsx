"use client";

import Icon from "@/components/ui/Icon";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import MathFieldInput from "@/components/ui/MathFieldInput";
import MathRender from "@/components/ui/MathRender";
import { createQuiz, getQuizCatalog, updateQuiz } from "@/lib/api/quizzes";
import { normalizeMathFieldValueForStorage } from "@/lib/math-normalize";
import { QuestionType, Quiz, QuizOption, QuizQuestion } from "@/types/quiz";
import toast from "react-hot-toast";
import { MCQ_EDITOR_OPTION_COUNTS, MCQ_OPTION_LABELS } from "@/lib/question-options";
import styles from "./QuizEditor.module.css";
import { quizDraftKey, useQuizDraft } from "@/lib/use-quiz-draft";
import { useI18n } from "@/lib/i18n/provider";

interface DraftQuestion {
  id: string; // temporary local id
  question_text: string;
  question_type: QuestionType;
  options: QuizOption[];
  correct_answer: string;
  accepted_answers?: string[];
  image_filename?: string | null;
  time_limit_seconds: number;
  points: number;
  explanation: string;
}

// grade and topic are optional: drafts saved before the catalog fields existed lack them.
interface EditorDraft { title: string; description: string; isPublic: boolean; grade?: number | null; topic?: string; questions: DraftQuestion[]; activeQuestionIndex: number }
function isEditorDraft(raw: unknown): raw is EditorDraft {
  const draft = raw as EditorDraft | null;
  return !!draft && typeof draft.title === "string" && typeof draft.description === "string" &&
    typeof draft.isPublic === "boolean" && Number.isInteger(draft.activeQuestionIndex) &&
    (draft.grade === undefined || draft.grade === null || typeof draft.grade === "number") &&
    (draft.topic === undefined || typeof draft.topic === "string") &&
    Array.isArray(draft.questions) && draft.questions.length > 0 && draft.questions.every((q) =>
      q && typeof q.id === "string" && typeof q.question_text === "string" &&
      ["mcq", "multi_select", "input", "tf"].includes(q.question_type) &&
      typeof q.correct_answer === "string" && typeof q.explanation === "string" &&
      typeof q.time_limit_seconds === "number" && typeof q.points === "number" &&
      (q.image_filename === undefined || q.image_filename === null || typeof q.image_filename === "string") &&
      (q.accepted_answers === undefined || (Array.isArray(q.accepted_answers) && q.accepted_answers.every((a) => typeof a === "string"))) &&
      Array.isArray(q.options) && q.options.every((option) => typeof option.id === "string" && typeof option.text === "string"));
}

// Matches the 6 Qarqyn game tile badges in /quiz/play (each >= 5:1 against #ffffff).
const OPTION_BADGE_COLORS = [
  "#2563eb", // A
  "#be123c", // B
  "#c2410c", // C
  "#15803d", // D
  "#6d28d9", // E
  "#0369a1", // F
] as const;

function createLocalQuestionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `q-${crypto.randomUUID()}`;
  }
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface QuizEditorProps {
  initialQuiz?: Quiz;
  initialQuestions?: QuizQuestion[];
  isEditMode?: boolean;
}

export default function QuizEditor({
  initialQuiz,
  initialQuestions,
  isEditMode = false,
}: QuizEditorProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const { t, intlLocale } = useI18n();

  const [title, setTitle] = useState(initialQuiz?.title || "");
  const [description, setDescription] = useState(initialQuiz?.description || "");
  const [isPublic, setIsPublic] = useState(initialQuiz?.is_public ?? false);
  const [grade, setGrade] = useState<number | null>(initialQuiz?.grade ?? null);
  const [topic, setTopic] = useState(initialQuiz?.topic || "");
  const [topicSuggestions, setTopicSuggestions] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const [questions, setQuestions] = useState<DraftQuestion[]>(() => {
    if (initialQuestions && initialQuestions.length > 0) {
      return initialQuestions.map((q, idx) => {
        const correctSet = new Set(
          (q.correct_answer || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        );

        return {
          id: `q-${q.id || idx + 1}`,
          question_text: q.question_text || "",
          question_type: q.question_type,
          options: (q.options && q.options.length > 0
            ? q.options
            : [
                { id: "A", text: "", is_correct: false },
                { id: "B", text: "", is_correct: false },
                { id: "C", text: "", is_correct: false },
                { id: "D", text: "", is_correct: false },
              ]
          ).map((opt) => ({
            id: opt.id,
            text: opt.text || "",
            is_correct:
              q.question_type === "multi_select"
                ? correctSet.has(opt.id)
                : q.correct_answer === opt.id || opt.is_correct || false,
          })),
          correct_answer: q.correct_answer || "",
          accepted_answers: Array.isArray(q.accepted_answers) ? [...q.accepted_answers] : [],
          image_filename: q.image_filename ?? null,
          time_limit_seconds: q.time_limit_seconds || 30,
          points: q.points || 1000,
          explanation: q.explanation || "",
        };
      });
    }

    return [
      {
        id: "q-1",
        question_text: "",
        question_type: "mcq",
        options: [
          { id: "A", text: "", is_correct: true },
          { id: "B", text: "", is_correct: false },
          { id: "C", text: "", is_correct: false },
          { id: "D", text: "", is_correct: false },
        ],
        correct_answer: "A",
        accepted_answers: [],
        image_filename: null,
        time_limit_seconds: 30,
        points: 1000,
        explanation: "",
      },
    ];
  });

  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const currentQ = questions[activeQuestionIndex];
  const email = session?.user?.email;
  const autosave = useQuizDraft<EditorDraft>(email ? quizDraftKey(email, initialQuiz?.id) : null,
    { title, description, isPublic, grade, topic, questions, activeQuestionIndex },
    (draft) => {
      setTitle(draft.title); setDescription(draft.description); setIsPublic(draft.isPublic);
      if (draft.grade !== undefined) setGrade(draft.grade);
      if (draft.topic !== undefined) setTopic(draft.topic);
      setQuestions(draft.questions);
      setActiveQuestionIndex(Math.max(0, Math.min(draft.activeQuestionIndex, draft.questions.length - 1)));
    }, isEditorDraft, initialQuiz?.updated_at ?? null);

  // Offer the topics already in use, so one topic does not end up spelled three ways.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getQuizCatalog({ scope: "all", limit: 1 }),
      email ? getQuizCatalog({ scope: "mine", limit: 1 }, email) : null,
    ]).then((results) => {
      if (cancelled) return;
      const names = results.flatMap((result) => result?.data?.facets.topics.map((t) => t.topic) || []);
      setTopicSuggestions(Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "kk")));
    });
    return () => { cancelled = true; };
  }, [email]);

  const updateCurrentQuestion = (updates: Partial<DraftQuestion>) => {
    setQuestions((prev) => {
      const copy = [...prev];
      copy[activeQuestionIndex] = { ...copy[activeQuestionIndex], ...updates };
      return copy;
    });
  };

  const handleTypeChange = (newType: QuestionType) => {
    let newOptions: QuizOption[] = [];
    let correct = "A";

    if (newType === "mcq") {
      newOptions = [
        { id: "A", text: "", is_correct: true },
        { id: "B", text: "", is_correct: false },
        { id: "C", text: "", is_correct: false },
        { id: "D", text: "", is_correct: false },
      ];
      correct = "A";
    } else if (newType === "tf") {
      newOptions = [
        { id: "A", text: "Шын (True)", is_correct: true },
        { id: "B", text: "Жалған (False)", is_correct: false },
      ];
      correct = "A";
    } else if (newType === "multi_select") {
      newOptions = [
        { id: "A", text: "", is_correct: true },
        { id: "B", text: "", is_correct: true },
        { id: "C", text: "", is_correct: false },
        { id: "D", text: "", is_correct: false },
      ];
      correct = "A,B";
    } else if (newType === "input") {
      newOptions = [];
      correct = "";
    }

    updateCurrentQuestion({
      question_type: newType,
      options: newOptions,
      correct_answer: correct,
    });
  };

  const updateOptionText = (optId: string, text: string) => {
    if (!currentQ) return;
    const newOptions = currentQ.options.map((opt) =>
      opt.id === optId ? { ...opt, text } : opt
    );
    updateCurrentQuestion({ options: newOptions });
  };

  const changeOptionCount = (count: 4 | 6) => {
    const options = MCQ_OPTION_LABELS.slice(0, count).map((id) => currentQ.options.find((option) => option.id === id) || { id, text: "", is_correct: false });
    const correctIds = options.filter((option) => option.is_correct).map((option) => option.id);
    updateCurrentQuestion({ options, correct_answer: currentQ.question_type === "multi_select" ? correctIds.join(",") : correctIds[0] || "" });
  };

  const setMcqCorrect = (optId: string) => {
    if (!currentQ) return;
    const newOptions = currentQ.options.map((opt) => ({
      ...opt,
      is_correct: opt.id === optId,
    }));
    updateCurrentQuestion({ options: newOptions, correct_answer: optId });
  };

  const toggleMultiSelectCorrect = (optId: string) => {
    if (!currentQ) return;
    const newOptions = currentQ.options.map((opt) =>
      opt.id === optId ? { ...opt, is_correct: !opt.is_correct } : opt
    );
    const correctIds = newOptions.filter((o) => o.is_correct).map((o) => o.id).join(",");
    updateCurrentQuestion({ options: newOptions, correct_answer: correctIds });
  };

  const addNewQuestion = () => {
    const newQ: DraftQuestion = {
      id: createLocalQuestionId(),
      question_text: "",
      question_type: "mcq",
      options: [
        { id: "A", text: "", is_correct: true },
        { id: "B", text: "", is_correct: false },
        { id: "C", text: "", is_correct: false },
        { id: "D", text: "", is_correct: false },
      ],
      correct_answer: "A",
      time_limit_seconds: 30,
      points: 1000,
      explanation: "",
    };
    setQuestions((prev) => [...prev, newQ]);
    setActiveQuestionIndex(questions.length);
  };

  const duplicateQuestion = (idx: number) => {
    const toDuplicate = questions[idx];
    const duplicated: DraftQuestion = {
      ...toDuplicate,
      id: createLocalQuestionId(),
      options: toDuplicate.options.map((o) => ({ ...o })),
    };
    const nextList = [...questions];
    nextList.splice(idx + 1, 0, duplicated);
    setQuestions(nextList);
    setActiveQuestionIndex(idx + 1);
  };

  const removeQuestion = (idx: number) => {
    if (questions.length <= 1) {
      toast.error(t("editor.err.atLeastOne"));
      return;
    }
    const nextList = questions.filter((_, i) => i !== idx);
    setQuestions(nextList);
    if (idx < activeQuestionIndex) {
      setActiveQuestionIndex(activeQuestionIndex - 1);
    } else if (activeQuestionIndex >= nextList.length) {
      setActiveQuestionIndex(nextList.length - 1);
    }
  };

  const moveQuestion = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= questions.length || toIdx >= questions.length) return;
    setQuestions((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    setActiveQuestionIndex(toIdx);
  };

  const handleDrop = (targetIdx: number) => {
    if (draggedIndex === null || draggedIndex === targetIdx) {
      setDraggedIndex(null);
      setDragOverIndex(null);
      return;
    }
    moveQuestion(draggedIndex, targetIdx);
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleSaveQuiz = async () => {
    if (submittingRef.current) return;
    if (!title.trim()) {
      toast.error(t("editor.err.title"));
      return;
    }

    // Validate questions
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.question_text.trim()) {
        toast.error(t("editor.err.emptyText", { n: i + 1 }));
        setActiveQuestionIndex(i);
        return;
      }
      if (q.question_type === "mcq" || q.question_type === "multi_select") {
        if (![4, 6].includes(q.options.length)) {
          toast.error(t("editor.err.optionCount", { n: i + 1 }));
          setActiveQuestionIndex(i); return;
        }
        for (const opt of q.options) {
          if (!opt.text.trim()) {
            toast.error(t("editor.err.emptyOption", { n: i + 1, id: opt.id }));
            setActiveQuestionIndex(i);
            return;
          }
        }
        if (!q.correct_answer) {
          toast.error(t("editor.err.markCorrect", { n: i + 1 }));
          setActiveQuestionIndex(i);
          return;
        }
      } else if (q.question_type === "tf") {
        if (q.correct_answer !== "A" && q.correct_answer !== "B") {
          toast.error(t("editor.err.markCorrect", { n: i + 1 }));
          setActiveQuestionIndex(i);
          return;
        }
      } else if (q.question_type === "input") {
        if (!normalizeMathFieldValueForStorage(q.correct_answer).trim()) {
          toast.error(t("editor.err.writeCorrect", { n: i + 1 }));
          setActiveQuestionIndex(i);
          return;
        }
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const email = session?.user?.email || undefined;
      const payloadQuestions = questions.map((q, index) => ({
        question_text: q.question_text.trim(),
        question_type: q.question_type,
        options: q.options,
        correct_answer: normalizeMathFieldValueForStorage(q.correct_answer),
        accepted_answers: Array.isArray(q.accepted_answers) ? q.accepted_answers : [],
        image_filename: q.image_filename ?? null,
        time_limit_seconds: q.time_limit_seconds,
        points: q.points,
        sort_order: index + 1,
        explanation: q.explanation.trim(),
      }));

      if (isEditMode && initialQuiz) {
        const { data: updatedQuiz, error: updateErr } = await updateQuiz(
          initialQuiz.id,
          {
            title: title.trim(),
            description: description.trim(),
            is_public: isPublic,
            grade,
            topic: topic.trim(),
            questions: payloadQuestions as any,
          },
          email
        );

        if (updateErr || !updatedQuiz) {
          toast.error(updateErr || t("editor.updateFailed"));
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }

        toast.success(t("editor.updated"));
        autosave.clear({ title, description, isPublic, grade, topic, questions, activeQuestionIndex });
        router.push(`/quizzes/${initialQuiz.id}`);
      } else {
        const { data: newQuiz, error: quizErr } = await createQuiz(
          {
            title: title.trim(),
            description: description.trim(),
            is_public: isPublic,
            grade,
            topic: topic.trim(),
            questions: payloadQuestions as any,
          },
          email
        );

        if (quizErr || !newQuiz) {
          toast.error(quizErr || t("editor.saveFailed"));
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }

        toast.success(t("editor.saved"));
        autosave.clear({ title, description, isPublic, grade, topic, questions, activeQuestionIndex });
        router.push(`/quizzes/${newQuiz.id}`);
      }
    } catch (err: any) {
      toast.error(err?.message || t("error.title"));
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const backUrl = isEditMode && initialQuiz ? `/quizzes/${initialQuiz.id}` : "/quizzes";

  return (
    <div className="qmu-page min-h-screen flex flex-col">
      {/* Top Bar */}
      <header className="min-h-[64px] sm:min-h-[68px] border-b-2 border-[var(--qmu-border)] bg-[var(--qmu-surface)] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-3 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <Link
            href={backUrl}
            className="qmu-btn-secondary w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center shrink-0"
            title={t("editor.backToQuizzes")}
          >
            <Icon name="arrowLeft" className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="qmu-display text-sm sm:text-lg font-extrabold text-[var(--qmu-fg)] flex items-center gap-2 truncate">
              <span className="hidden sm:inline-block w-2.5 h-2.5 rounded-full bg-[var(--qmu-brand)] shrink-0" />
              <span className="truncate">{isEditMode ? t("editor.titleEdit") : t("editor.titleNew")}</span>
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={handleSaveQuiz}
            disabled={submitting}
            className="qmu-btn-primary px-3.5 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm flex items-center gap-1.5 sm:gap-2"
          >
            {submitting ? (
              <Icon name="loader" className="w-4 h-4 animate-spin" />
            ) : (
              <Icon name="check" className="w-4 h-4" />
            )}
            {isEditMode ? t("editor.saveChanges") : t("editor.saveDone")}
          </button>
        </div>
      </header>

      {email && (
        <div
          role="status"
          className="border-b border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-4 sm:px-6 py-1.5 text-xs font-semibold text-[var(--qmu-muted)]"
        >
          {autosave.status === "error" ? t("editor.draft.error") :
            autosave.status === "saving" ? t("editor.draft.saving") : autosave.savedAt ?
              `${autosave.restored ? `${t("editor.draft.restored")} ` : ""}${t("editor.draft.savedAt", { time: new Date(autosave.savedAt).toLocaleTimeString(intlLocale, { hour: "2-digit", minute: "2-digit" }) })}` :
              t("editor.draft.auto")}
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Sidebar: Questions list & Global Settings */}
        <aside className="w-full lg:w-80 bg-[var(--qmu-surface)] border-b-2 lg:border-b-0 lg:border-r-2 border-[var(--qmu-border)] p-4 flex flex-col gap-4 overflow-y-auto">
          {/* Quiz metadata */}
          <div className="bg-[var(--qmu-surface-2)] p-4 rounded-2xl border-2 border-[var(--qmu-border)]">
            <label className="text-xs font-bold text-[var(--qmu-fg-2)] block mb-1.5">
              {t("editor.titleLabel")}
            </label>
            <input
              type="text"
              placeholder={t("editor.titlePlaceholder")}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-[var(--qmu-surface)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] rounded-xl px-3 py-2 text-sm text-[var(--qmu-fg)] placeholder:text-[var(--qmu-muted)] transition-colors focus:outline-none"
            />

            <label className="text-xs font-bold text-[var(--qmu-fg-2)] block mt-3 mb-1.5">
              {t("editor.description")}
            </label>
            <textarea
              placeholder={t("editor.descriptionPlaceholder")}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-[var(--qmu-surface)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] rounded-xl px-3 py-1.5 text-xs text-[var(--qmu-fg)] placeholder:text-[var(--qmu-muted)] transition-colors focus:outline-none"
            />

            {/* Catalog placement: what students filter the library by */}
            <div className="mt-3 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
              <div>
                <label htmlFor="quiz-grade" className="text-xs font-bold text-[var(--qmu-fg-2)] block mb-1.5">
                  {t("catalog.grade")}
                </label>
                <select
                  id="quiz-grade"
                  value={grade ?? ""}
                  onChange={(e) => setGrade(e.target.value ? Number(e.target.value) : null)}
                  className="w-full bg-[var(--qmu-surface)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] rounded-xl px-2 py-2 text-sm text-[var(--qmu-fg)] transition-colors focus:outline-none"
                >
                  <option value="">—</option>
                  {Array.from({ length: 11 }, (_, i) => i + 1).map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="quiz-topic" className="text-xs font-bold text-[var(--qmu-fg-2)] block mb-1.5">
                  {t("catalog.topic")}
                </label>
                <input
                  id="quiz-topic"
                  type="text"
                  list="quiz-topic-suggestions"
                  maxLength={80}
                  placeholder={t("editor.topicPlaceholder")}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full bg-[var(--qmu-surface)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] rounded-xl px-3 py-2 text-sm text-[var(--qmu-fg)] placeholder:text-[var(--qmu-muted)] transition-colors focus:outline-none"
                />
                <datalist id="quiz-topic-suggestions">
                  {topicSuggestions.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>
            </div>
            <p className="mt-1.5 text-[10px] leading-tight font-semibold text-[var(--qmu-muted)]">
              {t("editor.catalogHint")}
            </p>

            <div className="mt-4 pt-3 border-t border-[var(--qmu-border)]">
              <label className="text-xs font-bold text-[var(--qmu-fg-2)] block mb-2">
                {t("editor.privacy")}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  className={`p-2.5 rounded-xl border-2 text-left transition-colors flex flex-col gap-1 ${
                    !isPublic
                      ? "bg-[var(--qmu-warm-soft)] border-[var(--qmu-warm-solid)] text-[var(--qmu-warm)]"
                      : "bg-[var(--qmu-surface)] border-[var(--qmu-border)] hover:border-[var(--qmu-border-strong)] text-[var(--qmu-fg-2)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="qmu-display text-xs font-bold flex items-center gap-1.5">
                      <Icon name="lock" className="w-3.5 h-3.5" />
                      <span>{t("catalog.private")}</span>
                    </span>
                    <input
                      type="radio"
                      name="quiz_privacy"
                      checked={!isPublic}
                      onChange={() => setIsPublic(false)}
                      className="w-3.5 h-3.5 accent-[var(--qmu-warm-solid)]"
                    />
                  </div>
                  <span className="text-[10px] leading-tight text-[var(--qmu-muted)]">
                    {t("editor.privateHint")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  className={`p-2.5 rounded-xl border-2 text-left transition-colors flex flex-col gap-1 ${
                    isPublic
                      ? "bg-[var(--qmu-brand-soft)] border-[var(--qmu-brand)] text-[var(--qmu-brand-ink)]"
                      : "bg-[var(--qmu-surface)] border-[var(--qmu-border)] hover:border-[var(--qmu-border-strong)] text-[var(--qmu-fg-2)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="qmu-display text-xs font-bold flex items-center gap-1.5">
                      <Icon name="globe" className="w-3.5 h-3.5" />
                      <span>{t("catalog.public")}</span>
                    </span>
                    <input
                      type="radio"
                      name="quiz_privacy"
                      checked={isPublic}
                      onChange={() => setIsPublic(true)}
                      className="w-3.5 h-3.5 accent-[var(--qmu-brand)]"
                    />
                  </div>
                  <span className="text-[10px] leading-tight text-[var(--qmu-muted)]">
                    {t("editor.publicHint")}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Question cards list */}
          <div className="flex-1 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-[var(--qmu-muted)] px-1">
              <span>{t("editor.questionsN", { count: questions.length })}</span>
            </div>

            <div className="space-y-2 max-h-[46vh] lg:max-h-none overflow-y-auto pr-1">
              {questions.map((q, idx) => {
                const canMove = questions.length > 1;
                const isDragging = draggedIndex === idx;
                const isDragOver = dragOverIndex === idx && draggedIndex !== idx;
                const isActive = activeQuestionIndex === idx;

                return (
                  <div
                    key={q.id}
                    draggable={canMove}
                    title={canMove ? t("editor.dragHint") : undefined}
                    onDragStart={(e) => {
                      if (!canMove) return;
                      e.dataTransfer.setData("text/plain", String(idx));
                      e.dataTransfer.effectAllowed = "move";
                      setDraggedIndex(idx);
                    }}
                    onDragOver={(e) => {
                      if (!canMove) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIndex === idx) setDragOverIndex(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!canMove) return;
                      handleDrop(idx);
                    }}
                    onDragEnd={() => {
                      setDraggedIndex(null);
                      setDragOverIndex(null);
                    }}
                    onClick={() => setActiveQuestionIndex(idx)}
                    style={isActive ? { boxShadow: "0 3px 0 var(--qmu-brand-line)" } : undefined}
                    className={`p-3 rounded-2xl border-2 text-left transition-all flex flex-col gap-1 group ${
                      canMove ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                    } ${
                      isDragging
                        ? "opacity-40 scale-95 border-dashed border-[var(--qmu-brand)] bg-[var(--qmu-brand-soft)]"
                        : isDragOver
                        ? "border-[var(--qmu-brand)] ring-2 ring-[var(--qmu-brand-line)] scale-[1.01] bg-[var(--qmu-brand-soft)]"
                        : isActive
                        ? "bg-[var(--qmu-brand-soft)] border-[var(--qmu-brand)] text-[var(--qmu-fg)] font-semibold"
                        : "bg-[var(--qmu-surface)] border-[var(--qmu-border)] hover:border-[var(--qmu-border-strong)] text-[var(--qmu-fg-2)]"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg qmu-mono text-xs font-extrabold flex items-center justify-center shrink-0 ${
                          isActive
                            ? "bg-[var(--qmu-brand)] text-white"
                            : "bg-[var(--qmu-surface-2)] border border-[var(--qmu-border)] text-[var(--qmu-muted)]"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className={styles.questionPreview} aria-label={t("editor.questionTextAria", { n: idx + 1 })}>
                        <div className={styles.questionPreviewContent}>
                          {q.question_text ? <MathRender latex={q.question_text} inline /> : t("editor.newQuestion")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 opacity-75 group-hover:opacity-100 self-end shrink-0">
                      {canMove && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveQuestion(idx, idx - 1);
                            }}
                            title={t("editor.moveUp")}
                            className="p-1 text-[var(--qmu-muted)] hover:text-[var(--qmu-brand-ink)] hover:bg-[var(--qmu-brand-soft)] disabled:opacity-25 rounded-lg transition-colors"
                          >
                            <Icon name="chevronUp" className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === questions.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveQuestion(idx, idx + 1);
                            }}
                            title={t("editor.moveDown")}
                            className="p-1 text-[var(--qmu-muted)] hover:text-[var(--qmu-brand-ink)] hover:bg-[var(--qmu-brand-soft)] disabled:opacity-25 rounded-lg transition-colors"
                          >
                            <Icon name="chevronDown" className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateQuestion(idx);
                        }}
                        title={t("editor.duplicate")}
                        className="p-1 text-[var(--qmu-muted)] hover:text-[var(--qmu-brand-ink)] hover:bg-[var(--qmu-brand-soft)] rounded-lg transition-colors"
                      >
                        <Icon name="copy" className="w-3.5 h-3.5" />
                      </button>
                      {questions.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeQuestion(idx);
                          }}
                          title={t("catalog.delete")}
                          className="p-1 text-[var(--qmu-muted)] hover:text-[var(--qmu-danger)] hover:bg-[var(--qmu-danger-soft)] rounded-lg transition-colors"
                        >
                          <Icon name="trash" className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={addNewQuestion}
              className="mt-2 w-full py-2.5 rounded-2xl border-2 border-dashed border-[var(--qmu-brand-line)] hover:border-[var(--qmu-brand)] hover:bg-[var(--qmu-brand-soft)] text-[var(--qmu-brand-ink)] qmu-display font-bold text-xs transition-colors flex items-center justify-center gap-1.5"
            >
              <Icon name="plus" className="w-4 h-4" />
              {t("editor.addQuestion")}
            </button>
          </div>
        </aside>

        {/* Main Editor Canvas */}
        <main className="flex-1 p-4 lg:p-8 overflow-y-auto max-w-4xl mx-auto w-full">
          {currentQ && (
            <div key={`${currentQ.id}-${currentQ.question_type}`} className="space-y-5">
              {/* Question Control Settings Toolbar */}
              <div className="qmu-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[var(--qmu-muted)]">{t("editor.type")}</span>
                  <select
                    value={currentQ.question_type}
                    onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                    className="bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] text-[var(--qmu-fg)] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                  >
                    <option value="mcq">{t("editor.type.mcq")}</option>
                    <option value="tf">{t("editor.type.tf")}</option>
                    <option value="multi_select">{t("editor.type.multi")}</option>
                    <option value="input">{t("editor.type.input")}</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                  {(currentQ.question_type === "mcq" || currentQ.question_type === "multi_select") && (
                    <label className="flex items-center gap-2 text-xs font-bold text-[var(--qmu-muted)]">
                      {t("editor.answerCount")}:
                      <select
                        aria-label={t("editor.answerCount")}
                        value={[4, 6].includes(currentQ.options.length) ? currentQ.options.length : ""}
                        onChange={(event) => changeOptionCount(Number(event.target.value) as 4 | 6)}
                        className="rounded-xl border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] bg-[var(--qmu-surface-2)] px-2.5 py-1.5 text-xs font-bold text-[var(--qmu-fg)] focus:outline-none"
                      >
                        {![4, 6].includes(currentQ.options.length) && <option value="" disabled>{t("editor.pick4or6")}</option>}
                        {MCQ_EDITOR_OPTION_COUNTS.map((count) => <option value={count} key={count}>{t("editor.answersN", { count })}</option>)}
                      </select>
                    </label>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--qmu-muted)]">{t("editor.time")}</span>
                    <select
                      value={currentQ.time_limit_seconds}
                      onChange={(e) => updateCurrentQuestion({ time_limit_seconds: Number(e.target.value) })}
                      className="bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] text-[var(--qmu-fg)] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                    >
                      <option value={10}>{t("editor.secondsN", { count: 10 })}</option>
                      <option value={15}>{t("editor.secondsN", { count: 15 })}</option>
                      <option value={20}>{t("editor.secondsN", { count: 20 })}</option>
                      <option value={30}>{t("editor.secondsN", { count: 30 })}</option>
                      <option value={45}>{t("editor.secondsN", { count: 45 })}</option>
                      <option value={60}>{t("editor.secondsN", { count: 60 })}</option>
                      <option value={90}>{t("editor.secondsN", { count: 90 })}</option>
                      <option value={120}>{t("editor.minutesN", { count: 2 })}</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--qmu-muted)]">{t("editor.points")}</span>
                    <select
                      value={currentQ.points}
                      onChange={(e) => updateCurrentQuestion({ points: Number(e.target.value) })}
                      className="bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] text-[var(--qmu-fg)] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                    >
                      <option value={600}>{t("host.points", { count: 600 })}</option>
                      <option value={800}>{t("host.points", { count: 800 })}</option>
                      <option value={1000}>{t("host.points", { count: 1000 })}</option>
                      <option value={1200}>{t("host.points", { count: 1200 })}</option>
                      <option value={1500}>{t("host.points", { count: 1500 })}</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Question Text Box */}
              <div className="qmu-card p-5">
                <div className="flex items-center justify-between mb-2">
                  <label className="qmu-display text-xs font-bold text-[var(--qmu-fg-2)]">
                    {t("editor.questionText")}
                  </label>
                  <span className="qmu-mono text-xs text-[var(--qmu-brand-ink)] font-extrabold">
                    {t("editor.questionHash", { n: activeQuestionIndex + 1 })}
                  </span>
                </div>
                <MathFieldInput
                  ariaLabel={t("editor.questionText")}
                  placeholder={String.raw`\text{${t("editor.questionPlaceholder")} }x^2-5x+6=0`}
                  value={currentQ.question_text}
                  onChange={(value) => updateCurrentQuestion({ question_text: value })}
                  className="w-full text-base"
                />
                <p className="mt-2 text-xs font-semibold text-[var(--qmu-muted)]">
                  {t("editor.fieldHint")}
                </p>

                {/* Live Preview */}
                {currentQ.question_text && (
                  <div className="mt-3 p-3.5 bg-[var(--qmu-brand-soft)] rounded-2xl border-2 border-[var(--qmu-brand-line)]">
                    <span className="qmu-display text-[11px] font-extrabold uppercase tracking-wider text-[var(--qmu-brand-ink)] block mb-1">
                      {t("editor.preview")}
                    </span>
                    <div className="text-base text-[var(--qmu-fg)] font-medium">
                      <MathRender latex={currentQ.question_text} />
                    </div>
                  </div>
                )}
              </div>

              {/* Answers Grid */}
              {currentQ.question_type === "input" ? (
                /* Numeric / Math Input */
                <div className="qmu-card p-6">
                  <h3 className="qmu-display text-sm font-extrabold text-[var(--qmu-fg)] mb-1">
                    {t("editor.enterCorrectMath")}
                  </h3>
                  <p className="text-xs font-semibold text-[var(--qmu-muted)] mb-4">
                    {t("editor.mathCheckHint")}
                  </p>
                  <MathFieldInput
                    ariaLabel={t("editor.correctMathAria")}
                    placeholder={String.raw`\text{${t("editor.answerPlaceholder")}}`}
                    value={currentQ.correct_answer}
                    onChange={(value) => updateCurrentQuestion({ correct_answer: value })}
                    defaultMode="math"
                    smartMode={false}
                    className="w-full text-lg font-bold"
                  />
                  {currentQ.correct_answer && (
                    <div className="mt-3 p-3 rounded-xl bg-[var(--qmu-success-soft)] border border-[var(--qmu-success-line)] text-sm text-[var(--qmu-fg)] flex items-center gap-2">
                      <span className="font-bold text-[var(--qmu-success)]">{t("editor.looksLike")}</span>
                      <MathRender latex={currentQ.correct_answer} />
                    </div>
                  )}
                </div>
              ) : (
                /* Choice cards: MCQ / TF / Multi-select */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
                    <span className="qmu-display font-bold text-[var(--qmu-fg-2)]">
                      {currentQ.question_type === "multi_select"
                        ? t("editor.markAllCorrect")
                        : t("editor.pickCorrect")}
                    </span>
                    <span className="text-[11px] text-[var(--qmu-success)] font-bold">
                      {t("editor.greenMeansCorrect")}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {currentQ.options.map((opt, idx) => {
                      const badgeBg = OPTION_BADGE_COLORS[idx % OPTION_BADGE_COLORS.length];
                      const isCorrect =
                        currentQ.question_type === "multi_select"
                          ? opt.is_correct
                          : currentQ.correct_answer === opt.id;

                      return (
                        <div
                          key={opt.id}
                          style={{
                            boxShadow: isCorrect
                              ? "0 3px 0 var(--qmu-success-line)"
                              : "0 3px 0 var(--qmu-card-edge)",
                          }}
                          className={`relative rounded-2xl border-2 p-4 transition-colors flex flex-col justify-between ${
                            isCorrect
                              ? "border-[var(--qmu-success-solid)] bg-[var(--qmu-success-soft)]"
                              : "bg-[var(--qmu-surface)] border-[var(--qmu-border)] hover:border-[var(--qmu-border-strong)]"
                          }`}
                        >
                          <div className="flex items-center justify-between mb-3">
                            <span
                              style={{ backgroundColor: badgeBg }}
                              className="w-7 h-7 rounded-lg text-white qmu-display font-extrabold text-xs flex items-center justify-center"
                            >
                              {opt.id}
                            </span>

                            {currentQ.question_type === "multi_select" ? (
                              <button
                                type="button"
                                onClick={() => toggleMultiSelectCorrect(opt.id)}
                                aria-label={t("editor.markOptionAria", { id: opt.id })}
                                aria-pressed={isCorrect}
                                className={`w-7 h-7 rounded-lg flex items-center justify-center border-2 transition-colors ${
                                  isCorrect
                                    ? "bg-[var(--qmu-success-solid)] border-[var(--qmu-success-solid)] text-white font-bold"
                                    : "border-[var(--qmu-border-strong)] bg-[var(--qmu-surface)] text-transparent hover:border-[var(--qmu-brand)]"
                                }`}
                              >
                                <Icon name="check" className="w-4 h-4" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setMcqCorrect(opt.id)}
                                aria-label={t("editor.markOptionAria", { id: opt.id })}
                                aria-pressed={isCorrect}
                                className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${
                                  isCorrect
                                    ? "border-[var(--qmu-success-solid)] bg-[var(--qmu-success-solid)] text-white"
                                    : "border-[var(--qmu-border-strong)] bg-[var(--qmu-surface)] hover:border-[var(--qmu-brand)]"
                                }`}
                              >
                                {isCorrect && <span className="w-2 h-2 rounded-full bg-white" />}
                              </button>
                            )}
                          </div>

                          <MathFieldInput
                            ariaLabel={t("editor.optionAria", { id: opt.id })}
                            placeholder={`\\text{${t("editor.optionPlaceholder", { id: opt.id })}}`}
                            value={opt.text}
                            onChange={(value) => updateOptionText(opt.id, value)}
                            className="w-full text-sm"
                          />

                          {opt.text && (
                            <div className="mt-2.5 px-2.5 py-1.5 rounded-xl bg-[var(--qmu-surface-2)] text-xs text-[var(--qmu-fg)] font-medium">
                              <MathRender latex={opt.text} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Explanation Box */}
              <div className="qmu-card p-5">
                <label className="qmu-display text-xs font-bold text-[var(--qmu-fg-2)] block mb-2">
                  {t("editor.explanationLabel")}
                </label>
                <MathFieldInput
                  ariaLabel={t("editor.explanationAria")}
                  placeholder={String.raw`\text{${t("editor.explanationPlaceholder")}}`}
                  value={currentQ.explanation}
                  onChange={(value) => updateCurrentQuestion({ explanation: value })}
                  className="w-full text-sm"
                />
                {currentQ.explanation && (
                  <div className="mt-3 p-3 rounded-xl bg-[var(--qmu-surface-2)] border border-[var(--qmu-border)] text-sm text-[var(--qmu-fg)]">
                    <MathRender latex={currentQ.explanation} />
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

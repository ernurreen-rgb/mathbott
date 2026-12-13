"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import Icon from "@/components/ui/Icon";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import TaskStatement from "@/components/student/TaskStatement";
import StudentAnswerField from "@/components/student/StudentAnswerField";
import { apiPath, getMiniLessonReview, submitMiniLessonReviewAnswer } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-require-auth";
import { getTaskAnswerMode } from "@/lib/answer-mode";
import { consumeReviewOpenedFromLesson, markReviewFinished } from "@/lib/module-review-navigation";
import { playLessonCue, primeLessonSound } from "@/lib/lesson-sound";
import { getTaskMcqCorrectCount, parseMcqAnswerLabels } from "@/lib/question-options";
import { isTaskAnswerComplete } from "@/lib/task-answer";
import { parseWrittenAnswerSlots } from "@/lib/written-answer";
import type { LessonTask, MiniLessonReview, MiniLessonReviewAnswerResult, MiniLessonReviewTask } from "@/types";
import LessonTaskFooter from "../../_components/LessonTaskFooter";
import { useI18n } from "@/lib/i18n/provider";
import { tr, type Translate } from "@/lib/i18n/translate";

const toLessonTask = (task: MiniLessonReviewTask): LessonTask => ({
  id: task.bank_task_id,
  text: task.text,
  question_type: task.question_type,
  answer_mode: task.answer_mode,
  correct_count: task.correct_count,
  text_scale: task.text_scale,
  options: task.options,
  subquestions: task.subquestions,
  image_filename: task.image_filename,
  sort_order: 0,
});

/** Readable form of the graded answer: option texts for choices, slots for written answers. */
function correctAnswerParts(task: LessonTask, raw: string, t: Translate): string[] {
  if (task.question_type === "tf") {
    const lowered = raw.trim().toLowerCase();
    return [`\\text{${lowered === "false" || lowered === "0" ? t("footer.tfFalse") : t("footer.tfTrue")}}`];
  }
  if ((task.question_type === "mcq" || task.question_type === "mcq6" || task.question_type === "context") && getTaskAnswerMode(task) === "choices") {
    return parseMcqAnswerLabels(raw).map((label) => task.options?.find((option) => option.label.toUpperCase() === label)?.text || label);
  }
  if (task.question_type === "select" && getTaskAnswerMode(task) === "choices") {
    try {
      const labels: unknown = JSON.parse(raw);
      if (Array.isArray(labels)) return labels.map((label, index) => `${index + 1}\\to ${String(label)}`);
    } catch { /* Fall through to the raw answer. */ }
  }
  const count = task.question_type === "select" ? 2 : task.question_type === "mcq" || task.question_type === "mcq6" || task.question_type === "context" ? getTaskMcqCorrectCount(task) : 1;
  const slots = parseWrittenAnswerSlots(raw, count).filter(Boolean);
  return slots.length ? slots : [raw];
}

export default function MiniLessonReviewPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const rawLessonId = Number(params.id);
  const rawMiniLessonId = Number(params.miniId);
  const lessonId = Number.isInteger(rawLessonId) && rawLessonId > 0 ? rawLessonId : 0;
  const miniLessonId = Number.isInteger(rawMiniLessonId) && rawMiniLessonId > 0 ? rawMiniLessonId : 0;
  const isValidRoute = lessonId > 0 && miniLessonId > 0;
  const email = session?.user?.email || null;

  const [review, setReview] = useState<MiniLessonReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<MiniLessonReviewAnswerResult | null>(null);
  const loadGenerationRef = useRef(0);
  const submittingRef = useRef(false);
  const continuedRef = useRef(false);

  useEffect(() => {
    continuedRef.current = false;
    submittingRef.current = false;
    setReview(null);
    setAnswer("");
    setResult(null);
    setError(null);
  }, [lessonId, miniLessonId]);

  const load = useCallback(async () => {
    if (!isValidRoute) {
      setError(tr("mreview.notFound"));
      setLoading(false);
      return;
    }
    if (!email) return;
    const gen = ++loadGenerationRef.current;
    setLoading(true); setError(null);
    const { data, error: err } = await getMiniLessonReview(miniLessonId, email);
    if (gen !== loadGenerationRef.current) return;
    setReview(data); setError(err); setAnswer(""); setResult(null); setLoading(false);
  }, [email, isValidRoute, miniLessonId]);

  useEffect(() => { void load(); }, [load]);

  const submit = async (value: string) => {
    const current = review?.current;
    if (!email || !current || submittingRef.current || checking || result) return;
    submittingRef.current = true;
    // Unlock audio inside the click: iOS refuses to start it after the request returns.
    primeLessonSound();
    setChecking(true); setError(null);
    const gen = loadGenerationRef.current;
    try {
      const { data, error: err } = await submitMiniLessonReviewAnswer(
        miniLessonId, { task_id: current.task_id, bank_task_id: current.task.bank_task_id, answer: value }, email,
      );
      if (gen !== loadGenerationRef.current) return;
      if (data) {
        setResult(data);
        setReview((previous) => previous && { ...previous, summary: data.summary });
        playLessonCue(data.correct ? "correct" : "wrong");
      }
      else setError(err || tr("mreview.checkFailed"));
    } finally {
      submittingRef.current = false;
      setChecking(false);
    }
  };

  const backHref = review?.lesson_id ? `/lessons/${review.lesson_id}` : lessonId ? `/lessons/${lessonId}` : "/modules";
  // Opened from the lesson: step back. Opened directly: replace, so the review never sits between two lesson visits.
  const returnToLesson = () => {
    if (consumeReviewOpenedFromLesson(window.location.pathname)) router.back();
    else router.replace(backHref);
  };
  // A finished review has no screen of its own: the lesson goes straight on to the next step.
  const continueAfterReview = useCallback(() => {
    if (continuedRef.current) return;
    continuedRef.current = true;
    const targetLessonId = review?.lesson_id ?? lessonId;
    if (targetLessonId > 0 && miniLessonId > 0) {
      markReviewFinished(targetLessonId, miniLessonId);
    }
    if (consumeReviewOpenedFromLesson(window.location.pathname)) router.back();
    else router.replace(targetLessonId > 0 ? `/lessons/${targetLessonId}` : "/modules");
  }, [lessonId, miniLessonId, review?.lesson_id, router]);
  const finished = !!review && !review.current && review.summary.mistakes > 0;
  useEffect(() => { if (finished) continueAfterReview(); }, [finished, continueAfterReview]);
  // On phones the review is exactly one screen tall with no bottom nav, like the lesson.
  const shell = (children: ReactNode) => (
    <div className="qmu-page flex h-dvh flex-col overflow-hidden relative md:block md:h-auto md:min-h-screen md:overflow-visible">
      <DesktopNav />
      <main className="md:ml-64 flex min-h-0 flex-1 flex-col md:items-center md:px-6 lg:px-8 md:py-7">
        <div className="flex h-full min-h-0 w-full max-w-3xl flex-col md:h-auto md:space-y-5">
          {children}
        </div>
      </main>
    </div>
  );

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }
  if ((loading && !review) || finished) {
    return shell(
      <div className="px-4 py-4 md:p-0 space-y-5">
        <SkeletonLoader variant="rect" width="100%" height={72} className="rounded-3xl" />
        <div className="qmu-card p-6 space-y-4">
          <SkeletonLoader variant="rect" width={140} height={24} className="rounded-full" />
          <SkeletonLoader variant="rect" width="80%" height={32} className="rounded-xl" />
          <SkeletonLoader variant="rect" width="100%" height={56} className="rounded-2xl" />
        </div>
      </div>
    );
  }

  const summary = review?.summary;
  const current = review?.current;
  const task = current ? toLessonTask(current.task) : null;
  const done = summary ? summary.resolved + summary.weak : 0;
  // After a checked answer: another twin of the same mistake, the next mistake, or on out of the review.
  const after = !result ? null : !result.correct && result.has_next_twin ? "twin" : result.summary.pending > 0 ? "mistake" : "finish";

  return shell(<>
    <header className="shrink-0 px-3 pt-3 pb-2.5 md:px-0 md:pt-0 md:pb-0">
      <div className="qmu-card px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={returnToLesson}
            aria-label={t("mreview.backToLesson")}
            title={t("mreview.backToLesson")}
            className="qmu-tactile flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            style={{
              backgroundColor: "var(--qmu-surface-2)",
              color: "var(--qmu-fg)",
              border: "2px solid var(--qmu-border)",
            }}
          >
            <Icon name="arrowLeft" size={18} />
          </button>

          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold truncate" style={{ color: "var(--qmu-muted)" }}>
              {t("mreview.backToLesson")}
            </div>
            <h1 className="qmu-display text-lg sm:text-2xl font-extrabold truncate" style={{ color: "var(--qmu-fg)" }}>
              {t("lesson.reviewMistakes")}
            </h1>
          </div>

          {summary && summary.mistakes > 0 && (
            <span
              className="qmu-mono shrink-0 rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: "var(--qmu-brand-soft)",
                color: "var(--qmu-brand-ink)",
                border: "1.5px solid var(--qmu-brand-line)",
              }}
            >
              {done}/{summary.mistakes}
            </span>
          )}
        </div>

        {summary && summary.mistakes > 0 && (
          <div
            className="mt-3 h-2.5 rounded-full overflow-hidden"
            style={{ backgroundColor: "var(--qmu-surface-3)" }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={summary.mistakes}
            aria-valuenow={done}
            aria-label={t("mreview.progressAria")}
          >
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${(done / summary.mistakes) * 100}%`,
                backgroundColor: "var(--qmu-brand)",
              }}
            />
          </div>
        )}
      </div>
    </header>

    {error && (
      <div
        role="alert"
        className="mx-3 md:mx-0 shrink-0 rounded-2xl px-4 py-3 text-sm font-bold flex flex-wrap items-center justify-between gap-2"
        style={{
          backgroundColor: "var(--qmu-danger-soft)",
          border: "2px solid var(--qmu-danger-line)",
          color: "var(--qmu-danger)",
        }}
      >
        <span>{error}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="qmu-display font-extrabold underline"
        >
          {t("profile.reload")}
        </button>
      </div>
    )}

    {current && task ? (
      <section className="qmu-lesson-sheet flex min-h-0 flex-1 flex-col md:block md:flex-none md:overflow-hidden">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-6 md:overflow-visible md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="qmu-mono inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: "var(--qmu-warm-soft)",
                color: "var(--qmu-warm)",
                border: "1.5px solid var(--qmu-warm-line)",
              }}
            >
              {t("mreview.mistakeOf", { n: current.position, total: summary?.mistakes ?? current.position })}
              {current.attempt > 1 ? ` · ${t("mreview.attemptN", { n: current.attempt })}` : ""}
            </span>

            <span
              className="qmu-display rounded-full px-3 py-1 text-xs font-extrabold"
              style={
                current.kind === "twin"
                  ? {
                      backgroundColor: "var(--qmu-brand-soft)",
                      color: "var(--qmu-brand-ink)",
                      border: "1.5px solid var(--qmu-brand-line)",
                    }
                  : {
                      backgroundColor: "var(--qmu-surface-2)",
                      color: "var(--qmu-fg-2)",
                      border: "1.5px solid var(--qmu-border)",
                    }
              }
            >
              {current.kind === "twin" ? t("mreview.twin") : t("mreview.sameTask")}
            </span>
          </div>

          <div
            className="rounded-2xl p-4 sm:p-6"
            style={{
              backgroundColor: "var(--qmu-surface-2)",
              border: "2px solid var(--qmu-border)",
            }}
          >
            <TaskStatement task={task} />
          </div>

          <div>
            <StudentAnswerField
              key={`${current.task_id}-${task.id}`}
              task={task}
              value={answer}
              onChange={setAnswer}
              result={result ? { correct: result.correct, correctAnswer: result.correct_answer } : null}
              checking={checking}
              onSubmit={(value) => void submit(value)}
            />
          </div>

          {/* The solution stays with the task, so the footer panel keeps to one compact block on phones. */}
          {result && !result.correct && (
            <div
              className="space-y-3 rounded-2xl p-4"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-fg)",
              }}
            >
              {result.solution_filename && (
                <Image
                  src={apiPath(`images/${result.solution_filename}`)}
                  alt={t("mreview.solutionAlt")}
                  width={1280}
                  height={720}
                  unoptimized
                  className="qm-image-backdrop max-h-80 w-auto max-w-full rounded-xl border object-contain"
                  style={{ borderColor: "var(--qmu-danger-line)" }}
                />
              )}
              <p className="text-sm font-semibold" style={{ color: "var(--qmu-danger)" }}>
                {result.has_next_twin ? t("mreview.seeSolution") : t("mreview.addedToWeak")}
              </p>
            </div>
          )}
        </div>

        <LessonTaskFooter
          taskId={task.id}
          questionType={task.question_type}
          verdict={result ? (result.correct ? "correct" : "wrong") : null}
          correctMath={result && !result.correct && result.correct_answer ? correctAnswerParts(task, result.correct_answer, t) : []}
          detail={result?.correct ? t("mreview.fixed") : undefined}
          hasPrev={false}
          canGoNext={!!result}
          nextLabel={after === "twin" ? t("mreview.anotherTwin") : after === "mistake" ? t("mreview.nextMistake") : t("mreview.continue")}
          showCheck={task.question_type !== "tf"}
          checkDisabled={!isTaskAnswerComplete(task, answer)}
          checking={checking}
          onCheck={() => void submit(answer)}
          onNext={() => (after === "finish" ? continueAfterReview() : void load())}
        />
      </section>
    ) : (
      review && (
        <section className="qmu-card mx-3 md:mx-0 min-h-0 overflow-y-auto p-6 sm:p-8 text-center space-y-4 md:overflow-visible">
          <p className="text-base font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
            {t("mreview.nothing")}
          </p>
          <button
            type="button"
            onClick={returnToLesson}
            className="qmu-btn-primary inline-flex items-center gap-2 py-3 px-5 text-sm"
          >
            {t("mreview.backToLesson")} <Icon name="arrowRight" size={16} />
          </button>
        </section>
      )
    )}
  </>);
}

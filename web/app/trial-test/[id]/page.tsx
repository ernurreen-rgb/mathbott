"use client";
import Icon from "@/components/ui/Icon";


import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import TaskStatement from "@/components/student/TaskStatement";
import StudentAnswerField from "@/components/student/StudentAnswerField";
import { TaskReportDialog, useTaskReport } from "@/components/student/TaskReportDialog";
import { getTrialTestDetails, getTrialTestResults, submitTrialTest, getTrialTestDraft, reportTrialTestTask, apiPath } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-require-auth";
import {
  collectTrialTestAnswers,
  getAnsweredTrialTaskCount,
  getTrialTaskAnswerProgress,
  getUnfinishedTrialTasks,
  isTrialTaskAnswered,
} from "@/lib/trial-test-answer";
import { getTrialTaskMeta } from "@/lib/trial-test-review";
import { TrialTestDetails, LessonTask } from "@/types";
import styles from "./TrialTestWorkspace.module.css";
import FinishTestDialog from "./_components/FinishTestDialog";
import { useI18n } from "@/lib/i18n/provider";
import { timedFetch } from "@/lib/request-timing";
import { tr } from "@/lib/i18n/translate";


export default function TrialTestPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const testId = parseInt(params.id as string);

  const [test, setTest] = useState<TrialTestDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [currentTaskIndex, setCurrentTaskIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [taskNavigatorOpen, setTaskNavigatorOpen] = useState(false);
  // «Тестті аяқтау» asks first and reminds of the tasks still without a full answer.
  const [finishConfirmOpen, setFinishConfirmOpen] = useState(false);
  const taskNavigatorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!taskNavigatorOpen) return;
    const handleOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !taskNavigatorRef.current?.contains(event.target)) {
        setTaskNavigatorOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTaskNavigatorOpen(false);
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [taskNavigatorOpen]);

  const email = session?.user?.email || null;
  const report = useTaskReport(email && testId ? (taskId, message) => reportTrialTestTask(email, testId, taskId, message) : null);
  const activeEmailRef = useRef(email);
  activeEmailRef.current = email;

  // Реф для сохранения при уходе со страницы; обновляем синхронно при вводе, чтобы при мгновенном refresh не потерять данные
  const draftRef = useRef<{ answers: Record<number, string>; currentTaskIndex: number; email: string | null; testId: number }>({
    answers: {},
    currentTaskIndex: 0,
    email: null,
    testId: 0,
  });
  useEffect(() => {
    draftRef.current = { answers, currentTaskIndex, email, testId };
  }, [answers, currentTaskIndex, email, testId]);

  const setAnswersAndRef = useCallback((updater: React.SetStateAction<Record<number, string>>) => {
    setAnswers((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      draftRef.current = { ...draftRef.current, answers: next };
      return next;
    });
  }, []);
  const setCurrentTaskIndexAndRef = useCallback((value: React.SetStateAction<number>) => {
    setCurrentTaskIndex((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      draftRef.current = { ...draftRef.current, currentTaskIndex: next };
      return next;
    });
  }, []);

  const saveAbortRef = useRef<AbortController | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedDraftSignatureRef = useRef("");
  const pendingDraftSaveRef = useRef<{ signature: string; keepalive: boolean } | null>(null);
  const writableDraftKeyRef = useRef<string | null>(null);
  const submittedRef = useRef(false);
  const attemptIdRef = useRef<string | null>(null);
  const loadGenerationRef = useRef(0);

  const openSavedResult = useCallback((resultId?: number) => {
    writableDraftKeyRef.current = null;
    submittedRef.current = true;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    pendingDraftSaveRef.current = null;
    setLoading(true);
    router.replace(`/trial-test/${testId}/results${resultId ? `?attempt=${resultId}` : ""}`);
  }, [router, testId]);

  const buildDraftSnapshot = useCallback((snapshot = draftRef.current) => {
    const { email: e, testId: id, answers: a, currentTaskIndex: idx } = snapshot;
    if (!e || !id) return null;
    const sortedAnswers = Object.fromEntries(
      Object.entries(a).sort(([left], [right]) => Number(left) - Number(right))
    );
    const payload = { email: e, answers: sortedAnswers, current_task_index: idx };
    return {
      url: apiPath(`trial-tests/${id}/draft`),
      payload,
      signature: JSON.stringify({ test_id: id, ...payload }),
    };
  }, []);

  const sendDraftSnapshot = useCallback(
    async (snapshot = draftRef.current, options?: { keepalive?: boolean }) => {
      if (snapshot.email !== activeEmailRef.current) return;
      if (writableDraftKeyRef.current !== `${snapshot.email}:${snapshot.testId}`) return;
      const request = buildDraftSnapshot(snapshot);
      if (!request) return;

      const keepalive = options?.keepalive === true;
      const pending = pendingDraftSaveRef.current;
      if (pending?.signature === request.signature && (pending.keepalive || !keepalive)) return;
      if (request.signature === lastSavedDraftSignatureRef.current && !pending) return;
      if (saveAbortRef.current) {
        saveAbortRef.current.abort();
        saveAbortRef.current = null;
      }

      const controller = keepalive ? null : new AbortController();
      if (controller) saveAbortRef.current = controller;
      const save = { signature: request.signature, keepalive };
      const generation = loadGenerationRef.current;
      pendingDraftSaveRef.current = save;

      try {
        const res = await timedFetch(request.url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.payload),
          keepalive,
          signal: controller?.signal,
        });
        if (res.ok && pendingDraftSaveRef.current === save && generation === loadGenerationRef.current &&
          activeEmailRef.current === snapshot.email && writableDraftKeyRef.current === `${snapshot.email}:${snapshot.testId}`) {
          lastSavedDraftSignatureRef.current = request.signature;
        } else if (!res.ok) {
          console.warn("[trial-draft] save failed", { testId: snapshot.testId, status: res.status });
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") console.warn("[trial-draft] save error", err);
      } finally {
        if (controller && saveAbortRef.current === controller) saveAbortRef.current = null;
        if (pendingDraftSaveRef.current === save) pendingDraftSaveRef.current = null;
      }
    },
    [buildDraftSnapshot]
  );

  const flushDraft = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    void sendDraftSnapshot(draftRef.current, { keepalive: true });
  }, [sendDraftSnapshot]);

  const fetchTest = useCallback(async () => {
    if (!email || !testId) return;
    const generation = ++loadGenerationRef.current;
    const isCurrentLoad = () => loadGenerationRef.current === generation;
    writableDraftKeyRef.current = null;
    submittedRef.current = false;
    attemptIdRef.current = null;
    setSubmitting(false);
    setLoading(true);
    setError(null);
    setTest(null);
    setAnswers({});
    setCurrentTaskIndex(0);
    try {
      const { data, error: err } = await getTrialTestDetails(testId, email);
      if (!isCurrentLoad()) return;
      if (err) {
        setError(err);
        return;
      }
      if (data) {
        const { data: draft, error: draftErr } = await getTrialTestDraft(testId, email);
        if (!isCurrentLoad()) return;
        if (draftErr || !draft) {
          setError(tr("trial.draftFailed"));
          return;
        }
        if (data.tasks?.length) {
          const taskIds = new Set(data.tasks.map((t) => t.id));
          const filtered: Record<number, string> = {};
          for (const [k, v] of Object.entries(draft.answers)) {
            const id = Number(k);
            if (!Number.isNaN(id) && taskIds.has(id) && v != null && v !== "") filtered[id] = String(v);
          }
          const idx = Math.min(Math.max(0, draft.current_task_index), data.tasks.length - 1);
          setAnswers(filtered);
          setCurrentTaskIndex(idx);
          draftRef.current = { answers: filtered, currentTaskIndex: idx, email, testId };
          const snapshot = buildDraftSnapshot({
            answers: filtered,
            currentTaskIndex: idx,
            email,
            testId,
          });
          lastSavedDraftSignatureRef.current = snapshot?.signature || "";
        } else {
          const snapshot = buildDraftSnapshot({
            answers: {},
            currentTaskIndex: 0,
            email,
            testId,
          });
          lastSavedDraftSignatureRef.current = snapshot?.signature || "";
        }
        writableDraftKeyRef.current = `${email}:${testId}`;
        setTest(data);
      }
    } catch (e: any) {
      if (isCurrentLoad()) setError(e?.message || tr("trial.testLoadError"));
    } finally {
      if (isCurrentLoad() && !submittedRef.current) setLoading(false);
    }
  }, [buildDraftSnapshot, email, testId]);

  useEffect(() => {
    if (!Number.isInteger(testId) || testId <= 0) {
      setError(tr("trial.badId"));
      setLoading(false);
      return;
    }
    if (email && testId) {
      void fetchTest();
    }
    return () => {
      flushDraft();
      loadGenerationRef.current += 1;
      writableDraftKeyRef.current = null;
      pendingDraftSaveRef.current = null;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
    };
  }, [email, testId, fetchTest, flushDraft]);

  useEffect(() => {
    const totalTasks = test?.tasks?.length ?? 0;
    if (totalTasks === 0) {
      if (currentTaskIndex !== 0) {
        setCurrentTaskIndexAndRef(0);
      }
      return;
    }
    if (currentTaskIndex > totalTasks - 1) {
      setCurrentTaskIndexAndRef(totalTasks - 1);
    }
  }, [test?.tasks?.length, currentTaskIndex, setCurrentTaskIndexAndRef]);

  // Отправить черновик из ref (keepalive — не отменяется при unload)
  // Сохранение черновика при изменении; при отмене запроса сразу шлём keepalive, чтобы не потерять данные
  useEffect(() => {
    if (loading || !test || !email || submitting) return;
    const snapshot = buildDraftSnapshot({ answers, currentTaskIndex, email, testId });
    if (!snapshot || (snapshot.signature === lastSavedDraftSignatureRef.current && !pendingDraftSaveRef.current)) return;

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      void sendDraftSnapshot();
    }, 800);
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
    };
  }, [answers, buildDraftSnapshot, currentTaskIndex, email, loading, sendDraftSnapshot, submitting, test, testId]);

  // Browser departure and SPA cleanup share the same final keepalive flush.
  useEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    return () => window.removeEventListener("pagehide", flushDraft);
  }, [flushDraft]);

  // Exam mode: the field shows the selection only; results come after the test.
  const renderTaskControls = (task: LessonTask) => (
    <StudentAnswerField
      task={task}
      value={answers[task.id] || ""}
      onChange={(value) => setAnswersAndRef((m) => ({ ...m, [task.id]: value }))}
    />
  );

  const handleFinishTest = async () => {
    if (!email || !test || submitting || submittingRef.current) return;

    // Collect all provided answers (partial and unanswered tasks are allowed in trial tests)
    const allAnswers = collectTrialTestAnswers(test.tasks, answers);

    const generation = loadGenerationRef.current;
    submittingRef.current = true;
    writableDraftKeyRef.current = null;
    pendingDraftSaveRef.current = null;
    setSubmitError(null);
    setSubmitting(true);
    let submitFailed = false;
    try {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (saveAbortRef.current) {
        saveAbortRef.current.abort();
        saveAbortRef.current = null;
      }

      const { data, error: err } = await submitTrialTest(testId, {
        email,
        answers: allAnswers,
        attempt_id: attemptIdRef.current ??= Array.from(
          crypto.getRandomValues(new Uint8Array(16)),
          (byte) => byte.toString(16).padStart(2, "0")
        ).join(""),
      });

      if (generation !== loadGenerationRef.current) return;

      if (err) {
        // Recover only this attempt; older results must not swallow a failed retake.
        const savedResults = await getTrialTestResults(testId, email);
        if (generation !== loadGenerationRef.current) return;
        const savedAttempt = savedResults.data?.find((result) => result.attempt_id === attemptIdRef.current);
        if (savedAttempt) {
          openSavedResult(savedAttempt.id);
        } else {
          submitFailed = true;
          setSubmitError(err);
        }
      } else if (data) {
        openSavedResult(data.result_id);
      }
    } catch (e: any) {
      if (generation === loadGenerationRef.current) {
        submitFailed = true;
        setSubmitError(e?.message || tr("trial.submitError"));
      }
    } finally {
      submittingRef.current = false;
      if (generation === loadGenerationRef.current) {
        if (!submittedRef.current) {
          writableDraftKeyRef.current = `${email}:${testId}`;
          if (submitFailed) {
            // Persist any final edits that had been cancelled when submit started.
            flushDraft();
          }
        }
        setSubmitting(false);
      }
    }
  };

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }

  if (loading) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center px-4">
        <div role="status" aria-label={t("trial.testLoading")} className="flex flex-col items-center gap-3">
          <div
            className="h-11 w-11 animate-spin rounded-full border-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
          <span className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
            {t("trial.testLoading")}
          </span>
        </div>
      </div>
    );
  }

  if (error || !test) {
    const canRetry = Number.isInteger(testId) && testId > 0;
    return (
      <div className="qmu-page min-h-screen pb-24 md:pb-0">
        <DesktopNav />
        <main className="md:ml-64 min-h-screen flex items-center justify-center px-4 py-8">
          <div className="qmu-card w-full max-w-md p-6 text-center space-y-5">
            <div
              role="alert"
              className="rounded-2xl px-4 py-3 text-sm font-bold"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-danger)",
              }}
            >
              {error || t("trial.testLoadFailed")}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
              {canRetry && (
                <button
                  type="button"
                  onClick={() => void fetchTest()}
                  className="qmu-btn-primary px-5 py-2.5 text-sm"
                >
                  {t("common.retry")}
                </button>
              )}
              <button
                type="button"
                onClick={() => router.push("/trial-test")}
                className="qmu-btn-secondary px-5 py-2.5 text-sm"
              >
                {t("trialHistory.goToTests")}
              </button>
            </div>
          </div>
        </main>
        <MobileNav currentPage="trial-test" />
      </div>
    );
  }

  const currentTask = test.tasks[currentTaskIndex];
  const currentTaskMeta = getTrialTaskMeta(currentTask);
  const answeredTasksCount = getAnsweredTrialTaskCount(test.tasks, answers);
  const answerProgress = getTrialTaskAnswerProgress(test.tasks, answers);
  const unfinishedTasks = getUnfinishedTrialTasks(test.tasks, answers);

  return (
    <div className={styles.page}>
      <DesktopNav />
      <main className={`md:ml-64 ${styles.main}`}>
        <div className={styles.workspace}>
          <header className={styles.toolbar}>
            <div className={styles.testInfo}>
              <button
                type="button"
                onClick={() => router.back()}
                className={styles.backButton}
                aria-label={t("common.back")}
                title={t("common.back")}
              >
                <Icon name="arrowLeft" />
              </button>
              <div className={styles.testTitle}>
                <h1 title={test.title}>{test.title}</h1>
                {test.description && (
                  <p title={test.description}>{test.description}</p>
                )}
              </div>
            </div>
            <div className={styles.toolbarActions}>
              <span className={styles.taskCounter} aria-live="polite">
                <span>{t("trial.task")}</span>
                <strong>
                  {currentTaskIndex + 1} / {test.tasks.length}
                </strong>
              </span>
              <div ref={taskNavigatorRef} className={styles.navigator}>
                <button
                  type="button"
                  className={styles.navigatorToggle}
                  onClick={() => setTaskNavigatorOpen((open) => !open)}
                  aria-expanded={taskNavigatorOpen}
                  aria-controls="trial-task-navigator"
                >
                  <Icon name="layers" /> {t("trial.questions")}
                </button>
                {taskNavigatorOpen && (
                  <nav id="trial-task-navigator" className={styles.navigatorPanel} aria-label={t("trial.taskNumbersAria")}>
                    <div className={styles.navigatorHeading}>
                      <span>{t("trial.tasks")}</span>
                      <span>{t("trial.doneOf", { done: answeredTasksCount, total: test.tasks.length })}</span>
                    </div>
                    <div className={styles.taskNumbers}>
                      {test.tasks.map((task, idx) => {
                        const isAnswered = isTrialTaskAnswered(task, answers[task.id]);
                        const isCurrent = idx === currentTaskIndex;
                        return (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => {
                              setCurrentTaskIndexAndRef(idx);
                              setTaskNavigatorOpen(false);
                            }}
                            className={`${styles.taskNumber} ${isCurrent ? styles.currentTaskNumber : isAnswered ? styles.answeredTaskNumber : ""}`}
                            aria-current={isCurrent ? "step" : undefined}
                            aria-label={isAnswered ? t("trial.taskAnsweredAria", { n: idx + 1 }) : t("trial.taskN", { n: idx + 1 })}
                          >
                            {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </nav>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setTaskNavigatorOpen(false);
                  setFinishConfirmOpen(true);
                }}
                disabled={submitting}
                className={styles.finishButton}
              >
                {submitting ? t("trial.submitting") : t("trial.finish")}
              </button>
            </div>
            <div
              className={styles.progress}
              role="progressbar"
              aria-label={t("trial.progressAria")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={answerProgress}
              aria-valuetext={t("trial.doneOf", { done: answeredTasksCount, total: test.tasks.length })}
            >
              <div style={{ width: `${answerProgress}%` }} />
            </div>
          </header>

          {submitError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-bold"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-danger)",
              }}
            >
              <span>{submitError}</span>
              <button
                type="button"
                onClick={handleFinishTest}
                disabled={submitting}
                className="qmu-display qmu-tactile rounded-xl px-3.5 py-1.5 text-xs font-extrabold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--qmu-danger-solid)",
                  color: "#ffffff",
                  boxShadow: "0 3px 0 var(--qmu-danger-edge)",
                }}
              >
                {submitting ? t("trial.submitting") : t("quizPlay.resend")}
              </button>
            </div>
          )}

          {/* Current task */}
          {currentTask && (
            <article
              key={`task-${currentTask.id}-${currentTaskIndex}`}
              className={styles.taskCard}
              aria-label={t("trial.taskN", { n: currentTaskIndex + 1 })}
            >
              <div className={styles.taskMetaHeader}>
                <span className={styles.questionNumber}>
                  {t("trial.questionNumber", { current: currentTaskIndex + 1, total: test.tasks.length })}
                </span>
                {(currentTaskMeta.topic || currentTaskMeta.difficulty) && (
                  <div className={styles.taskMetaBadges}>
                    {currentTaskMeta.topic && (
                      <span className={styles.topicPill}>{currentTaskMeta.topic}</span>
                    )}
                    {currentTaskMeta.difficulty && (
                      <span
                        className={styles.difficultyBadge}
                        aria-label={t("trial.difficultyAria", { level: currentTaskMeta.difficulty })}
                        title={t("trial.difficultyAria", { level: currentTaskMeta.difficulty })}
                      >
                        {currentTaskMeta.difficulty}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className={styles.taskBody}>
                <TaskStatement task={currentTask} />
                <div key={`task-controls-${currentTask.id}`} className={styles.answers}>{renderTaskControls(currentTask)}</div>
              </div>

              <nav className={styles.taskFooter} aria-label={t("trial.navAria")}>
                <button
                  type="button"
                  onClick={() => setCurrentTaskIndexAndRef(Math.max(0, currentTaskIndex - 1))}
                  disabled={currentTaskIndex === 0}
                  className={styles.previousButton}
                >
                  <Icon name="arrowLeft" /> {t("footer.prev")}
                </button>
                <button
                  type="button"
                  onClick={() => report.open(currentTask.id)}
                  className={styles.reportButton}
                >
                  <Icon name="report" /> {t("footer.report")}
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentTaskIndexAndRef(currentTaskIndex + 1)}
                  disabled={currentTaskIndex >= test.tasks.length - 1}
                  className={styles.nextButton}
                >
                  {t("common.next")} <Icon name="arrowRight" />
                </button>
              </nav>
            </article>
          )}
        </div>
      </main>
      <MobileNav currentPage="trial-test" />
      <TaskReportDialog {...report.dialog} />
      <FinishTestDialog
        open={finishConfirmOpen && !submitting}
        unanswered={unfinishedTasks.unanswered}
        partial={unfinishedTasks.partial}
        onCancel={() => setFinishConfirmOpen(false)}
        onConfirm={() => {
          setFinishConfirmOpen(false);
          void handleFinishTest();
        }}
        onGoToTask={(taskNumber) => {
          setFinishConfirmOpen(false);
          setCurrentTaskIndexAndRef(taskNumber - 1);
        }}
      />
    </div>
  );
}





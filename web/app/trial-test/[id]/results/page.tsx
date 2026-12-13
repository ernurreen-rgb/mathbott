"use client";
import Icon from "@/components/ui/Icon";


import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import { useRequireAuth } from "@/lib/use-require-auth";
import Link from "next/link";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import TaskStatement from "@/components/student/TaskStatement";
import { ReviewAnswerBlock } from "@/components/trial-test/ReviewAnswerBlock";
import { getTrialTestDetails, getTrialTestResults } from "@/lib/api";
import { getReviewStatus, getReviewTasks, getTrialTaskMeta, type ReviewStatus } from "@/lib/trial-test-review";
import { TrialTestDetails, TrialTestResult } from "@/types";
import styles from "../TrialTestWorkspace.module.css";
import { useI18n } from "@/lib/i18n/provider";
import { tr, type MessageKey } from "@/lib/i18n/translate";

const STATUS_LABEL: Record<ReviewStatus, MessageKey> = {
  correct: "results.status.correct",
  partial: "results.status.partial",
  wrong: "results.status.wrong",
  skipped: "results.status.skipped",
};

/** One attempt, shown like the exam screen: coloured task numbers on top, one task at a time. */
function AttemptReview({ test, result }: { test: TrialTestDetails; result: TrialTestResult }) {
  const { t } = useI18n();
  const tasks = useMemo(() => getReviewTasks(test.tasks, result.answers), [test.tasks, result.answers]);
  const [index, setIndex] = useState(0);
  const current = Math.min(index, Math.max(tasks.length - 1, 0));

  const statuses = useMemo(
    () => tasks.map((task) => getReviewStatus(task, result.answers[task.id])),
    [tasks, result.answers]
  );
  const counts = useMemo(
    () => ({
      correct: statuses.filter((status) => status === "correct").length,
      partial: statuses.filter((status) => status === "partial").length,
      wrong: statuses.filter((status) => status === "wrong").length,
      skipped: statuses.filter((status) => status === "skipped").length,
    }),
    [statuses]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === "ArrowLeft") setIndex((value) => Math.max(0, value - 1));
      if (event.key === "ArrowRight") setIndex((value) => Math.min(tasks.length - 1, value + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tasks.length]);

  if (!tasks.length) {
    return <div className={styles.resultStrip}>{t("results.noTasks")}</div>;
  }

  const task = tasks[current];
  const taskMeta = getTrialTaskMeta(task);
  const status = statuses[current];
  const currentAnswer = result.answers[task.id];
  const scoreBadgeText =
    typeof currentAnswer?.score === "number" && typeof currentAnswer?.max_score === "number"
      ? t("results.statusScore", { status: t(STATUS_LABEL[status]), score: currentAnswer.score, max: currentAnswer.max_score })
      : t(STATUS_LABEL[status]);

  return (
    <>
      <section className={styles.resultStrip} aria-label={t("trial.taskNumbersAria")}>
        <div className={styles.legend}>
          <span><i data-status="correct" />{t("results.count.correct", { count: counts.correct })}</span>
          {counts.partial > 0 && <span><i data-status="partial" />{t("results.count.partial", { count: counts.partial })}</span>}
          <span><i data-status="wrong" />{t("results.count.wrong", { count: counts.wrong })}</span>
          <span><i data-status="skipped" />{t("results.count.skipped", { count: counts.skipped })}</span>
        </div>
        <div className={styles.resultNumbers}>
          {tasks.map((item, i) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setIndex(i)}
              className={styles.resultNumber}
              data-status={statuses[i]}
              aria-current={i === current ? "step" : undefined}
              aria-label={`${t("trial.taskN", { n: i + 1 })}: ${t(STATUS_LABEL[statuses[i]])}`}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </section>

      <article key={`${task.id}-${current}`} className={`${styles.taskCard} ${styles.reviewCard}`} aria-label={t("trial.taskN", { n: current + 1 })}>
        <div className={styles.reviewHeader}>
          <div className={styles.reviewHeaderLead}>
            <span className={styles.questionNumber}>
              {t("trial.questionNumber", { current: current + 1, total: tasks.length })}
            </span>
            <span className={styles.statusPill} data-status={status}>{scoreBadgeText}</span>
          </div>
          {(taskMeta.topic || taskMeta.difficulty) && (
            <div className={styles.taskMetaBadges}>
              {taskMeta.topic && (
                <span className={styles.topicPill}>{taskMeta.topic}</span>
              )}
              {taskMeta.difficulty && (
                <span
                  className={styles.difficultyBadge}
                  aria-label={t("trial.difficultyAria", { level: taskMeta.difficulty })}
                  title={t("trial.difficultyAria", { level: taskMeta.difficulty })}
                >
                  {taskMeta.difficulty}
                </span>
              )}
            </div>
          )}
        </div>
        <div className={styles.taskBody}>
          <TaskStatement task={task} />
          <div className={styles.answers}>
            <ReviewAnswerBlock task={task} result={result.answers[task.id]} />
          </div>
        </div>
        <nav className={styles.reviewFooter} aria-label={t("results.navAria")}>
          <button
            type="button"
            onClick={() => setIndex(Math.max(0, current - 1))}
            disabled={current === 0}
            className={styles.previousButton}
          >
            <Icon name="arrowLeft" /> {t("footer.prev")}
          </button>
          <span>{current + 1} / {tasks.length}</span>
          <button
            type="button"
            onClick={() => setIndex(Math.min(tasks.length - 1, current + 1))}
            disabled={current >= tasks.length - 1}
            className={styles.nextButton}
          >
            {t("common.next")} <Icon name="arrowRight" />
          </button>
        </nav>
      </article>
    </>
  );
}

function TrialTestResultsPageContent() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTestId = Number(params.id);
  const isValidTestId = Number.isInteger(rawTestId) && rawTestId > 0;
  const testId = isValidTestId ? rawTestId : 0;

  const [test, setTest] = useState<TrialTestDetails | null>(null);
  const [resultsList, setResultsList] = useState<TrialTestResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const email = session?.user?.email || null;

  const orderedResults = useMemo(() => {
    return [...resultsList].sort((left, right) =>
      new Date(right.completed_at).getTime() - new Date(left.completed_at).getTime() || right.id - left.id
    );
  }, [resultsList]);
  const requestedResultId = Number(searchParams?.get("attempt"));
  const selectedResult = orderedResults.find((result) => result.id === requestedResultId) || orderedResults[0] || null;

  useEffect(() => {
    if (!isValidTestId) {
      setError(tr("results.testNotFound"));
      setLoading(false);
      return;
    }
    if (!email) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const [testData, resultsRes] = await Promise.all([
          getTrialTestDetails(testId, email),
          getTrialTestResults(testId, email),
        ]);
        if (cancelled) return;

        if (testData.error) {
          setError(testData.error);
        } else if (testData.data) {
          setTest(testData.data);
        }

        if (resultsRes.error) {
          setError((prev) => prev || resultsRes.error);
        } else if (resultsRes.data && Array.isArray(resultsRes.data)) {
          setResultsList(resultsRes.data);
        } else {
          setResultsList([]);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error && e.message ? e.message : tr("results.dataLoadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [email, isValidTestId, testId]);

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }

  if (loading) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center px-4">
        <div role="status" aria-label={t("review.loading")} className="flex flex-col items-center gap-3">
          <div
            className="h-11 w-11 animate-spin rounded-full border-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
          <span className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
            {t("review.loading")}
          </span>
        </div>
      </div>
    );
  }

  if (error || !test) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center px-4">
        <div className="qmu-card w-full max-w-md p-6 text-center space-y-4">
          <div
            role="alert"
            className="rounded-2xl px-4 py-3 text-sm font-bold"
            style={{
              backgroundColor: "var(--qmu-danger-soft)",
              border: "2px solid var(--qmu-danger-line)",
              color: "var(--qmu-danger)",
            }}
          >
            {error || t("history.loadFailed")}
          </div>
          <Link href="/trial-test" className="qmu-btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
            <Icon name="arrowLeft" size={16} />
            <span>{t("trial.allTests")}</span>
          </Link>
        </div>
      </div>
    );
  }

  const rawPercentage = Number(selectedResult?.percentage ?? 0);
  const displayPercentage = Number.isFinite(rawPercentage)
    ? Math.max(0, Math.min(100, rawPercentage))
    : 0;
  const tone = displayPercentage >= 80 ? "good" : displayPercentage >= 60 ? "mid" : "low";
  const barColor =
    tone === "good"
      ? "var(--qmu-success-solid)"
      : tone === "mid"
        ? "var(--qmu-gold-solid)"
        : "var(--qmu-danger-solid)";

  return (
    <div className={styles.page}>
      <DesktopNav />
      <main className={`md:ml-64 ${styles.main}`}>
        <div className={styles.workspace}>
          <header className={styles.toolbar}>
            <div className={styles.testInfo}>
              <button
                type="button"
                onClick={() => router.push("/trial-test")}
                className={styles.backButton}
                aria-label={t("trial.allTests")}
                title={t("trial.allTests")}
              >
                <Icon name="arrowLeft" />
              </button>
              <div className={styles.testTitle}>
                <h1 title={test.title}>{test.title}</h1>
                <p>{t("results.title")}</p>
              </div>
            </div>
            {selectedResult && (
              <div className={styles.toolbarActions}>
                <span className={styles.scoreBadge} data-tone={tone}>
                  <strong>{selectedResult.score} / {selectedResult.total}</strong>
                  <span>{displayPercentage.toFixed(1)}%</span>
                </span>
                {orderedResults.length > 1 && (
                  <select
                    aria-label={t("results.attemptAria")}
                    value={selectedResult.id}
                    onChange={(event) => router.replace(`/trial-test/${testId}/results?attempt=${event.target.value}`)}
                    className={styles.attemptSelect}
                  >
                    {orderedResults.map((result, index) => (
                      <option key={result.id} value={result.id}>
                        {t("results.attemptOption", { n: orderedResults.length - index, score: result.score, total: result.total, percent: result.percentage.toFixed(1) })}
                      </option>
                    ))}
                  </select>
                )}
                <Link href={`/trial-test/${testId}`} className={`${styles.finishButton} ${styles.retakeLink}`}>
                  {t("results.retake")}
                </Link>
              </div>
            )}
            {selectedResult && (
              <div
                className={styles.progress}
                role="progressbar"
                aria-label={t("results.resultAria")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(displayPercentage)}
              >
                <div style={{ width: `${displayPercentage}%`, background: barColor }} />
              </div>
            )}
          </header>

          {selectedResult ? (
            <AttemptReview key={selectedResult.id} test={test} result={selectedResult} />
          ) : (
            <div className={styles.taskCard}>
              <div className={styles.taskBody} style={{ textAlign: "center" }}>
                <div className="font-bold" style={{ color: "var(--qmu-muted)" }}>{t("results.notFound")}</div>
                <Link
                  href={`/trial-test/${testId}`}
                  className="qmu-btn-primary mx-auto inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  {t("results.startTest")}
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
      <MobileNav currentPage="trial-test" />
    </div>
  );
}

export default function TrialTestResultsPage() {
  const { t } = useI18n();
  return (
    <Suspense
      fallback={
        <div className="qmu-page flex min-h-screen items-center justify-center px-4">
          <div role="status" aria-label={t("review.loading")} className="flex flex-col items-center gap-3">
            <div
              className="h-11 w-11 animate-spin rounded-full border-4"
              style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
            />
            <span className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
              {t("review.loading")}
            </span>
          </div>
        </div>
      }
    >
      <TrialTestResultsPageContent />
    </Suspense>
  );
}

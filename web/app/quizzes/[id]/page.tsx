"use client";
import Icon from "@/components/ui/Icon";

import { useEffect, useRef, useState, use } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import MathRender from "@/components/ui/MathRender";
import {
  getQuiz,
  getQuizQuestions,
  createQuizSession,
  deleteQuiz,
  updateQuiz,
  forkQuiz,
  getQuizSessions,
  getQuizSessionFullResults,
  finishQuizSession,
  getQuizBest,
} from "@/lib/api/quizzes";
import {
  Quiz,
  QuizQuestion,
  QuizSessionSummary,
  QuizSessionFullResults,
  type QuizBest,
} from "@/types/quiz";
import { QuizAvatar } from "@/components/quiz/QuizAvatar";
import toast from "react-hot-toast";
import { useI18n } from "@/lib/i18n/provider";
import { formatShortDateTime } from "@/lib/date-format";
import { tr } from "@/lib/i18n/translate";
import { startSoloGame } from "@/lib/quiz-solo";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function QuizDetailPage({ params }: PageProps) {
  const resolvedParams = use(params);
  const rawQuizId = Number(resolvedParams.id);
  const isValidQuizId = Number.isInteger(rawQuizId) && rawQuizId > 0;
  const quizId = isValidQuizId ? rawQuizId : 0;
  const router = useRouter();
  const { data: session } = useSession();
  const { t, intlLocale } = useI18n();

  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [sessions, setSessions] = useState<QuizSessionSummary[]>([]);
  const [activeTab, setActiveTab] = useState<"questions" | "sessions">("questions");

  const [loading, setLoading] = useState(true);
  const [startingSession, setStartingSession] = useState(false);
  const [startingSolo, setStartingSolo] = useState(false);
  const [best, setBest] = useState<QuizBest["best"]>(null);
  const [togglingPrivacy, setTogglingPrivacy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [forking, setForking] = useState(false);

  // Full session results modal state
  const [selectedSessionResults, setSelectedSessionResults] = useState<QuizSessionFullResults | null>(null);
  const [loadingResults, setLoadingResults] = useState(false);
  const [resultsModalOpen, setResultsModalOpen] = useState(false);
  const [finishingSessionId, setFinishingSessionId] = useState<number | null>(null);
  const resultsRequestIdRef = useRef(0);

  useEffect(() => {
    if (!isValidQuizId) {
      setQuiz(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      try {
        const email = session?.user?.email || undefined;
        const [quizRes, questionsRes, sessionsRes] = await Promise.all([
          getQuiz(quizId, email),
          getQuizQuestions(quizId, email),
          getQuizSessions(quizId, email),
        ]);
        if (cancelled) return;

        if (quizRes.data) {
          setQuiz(quizRes.data);
        } else {
          setQuiz(null);
          toast.error(tr("quiz.notFound"));
        }

        if (questionsRes.data) {
          setQuestions(questionsRes.data);
        }

        if (sessionsRes.data) {
          setSessions(sessionsRes.data);
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          toast.error(tr("quiz.infoLoadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [isValidQuizId, quizId, session?.user?.email]);

  // «Сенің рекордың» under «Жеке ойнау», for a signed-in player who finished this quiz before.
  useEffect(() => {
    const email = session?.user?.email;
    if (!email || !isValidQuizId) return;
    let cancelled = false;
    void getQuizBest(quizId, email).then((result) => {
      if (!cancelled) setBest(result.data?.best ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [isValidQuizId, quizId, session?.user?.email]);

  const handlePlaySolo = async () => {
    const email = session?.user?.email;
    if (!email) {
      toast.error(t("quiz.signInToPlaySolo"));
      return;
    }
    if (questions.length === 0) {
      toast.error(t("quiz.noQuestions"));
      return;
    }
    setStartingSolo(true);
    const started = await startSoloGame(quizId, email);
    if (started.sessionId) {
      router.push(`/quiz/play/${started.sessionId}`);
      return;
    }
    toast.error(started.error || t("quiz.soloFailed"));
    setStartingSolo(false);
  };

  const handleStartLiveGame = async () => {
    if (questions.length === 0) {
      toast.error(t("quiz.noQuestions"));
      return;
    }

    setStartingSession(true);
    try {
      const email = session?.user?.email || undefined;
      const { data: sessionData, error } = await createQuizSession(quizId, {}, email);

      if (error || !sessionData) {
        toast.error(error || t("quiz.sessionOpenFailed"));
        setStartingSession(false);
        return;
      }

      toast.success(t("quiz.roomOpened"));
      router.push(`/quiz/host/${sessionData.id}`);
    } catch (err: any) {
      toast.error(err?.message || t("quiz.sessionStartError"));
      setStartingSession(false);
    }
  };

  const handleDeleteQuiz = async () => {
    if (deleting) return;
    if (!confirm(t("quiz.confirmDelete"))) return;
    setDeleting(true);
    try {
      const result = await deleteQuiz(quizId, session?.user?.email || undefined);
      if (result.error) {
        toast.error(result.error);
        setDeleting(false);
        return;
      }
      toast.success(t("catalog.deleted"));
      router.push("/quizzes");
    } catch {
      toast.error(t("quiz.deleteFailed"));
      setDeleting(false);
    }
  };

  const handleForkQuiz = async () => {
    if (!session?.user) {
      toast.error(t("quiz.signInToFork"));
      return;
    }
    setForking(true);
    try {
      const email = session?.user?.email || undefined;
      const { data: forked, error } = await forkQuiz(quizId, email);
      if (error || !forked) {
        toast.error(error || t("quiz.forkFailed"));
        setForking(false);
        return;
      }
      toast.success(t("quiz.forked"));
      router.push(`/quizzes/${forked.id}/edit`);
    } catch (err: any) {
      toast.error(err?.message || t("error.title"));
      setForking(false);
    }
  };

  const handleTogglePrivacy = async () => {
    if (!quiz) return;
    setTogglingPrivacy(true);
    const nextPublic = !quiz.is_public;
    try {
      const result = await updateQuiz(
        quizId,
        { is_public: nextPublic },
        session?.user?.email || undefined
      );
      if (result.error || !result.data) {
        toast.error(result.error || t("quiz.privacyFailed"));
      } else {
        setQuiz((prev) => (prev ? { ...prev, is_public: nextPublic } : null));
        toast.success(nextPublic ? t("quiz.nowPublic") : t("quiz.nowPrivate"));
      }
    } catch {
      toast.error(t("error.title"));
    } finally {
      setTogglingPrivacy(false);
    }
  };

  const handleViewResults = async (sessionId: number) => {
    const reqId = ++resultsRequestIdRef.current;
    setSelectedSessionResults(null);
    setLoadingResults(true);
    setResultsModalOpen(true);
    try {
      const email = session?.user?.email || undefined;
      const res = await getQuizSessionFullResults(sessionId, { email });
      if (reqId !== resultsRequestIdRef.current) return;
      if (res.data) {
        setSelectedSessionResults(res.data);
      } else {
        toast.error(res.error || t("quiz.resultsFailed"));
        setResultsModalOpen(false);
      }
    } catch (err: any) {
      if (reqId !== resultsRequestIdRef.current) return;
      toast.error(err?.message || t("error.title"));
      setResultsModalOpen(false);
    } finally {
      if (reqId === resultsRequestIdRef.current) {
        setLoadingResults(false);
      }
    }
  };

  const handleFinishSession = async (sessionId: number) => {
    if (!confirm(t("quiz.confirmEndSession"))) return;
    setFinishingSessionId(sessionId);
    try {
      const email = session?.user?.email || undefined;
      const res = await finishQuizSession(sessionId, email);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(t("quiz.sessionEnded"));
        const sessionsRes = await getQuizSessions(quizId, email);
        if (sessionsRes.data) {
          setSessions(sessionsRes.data);
        }
      }
    } catch (err: any) {
      toast.error(err?.message || t("quiz.sessionEndError"));
    } finally {
      setFinishingSessionId(null);
    }
  };

  const formatSessionDate = (dateStr: string) => formatShortDateTime(dateStr, intlLocale);

  if (loading) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center pb-24 md:pb-8 md:pl-64">
        <DesktopNav currentPage="quizzes" />
        <MobileNav currentPage="quizzes" />
        <div role="status" className="text-center">
          <div
            className="mx-auto mb-3 h-11 w-11 animate-spin rounded-full border-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
          <p className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
            {t("quiz.loading")}
          </p>
        </div>
      </div>
    );
  }

  if (!quiz) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center p-4 pb-24 md:pb-8 md:pl-64">
        <DesktopNav currentPage="quizzes" />
        <MobileNav currentPage="quizzes" />
        <div className="qmu-card max-w-sm p-8 text-center">
          <h2 className="qmu-display mb-2 text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
            {t("quiz.notFound")}
          </h2>
          <p className="mb-5 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
            {t("quiz.notFoundHint")}
          </p>
          <Link href="/quizzes" className="qmu-btn-primary inline-block px-5 py-2.5 text-sm">
            {t("quiz.backToAll")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12 md:pl-64">
      <DesktopNav currentPage="quizzes" />
      <MobileNav currentPage="quizzes" />

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Breadcrumb */}
        <div className="mb-5 flex items-center gap-2 text-xs sm:text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
          <Link
            href="/quizzes"
            className="inline-flex items-center gap-1 hover:underline"
            style={{ color: "var(--qmu-brand-ink)" }}
          >
            <Icon name="arrowLeft" size={14} />
            {t("nav.quizzes")}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="max-w-xs truncate" style={{ color: "var(--qmu-fg)" }}>
            {quiz.title}
          </span>
        </div>

        {/* Hero Card */}
        <div className="qmu-card mb-7 p-6 sm:p-8">
          <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
            <div className="min-w-0 flex-1">
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <span
                  className="qmu-display inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider"
                  style={
                    quiz.is_public
                      ? {
                          backgroundColor: "var(--qmu-success-soft)",
                          color: "var(--qmu-success)",
                          border: "1.5px solid var(--qmu-success-line)",
                        }
                      : {
                          backgroundColor: "var(--qmu-warm-soft)",
                          color: "var(--qmu-warm)",
                          border: "1.5px solid var(--qmu-warm-line)",
                        }
                  }
                >
                  <Icon name={quiz.is_public ? "globe" : "lock"} size={13} />
                  {quiz.is_public ? t("quiz.publicBadge") : t("quiz.privateBadge")}
                </span>
                <span className="qmu-mono text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("catalog.questionsCount", { count: questions.length })}
                </span>
                {quiz.grade && (
                  <Link
                    href={`/quizzes?grade=${quiz.grade}`}
                    className="qmu-display rounded-full px-2.5 py-0.5 text-xs font-extrabold transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: "var(--qmu-brand-soft)",
                      color: "var(--qmu-brand-ink)",
                      border: "1.5px solid var(--qmu-brand-line)",
                    }}
                  >
                    {t("catalog.gradeN", { n: quiz.grade })}
                  </Link>
                )}
                {quiz.topic && (
                  <Link
                    href={`/quizzes?topic=${encodeURIComponent(quiz.topic)}`}
                    className="qmu-display rounded-full px-2.5 py-0.5 text-xs font-extrabold transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: "var(--qmu-surface-2)",
                      color: "var(--qmu-fg-2)",
                      border: "1.5px solid var(--qmu-border)",
                    }}
                    title={t("catalog.topicQuizzes")}
                  >
                    {quiz.topic}
                  </Link>
                )}
              </div>

              {!quiz.is_public && (
                <div
                  className="mb-3 flex items-start gap-2 rounded-2xl p-3 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--qmu-warm-soft)",
                    border: "1.5px solid var(--qmu-warm-line)",
                    color: "var(--qmu-warm)",
                  }}
                >
                  <Icon name="lock" size={14} className="mt-0.5 shrink-0" />
                  <span>
                    <strong className="qmu-display font-extrabold">{t("quiz.privateBadge")}:</strong> {t("quiz.privateNote")}
                  </span>
                </div>
              )}

              <h1
                className="qmu-display mb-2 text-2xl font-extrabold leading-tight sm:text-3xl"
                style={{ color: "var(--qmu-fg)" }}
              >
                {quiz.title}
              </h1>

              {quiz.description && (
                <p
                  className="mb-4 max-w-2xl text-sm font-semibold leading-relaxed"
                  style={{ color: "var(--qmu-fg-2)" }}
                >
                  {quiz.description}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                {quiz.author_nickname && (
                  <span>
                    {t("quiz.author")}:{" "}
                    <strong style={{ color: "var(--qmu-fg)" }}>{quiz.author_nickname}</strong>
                  </span>
                )}
                <span aria-hidden="true">•</span>
                <span>
                  {t("quiz.createdAt", { date: new Date(quiz.created_at).toLocaleDateString(intlLocale) })}
                </span>
              </div>
            </div>

            {/* Launch Game Actions */}
            <div className="flex w-full flex-col gap-3 md:w-auto md:min-w-[240px]">
              <button
                type="button"
                onClick={handleStartLiveGame}
                disabled={startingSession || questions.length === 0}
                className="qmu-btn-primary inline-flex w-full items-center justify-center gap-2.5 px-7 py-3.5 text-base disabled:opacity-50"
              >
                {startingSession ? (
                  <Icon name="loader" className="h-5 w-5 animate-spin" />
                ) : (
                  <Icon name="play" className="h-5 w-5" />
                )}
                <span>{t("quiz.startLive")}</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePlaySolo()}
                disabled={startingSolo || questions.length === 0}
                title={t("quiz.playSoloHint")}
                className="qmu-btn-secondary inline-flex w-full items-center justify-center gap-2 px-7 py-3 text-sm disabled:opacity-50"
              >
                {startingSolo ? (
                  <Icon name="loader" className="h-4 w-4 animate-spin" />
                ) : (
                  <Icon name="user" className="h-4 w-4" style={{ color: "var(--qmu-brand-ink)" }} />
                )}
                <span>{t("quiz.playSolo")}</span>
              </button>

              {best && (
                <p className="text-center text-xs font-bold" style={{ color: "var(--qmu-muted)" }} data-testid="quiz-best">
                  {t("quiz.yourBest", {
                    correct: best.correct,
                    total: best.total,
                    score: best.score.toLocaleString(intlLocale),
                  })}
                </p>
              )}

              {quiz.can_manage && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <Link
                    href={`/quizzes/${quiz.id}/edit`}
                    className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                    title={t("quiz.editHint")}
                  >
                    <Icon name="edit" className="h-3.5 w-3.5" />
                    <span>{t("common.edit")}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={handleTogglePrivacy}
                    disabled={togglingPrivacy}
                    title={quiz.is_public ? t("quiz.makePrivateHint") : t("quiz.makePublicHint")}
                    className="qmu-display inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={
                      quiz.is_public
                        ? {
                            backgroundColor: "var(--qmu-warm-soft)",
                            border: "1.5px solid var(--qmu-warm-line)",
                            color: "var(--qmu-warm)",
                          }
                        : {
                            backgroundColor: "var(--qmu-success-soft)",
                            border: "1.5px solid var(--qmu-success-line)",
                            color: "var(--qmu-success)",
                          }
                    }
                  >
                    {togglingPrivacy ? (
                      <Icon name="loader" className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <>
                        <Icon name={quiz.is_public ? "lock" : "globe"} size={13} />
                        <span>{quiz.is_public ? t("quiz.makePrivate") : t("quiz.makePublic")}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAnswers(!showAnswers)}
                    className="qmu-btn-secondary px-3 py-1.5 text-xs"
                  >
                    {showAnswers ? t("quiz.hideAnswers") : t("quiz.showAnswers")}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteQuiz}
                    disabled={deleting}
                    className="flex h-8 w-8 items-center justify-center rounded-xl transition-colors hover:bg-[var(--qmu-danger-soft)] disabled:opacity-50"
                    style={{ color: "var(--qmu-danger)" }}
                    title={t("quiz.deleteHint")}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </div>
              )}

              {!quiz.can_manage && quiz.is_public && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleForkQuiz}
                    disabled={forking}
                    className="qmu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50"
                    title={t("quiz.forkHint")}
                  >
                    {forking ? (
                      <Icon name="loader" className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Icon name="copy" className="h-3.5 w-3.5" />
                    )}
                    <span>{t("quiz.forkEdit")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          className="mb-6 flex items-center gap-2 pb-1"
          style={{ borderBottom: "2px solid var(--qmu-border)" }}
        >
          <button
            type="button"
            onClick={() => setActiveTab("questions")}
            className="qmu-display -mb-[3px] flex items-center gap-2 border-b-[3px] px-3 pb-3 text-sm font-extrabold transition-colors"
            style={
              activeTab === "questions"
                ? { borderColor: "var(--qmu-brand)", color: "var(--qmu-brand-ink)" }
                : { borderColor: "transparent", color: "var(--qmu-muted)" }
            }
          >
            <Icon name="layers" className="h-4 w-4" />
            <span>{t("trial.questions")}</span>
            <span
              className="qmu-mono rounded-full px-2 py-0.5 text-xs font-bold"
              style={
                activeTab === "questions"
                  ? { backgroundColor: "var(--qmu-brand-soft)", color: "var(--qmu-brand-ink)" }
                  : { backgroundColor: "var(--qmu-surface-2)", color: "var(--qmu-muted)" }
              }
            >
              {questions.length}
            </span>
          </button>

          {session?.user && (
            <button
              type="button"
              onClick={() => setActiveTab("sessions")}
              className="qmu-display -mb-[3px] flex items-center gap-2 border-b-[3px] px-3 pb-3 text-sm font-extrabold transition-colors"
              style={
                activeTab === "sessions"
                  ? { borderColor: "var(--qmu-brand)", color: "var(--qmu-brand-ink)" }
                  : { borderColor: "transparent", color: "var(--qmu-muted)" }
              }
            >
              <Icon name="trophy" className="h-4 w-4" />
              <span>{t("quiz.sessionsTitle")}</span>
              <span
                className="qmu-mono rounded-full px-2 py-0.5 text-xs font-bold"
                style={
                  activeTab === "sessions"
                    ? { backgroundColor: "var(--qmu-brand-soft)", color: "var(--qmu-brand-ink)" }
                    : { backgroundColor: "var(--qmu-surface-2)", color: "var(--qmu-muted)" }
                }
              >
                {sessions.length}
              </span>
            </button>
          )}
        </div>

        {/* TAB 1: QUESTIONS BREAKDOWN */}
        {activeTab === "questions" && (
          <div className="space-y-4">
            <h2 className="qmu-display text-lg sm:text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
              {t("quiz.questionsList", { count: questions.length })}
            </h2>

            {questions.map((q, idx) => (
              <div key={q.id} className="qmu-card p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="qmu-mono flex h-7 w-7 items-center justify-center rounded-xl text-xs font-bold"
                      style={{
                        backgroundColor: "var(--qmu-brand-soft)",
                        border: "1.5px solid var(--qmu-brand-line)",
                        color: "var(--qmu-brand-ink)",
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span
                      className="qmu-display text-[11px] font-extrabold uppercase tracking-wider"
                      style={{ color: "var(--qmu-muted)" }}
                    >
                      {q.question_type === "mcq"
                        ? t("quiz.type.mcq")
                        : q.question_type === "tf"
                          ? t("quiz.type.tf")
                          : q.question_type === "multi_select"
                            ? t("quiz.type.multi")
                            : t("quiz.type.input")}
                    </span>
                  </div>

                  <div className="qmu-mono flex items-center gap-3 text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                    <span className="inline-flex items-center gap-1">
                      <Icon name="timer" size={14} /> {t("quiz.seconds", { count: q.time_limit_seconds })}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Icon name="star" size={14} /> {t("host.points", { count: q.points })}
                    </span>
                  </div>
                </div>

                {/* Question Text with KaTeX */}
                <div className="mb-4 text-base font-semibold leading-relaxed" style={{ color: "var(--qmu-fg)" }}>
                  <MathRender latex={q.question_text} />
                </div>

                {/* Options Preview */}
                {q.question_type === "input" ? (
                  showAnswers && (
                    <div
                      className="flex items-center gap-2 rounded-2xl border-2 p-3 text-sm font-semibold"
                      style={{
                        backgroundColor: "var(--qmu-success-soft)",
                        borderColor: "var(--qmu-success-line)",
                        color: "var(--qmu-fg)",
                      }}
                    >
                      <span className="qmu-display font-extrabold" style={{ color: "var(--qmu-success)" }}>
                        {t("quiz.correctMath")}
                      </span>
                      <MathRender latex={q.correct_answer || ""} />
                    </div>
                  )
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {q.options?.map((opt) => {
                      const isCorrect =
                        showAnswers &&
                        (q.question_type === "multi_select"
                          ? q.correct_answer?.split(",").includes(opt.id)
                          : q.correct_answer === opt.id);

                      return (
                        <div
                          key={opt.id}
                          className="flex items-center gap-3 rounded-2xl border-2 p-3 text-sm font-semibold"
                          style={
                            isCorrect
                              ? {
                                  backgroundColor: "var(--qmu-success-soft)",
                                  borderColor: "var(--qmu-success-line)",
                                  color: "var(--qmu-fg)",
                                }
                              : {
                                  backgroundColor: "var(--qmu-surface-2)",
                                  borderColor: "var(--qmu-border)",
                                  color: "var(--qmu-fg-2)",
                                }
                          }
                        >
                          <span
                            className="qmu-display flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold"
                            style={
                              isCorrect
                                ? { backgroundColor: "var(--qmu-success-solid)", color: "#ffffff" }
                                : { backgroundColor: "var(--qmu-surface)", color: "var(--qmu-fg-2)" }
                            }
                          >
                            {opt.id}
                          </span>
                          <div className="min-w-0 flex-1">
                            <MathRender latex={opt.text} />
                          </div>
                          {isCorrect && (
                            <span
                              className="qmu-display inline-flex shrink-0 items-center gap-1 text-xs font-extrabold"
                              style={{ color: "var(--qmu-success)" }}
                            >
                              <Icon name="check" size={14} /> {t("answer.correctBadge")}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {showAnswers && q.explanation && (
                  <div
                    className="mt-3 rounded-2xl border-2 p-3 text-xs sm:text-sm font-semibold"
                    style={{
                      backgroundColor: "var(--qmu-brand-soft)",
                      borderColor: "var(--qmu-brand-line)",
                      color: "var(--qmu-fg-2)",
                    }}
                  >
                    <span className="qmu-display mb-1 block font-extrabold" style={{ color: "var(--qmu-brand-ink)" }}>
                      {t("quiz.explanation")}
                    </span>
                    <MathRender latex={q.explanation} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* TAB 2: PAST SESSIONS & SAVED STUDENT RESULTS */}
        {activeTab === "sessions" && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="qmu-display text-lg sm:text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {t("quiz.sessionsTitleN", { count: sessions.length })}
                </h2>
                <p className="mt-0.5 text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("quiz.sessionsHint")}
                </p>
              </div>

              <button
                type="button"
                onClick={handleStartLiveGame}
                disabled={startingSession || questions.length === 0}
                className="qmu-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-50"
              >
                <Icon name="play" className="h-3.5 w-3.5" />
                <span>{t("quiz.newGame")}</span>
              </button>
            </div>

            {sessions.length === 0 ? (
              <div className="qmu-card p-10 text-center">
                <div
                  className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-2xl"
                  style={{
                    backgroundColor: "var(--qmu-brand-soft)",
                    border: "2px solid var(--qmu-brand-line)",
                    color: "var(--qmu-brand-ink)",
                  }}
                >
                  <Icon name="trophy" size={28} />
                </div>
                <h3 className="qmu-display mb-1 text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {t("quiz.noSessions")}
                </h3>
                <p className="mx-auto mb-6 max-w-md text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("quiz.noSessionsHint")}
                </p>
                <button
                  type="button"
                  onClick={handleStartLiveGame}
                  disabled={startingSession || questions.length === 0}
                  className="qmu-btn-primary px-6 py-3 text-sm disabled:opacity-50"
                >
                  {t("quiz.openRoom")}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {sessions.map((s) => {
                  const isFinished = s.status === "finished";
                  const isInProgress = s.status === "in_progress";

                  return (
                    <div key={s.id} className="qmu-card p-5">
                      <div
                        className="flex flex-col justify-between gap-4 pb-4 sm:flex-row sm:items-center"
                        style={{ borderBottom: "1.5px solid var(--qmu-surface-2)" }}
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`qmu-display inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider ${
                              isInProgress ? "animate-pulse" : ""
                            }`}
                            style={
                              isFinished
                                ? {
                                    backgroundColor: "var(--qmu-success-soft)",
                                    color: "var(--qmu-success)",
                                    border: "1.5px solid var(--qmu-success-line)",
                                  }
                                : isInProgress
                                  ? {
                                      backgroundColor: "var(--qmu-warm-soft)",
                                      color: "var(--qmu-warm)",
                                      border: "1.5px solid var(--qmu-warm-line)",
                                    }
                                  : {
                                      backgroundColor: "var(--qmu-brand-soft)",
                                      color: "var(--qmu-brand-ink)",
                                      border: "1.5px solid var(--qmu-brand-line)",
                                    }
                            }
                          >
                            {isFinished ? (
                              <>
                                <Icon name="check" className="h-3 w-3" /> {t("host.statusFinished")}
                              </>
                            ) : isInProgress ? (
                              <>
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: "var(--qmu-warm-solid)" }}
                                />{" "}
                                {t("quiz.inProgress")}
                              </>
                            ) : (
                              <>
                                <Icon name="users" className="h-3 w-3" /> {t("quiz.lobby")}
                              </>
                            )}
                          </span>

                          <span
                            className="qmu-mono rounded-lg px-2.5 py-0.5 text-sm font-bold"
                            style={{
                              backgroundColor: "var(--qmu-brand-soft)",
                              border: "1.5px solid var(--qmu-brand-line)",
                              color: "var(--qmu-brand-ink)",
                            }}
                          >
                            PIN: {s.pin_code}
                          </span>

                          <span className="text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                            {formatSessionDate(s.created_at)}
                          </span>
                        </div>

                        {/* Host action buttons */}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleViewResults(s.id)}
                            className="qmu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                          >
                            <Icon name="chart" className="h-3.5 w-3.5" />
                            <span>{t("trialHistory.viewResults")}</span>
                          </button>

                          <Link
                            href={`/quiz/host/${s.id}`}
                            className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                          >
                            <Icon name="arrowRight" className="h-3.5 w-3.5" />
                            <span>{isFinished ? t("quiz.podium") : t("quiz.goToRoom")}</span>
                          </Link>

                          {!isFinished && (
                            <button
                              type="button"
                              onClick={() => handleFinishSession(s.id)}
                              disabled={finishingSessionId === s.id}
                              className="qmu-display inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-extrabold disabled:opacity-50"
                              style={{
                                backgroundColor: "var(--qmu-danger-soft)",
                                border: "1.5px solid var(--qmu-danger-line)",
                                color: "var(--qmu-danger)",
                              }}
                              title={t("quiz.endHint")}
                            >
                              {finishingSessionId === s.id ? (
                                <Icon name="loader" className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Icon name="stop" className="h-3.5 w-3.5" />
                              )}
                              <span>{t("quiz.end")}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Stat summary tiles */}
                      <div className="grid grid-cols-2 gap-3 py-4 sm:grid-cols-4">
                        {[
                          { label: t("quiz.participants"), value: t("quiz.studentsCount", { count: s.participant_count }), color: "var(--qmu-fg)", mono: false },
                          { label: t("quiz.finishedCol"), value: String(s.finished_count), color: "var(--qmu-success)", mono: true },
                          { label: t("quiz.avgScore"), value: s.avg_score.toLocaleString(intlLocale), color: "var(--qmu-brand-ink)", mono: true },
                          { label: t("quiz.maxScore"), value: s.max_score.toLocaleString(intlLocale), color: "var(--qmu-gold)", mono: true },
                        ].map((stat) => (
                          <div
                            key={stat.label}
                            className="rounded-2xl p-3 text-center"
                            style={{
                              backgroundColor: "var(--qmu-surface-2)",
                              border: "1.5px solid var(--qmu-border)",
                            }}
                          >
                            <span
                              className="qmu-display mb-0.5 block text-[10px] font-extrabold uppercase"
                              style={{ color: "var(--qmu-muted)" }}
                            >
                              {stat.label}
                            </span>
                            <span
                              className={`${stat.mono ? "qmu-mono" : "qmu-display"} text-lg font-extrabold`}
                              style={{ color: stat.color }}
                            >
                              {stat.value}
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* Podium / Top Participants preview */}
                      {s.top_participants && s.top_participants.length > 0 && (
                        <div className="pt-3" style={{ borderTop: "1.5px solid var(--qmu-surface-2)" }}>
                          <div
                            className="qmu-display mb-2.5 flex items-center gap-1.5 text-xs font-extrabold"
                            style={{ color: "var(--qmu-fg-2)" }}
                          >
                            <Icon name="medal" className="h-3.5 w-3.5" style={{ color: "var(--qmu-gold)" }} />
                            <span>{t("quiz.topPlayers")}</span>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {s.top_participants.slice(0, 3).map((topP, index) => {
                              const medal = index === 0 ? "🥇" : index === 1 ? "🥈" : "🥉";
                              const style =
                                index === 0
                                  ? { backgroundColor: "var(--qmu-gold-soft)", borderColor: "var(--qmu-gold-line)" }
                                  : index === 1
                                    ? { backgroundColor: "var(--qmu-surface-2)", borderColor: "var(--qmu-border)" }
                                    : { backgroundColor: "var(--qmu-warm-soft)", borderColor: "var(--qmu-warm-line)" };

                              return (
                                <div
                                  key={topP.id}
                                  className="flex items-center gap-2.5 rounded-2xl border-2 p-2.5"
                                  style={style}
                                >
                                  <span className="select-none text-base">{medal}</span>
                                  <QuizAvatar avatarColor={topP.avatar_color} nickname={topP.nickname} size="sm" />
                                  <div className="min-w-0 flex-1">
                                    <div className="qmu-display truncate text-xs font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                                      {topP.nickname}
                                    </div>
                                    <div className="qmu-mono text-[11px] font-semibold" style={{ color: "var(--qmu-muted)" }}>
                                      {t("host.points", { count: topP.score })}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* FULL RESULTS MODAL DIALOG */}
        {resultsModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0f1420]/70 p-4 backdrop-blur-sm">
            <div className="qmu-page qmu-card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden">
              {/* Modal Header */}
              <div
                className="flex items-center justify-between px-6 py-4"
                style={{
                  backgroundColor: "var(--qmu-brand)",
                  color: "var(--qmu-brand-fg)",
                }}
              >
                <div>
                  <h3 className="qmu-display flex items-center gap-2 text-lg font-extrabold">
                    <Icon name="trophy" className="h-5 w-5" />
                    <span>{t("quiz.fullResults")}</span>
                  </h3>
                  {selectedSessionResults && (
                    <div className="mt-0.5 flex items-center gap-2 text-xs font-semibold opacity-85">
                      <span className="qmu-mono">PIN: {selectedSessionResults.session.pin_code}</span>
                      <span>•</span>
                      <span>{t("quiz.participantsCount", { count: selectedSessionResults.total_players })}</span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  aria-label={t("common.close")}
                  onClick={() => {
                    setResultsModalOpen(false);
                    setSelectedSessionResults(null);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors"
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.18)",
                    border: "1.5px solid rgba(255, 255, 255, 0.3)",
                    color: "#ffffff",
                  }}
                >
                  <Icon name="close" className="h-5 w-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="flex-1 space-y-6 overflow-y-auto p-6">
                {loadingResults ? (
                  <div className="py-16 text-center">
                    <div
                      className="mx-auto mb-3 h-11 w-11 animate-spin rounded-full border-4"
                      style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
                    />
                    <p className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
                      {t("review.loading")}
                    </p>
                  </div>
                ) : selectedSessionResults ? (
                  <>
                    {/* Stat Badges */}
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {[
                        {
                          label: t("quiz.participants"),
                          value: String(selectedSessionResults.total_players),
                          bg: "var(--qmu-brand-soft)",
                          border: "var(--qmu-brand-line)",
                          color: "var(--qmu-brand-ink)",
                        },
                        {
                          label: t("quiz.finishedCol"),
                          value: String(selectedSessionResults.participants.filter((p) => p.is_finished).length),
                          bg: "var(--qmu-success-soft)",
                          border: "var(--qmu-success-line)",
                          color: "var(--qmu-success)",
                        },
                        {
                          label: t("quiz.avgPoints"),
                          value:
                            selectedSessionResults.participants.length > 0
                              ? Math.round(
                                  selectedSessionResults.participants.reduce((acc, p) => acc + (p.score || 0), 0) /
                                    selectedSessionResults.participants.length
                                ).toLocaleString()
                              : "0",
                          bg: "var(--qmu-gold-soft)",
                          border: "var(--qmu-gold-line)",
                          color: "var(--qmu-gold)",
                        },
                        {
                          label: t("quiz.maxPoints"),
                          value: Math.max(
                            0,
                            ...selectedSessionResults.participants.map((p) => p.score || 0)
                          ).toLocaleString(),
                          bg: "var(--qmu-surface-2)",
                          border: "var(--qmu-border)",
                          color: "var(--qmu-fg)",
                        },
                      ].map((box) => (
                        <div
                          key={box.label}
                          className="rounded-2xl border-2 p-3 text-center"
                          style={{ backgroundColor: box.bg, borderColor: box.border }}
                        >
                          <span
                            className="qmu-display mb-0.5 block text-[10px] font-extrabold uppercase"
                            style={{ color: box.color }}
                          >
                            {box.label}
                          </span>
                          <span className="qmu-mono text-xl font-bold" style={{ color: box.color }}>
                            {box.value}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Question Accuracy Section */}
                    {selectedSessionResults.question_stats && selectedSessionResults.question_stats.length > 0 && (
                      <div
                        className="rounded-2xl border-2 p-4"
                        style={{
                          backgroundColor: "var(--qmu-surface-2)",
                          borderColor: "var(--qmu-border)",
                        }}
                      >
                        <h4
                          className="qmu-display mb-3 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider"
                          style={{ color: "var(--qmu-fg)" }}
                        >
                          <Icon name="chart" className="h-3.5 w-3.5" style={{ color: "var(--qmu-brand-ink)" }} />
                          <span>{t("quiz.accuracyByQuestion")}</span>
                        </h4>

                        <div className="space-y-2.5">
                          {selectedSessionResults.question_stats.map((stat, sIdx) => {
                            const pct =
                              stat.total_answers > 0
                                ? Math.round((stat.correct_answers / stat.total_answers) * 100)
                                : 0;
                            const barColor =
                              pct >= 70
                                ? "var(--qmu-success-solid)"
                                : pct >= 40
                                  ? "var(--qmu-gold-solid)"
                                  : "var(--qmu-danger-solid)";

                            return (
                              <div key={stat.question_id} className="text-xs">
                                <div className="mb-1 flex items-center justify-between font-semibold">
                                  <span style={{ color: "var(--qmu-fg)" }}>
                                    {t("quiz.questionStat", {
                                      n: sIdx + 1,
                                      correct: stat.correct_answers,
                                      total: stat.total_answers,
                                    })}
                                  </span>
                                  <span className="qmu-mono font-bold" style={{ color: "var(--qmu-fg-2)" }}>
                                    {pct}%
                                  </span>
                                </div>
                                <div
                                  className="h-2 w-full overflow-hidden rounded-full"
                                  style={{ backgroundColor: "var(--qmu-surface)" }}
                                >
                                  <div
                                    className="h-full rounded-full transition-all"
                                    style={{ width: `${pct}%`, backgroundColor: barColor }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Participant Leaderboard Table */}
                    <div>
                      <h4
                        className="qmu-display mb-3 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider"
                        style={{ color: "var(--qmu-fg)" }}
                      >
                        <Icon name="users" className="h-3.5 w-3.5" style={{ color: "var(--qmu-brand-ink)" }} />
                        <span>{t("quiz.ranking", { count: selectedSessionResults.participants.length })}</span>
                      </h4>

                      <div
                        className="overflow-hidden rounded-2xl border-2"
                        style={{ borderColor: "var(--qmu-border)" }}
                      >
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead
                              className="qmu-display font-extrabold uppercase"
                              style={{
                                backgroundColor: "var(--qmu-surface-2)",
                                color: "var(--qmu-muted)",
                                borderBottom: "1.5px solid var(--qmu-border)",
                              }}
                            >
                              <tr>
                                <th className="w-12 px-3.5 py-3 text-center">#</th>
                                <th className="px-3 py-3">{t("quiz.col.participant")}</th>
                                <th className="px-3 py-3 text-right">{t("quiz.col.score")}</th>
                                <th className="px-3 py-3 text-center">{t("quiz.col.correctTotal")}</th>
                                <th className="px-3 py-3 text-center">{t("quizPlay.accuracy")}</th>
                                <th className="px-3 py-3 text-center">{t("quiz.col.status")}</th>
                              </tr>
                            </thead>
                            <tbody style={{ backgroundColor: "var(--qmu-surface)" }}>
                              {selectedSessionResults.participants.map((p, rowIdx) => {
                                const medal =
                                  p.rank === 1 ? "🥇" : p.rank === 2 ? "🥈" : p.rank === 3 ? "🥉" : `#${p.rank}`;
                                const accStyle =
                                  p.accuracy_percent >= 70
                                    ? {
                                        backgroundColor: "var(--qmu-success-soft)",
                                        color: "var(--qmu-success)",
                                        borderColor: "var(--qmu-success-line)",
                                      }
                                    : p.accuracy_percent >= 40
                                      ? {
                                          backgroundColor: "var(--qmu-warm-soft)",
                                          color: "var(--qmu-warm)",
                                          borderColor: "var(--qmu-warm-line)",
                                        }
                                      : {
                                          backgroundColor: "var(--qmu-danger-soft)",
                                          color: "var(--qmu-danger)",
                                          borderColor: "var(--qmu-danger-line)",
                                        };

                                return (
                                  <tr
                                    key={p.id}
                                    className="transition-colors hover:bg-[var(--qmu-surface-2)]"
                                    style={
                                      rowIdx > 0 ? { borderTop: "1.5px solid var(--qmu-surface-2)" } : undefined
                                    }
                                  >
                                    <td className="px-3.5 py-3 text-center text-sm font-bold">{medal}</td>
                                    <td className="px-3 py-3">
                                      <div className="flex items-center gap-2.5">
                                        <QuizAvatar avatarColor={p.avatar_color} nickname={p.nickname} size="sm" />
                                        <span
                                          className="qmu-display max-w-[140px] truncate font-extrabold sm:max-w-none"
                                          style={{ color: "var(--qmu-fg)" }}
                                        >
                                          {p.nickname}
                                        </span>
                                      </div>
                                    </td>
                                    <td
                                      className="qmu-mono px-3 py-3 text-right text-sm font-bold"
                                      style={{ color: "var(--qmu-brand-ink)" }}
                                    >
                                      {p.score.toLocaleString(intlLocale)}
                                    </td>
                                    <td
                                      className="qmu-mono px-3 py-3 text-center font-semibold"
                                      style={{ color: "var(--qmu-fg-2)" }}
                                    >
                                      {p.correct_count} / {selectedSessionResults.question_stats.length || questions.length}
                                    </td>
                                    <td className="px-3 py-3 text-center">
                                      <span
                                        className="qmu-mono rounded-full border px-2 py-0.5 text-[11px] font-bold"
                                        style={accStyle}
                                      >
                                        {p.accuracy_percent}%
                                      </span>
                                    </td>
                                    <td className="px-3 py-3 text-center">
                                      {p.is_finished ? (
                                        <span
                                          className="inline-flex items-center justify-center gap-1 text-[11px] font-bold"
                                          style={{ color: "var(--qmu-success)" }}
                                        >
                                          <Icon name="check" className="h-3 w-3" /> {t("host.finishedBadge")}
                                        </span>
                                      ) : (
                                        <span className="text-[11px] font-semibold" style={{ color: "var(--qmu-muted)" }}>
                                          {t("quiz.inGame")}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-8 text-center font-semibold" style={{ color: "var(--qmu-muted)" }}>
                    {t("quiz.noInfo")}
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div
                className="flex items-center justify-between px-6 py-3.5"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  borderTop: "1.5px solid var(--qmu-border)",
                }}
              >
                {selectedSessionResults && (
                  <Link
                    href={`/quiz/host/${selectedSessionResults.session.id}`}
                    className="qmu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
                  >
                    <Icon name="trophy" className="h-3.5 w-3.5" />
                    <span>{t("quiz.podium3d")}</span>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setResultsModalOpen(false);
                    setSelectedSessionResults(null);
                  }}
                  className="qmu-btn-secondary ml-auto px-5 py-2 text-xs"
                >
                  {t("common.close")}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

"use client";
import Icon from "@/components/ui/Icon";


import { useEffect, useState, useCallback, useRef, use } from "react";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import { useRequireAuth } from "@/lib/use-require-auth";
import Link from "next/link";
import QRCode from "react-qr-code";
import {
  getQuizSession,
  startQuizSession,
  finishQuizSession,
  getQuizSessionStats,
} from "@/lib/api/quizzes";
import { unfinishedPlayers } from "@/lib/quiz-host";
import { useQuizConnection } from "@/lib/use-quiz-connection";
import { QuizSession, QuizParticipant, QuizSessionStats } from "@/types/quiz";
import { QuizAvatar, parseQuizAvatar } from "@/components/quiz/QuizAvatar";
import MathRender from "@/components/ui/MathRender";
import toast from "react-hot-toast";
import { useI18n } from "@/lib/i18n/provider";

interface PageProps {
  params: Promise<{ sessionId: string }>;
}

export default function HostQuizPage({ params }: PageProps) {
  const resolvedParams = use(params);
  const rawSessionId = Number(resolvedParams.sessionId);
  const isValidSessionId = Number.isInteger(rawSessionId) && rawSessionId > 0;
  const sessionId = isValidSessionId ? rawSessionId : 0;
  const { data: session, status: authStatus } = useRequireAuth();

  const [quizSession, setQuizSession] = useState<QuizSession | null>(null);
  const [participants, setParticipants] = useState<QuizParticipant[]>([]);
  const [stats, setStats] = useState<QuizSessionStats | null>(null);
  const [loading, setLoading] = useState(true);
  const { t, intlLocale } = useI18n();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [joinUrl, setJoinUrl] = useState("");
  const [activeTab, setActiveTab] = useState<"podium" | "questions">("podium");
  const refreshGenerationRef = useRef(0);

  const email = session?.user?.email || undefined;

  // Set Join URL on mount
  useEffect(() => {
    if (typeof window !== "undefined" && quizSession?.pin_code) {
      setJoinUrl(`${window.location.origin}/join?pin=${quizSession.pin_code}`);
    }
  }, [quizSession?.pin_code]);

  const refreshSession = useCallback(async () => {
    if (!isValidSessionId) {
      setLoading(false);
      return;
    }
    if (!email) return;
    const gen = ++refreshGenerationRef.current;
    const auth = { email };
    const result = await getQuizSession(sessionId, auth);
    if (gen !== refreshGenerationRef.current) return;
    if (result.data) {
      setRefreshError(null);
      setQuizSession(result.data);
      setParticipants(result.data.participants || []);
      if (result.data.status === "finished") {
        const report = await getQuizSessionStats(sessionId, auth);
        if (gen !== refreshGenerationRef.current) return;
        if (report.data) {
          setStats(report.data);
          if (Array.isArray(report.data.leaderboard)) {
            setParticipants(report.data.leaderboard);
          }
        }
      }
    } else if (result.error) {
      setRefreshError(result.error);
    }
    setLoading(false);
  }, [isValidSessionId, sessionId, email]);
  useEffect(() => { void refreshSession(); }, [refreshSession]);
  useQuizConnection(sessionId, { email }, () => void refreshSession(),
    isValidSessionId && !!email && !(quizSession?.status === "finished" && stats));

  const handleStartGame = async () => {
    if (participants.length === 0) {
      if (!confirm(t("host.confirmStartEmpty"))) return;
    }
    setActionLoading(true);
    try {
      const email = session?.user?.email || undefined;
      const { data, error } = await startQuizSession(sessionId, email, {
        shuffle_questions: shuffleQuestions,
      });
      if (error || !data) {
        toast.error(error || t("host.startFailed"));
        return;
      }
      setQuizSession(data);
      toast.success(t("host.started"));
    } catch {
      toast.error(t("error.title"));
    } finally {
      setActionLoading(false);
    }
  };

  const handleFinishGame = async () => {
    // Count from a fresh read: the list on screen can be one poll behind.
    const latest = email ? await getQuizSession(sessionId, { email }) : null;
    const unfinished = unfinishedPlayers(latest?.data?.participants ?? participants);
    const question = unfinished.count > 0
      ? t("host.confirmFinishUnfinished", { count: unfinished.count, total: unfinished.total })
      : t("host.confirmFinish");
    if (!confirm(question)) return;
    setActionLoading(true);
    try {
      const email = session?.user?.email || undefined;
      const { data, error } = await finishQuizSession(sessionId, email);
      if (error || !data) {
        toast.error(error || t("host.finishFailed"));
        return;
      }
      setStats(data);
      if (Array.isArray(data.leaderboard)) {
        setParticipants(data.leaderboard);
      }
      setQuizSession((prev) => (prev ? { ...prev, status: "finished" } : null));
      toast.success(t("host.finished"));
    } catch {
      toast.error(t("error.title"));
    } finally {
      setActionLoading(false);
    }
  };

  const copyPin = () => {
    if (!quizSession) return;
    void navigator.clipboard?.writeText(quizSession.pin_code).then(
      () => toast.success(t("host.pinCopied")),
      () => toast.error(t("host.pinCopyFailed"))
    );
  };

  const copyJoinLink = () => {
    if (!joinUrl) return;
    void navigator.clipboard?.writeText(joinUrl).then(
      () => toast.success(t("host.linkCopied")),
      () => toast.error(t("host.linkCopyFailed"))
    );
  };

  if (authStatus === "loading" || !session) {
    return <AuthRedirectScreen loading={authStatus === "loading"} />;
  }
  if (loading) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center p-4">
        <div className="text-center">
          <div className="w-14 h-14 border-4 border-[var(--qmu-brand)] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="qmu-display font-bold text-lg text-[var(--qmu-fg)]">{t("host.roomLoading")}</p>
        </div>
      </div>
    );
  }

  if (!quizSession) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center p-4">
        <div className="qmu-card p-8 text-center max-w-md w-full">
          <h2 className="qmu-display text-2xl font-bold text-[var(--qmu-fg)] mb-4">
            {t("host.sessionNotFound")}
          </h2>
          <Link
            href="/quizzes"
            className="qmu-btn-primary px-6 py-3 text-sm inline-flex items-center justify-center"
          >
            {t("host.backToQuizzes")}
          </Link>
        </div>
      </div>
    );
  }

  // Sorted leaderboard (matches backend tie-breakers: score DESC, correct_count DESC, id ASC)
  const sortedLeaderboard = [...participants].sort(
    (a, b) => b.score - a.score || b.correct_count - a.correct_count || a.id - b.id
  );

  return (
    <div className="qmu-page min-h-screen flex flex-col select-none">
      {refreshError && (
        <div
          role="alert"
          className="bg-[var(--qmu-warm-soft)] border-b-2 border-[var(--qmu-warm-line)] px-4 sm:px-6 py-2.5 text-xs font-bold text-[var(--qmu-warm)] flex items-center justify-between gap-2"
        >
          <span>{t("host.connectionLost", { error: refreshError })}</span>
          <button
            type="button"
            onClick={() => void refreshSession()}
            className="underline font-extrabold shrink-0"
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      {/* Top Presentation Bar */}
      <header className="min-h-[76px] border-b-2 border-[var(--qmu-border)] bg-[var(--qmu-surface)] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-30">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <Link
            href={`/quizzes/${quizSession.quiz_id}`}
            className="qmu-btn-secondary w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center shrink-0"
            title={t("host.backToQuiz")}
          >
            <Icon name="arrowLeft" className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="qmu-display text-base sm:text-lg font-extrabold text-[var(--qmu-fg)] flex items-center gap-2 flex-wrap">
              <span className="truncate">{quizSession.quiz_title || t("host.quizGame")}</span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 border ${
                  quizSession.status === "lobby"
                    ? "bg-[var(--qmu-warm-soft)] text-[var(--qmu-warm)] border-[var(--qmu-warm-line)]"
                    : quizSession.status === "in_progress"
                    ? "bg-[var(--qmu-success-soft)] text-[var(--qmu-success)] border-[var(--qmu-success-line)]"
                    : "bg-[var(--qmu-brand-soft)] text-[var(--qmu-brand-ink)] border-[var(--qmu-brand-line)]"
                }`}
              >
                {quizSession.status === "in_progress" && (
                  <span className="w-2 h-2 rounded-full bg-[var(--qmu-success-solid)] animate-pulse" />
                )}
                {quizSession.status === "lobby"
                  ? t("host.statusLobby")
                  : quizSession.status === "in_progress"
                  ? t("host.statusInProgress")
                  : t("host.statusFinished")}
              </span>
            </h1>
            <p className="text-xs font-semibold text-[var(--qmu-muted)] mt-0.5">
              {t("host.participantsCount")}:{" "}
              <strong className="qmu-mono text-[var(--qmu-fg)] font-extrabold">
                {participants.length}
              </strong>
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
          {quizSession.status === "lobby" && (
            <>
              <label
                title={t("host.shuffleHint")}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] hover:border-[var(--qmu-brand-line)] cursor-pointer transition-colors select-none"
              >
                <input
                  type="checkbox"
                  checked={shuffleQuestions}
                  onChange={(e) => setShuffleQuestions(e.target.checked)}
                  className="w-4 h-4 rounded accent-[var(--qmu-brand)] cursor-pointer"
                />
                <span className="text-xs font-bold text-[var(--qmu-fg-2)] flex items-center gap-1.5">
                  <Icon name="dice" className="w-4 h-4 text-[var(--qmu-brand-ink)]" />
                  {t("host.shuffle")}
                </span>
              </label>

              <button
                type="button"
                onClick={handleStartGame}
                disabled={actionLoading}
                className="qmu-btn-success px-6 sm:px-8 py-3 text-sm sm:text-base flex items-center gap-2.5"
              >
                <Icon name="play" className="w-5 h-5" />
                {t("host.start")}
              </button>
            </>
          )}

          {quizSession.status === "in_progress" && (
            <button
              type="button"
              onClick={handleFinishGame}
              disabled={actionLoading}
              className="qmu-btn-danger px-5 sm:px-6 py-3 text-sm flex items-center gap-2"
            >
              <Icon name="stop" className="w-5 h-5" />
              {t("host.finish")}
            </button>
          )}

          {quizSession.status === "finished" && (
            <Link
              href="/quizzes"
              className="qmu-btn-secondary px-5 py-2.5 text-sm inline-flex items-center gap-2"
            >
              {t("host.backToCatalog")}
            </Link>
          )}
        </div>
      </header>

      {/* VIEW 1: LOBBY */}
      {quizSession.status === "lobby" && (
        <main className="flex-1 max-w-7xl mx-auto w-full p-4 sm:p-6 flex flex-col lg:flex-row items-stretch lg:items-center gap-6 lg:gap-8 justify-center">
          {/* Join Instructions Card */}
          <div className="w-full lg:w-[440px] qmu-card p-6 sm:p-8 flex flex-col items-center text-center">
            <span className="qmu-display text-xs font-bold uppercase tracking-wider text-[var(--qmu-brand-ink)] mb-1">
              {t("host.joinFromDevice")}
            </span>

            {/* Huge PIN Display */}
            <button
              type="button"
              onClick={copyPin}
              title={t("host.clickToCopyPin")}
              className="qmu-tactile w-full bg-[var(--qmu-brand-soft)] border-2 border-[var(--qmu-brand-line)] hover:border-[var(--qmu-brand)] rounded-2xl py-5 px-4 my-4 cursor-pointer group text-center"
              style={{ boxShadow: "0 4px 0 var(--qmu-brand-line)" }}
            >
              <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--qmu-brand-ink)] block mb-1">
                {t("host.gamePin")}
              </span>
              <div className="qmu-mono text-5xl sm:text-6xl font-black tracking-[0.14em] text-[var(--qmu-brand-ink)] group-hover:scale-[1.03] transition-transform">
                {quizSession.pin_code}
              </div>
              <span className="text-[11px] text-[var(--qmu-muted)] font-bold inline-flex items-center justify-center gap-1 mt-2">
                {t("host.clickToCopy")}
                <Icon name="copy" className="w-3.5 h-3.5" />
              </span>
            </button>

            {/* QR Code (always crisp black-on-white so cameras scan reliably in dark theme too) */}
            {joinUrl && (
              <div
                className="p-4 rounded-2xl border-2 border-[var(--qmu-border)] my-2"
                style={{ backgroundColor: "#ffffff" }}
              >
                <QRCode value={joinUrl} size={176} bgColor="#ffffff" fgColor="#141824" />
              </div>
            )}

            <p className="text-xs font-semibold text-[var(--qmu-muted)] mt-3">
              {t("host.orOpenInBrowser")}{" "}
              <strong className="qmu-mono text-[var(--qmu-brand-ink)]">/join</strong>
            </p>

            <button
              type="button"
              onClick={copyJoinLink}
              className="qmu-btn-secondary mt-4 px-4 py-2 text-xs inline-flex items-center gap-1.5"
            >
              <Icon name="copy" className="w-3.5 h-3.5" />
              {t("host.copyLink")}
            </button>
          </div>

          {/* Joined Players Arena */}
          <div className="flex-1 w-full qmu-card p-6 sm:p-8 flex flex-col min-h-[420px] lg:h-[560px]">
            <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--qmu-border)] pb-4 mb-5">
              <div>
                <h2 className="qmu-display text-xl sm:text-2xl font-extrabold text-[var(--qmu-fg)]">
                  {t("host.participantsArea")}
                </h2>
                <p className="text-xs font-semibold text-[var(--qmu-muted)]">
                  {t("host.studentsJoining")}
                </p>
              </div>
              <div className="px-4 py-2 rounded-2xl bg-[var(--qmu-brand-soft)] border-2 border-[var(--qmu-brand-line)] text-[var(--qmu-brand-ink)] qmu-display font-extrabold text-base sm:text-lg flex items-center gap-2 shrink-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--qmu-success-solid)] animate-pulse" />
                {t("host.peopleCount", { count: participants.length })}
              </div>
            </div>

            {participants.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                <div className="w-20 h-20 rounded-full bg-[var(--qmu-brand-soft)] border-2 border-[var(--qmu-brand-line)] flex items-center justify-center text-[var(--qmu-brand-ink)] mb-4">
                  <Icon name="users" className="w-9 h-9" />
                </div>
                <h3 className="qmu-display text-lg font-bold text-[var(--qmu-fg)] mb-1">
                  {t("host.waiting")}
                </h3>
                <p className="text-xs font-semibold text-[var(--qmu-muted)] max-w-xs">
                  {t("host.waitingHint")}
                </p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto pr-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
                {participants.map((p) => {
                  const pAvatar = parseQuizAvatar(p.avatar_color, p.nickname);
                  return (
                    <div
                      key={p.id}
                      className="p-3 rounded-2xl bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] hover:border-[var(--qmu-brand-line)] flex items-center gap-3 transition-colors"
                    >
                      <QuizAvatar
                        avatarColor={p.avatar_color}
                        nickname={p.nickname}
                        size="lg"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="qmu-display font-bold text-sm text-[var(--qmu-fg)] truncate block">
                          {p.nickname}
                        </span>
                        <span className="text-[11px] font-semibold text-[var(--qmu-muted)] truncate block">
                          {pAvatar.character.name}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      )}

      {/* VIEW 2: IN PROGRESS (LIVE LEADERBOARD) */}
      {quizSession.status === "in_progress" && (
        <main className="flex-1 max-w-5xl mx-auto w-full p-4 sm:p-6 flex flex-col justify-between">
          <div className="qmu-card p-5 sm:p-8 flex-1 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--qmu-border)] pb-4 mb-5">
              <div>
                <h2 className="qmu-display text-xl sm:text-2xl font-extrabold text-[var(--qmu-fg)] flex items-center gap-2.5">
                  <span>{t("host.liveLeaderboard")}</span>
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--qmu-success-solid)] animate-pulse" />
                </h2>
                <p className="text-xs font-semibold text-[var(--qmu-muted)]">
                  {t("host.liveLeaderboardHint")}
                </p>
              </div>

              <div className="text-right">
                <span className="text-xs font-bold text-[var(--qmu-muted)] block">
                  {t("host.finishedLabel")}
                </span>
                <span className="qmu-mono text-sm font-extrabold text-[var(--qmu-brand-ink)]">
                  {t("host.finishedOfStudents", {
                    done: participants.filter((p) => p.is_finished).length,
                    total: participants.length,
                  })}
                </span>
              </div>
            </div>

            {/* Dynamic Rank List */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {sortedLeaderboard.map((p, idx) => {
                const maxScore = sortedLeaderboard[0]?.score || 1;
                const percentage = Math.min(100, Math.max(8, (p.score / (maxScore || 1)) * 100));
                const pAvatar = parseQuizAvatar(p.avatar_color, p.nickname);

                return (
                  <div
                    key={p.id}
                    className={`relative p-3.5 sm:p-4 rounded-2xl border-2 transition-all flex items-center justify-between gap-3 overflow-hidden ${
                      idx === 0
                        ? "bg-[var(--qmu-gold-soft)] border-[var(--qmu-gold-line)]"
                        : idx === 1
                        ? "bg-[var(--qmu-surface-2)] border-[var(--qmu-border-strong)]"
                        : idx === 2
                        ? "bg-[var(--qmu-warm-soft)] border-[var(--qmu-warm-line)]"
                        : "bg-[var(--qmu-surface)] border-[var(--qmu-border)]"
                    }`}
                  >
                    {/* Animated Score Bar Background */}
                    <div
                      className="absolute left-0 top-0 bottom-0 transition-all duration-500 pointer-events-none"
                      style={{
                        width: `${percentage}%`,
                        backgroundColor: "rgba(37, 99, 235, 0.11)",
                      }}
                    />

                    <div className="flex items-center gap-3 sm:gap-4 relative z-10 min-w-0">
                      {/* Rank badge */}
                      <span
                        className={`w-9 h-9 rounded-xl qmu-mono font-black text-sm flex items-center justify-center shrink-0 ${
                          idx === 0
                            ? "bg-[#f59e0b] text-[#141824]"
                            : idx === 1
                            ? "bg-[#cbd5e1] text-[#141824]"
                            : idx === 2
                            ? "bg-[#ea580c] text-white"
                            : "bg-[var(--qmu-surface-2)] border border-[var(--qmu-border)] text-[var(--qmu-muted)]"
                        }`}
                      >
                        {idx + 1}
                      </span>

                      {/* Avatar */}
                      <QuizAvatar
                        avatarColor={p.avatar_color}
                        nickname={p.nickname}
                        size="md"
                      />

                      {/* Nickname & streak */}
                      <div className="min-w-0">
                        <div className="qmu-display font-extrabold text-sm sm:text-base text-[var(--qmu-fg)] flex items-center gap-2 flex-wrap">
                          <span className="truncate">{p.nickname}</span>
                          <span className="text-xs font-semibold text-[var(--qmu-muted)] hidden sm:inline">
                            ({pAvatar.character.name})
                          </span>
                          {p.streak > 1 && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-[var(--qmu-warm-soft)] text-[var(--qmu-warm)] border border-[var(--qmu-warm-line)] inline-flex items-center gap-1">
                              <Icon name="flame" className="w-3 h-3" /> {p.streak}
                            </span>
                          )}
                          {p.is_finished && (
                            <span className="text-[10px] font-bold text-[var(--qmu-success)] bg-[var(--qmu-success-soft)] border border-[var(--qmu-success-line)] px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                              {t("host.finishedBadge")} <Icon name="check" className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-[var(--qmu-muted)]">
                          {t("host.correctOfAnswered", {
                            correct: p.correct_count,
                            answered: p.total_answered,
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Points */}
                    <div className="text-right relative z-10 shrink-0">
                      <div className="qmu-mono text-xl sm:text-2xl font-black text-[var(--qmu-brand-ink)]">
                        {p.score.toLocaleString(intlLocale)}
                      </div>
                      <span className="text-[11px] uppercase font-bold tracking-wider text-[var(--qmu-muted)]">
                        {t("quizPlay.pointsUnit")}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </main>
      )}

      {/* VIEW 3: FINISHED (PODIUM & STATS) */}
      {quizSession.status === "finished" && (
        <main className="flex-1 max-w-5xl mx-auto w-full p-4 sm:p-6 flex flex-col">
          {/* Subtabs */}
          <div className="flex items-center justify-center gap-2.5 mb-6">
            <button
              type="button"
              onClick={() => setActiveTab("podium")}
              className={`px-5 py-2.5 text-sm inline-flex items-center gap-2 ${
                activeTab === "podium" ? "qmu-btn-primary" : "qmu-btn-secondary"
              }`}
            >
              <Icon name="trophy" className="w-4 h-4" />
              {t("host.podium")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("questions")}
              className={`px-5 py-2.5 text-sm inline-flex items-center gap-2 ${
                activeTab === "questions" ? "qmu-btn-primary" : "qmu-btn-secondary"
              }`}
            >
              <Icon name="chart" className="w-4 h-4" />
              {t("host.analytics")}
            </button>
          </div>

          {activeTab === "podium" ? (
            <div className="qmu-card p-6 sm:p-8 flex-1 flex flex-col justify-center items-center">
              <h2 className="qmu-display text-2xl sm:text-3xl font-extrabold text-[var(--qmu-fg)] mb-8 sm:mb-10 text-center flex items-center justify-center gap-2.5 flex-wrap">
                <Icon name="sparkles" className="w-6 h-6 text-[var(--qmu-gold)]" />
                <span>{t("host.congrats")}</span>
                <Icon name="sparkles" className="w-6 h-6 text-[var(--qmu-gold)]" />
              </h2>

              {/* 3D Podium Graphic */}
              <div className="w-full max-w-2xl flex items-end justify-center gap-3 sm:gap-5 pt-4 pb-2">
                {/* 2nd Place (Silver) */}
                <div className="flex-1 flex flex-col items-center min-w-0">
                  {sortedLeaderboard[1] && (
                    <div className="text-center mb-3 flex flex-col items-center">
                      <QuizAvatar
                        avatarColor={sortedLeaderboard[1].avatar_color}
                        nickname={sortedLeaderboard[1].nickname}
                        size="xl"
                        className="mb-2 ring-4 ring-[#94a3b8]"
                      />
                      <div className="qmu-display font-bold text-sm text-[var(--qmu-fg)] truncate max-w-[120px]">
                        {sortedLeaderboard[1].nickname}
                      </div>
                      <div className="qmu-mono text-xs font-bold text-[var(--qmu-muted)]">
                        {t("host.points", { count: sortedLeaderboard[1].score })}
                      </div>
                    </div>
                  )}
                  <div
                    className="w-full h-36 sm:h-40 rounded-t-3xl border-2 border-b-0 flex flex-col items-center justify-center qmu-display font-black text-3xl"
                    style={{
                      backgroundColor: "#cbd5e1",
                      borderColor: "#94a3b8",
                      color: "#1e293b",
                      boxShadow: "inset 0 6px 0 rgba(255, 255, 255, 0.45)",
                    }}
                  >
                    <Icon name="medal" className="w-7 h-7 mb-1" />
                    <span className="qmu-mono text-xl">2</span>
                  </div>
                </div>

                {/* 1st Place (Gold) */}
                <div className="flex-1 flex flex-col items-center min-w-0">
                  {sortedLeaderboard[0] && (
                    <div className="text-center mb-3 flex flex-col items-center">
                      <span className="block mb-1 text-[var(--qmu-gold)]">
                        <Icon name="crown" className="w-8 h-8" />
                      </span>
                      <QuizAvatar
                        avatarColor={sortedLeaderboard[0].avatar_color}
                        nickname={sortedLeaderboard[0].nickname}
                        size="xl"
                        className="mb-2 ring-4 ring-[#f59e0b]"
                      />
                      <div className="qmu-display font-extrabold text-base text-[var(--qmu-fg)] truncate max-w-[140px]">
                        {sortedLeaderboard[0].nickname}
                      </div>
                      <div className="qmu-mono text-sm font-extrabold text-[var(--qmu-gold)]">
                        {t("host.points", { count: sortedLeaderboard[0].score })}
                      </div>
                    </div>
                  )}
                  <div
                    className="w-full h-52 sm:h-56 rounded-t-3xl border-2 border-b-0 flex flex-col items-center justify-center qmu-display font-black text-4xl"
                    style={{
                      backgroundColor: "#fbbf24",
                      borderColor: "#d97706",
                      color: "#451a03",
                      boxShadow: "inset 0 6px 0 rgba(255, 255, 255, 0.45)",
                    }}
                  >
                    <Icon name="medal" className="w-8 h-8 mb-1" />
                    <span className="qmu-mono text-2xl">1</span>
                  </div>
                </div>

                {/* 3rd Place (Bronze) */}
                <div className="flex-1 flex flex-col items-center min-w-0">
                  {sortedLeaderboard[2] && (
                    <div className="text-center mb-3 flex flex-col items-center">
                      <QuizAvatar
                        avatarColor={sortedLeaderboard[2].avatar_color}
                        nickname={sortedLeaderboard[2].nickname}
                        size="xl"
                        className="mb-2 ring-4 ring-[#f97316]"
                      />
                      <div className="qmu-display font-bold text-sm text-[var(--qmu-fg)] truncate max-w-[120px]">
                        {sortedLeaderboard[2].nickname}
                      </div>
                      <div className="qmu-mono text-xs font-bold text-[var(--qmu-muted)]">
                        {t("host.points", { count: sortedLeaderboard[2].score })}
                      </div>
                    </div>
                  )}
                  <div
                    className="w-full h-24 sm:h-28 rounded-t-3xl border-2 border-b-0 flex flex-col items-center justify-center qmu-display font-black text-3xl"
                    style={{
                      backgroundColor: "#fdba74",
                      borderColor: "#ea580c",
                      color: "#431407",
                      boxShadow: "inset 0 6px 0 rgba(255, 255, 255, 0.4)",
                    }}
                  >
                    <Icon name="medal" className="w-6 h-6 mb-1" />
                    <span className="qmu-mono text-xl">3</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Questions Analytics View */
            <div className="qmu-card p-5 sm:p-8 space-y-4">
              <h3 className="qmu-display text-xl font-extrabold text-[var(--qmu-fg)] mb-2">
                {t("host.accuracyByQuestion")}
              </h3>

              {stats?.question_stats?.map((qStat, idx) => {
                const total = qStat.total_answers || 0;
                const correct = qStat.correct_answers || 0;
                const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;

                return (
                  <div
                    key={qStat.question_id}
                    className="p-4 rounded-2xl bg-[var(--qmu-surface-2)] border-2 border-[var(--qmu-border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="px-2 min-w-[28px] h-6 rounded-lg bg-[var(--qmu-brand)] text-white qmu-mono font-bold text-xs flex items-center justify-center">
                          #{idx + 1}
                        </span>
                        {qStat.avg_time ? (
                          <span className="text-xs font-semibold text-[var(--qmu-muted)]">
                            {t("host.avgTime", { seconds: qStat.avg_time })}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-sm font-semibold text-[var(--qmu-fg)]">
                        <MathRender latex={qStat.question_text} />
                      </div>
                    </div>

                    <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-end shrink-0">
                      <div className="text-right">
                        <span className="text-xs font-semibold text-[var(--qmu-muted)] block">
                          {t("host.correctOfTotal", { correct, total })}
                        </span>
                        <span
                          className={`qmu-mono text-lg font-black ${
                            accuracy >= 70
                              ? "text-[var(--qmu-success)]"
                              : accuracy >= 40
                              ? "text-[var(--qmu-gold)]"
                              : "text-[var(--qmu-danger)]"
                          }`}
                        >
                          {accuracy}%
                        </span>
                      </div>

                      <div className="w-28 bg-[var(--qmu-surface-3)] border border-[var(--qmu-border)] h-3 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            accuracy >= 70
                              ? "bg-[var(--qmu-success-solid)]"
                              : accuracy >= 40
                              ? "bg-[var(--qmu-gold-solid)]"
                              : "bg-[var(--qmu-danger-solid)]"
                          }`}
                          style={{ width: `${accuracy}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </main>
      )}
    </div>
  );
}

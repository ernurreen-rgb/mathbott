"use client";
import Icon from "@/components/ui/Icon";

import { useEffect, useState, use } from "react";
import Image from "next/image";
import Link from "next/link";
import { apiPath } from "@/lib/api";
import { useQuizPlayer } from "@/lib/use-quiz-player";
import {
  QuizAvatar,
  QuizAvatarPicker,
  parseQuizAvatar,
} from "@/components/quiz/QuizAvatar";
import MathRender from "@/components/ui/MathRender";
import ComparisonTableView from "@/components/student/ComparisonTableView";
import StudentMathAnswerInput from "@/components/student/StudentMathAnswerInput";
import { hasEmptyMcqOptionTexts, parseComparisonTask } from "@/lib/comparison-task";
import toast from "react-hot-toast";
import { completeQuizParticipant } from "@/lib/api/quizzes";
import { useI18n } from "@/lib/i18n/provider";
import SoloSummary from "./_components/SoloSummary";
import type { Translate } from "@/lib/i18n/translate";

interface PageProps {
  params: Promise<{ sessionId: string }>;
}

// High-contrast Qarqyn game tiles (each verified >= 5:1 against #ffffff).
const MCQ_THEMES = [
  { id: "A", bg: "#2563eb", edge: "#1d4ed8", icon: "triangle" },
  { id: "B", bg: "#be123c", edge: "#881337", icon: "diamond" },
  { id: "C", bg: "#c2410c", edge: "#7c2d12", icon: "circle" },
  { id: "D", bg: "#15803d", edge: "#14532d", icon: "square" },
  { id: "E", bg: "#6d28d9", edge: "#4c1d95", icon: "star" },
  { id: "F", bg: "#0369a1", edge: "#0c4a6e", icon: "sparkles" },
] as const;

function formatQuizCorrectAnswer(
  question: { question_type: string; options?: Array<{ id: string; text: string }> } | null | undefined,
  rawAnswer: string,
  t: Translate
): string {
  const trimmed = rawAnswer.trim();
  if (!trimmed || !question) return trimmed;
  if (question.question_type === "tf") {
    const upper = trimmed.toUpperCase();
    if (upper === "A" || upper === "TRUE" || upper === "1") return `\\text{${t("quizPlay.true")} (True)}`;
    if (upper === "B" || upper === "FALSE" || upper === "0") return `\\text{${t("quizPlay.false")} (False)}`;
  }
  if (
    (question.question_type === "mcq" || question.question_type === "multi_select") &&
    Array.isArray(question.options) &&
    question.options.length > 0
  ) {
    const parts = trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const mapped = parts.map((part) => {
      const option = question.options?.find((opt) => opt.id.toUpperCase() === part.toUpperCase());
      return option?.text?.trim() || part;
    });
    if (mapped.length > 0) return mapped.join(",\\; ");
  }
  return trimmed;
}

export default function PlayQuizPage({ params }: PageProps) {
  const resolvedParams = use(params);
  const rawSessionId = Number(resolvedParams.sessionId);
  const sessionId = Number.isInteger(rawSessionId) && rawSessionId > 0 ? rawSessionId : 0;

  const game = useQuizPlayer(sessionId);
  const { t, intlLocale } = useI18n();
  const {
    credentials,
    progress,
    sessionData,
    loading,
    submitting,
    rank,
    timeLeft,
    submitAnswer,
    updateAvatar,
  } = game;
  const participantId = credentials?.participantId;
  const nickname = progress?.participant.nickname || credentials?.nickname || "";
  const avatarColor =
    progress?.participant.avatar_color || credentials?.avatarColor || "#2563eb:fox";
  const currentQIndex = progress?.current_question_index || 0;
  const questionCount = progress?.question_count || 0;
  const timerTotal = progress?.current_question?.time_limit_seconds || 30;
  const lastResult = progress?.result || null;
  const isAnswered = !!lastResult;
  const totalScore = progress?.participant.score || 0;
  const streak = progress?.participant.streak || 0;
  const correctCount = progress?.participant.correct_count || 0;
  // The last answer finishes the player on the server; show its feedback before the summary.
  const showFinalAnswerFeedback =
    game.reviewingFinalAnswer && progress?.status === "in_progress" && isAnswered;
  const isFinished =
    !showFinalAnswerFeedback &&
    (progress?.status === "finished" || !!progress?.participant.is_finished);
  const isAllAnswered = questionCount > 0 && currentQIndex >= questionCount;

  useEffect(() => {
    if (
      isAllAnswered &&
      progress?.status === "in_progress" &&
      credentials?.token &&
      participantId &&
      !progress?.participant.is_finished
    ) {
      void completeQuizParticipant(sessionId, participantId, { participantToken: credentials.token });
    }
  }, [isAllAnswered, progress?.status, credentials?.token, participantId, progress?.participant.is_finished, sessionId]);

  const [selectedMulti, setSelectedMulti] = useState<string[]>([]);
  const [inputAnswer, setInputAnswer] = useState("");
  const [editingAvatar, setEditingAvatar] = useState(false);

  useEffect(() => {
    setSelectedMulti([]);
    setInputAnswer("");
  }, [currentQIndex]);

  const handleNextQuestion = () => void game.advance();

  const handleMultiSubmit = () => {
    if (selectedMulti.length === 0) {
      toast.error(t("quizPlay.pickAtLeastOne"));
      return;
    }
    submitAnswer([...selectedMulti].sort().join(","));
  };

  const toggleMultiOption = (optId: string) => {
    setSelectedMulti((prev) =>
      prev.includes(optId) ? prev.filter((id) => id !== optId) : [...prev, optId]
    );
  };

  if (loading || (credentials && !progress && !game.error)) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center px-4">
        <div role="status" className="text-center">
          <div
            className="mx-auto mb-3 h-12 w-12 animate-spin rounded-full border-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
          <p className="text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
            {t("quizPlay.gameLoading")}
          </p>
        </div>
      </div>
    );
  }

  // If student opened directly without joining first
  if (!participantId) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center p-4">
        <div className="qmu-card w-full max-w-sm p-8 text-center">
          <h2 className="qmu-display mb-2 text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
            {t("quizPlay.joinTitle")}
          </h2>
          <p className="mb-6 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
            {t("quizPlay.joinBody")}
          </p>
          <Link
            href={`/join?pin=${sessionData?.pin_code || ""}`}
            className="qmu-btn-primary block w-full px-6 py-3 text-center text-sm"
          >
            {t("quizPlay.goToJoin")}
          </Link>
        </div>
      </div>
    );
  }

  const myParsedAvatar = parseQuizAvatar(avatarColor, nickname);
  const lobbyParticipants = sessionData?.participants || (progress?.participant ? [progress.participant] : []);

  // STATE A: LOBBY (WAITING FOR HOST TO START)
  if (sessionData?.status === "lobby") {
    return (
      <div className="qmu-page flex min-h-screen flex-col items-center justify-center p-4 sm:p-6 select-none">
        <div className="grid w-full max-w-4xl grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Left Card: Student's Own Hero Card & Avatar Customizer */}
          <div className="qmu-card flex flex-col items-center p-6 text-center sm:p-8 lg:col-span-5">
            <div className="relative mb-3">
              <QuizAvatar
                avatarColor={avatarColor}
                nickname={nickname}
                size="2xl"
                className="shadow-md"
              />
              <span
                className="qmu-display absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-extrabold shadow-sm"
                style={{
                  backgroundColor: "var(--qmu-brand)",
                  color: "var(--qmu-brand-fg)",
                }}
              >
                {myParsedAvatar.character.name}
              </span>
            </div>

            <h2 className="qmu-display mt-2 mb-1.5 text-2xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
              {nickname}
            </h2>
            <span
              className="qmu-display mb-4 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wider"
              style={{
                backgroundColor: "var(--qmu-success-soft)",
                color: "var(--qmu-success)",
                border: "1.5px solid var(--qmu-success-line)",
              }}
            >
              <Icon name="check" size={14} /> {t("quizPlay.ready")}
            </span>

            {/* Toggle Avatar Customizer */}
            <button
              type="button"
              onClick={() => setEditingAvatar((prev) => !prev)}
              className="qmu-btn-secondary mb-5 inline-flex items-center gap-1.5 px-4 py-2 text-xs"
            >
              <Icon name="palette" size={14} />
              <span>{editingAvatar ? t("quizPlay.avatarDone") : t("quizPlay.changeAvatar")}</span>
            </button>

            {editingAvatar && (
              <div
                className="mb-5 w-full rounded-2xl p-4"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  border: "2px solid var(--qmu-border)",
                }}
              >
                <QuizAvatarPicker
                  value={myParsedAvatar.encoded}
                  nickname={nickname}
                  compact
                  onChange={(nextAvatar) => {
                    void updateAvatar(nextAvatar);
                  }}
                />
              </div>
            )}

            <div
              className="mb-4 w-full rounded-2xl p-4"
              style={{
                backgroundColor: "var(--qmu-brand-soft)",
                border: "2px solid var(--qmu-brand-line)",
              }}
            >
              <div
                className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--qmu-surface)", color: "var(--qmu-brand-ink)" }}
              >
                <Icon name="loader" className="h-4 w-4 animate-spin" />
              </div>
              <h3 className="qmu-display mb-1 text-sm font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                {t("quizPlay.waitTeacher")}
              </h3>
              <p className="text-xs font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
                {t("quizPlay.waitBody")}
              </p>
            </div>

            <div className="text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
              {t("quizPlay.pinLabel")}{" "}
              <strong className="qmu-mono text-sm font-bold" style={{ color: "var(--qmu-brand-ink)" }}>
                {sessionData.pin_code}
              </strong>
            </div>
          </div>

          {/* Right Card: Live Joined Classmates Arena */}
          <div className="qmu-card flex min-h-[380px] flex-col p-6 sm:p-8 lg:col-span-7">
            <div
              className="mb-5 flex flex-wrap items-center justify-between gap-3 pb-4"
              style={{ borderBottom: "1.5px solid var(--qmu-surface-2)" }}
            >
              <div>
                <h3 className="qmu-display text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {t("quizPlay.lobbyTitle")}
                </h3>
                <p className="text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("quizPlay.lobbyHint")}
                </p>
              </div>
              <div
                className="qmu-display inline-flex items-center gap-2 rounded-2xl px-3.5 py-1.5 text-sm font-extrabold"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  border: "2px solid var(--qmu-brand-line)",
                  color: "var(--qmu-brand-ink)",
                }}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full animate-pulse"
                  style={{ backgroundColor: "var(--qmu-success-solid)" }}
                />
                <span>{t("quizPlay.playersCount", { count: lobbyParticipants.length })}</span>
              </div>
            </div>

            <div className="grid max-h-[420px] grid-cols-1 content-start gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
              {lobbyParticipants.map((p) => {
                const isMe = p.id === participantId;
                const pAvatar = parseQuizAvatar(p.avatar_color, p.nickname);
                return (
                  <div
                    key={p.id}
                    className="flex items-center gap-3 rounded-2xl p-3 transition-colors"
                    style={
                      isMe
                        ? {
                            backgroundColor: "var(--qmu-brand-soft)",
                            border: "2px solid var(--qmu-brand)",
                            boxShadow: "0 3px 0 var(--qmu-brand-line)",
                          }
                        : {
                            backgroundColor: "var(--qmu-surface-2)",
                            border: "2px solid var(--qmu-border)",
                          }
                    }
                  >
                    <QuizAvatar avatarColor={p.avatar_color} nickname={p.nickname} size="lg" />
                    <div className="min-w-0 flex-1 text-left">
                      <div className="flex items-center gap-1.5">
                        <span className="qmu-display truncate text-sm font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                          {p.nickname}
                        </span>
                        {isMe && (
                          <span
                            className="qmu-display shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase"
                            style={{
                              backgroundColor: "var(--qmu-brand)",
                              color: "var(--qmu-brand-fg)",
                            }}
                          >
                            {t("quizPlay.you")}
                          </span>
                        )}
                      </div>
                      <span className="block truncate text-[11px] font-semibold" style={{ color: "var(--qmu-muted)" }}>
                        {pAvatar.character.name}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // STATE C: FINISHED (PLAYER SUMMARY)
  if (progress && (isFinished || (!showFinalAnswerFeedback && isAllAnswered))) {
    const accuracy = questionCount > 0 ? Math.round((correctCount / questionCount) * 100) : 0;
    const solo = sessionData?.mode === "solo";

    return (
      <div className="qmu-page flex min-h-screen flex-col items-center justify-center p-4 sm:p-6 text-center select-none">
        <div className="qmu-card flex w-full max-w-md flex-col items-center p-6 sm:p-8">
          <div className="relative mb-3">
            <div
              className="rounded-3xl p-1"
              style={{
                border: "3px solid var(--qmu-gold-solid)",
                boxShadow: "0 4px 0 var(--qmu-gold-line)",
              }}
            >
              <QuizAvatar avatarColor={avatarColor} nickname={nickname} size="xl" />
            </div>
            <span className="absolute -top-2 -right-2 text-2xl" style={{ color: "var(--qmu-gold-solid)" }}>
              <Icon name="sparkles" />
            </span>
          </div>
          <h1 className="qmu-display mb-1 text-2xl sm:text-3xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
            {t("quizPlay.greatResult")}
          </h1>
          <p className="mb-6 text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
            {t("quizPlay.finished")}
          </p>

          {solo && <SoloSummary quizId={sessionData?.quiz_id} sessionId={sessionId} />}

          {/* Rank Badge: a solo game has one player, so no place to show. */}
          {rank && !solo && (
            <div
              className="mb-6 w-full rounded-2xl p-4"
              style={{
                backgroundColor: "var(--qmu-gold-soft)",
                border: "2px solid var(--qmu-gold-line)",
              }}
            >
              <span
                className="qmu-display mb-0.5 block text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: "var(--qmu-gold)" }}
              >
                {t("quizPlay.yourPlace")}
              </span>
              <div
                className="qmu-display inline-flex items-center justify-center gap-2 text-3xl font-extrabold"
                style={{ color: "var(--qmu-gold)" }}
              >
                <Icon name="trophy" size={26} />
                <span>{t("quizPlay.rankPlace", { rank })}</span>
              </div>
            </div>
          )}

          {/* Stats Grid */}
          <div className="mb-5 grid w-full grid-cols-2 gap-3">
            <div
              className="rounded-2xl p-4 text-center"
              style={{
                backgroundColor: "var(--qmu-surface-2)",
                border: "2px solid var(--qmu-border)",
              }}
            >
              <span
                className="qmu-display mb-1 block text-[11px] font-extrabold uppercase"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("quizPlay.totalScore")}
              </span>
              <span className="qmu-mono text-2xl font-bold" style={{ color: "var(--qmu-brand-ink)" }}>
                {totalScore.toLocaleString(intlLocale)}
              </span>
            </div>
            <div
              className="rounded-2xl p-4 text-center"
              style={{
                backgroundColor: "var(--qmu-surface-2)",
                border: "2px solid var(--qmu-border)",
              }}
            >
              <span
                className="qmu-display mb-1 block text-[11px] font-extrabold uppercase"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("quizPlay.accuracy")}
              </span>
              <span className="qmu-mono text-2xl font-bold" style={{ color: "var(--qmu-success)" }}>
                {accuracy}%
              </span>
            </div>
          </div>

          <div className="mb-6 text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
            {t("quizPlay.correctAnswers")}:{" "}
            <strong className="qmu-mono" style={{ color: "var(--qmu-fg)" }}>
              {correctCount} / {questionCount}
            </strong>
          </div>

          <Link
            href={`/quiz/review/${sessionId}?participant=${participantId}`}
            className="qmu-btn-primary mb-3 block w-full py-3.5 text-center text-sm"
          >
            {t("quizPlay.mistakesReview")}
          </Link>
          <Link
            href="/quiz/history"
            className="mb-4 text-sm font-bold hover:underline"
            style={{ color: "var(--qmu-brand-ink)" }}
          >
            {t("quizPlay.myGamesSave")}
          </Link>
          <Link
            href="/quizzes"
            className="qmu-btn-secondary block w-full py-3 text-center text-sm"
          >
            {t("quizPlay.backToCatalog")}
          </Link>
        </div>
      </div>
    );
  }

  // STATE B: IN-GAME QUESTION
  const currentQ = progress?.current_question;
  if (!currentQ) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center p-6">
        <div className="qmu-card w-full max-w-sm p-7 text-center space-y-4">
          <p className="text-sm font-bold" style={{ color: "var(--qmu-fg-2)" }}>
            {game.error || t("quizPlay.questionLoading")}
          </p>
          <button
            type="button"
            onClick={() => void game.refresh()}
            className="qmu-btn-primary w-full px-4 py-2.5 text-sm"
          >
            {t("quizPlay.reload")}
          </button>
          <Link
            className="block text-sm font-bold hover:underline"
            style={{ color: "var(--qmu-brand-ink)" }}
            href="/join"
          >
            {t("quizPlay.rejoin")}
          </Link>
        </div>
      </div>
    );
  }

  const timerPercent = timerTotal > 0 ? (timeLeft / timerTotal) * 100 : 0;
  const timerColor =
    timerPercent > 50
      ? "var(--qmu-success-solid)"
      : timerPercent > 20
        ? "var(--qmu-gold-solid)"
        : "var(--qmu-danger-solid)";

  return (
    <div className="qmu-page flex min-h-screen flex-col justify-between select-none">
      {/* Top Header Bar */}
      <header
        className="sticky top-0 z-30 flex items-center justify-between px-4 py-3"
        style={{
          backgroundColor: "var(--qmu-surface)",
          borderBottom: "2px solid var(--qmu-border)",
        }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <QuizAvatar avatarColor={avatarColor} nickname={nickname} size="sm" />
          <div className="min-w-0">
            <span className="qmu-mono block text-xs font-bold" style={{ color: "var(--qmu-fg)" }}>
              {t("quizPlay.questionOf", { n: currentQIndex + 1, total: questionCount })}
            </span>
            <span className="block truncate text-[11px] font-semibold" style={{ color: "var(--qmu-muted)" }}>
              {nickname}
            </span>
          </div>
        </div>

        {/* Streak & Current Score */}
        <div className="flex items-center gap-3 shrink-0">
          {streak > 1 && (
            <div
              className="qmu-display inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold animate-pulse"
              style={{
                backgroundColor: "var(--qmu-warm-soft)",
                border: "1.5px solid var(--qmu-warm-line)",
                color: "var(--qmu-warm)",
              }}
            >
              <Icon name="flame" size={14} /> {streak}x
            </div>
          )}

          <div
            className="rounded-xl px-3 py-1 text-right"
            style={{
              backgroundColor: "var(--qmu-brand-soft)",
              border: "1.5px solid var(--qmu-brand-line)",
            }}
          >
            <span className="qmu-mono block text-base font-bold leading-tight" style={{ color: "var(--qmu-brand-ink)" }}>
              {totalScore.toLocaleString(intlLocale)}
            </span>
            <span
              className="qmu-display block text-[9px] font-extrabold uppercase tracking-wider"
              style={{ color: "var(--qmu-muted)" }}
            >
              {t("quizPlay.pointsUnit")}
            </span>
          </div>
        </div>
      </header>

      {game.error && (
        <div
          role="alert"
          className="px-4 py-3 text-center text-sm font-bold"
          style={{
            backgroundColor: "var(--qmu-danger-soft)",
            borderBottom: "2px solid var(--qmu-danger-line)",
            color: "var(--qmu-danger)",
          }}
        >
          <p>{game.error}</p>
          <button
            type="button"
            disabled={submitting}
            onClick={
              isAnswered
                ? () => void game.advance()
                : game.hasPendingAnswer
                  ? game.retryAnswer
                  : () => void game.refresh()
            }
            className="qmu-btn-primary mt-2 px-4 py-1.5 text-xs disabled:opacity-50"
          >
            {isAnswered || game.hasPendingAnswer ? t("quizPlay.resend") : t("quizPlay.reload")}
          </button>
        </div>
      )}

      {/* Animated Timer Progress Bar */}
      <div className="h-2.5 w-full overflow-hidden" style={{ backgroundColor: "var(--qmu-surface-2)" }}>
        <div
          className={`h-full rounded-r-full transition-all duration-1000 ease-linear ${
            timerPercent <= 20 ? "animate-pulse" : ""
          }`}
          style={{ width: `${timerPercent}%`, backgroundColor: timerColor }}
        />
      </div>

      {/* Main Content Area */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 min-w-0 flex-col justify-between p-4">
        {/* Question Text Box */}
        <div className="my-auto py-4">
          <div className="qmu-card min-w-0 space-y-4 p-6 text-center sm:p-8">
            <div
              className="min-w-0 text-lg font-bold leading-relaxed sm:text-2xl"
              style={{ color: "var(--qmu-fg)" }}
            >
              {(() => {
                const comparisonParts = parseComparisonTask(currentQ.question_text);
                return comparisonParts ? (
                  <ComparisonTableView parts={comparisonParts} className="text-left" />
                ) : (
                  <MathRender latex={currentQ.question_text} />
                );
              })()}
            </div>
            {currentQ.image_filename && (
              <div className="flex justify-center">
                <Image
                  src={apiPath(`images/${currentQ.image_filename}`)}
                  alt={t("quizPlay.questionImage")}
                  width={1280}
                  height={720}
                  unoptimized
                  className="qm-image-backdrop max-h-64 w-auto max-w-full rounded-2xl object-contain"
                  style={{ border: "2px solid var(--qmu-border)" }}
                />
              </div>
            )}
          </div>
        </div>

        {/* IF ANSWERED: INSTANT FEEDBACK CARD */}
        {isAnswered && lastResult && (
          <div
            className="mb-4 rounded-3xl p-6 text-center"
            style={
              lastResult.is_correct
                ? {
                    backgroundColor: "var(--qmu-success-soft)",
                    border: "2px solid var(--qmu-success-line)",
                    color: "var(--qmu-success)",
                    boxShadow: "0 4px 0 var(--qmu-success-line)",
                  }
                : {
                    backgroundColor: "var(--qmu-danger-soft)",
                    border: "2px solid var(--qmu-danger-line)",
                    color: "var(--qmu-danger)",
                    boxShadow: "0 4px 0 var(--qmu-danger-line)",
                  }
            }
          >
            <div className="mb-2 text-4xl">
              {lastResult.is_correct ? <Icon name="sparkles" /> : <Icon name="closeCircle" />}
            </div>
            <h3 className="qmu-display mb-1 text-2xl font-extrabold">
              {lastResult.is_correct ? t("quizPlay.correctGreat") : t("quizPlay.wrongAnswer")}
            </h3>

            {lastResult.points_awarded > 0 && (
              <div className="qmu-mono mb-2 text-lg font-bold" style={{ color: "var(--qmu-gold)" }}>
                {t("quizPlay.pointsAwarded", { count: lastResult.points_awarded })}
              </div>
            )}

            {!lastResult.is_correct && lastResult.correct_answer && (
              <div
                className="my-3 flex flex-wrap items-center justify-center gap-2 rounded-2xl p-3 text-xs sm:text-sm font-semibold"
                style={{
                  backgroundColor: "var(--qmu-surface)",
                  border: "2px solid var(--qmu-border)",
                  color: "var(--qmu-fg)",
                }}
              >
                <span className="qmu-display font-extrabold">{t("quizPlay.correctAnswerLabel")}</span>
                <MathRender inline latex={formatQuizCorrectAnswer(currentQ, lastResult.correct_answer, t)} />
              </div>
            )}

            {lastResult.explanation && (
              <div className="mx-auto my-2 max-w-md text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
                <MathRender latex={lastResult.explanation} />
              </div>
            )}

            <button
              type="button"
              onClick={handleNextQuestion}
              disabled={submitting}
              className="qmu-btn-primary mt-4 inline-flex items-center justify-center gap-2 px-8 py-3 text-sm disabled:opacity-50"
            >
              <span>{t("quizPlay.nextQuestion")}</span>
              <Icon name="arrowRight" size={16} />
            </button>
          </div>
        )}

        {/* IF NOT ANSWERED: ANSWER OPTIONS INTERFACE */}
        {!isAnswered && (
          <div className="w-full pb-4">
            {/* 1. MCQ (Tactile 3D colorful game tiles) */}
            {currentQ.question_type === "mcq" && (() => {
              const labelOnly = hasEmptyMcqOptionTexts(currentQ.options);
              return (
                <div className={labelOnly ? "grid grid-cols-2 sm:grid-cols-4 gap-3" : "grid grid-cols-1 sm:grid-cols-2 gap-3"}>
                  {currentQ.options?.map((opt, idx) => {
                    const theme = MCQ_THEMES[idx % MCQ_THEMES.length];
                    return (
                      <button
                        type="button"
                        key={opt.id}
                        onClick={() => submitAnswer(opt.id)}
                        disabled={submitting}
                        className={`qmu-tactile flex h-24 sm:h-28 items-center rounded-2xl p-4 font-extrabold text-white transition-transform disabled:opacity-55 ${
                          labelOnly ? "justify-center gap-3 text-2xl" : "gap-4 text-left text-base"
                        }`}
                        style={{
                          backgroundColor: theme.bg,
                          boxShadow: `0 5px 0 ${theme.edge}`,
                        }}
                      >
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                          style={{ backgroundColor: "rgba(0, 0, 0, 0.2)" }}
                        >
                          <Icon name={theme.icon} size={20} />
                        </span>
                        {labelOnly ? (
                          <span className="qmu-display font-extrabold">{opt.id}</span>
                        ) : (
                          <div className="max-h-full flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                            <MathRender latex={opt.text} inline />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {/* 2. TRUE / FALSE (2 tactile game tiles) */}
            {currentQ.question_type === "tf" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => submitAnswer("A")}
                  disabled={submitting}
                  className="qmu-display qmu-tactile flex h-28 items-center justify-center gap-3 rounded-2xl text-xl font-extrabold text-white disabled:opacity-55"
                  style={{
                    backgroundColor: "var(--qmu-brand)",
                    boxShadow: "0 5px 0 var(--qmu-brand-edge)",
                  }}
                >
                  <Icon name="check" size={24} />
                  <span>{t("quizPlay.true")} (True)</span>
                </button>
                <button
                  type="button"
                  onClick={() => submitAnswer("B")}
                  disabled={submitting}
                  className="qmu-display qmu-tactile flex h-28 items-center justify-center gap-3 rounded-2xl text-xl font-extrabold text-white disabled:opacity-55"
                  style={{
                    backgroundColor: "var(--qmu-warm-solid)",
                    boxShadow: "0 5px 0 var(--qmu-warm-edge)",
                  }}
                >
                  <Icon name="close" size={24} />
                  <span>{t("quizPlay.false")} (False)</span>
                </button>
              </div>
            )}

            {/* 3. MULTI-SELECT */}
            {currentQ.question_type === "multi_select" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {currentQ.options?.map((opt) => {
                    const isSelected = selectedMulti.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isSelected}
                        data-state={isSelected ? "selected" : "idle"}
                        onClick={() => toggleMultiOption(opt.id)}
                        className="qmu-choice flex min-h-[70px] items-center gap-3 p-4 text-left text-sm font-bold"
                      >
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 text-xs font-bold"
                          style={
                            isSelected
                              ? {
                                  backgroundColor: "var(--qmu-brand)",
                                  borderColor: "var(--qmu-brand)",
                                  color: "#ffffff",
                                }
                              : {
                                  backgroundColor: "var(--qmu-surface)",
                                  borderColor: "var(--qmu-border-strong)",
                                  color: "transparent",
                                }
                          }
                        >
                          <Icon name="check" size={14} />
                        </span>
                        <div className="flex-1" style={{ color: "var(--qmu-fg)" }}>
                          <MathRender latex={opt.text} inline />
                        </div>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleMultiSubmit}
                  disabled={submitting || selectedMulti.length === 0}
                  className="qmu-btn-primary w-full py-4 text-base disabled:opacity-50"
                >
                  {t("quizPlay.confirmMulti", { count: selectedMulti.length })}
                </button>
              </div>
            )}

            {/* 4. OPEN INPUT (Numeric / Math Formula) */}
            {currentQ.question_type === "input" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!submitting && inputAnswer.trim()) {
                    submitAnswer(inputAnswer.trim());
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !submitting && inputAnswer.trim()) {
                    e.preventDefault();
                    submitAnswer(inputAnswer.trim());
                  }
                }}
                className="qmu-card space-y-4 p-5"
              >
                <StudentMathAnswerInput
                  value={inputAnswer}
                  onChange={setInputAnswer}
                  disabled={submitting}
                  placeholder={t("quizPlay.mathPlaceholder")}
                  autoFocus
                />

                <button
                  type="submit"
                  disabled={submitting || !inputAnswer.trim()}
                  className="qmu-display qmu-tactile inline-flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-base font-extrabold text-white disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--qmu-success-solid)",
                    boxShadow: "0 4px 0 var(--qmu-success-edge)",
                  }}
                >
                  <span>{t("quizPlay.submitAnswer")}</span>
                  <Icon name="rocket" size={18} />
                </button>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

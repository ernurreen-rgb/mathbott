"use client";

import { useCallback, useEffect, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import Link from "next/link";
import Icon from "@/components/ui/Icon";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { getQuizProgress, getUserQuizHistory } from "@/lib/api/quizzes";
import { listQuizPlayers, saveQuizPlayer } from "@/lib/quiz-player-storage";
import { QUIZ_RESULTS_LINKED, syncGuestQuizResults } from "@/lib/quiz-guest-sync";
import type { QuizPlayerCredentials } from "@/types/quiz";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

type HistoryItem = {
  sessionId: number;
  participantId: number;
  title: string;
  score: number;
  correct: number;
  total: number;
  finished: boolean;
  pin?: string;
  player?: QuizPlayerCredentials;
  localOnly?: boolean;
  solo?: boolean;
  quizId?: number;
};

export default function QuizHistoryPage() {
  const { data: session, status } = useSession();
  const { t } = useI18n();
  const email = session?.user?.email?.toLowerCase();
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((value) => value + 1), []);

  useEffect(() => {
    window.addEventListener(QUIZ_RESULTS_LINKED, refresh);
    return () => window.removeEventListener(QUIZ_RESULTS_LINKED, refresh);
  }, [refresh]);

  useEffect(() => {
    if (status === "loading") return;
    let active = true;
    setLoading(true);
    setItems([]);
    setError(null);
    void (async () => {
      const merged = new Map<string, HistoryItem>();
      let issue = false;
      if (email) {
        await syncGuestQuizResults(email);
        const history = await getUserQuizHistory(email);
        if (history.error) issue = true;
        for (const item of history.data || []) {
          merged.set(`${item.session_id}:${item.participant_id}`, {
            sessionId: item.session_id,
            participantId: item.participant_id,
            title: item.quiz_title,
            score: item.score,
            correct: item.correct_count,
            total: item.question_count,
            finished: !!item.is_finished || item.session_status === "finished",
            pin: item.pin_code,
            solo: item.mode === "solo",
            quizId: item.quiz_id,
          });
        }
      }
      const pendingPlayers: QuizPlayerCredentials[] = [];
      for (const player of listQuizPlayers()) {
        if (player.accountEmail && player.accountEmail.toLowerCase() !== email) continue;
        const key = `${player.sessionId}:${player.participantId}`;
        const saved = merged.get(key);
        if (saved) {
          saved.player = player;
          continue;
        }
        pendingPlayers.push(player);
      }
      const fetched = await Promise.all(
        pendingPlayers.map(async (player) => ({
          player,
          response: await getQuizProgress(player.sessionId, { participantToken: player.token }),
        }))
      );
      for (const { player, response } of fetched) {
        if (!response.data) {
          // Ignore 404/401 for deleted or expired sessions instead of showing a permanent error banner.
          if (response.status !== 404 && response.status !== 401 && response.status !== 403) {
            issue = true;
          }
          continue;
        }
        const progress = response.data;
        const key = `${player.sessionId}:${player.participantId}`;
        merged.set(key, {
          sessionId: player.sessionId,
          participantId: player.participantId,
          title: progress.session?.quiz_title || tr("history.quizNumber", { id: player.sessionId }),
          score: progress.participant.score,
          correct: progress.participant.correct_count,
          total: progress.question_count,
          finished: !!progress.participant.is_finished || progress.status === "finished",
          player,
          localOnly: !player.accountEmail,
        });
      }
      if (!active) return;
      setItems([...merged.values()].sort((a, b) => b.sessionId - a.sessionId));
      if (issue) setError(tr("history.someFailed"));
      setLoading(false);
    })().catch(() => {
      if (active) {
        setError(tr("history.loadFailed"));
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [email, status, reload]);

  return (
    <main className="qmu-page min-h-screen px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-3">
            <Link
              href="/quizzes"
              className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm"
            >
              <Icon name="arrowLeft" size={16} />
              <span>{t("nav.quizzes")}</span>
            </Link>
            <h1
              className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight"
              style={{ color: "var(--qmu-fg)" }}
            >
              {t("history.title")}
            </h1>
          </div>
          <Link href="/join" className="qmu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
            <Icon name="logIn" size={16} />
            <span>{t("history.joinByPin")}</span>
          </Link>
        </div>

        {!email && (
          <div
            className="qmu-card flex flex-wrap items-center justify-between gap-3 p-5 text-sm font-semibold"
            style={{
              backgroundColor: "var(--qmu-brand-soft)",
              borderColor: "var(--qmu-brand-line)",
              color: "var(--qmu-fg-2)",
            }}
          >
            <p className="flex-1 min-w-[200px]">{t("history.guestNote")}</p>
            <button
              type="button"
              onClick={() => void signIn("google", { callbackUrl: "/quiz/history" })}
              className="qmu-btn-primary shrink-0 px-4 py-2 text-xs sm:text-sm"
            >
              {t("history.signInToSave")}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 p-4 text-sm font-bold"
            style={{
              backgroundColor: "var(--qmu-warm-soft)",
              borderColor: "var(--qmu-warm-line)",
              color: "var(--qmu-warm)",
            }}
          >
            <p>{error}</p>
            <button type="button" onClick={refresh} className="qmu-btn-secondary px-3.5 py-1.5 text-xs">
              {t("quizPlay.reload")}
            </button>
          </div>
        )}

        {loading ? (
          <div role="status" aria-label={t("history.loading")} className="space-y-3">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="qmu-card p-5 space-y-2.5">
                <SkeletonLoader variant="rect" width="48%" height={20} className="rounded-lg" />
                <SkeletonLoader variant="rect" width="65%" height={14} className="rounded-md" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="qmu-card px-6 py-14 text-center space-y-3">
            <p className="text-sm sm:text-base font-bold" style={{ color: "var(--qmu-muted)" }}>
              {t("history.empty")}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <article key={`${item.sessionId}:${item.participantId}`} className="qmu-card p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="qmu-display text-base sm:text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                    {item.title}
                  </h2>
                  {item.solo && (
                    <span
                      className="qmu-display rounded-full px-2.5 py-0.5 text-[11px] font-extrabold"
                      style={{
                        backgroundColor: "var(--qmu-brand-soft)",
                        border: "1.5px solid var(--qmu-brand-line)",
                        color: "var(--qmu-brand-ink)",
                      }}
                    >
                      {t("history.solo")}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("history.itemSummary", { count: item.score, correct: item.correct, total: item.total })} ·{" "}
                  <span style={{ color: item.finished ? "var(--qmu-success)" : "var(--qmu-warm)" }}>
                    {item.finished ? t("history.finished") : t("history.inProgress")}
                  </span>
                </p>
                {email && item.localOnly && (
                  <div className="mt-2 text-xs font-bold" style={{ color: "var(--qmu-warm)" }}>
                    {t("history.localOnly")}{" "}
                    <button type="button" onClick={refresh} className="underline">
                      {t("history.relink")}
                    </button>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Link
                    onClick={() => {
                      if (item.player && !item.finished) saveQuizPlayer(item.player);
                    }}
                    href={
                      item.finished
                        ? `/quiz/review/${item.sessionId}?participant=${item.participantId}`
                        : item.player
                          ? `/quiz/play/${item.sessionId}`
                          : item.solo && item.quizId
                            ? `/quizzes/${item.quizId}`
                            : `/join?pin=${item.pin || ""}`
                    }
                    className="qmu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm"
                  >
                    <span>{item.finished ? t("history.review") : t("history.backToGame")}</span>
                    <Icon name="arrowRight" size={14} />
                  </Link>
                  {/* A solo game cannot be joined by PIN: playing it again starts a new one from the quiz page. */}
                  {item.solo && item.quizId && (
                    <Link
                      href={`/quizzes/${item.quizId}`}
                      className="qmu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm"
                    >
                      <Icon name="play" size={14} />
                      <span>{t("history.playAgain")}</span>
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

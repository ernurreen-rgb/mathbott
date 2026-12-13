"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import Icon from "@/components/ui/Icon";
import { getQuizBest } from "@/lib/api/quizzes";
import { useI18n } from "@/lib/i18n/provider";
import { startSoloGame } from "@/lib/quiz-solo";
import type { QuizBest } from "@/types/quiz";

/** The end of a «Жеке ойнау» game: the player's record and «Қайта ойнау» in place of a podium. */
export default function SoloSummary({ quizId, sessionId }: { quizId?: number; sessionId: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const { data: session } = useSession();
  const email = session?.user?.email || null;
  const [best, setBest] = useState<QuizBest["best"]>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!email || !quizId) return;
    let cancelled = false;
    void getQuizBest(quizId, email).then((result) => {
      if (!cancelled) setBest(result.data?.best ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [email, quizId]);

  const playAgain = async () => {
    if (!email || !quizId) return;
    setStarting(true);
    const started = await startSoloGame(quizId, email);
    if (started.sessionId) {
      router.push(`/quiz/play/${started.sessionId}`);
      return;
    }
    toast.error(started.error || t("quiz.soloFailed"));
    setStarting(false);
  };

  const isRecord = best?.session_id === sessionId;
  return (
    <div className="mb-6 flex w-full flex-col items-center gap-3" data-testid="solo-summary">
      <span
        className="qmu-display rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide"
        style={{
          backgroundColor: "var(--qmu-brand-soft)",
          color: "var(--qmu-brand-ink)",
          border: "1.5px solid var(--qmu-brand-line)",
        }}
      >
        {t("quizPlay.soloGame")}
      </span>
      {best && (
        <div
          className="qmu-display w-full rounded-2xl p-3 text-sm font-extrabold"
          style={
            isRecord
              ? {
                  backgroundColor: "var(--qmu-gold-soft)",
                  border: "2px solid var(--qmu-gold-line)",
                  color: "var(--qmu-gold)",
                }
              : {
                  backgroundColor: "var(--qmu-surface-2)",
                  border: "2px solid var(--qmu-border)",
                  color: "var(--qmu-fg-2)",
                }
          }
        >
          {isRecord ? (
            <span className="inline-flex items-center justify-center gap-1.5">
              <Icon name="trophy" size={16} />
              {t("quizPlay.newRecord")}
            </span>
          ) : (
            t("quizPlay.bestSoFar", { correct: best.correct, total: best.total })
          )}
        </div>
      )}
      {email && quizId && (
        <button
          type="button"
          onClick={() => void playAgain()}
          disabled={starting}
          className="qmu-btn-secondary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50"
        >
          {starting ? <Icon name="loader" className="h-4 w-4 animate-spin" /> : <Icon name="play" className="h-4 w-4" />}
          <span>{t("quizPlay.playAgain")}</span>
        </button>
      )}
    </div>
  );
}

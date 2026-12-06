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
    void getQuizBest(quizId, email).then((result) => { if (!cancelled) setBest(result.data?.best ?? null); });
    return () => { cancelled = true; };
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
    <div className="w-full mb-6 flex flex-col items-center gap-3" data-testid="solo-summary">
      <span className="rounded-full bg-purple-50 px-3 py-1 text-xs font-semibold text-purple-700">{t("quizPlay.soloGame")}</span>
      {best && (
        <div className={`w-full rounded-2xl border p-3 text-sm font-bold ${isRecord ? "border-amber-300 bg-amber-50 text-amber-800" : "border-purple-100 bg-purple-50/60 text-gray-700"}`}>
          {isRecord ? <><Icon name="trophy" /> {t("quizPlay.newRecord")}</> : t("quizPlay.bestSoFar", { correct: best.correct, total: best.total })}
        </div>
      )}
      {email && quizId && (
        <button
          type="button"
          onClick={() => void playAgain()}
          disabled={starting}
          className="w-full rounded-2xl border-2 border-purple-200 bg-white py-3 text-sm font-bold text-purple-700 hover:bg-purple-50 disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {starting ? <Icon name="loader" className="animate-spin" /> : <Icon name="play" className="w-4 h-4" />}
          {t("quizPlay.playAgain")}
        </button>
      )}
    </div>
  );
}

"use client";

import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import QuizResultReview from "@/components/quiz/QuizResultReview";
import QuizNavFrame from "@/components/quiz/QuizNavFrame";
import Icon from "@/components/ui/Icon";
import { useI18n } from "@/lib/i18n/provider";

function Review() {
  const params = useParams();
  const search = useSearchParams();
  const { t } = useI18n();
  const sessionId = Number(params.sessionId);
  const participantId = Number(search.get("participant"));
  if (!Number.isSafeInteger(sessionId) || sessionId <= 0 || !Number.isSafeInteger(participantId) || participantId <= 0) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center p-4">
        <div className="qmu-card w-full max-w-sm p-7 text-center space-y-4">
          <p className="text-sm font-bold text-qmu-muted">
            {t("review.badLink")}
          </p>
          <Link href="/quiz/history" className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm">
            <Icon name="arrowLeft" size={16} />
            <span>{t("history.title")}</span>
          </Link>
        </div>
      </div>
    );
  }
  return <QuizResultReview sessionId={sessionId} participantId={participantId} />;
}

export default function ReviewPage() {
  const { t } = useI18n();
  return (
    <QuizNavFrame>
      <Suspense
        fallback={
          <div className="qmu-page flex min-h-screen items-center justify-center p-4">
            <div role="status" aria-label={t("common.loading")} className="flex flex-col items-center gap-3">
              <div
                className="h-11 w-11 animate-spin rounded-full border-4 border-qmu-brand-line border-t-qmu-brand"
              />
              <span className="text-sm font-bold text-qmu-muted">
                {t("common.loading")}
              </span>
            </div>
          </div>
        }
      >
        <Review />
      </Suspense>
    </QuizNavFrame>
  );
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Sparkles } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { ItemPromptCard, type ItemFeedback } from "@/components/ItemPromptCard";
import { useApp } from "@/components/Providers";
import { apiClient, type ApiSchemas } from "@/lib/api/client";
import type { Messages } from "@/lib/i18n/messages";

type ContextFilter = "all" | ApiSchemas["AttemptContext"];

/** Time until the next review, in hours under a day and in days after that. */
function formatReviewInterval(nextReviewAt: string | null | undefined, texts: Messages["review"]): string {
  const ms = nextReviewAt ? new Date(nextReviewAt).getTime() - Date.now() : 0;
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  if (hours < 24) return texts.intervalHours.replace("{n}", String(hours));
  return texts.intervalDays.replace("{n}", String(Math.max(1, Math.round(hours / 24))));
}

export default function ReviewQueuePage() {
  const { t, user, authLoading, refreshAuth } = useApp();
  const queryClient = useQueryClient();

  const [contextFilter, setContextFilter] = useState<ContextFilter>("all");
  const [answer, setAnswer] = useState<unknown>("");
  const [feedback, setFeedback] = useState<ItemFeedback | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const queueQuery = useQuery({
    queryKey: ["review", "queue", user?.id, contextFilter],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/review/queue", {
        params: {
          query: {
            context: contextFilter === "all" ? undefined : contextFilter,
            limit: 25,
          },
        },
      });
      if (error || !data) throw new Error("Failed to load review queue");
      return data;
    },
  });

  const submitMutation = useMutation({
    mutationFn: async ({
      queueId,
      variantId,
      submitted,
    }: {
      queueId: number;
      variantId: number | null;
      submitted: unknown;
    }) => {
      const { data, error } = await apiClient.POST("/api/v2/review/{queue_id}/submit", {
        params: { path: { queue_id: queueId } },
        body: { submitted_answer: submitted, variant_id: variantId },
      });
      if (error || !data) throw new Error("Failed to submit review answer");
      return data;
    },
    onSuccess: async (res) => {
      const interval = formatReviewInterval(res.next_review_at, t.review);
      const msg =
        res.new_status === "resolved"
          ? t.review.resolvedMessage
          : (res.is_correct ? t.review.scheduledMessage : t.review.weakMessage).replace("{interval}", interval);

      setFeedback({
        isCorrect: res.is_correct,
        message: msg,
        solutionImageUrl: res.solution_image_url,
      });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["mastery"] });
      await refreshAuth();
    },
  });

  if (authLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  if (!user) {
    return (
      <div className="qmu-card p-8 text-center space-y-4">
        <h1 className="font-display text-2xl font-extrabold">{t.review.title}</h1>
        <p className="text-sm text-qmu-muted">{t.auth.signInPromptBody}</p>
        <a href="/api/v2/auth/google/start?next=/review" className="qmu-btn-primary">
          {t.auth.signInGoogle}
        </a>
      </div>
    );
  }

  const items = queueQuery.data?.items ?? [];
  const current = items[activeIndex] ?? items[0];

  const handleNext = async () => {
    setFeedback(null);
    setAnswer("");
    if (activeIndex + 1 < items.length) {
      setActiveIndex((i) => i + 1);
    } else {
      setActiveIndex(0);
      await queryClient.invalidateQueries({ queryKey: ["review", "queue"] });
    }
  };

  const filters: { key: ContextFilter; label: string }[] = [
    { key: "all", label: t.review.filterAll },
    { key: "lesson", label: t.review.filterLesson },
    { key: "exam", label: t.review.filterExam },
    { key: "quiz_live", label: t.review.filterQuiz },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{t.review.title}</h1>
          <p className="mt-1 text-sm text-qmu-muted">{t.review.subtitle}</p>
        </div>

        {queueQuery.data && (
          <div className="flex gap-2">
            <span className="qmu-badge bg-qmu-danger-soft text-qmu-danger">
              {t.review.dueNow}: {queueQuery.data.due_count}
            </span>
            <span className="qmu-badge bg-qmu-surface-2 text-qmu-fg-2">
              {t.review.totalActive}: {queueQuery.data.total_active}
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => {
              setContextFilter(f.key);
              setActiveIndex(0);
              setFeedback(null);
              setAnswer("");
            }}
            className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              contextFilter === f.key
                ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                : "border border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-2"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {queueQuery.isLoading ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>
      ) : !current ? (
        <div className="qmu-card p-10 text-center space-y-4">
          <CheckCircle2 className="mx-auto h-12 w-12 text-qmu-success" />
          <h2 className="font-display text-xl font-extrabold">{t.review.allCaughtUpTitle}</h2>
          <p className="text-sm text-qmu-muted">{t.review.allCaughtUpBody}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link href="/modules" className="qmu-btn-primary">
              {t.dashboard.continueLearningCta}
            </Link>
            <Link href="/exams" className="qmu-btn-secondary">
              {t.dashboard.takeExamCta}
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs font-bold text-qmu-muted">
            <span>
              {activeIndex + 1} / {items.length} · {current.source_context}
            </span>
            {current.variant_id && (
              <span className="inline-flex items-center gap-1 text-qmu-brand-ink">
                <Sparkles className="h-3.5 w-3.5" />
                {t.review.twinBadge}
              </span>
            )}
          </div>

          <ItemPromptCard
            prompt={current.prompt}
            value={answer}
            onChange={setAnswer}
            onSubmit={
              feedback
                ? undefined
                : () =>
                    submitMutation.mutate({
                      queueId: current.queue_id,
                      variantId: current.variant_id ?? null,
                      submitted: answer,
                    })
            }
            submitting={submitMutation.isPending}
            feedback={feedback}
            disabled={Boolean(feedback)}
            badge={current.variant_id ? t.review.twinBadge : null}
            reportSurface="bank"
            contextRefId={current.queue_id}
          />

          {feedback && (
            <div className="flex justify-end">
              <button type="button" onClick={() => void handleNext()} className="qmu-btn-primary">
                {t.common.next}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

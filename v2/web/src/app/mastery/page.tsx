"use client";

import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Target } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function MasteryMapPage() {
  const { t, user, authLoading } = useApp();
  const [weakOnly, setWeakOnly] = useState(false);

  const masteryQuery = useQuery({
    queryKey: ["mastery", user?.id, weakOnly],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/mastery", {
        params: { query: { weak_only: weakOnly } },
      });
      if (error || !data) throw new Error("Failed to load mastery map");
      return data;
    },
  });

  if (authLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  if (!user) {
    return (
      <div className="qmu-card p-8 text-center space-y-4">
        <h1 className="font-display text-2xl font-extrabold">{t.mastery.title}</h1>
        <p className="text-sm text-qmu-muted">{t.auth.signInPromptBody}</p>
        <a href="/api/v2/auth/google/start?next=/mastery" className="qmu-btn-primary">
          {t.auth.signInGoogle}
        </a>
      </div>
    );
  }

  const data = masteryQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{t.mastery.title}</h1>
          <p className="mt-1 text-sm text-qmu-muted">{t.mastery.subtitle}</p>
        </div>

        <Link href="/review" className="qmu-btn-primary">
          <RotateCcw className="h-4 w-4" />
          <span>{t.dashboard.startReviewCta}</span>
          {data && data.due_reviews_count > 0 && (
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs">{data.due_reviews_count}</span>
          )}
        </Link>
      </div>

      {data && (
        <div className="grid grid-cols-3 gap-3">
          <div className="qmu-card p-4">
            <p className="text-xs font-bold text-qmu-muted">{t.dashboard.masteryLabel}</p>
            <p className="mt-1 flex items-center gap-2 font-display text-2xl font-extrabold text-qmu-brand-ink">
              <Target className="h-5 w-5" />
              {data.overall_score}%
            </p>
          </div>
          <div className="qmu-card p-4">
            <p className="text-xs font-bold text-qmu-muted">{t.mastery.weakOnly}</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-qmu-danger">{data.weak_topics_count}</p>
          </div>
          <div className="qmu-card p-4">
            <p className="text-xs font-bold text-qmu-muted">{t.dashboard.dueReviewLabel}</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-qmu-warm">{data.due_reviews_count}</p>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setWeakOnly(false)}
          className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
            !weakOnly
              ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
              : "border border-qmu-border bg-qmu-surface text-qmu-fg-2"
          }`}
        >
          {t.mastery.allTopics}
        </button>
        <button
          type="button"
          onClick={() => setWeakOnly(true)}
          className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
            weakOnly
              ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
              : "border border-qmu-border bg-qmu-surface text-qmu-fg-2"
          }`}
        >
          {t.mastery.weakOnly}
        </button>
      </div>

      {masteryQuery.isLoading ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>
      ) : !data || data.topics.length === 0 ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.mastery.empty}</div>
      ) : (
        <div className="space-y-3">
          {data.topics.map((topic) => {
            const depth = Math.min(3, Math.max(0, topic.path.split(".").length - 1));
            const practiced = topic.attempts_total > 0;
            const barColor = !practiced
              ? "bg-qmu-surface-3"
              : topic.mastery_score >= 80
                ? "bg-qmu-success-solid"
                : topic.mastery_score >= 60
                  ? "bg-qmu-gold-solid"
                  : "bg-qmu-danger-solid";
            return (
              <div
                key={topic.topic_id}
                className="qmu-card p-4"
                style={{ marginLeft: `${depth * 18}px` }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-extrabold">{topic.name}</h3>
                    <p className="mt-0.5 text-xs font-semibold text-qmu-muted">
                      {practiced ? (
                        <>
                          {t.mastery.firstTry}: {topic.first_try_correct}/{topic.first_try_total} ·{" "}
                          {t.mastery.attempts}: {topic.attempts_total} · {t.mastery.weakItems}:{" "}
                          {topic.weak_items_count}
                        </>
                      ) : (
                        t.mastery.notPracticed
                      )}
                    </p>
                  </div>
                  <span className="font-display text-lg font-extrabold text-qmu-fg">
                    {practiced ? `${topic.mastery_score}%` : "—"}
                  </span>
                </div>
                <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-qmu-surface-2">
                  <div
                    className={`h-full rounded-full transition-all ${barColor}`}
                    style={{ width: `${practiced ? topic.mastery_score : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

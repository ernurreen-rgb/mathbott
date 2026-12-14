"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Flame,
  Map,
  Megaphone,
  RotateCcw,
  Target,
  X,
} from "lucide-react";
import Link from "next/link";
import React from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function DashboardPage() {
  const { t, user, authLoading } = useApp();
  const queryClient = useQueryClient();

  const dashQuery = useQuery({
    queryKey: ["dashboard"],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/dashboard");
      if (error || !data) throw new Error("Failed to load dashboard");
      return data;
    },
  });

  const dismissMutation = useMutation({
    mutationFn: async (announcementId: number) => {
      await apiClient.POST("/api/v2/announcements/{announcement_id}/dismiss", {
        params: { path: { announcement_id: announcementId } },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  if (authLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <section className="qmu-card p-8 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-qmu-brand text-2xl font-extrabold text-qmu-brand-fg shadow-qmu-brand-edge">
            Q
          </div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{t.auth.signInPromptTitle}</h1>
          <p className="mx-auto max-w-xl text-base text-qmu-fg-2">{t.auth.signInPromptBody}</p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <a href="/api/v2/auth/google/start?next=/" className="qmu-btn-primary px-6 py-3 text-base">
              {t.auth.signInGoogle}
            </a>
            <Link href="/modules" className="qmu-btn-secondary px-6 py-3 text-base">
              <BookOpen className="h-4 w-4" />
              {t.dashboard.continueLearningCta}
            </Link>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          <Link href="/modules" className="qmu-card p-5 hover:border-qmu-brand-line">
            <BookOpen className="mb-3 h-6 w-6 text-qmu-brand-ink" />
            <h2 className="font-display text-lg font-bold">{t.modules.title}</h2>
            <p className="mt-1 text-sm text-qmu-muted">{t.modules.subtitle}</p>
          </Link>
          <Link href="/exams" className="qmu-card p-5 hover:border-qmu-brand-line">
            <ClipboardCheck className="mb-3 h-6 w-6 text-qmu-brand-ink" />
            <h2 className="font-display text-lg font-bold">{t.exams.title}</h2>
            <p className="mt-1 text-sm text-qmu-muted">{t.exams.subtitle}</p>
          </Link>
          <Link href="/mastery" className="qmu-card p-5 hover:border-qmu-brand-line">
            <Map className="mb-3 h-6 w-6 text-qmu-brand-ink" />
            <h2 className="font-display text-lg font-bold">{t.mastery.title}</h2>
            <p className="mt-1 text-sm text-qmu-muted">{t.mastery.subtitle}</p>
          </Link>
        </section>
      </div>
    );
  }

  const dash = dashQuery.data;
  const displayName = user.nickname || user.email.split("@")[0];

  return (
    <div className="space-y-6">
      {dash?.active_announcement && (
        <div className="flex items-start justify-between gap-4 rounded-2xl border border-qmu-brand-line bg-qmu-brand-soft p-4">
          <div className="flex items-start gap-3">
            <Megaphone className="mt-0.5 h-5 w-5 shrink-0 text-qmu-brand-ink" />
            <div>
              <p className="font-display text-sm font-extrabold text-qmu-fg">{dash.active_announcement.title}</p>
              <p className="mt-0.5 text-sm text-qmu-fg-2">{dash.active_announcement.body}</p>
              {dash.active_announcement.link_path && (
                <Link
                  href={dash.active_announcement.link_path}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-extrabold text-qmu-brand-ink hover:underline"
                >
                  <span>{t.common.next}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => dismissMutation.mutate(dash.active_announcement!.id)}
            className="rounded-lg p-1 text-qmu-muted hover:bg-qmu-surface/70 hover:text-qmu-fg"
            aria-label="Dismiss announcement"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">
            {t.dashboard.welcome}, {displayName}!
          </h1>
          <p className="mt-1 text-sm text-qmu-muted">{t.dashboard.subtitle}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href="/review" className="qmu-btn-primary">
            <RotateCcw className="h-4 w-4" />
            <span>{t.dashboard.startReviewCta}</span>
            {dash && dash.due_reviews_count > 0 && (
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs">{dash.due_reviews_count}</span>
            )}
          </Link>
          <Link href="/exams" className="qmu-btn-secondary">
            <ClipboardCheck className="h-4 w-4" />
            <span>{t.dashboard.takeExamCta}</span>
          </Link>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="qmu-card p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-qmu-muted">
            <Flame className="h-4 w-4 text-qmu-warm" />
            <span>{t.dashboard.streakLabel}</span>
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-qmu-warm">
            {dash?.streak ?? user.streak}
          </p>
        </div>

        <div className="qmu-card p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-qmu-muted">
            <CheckCircle2 className="h-4 w-4 text-qmu-success" />
            <span>{t.dashboard.solvedLabel}</span>
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-qmu-fg">
            {dash?.total_solved ?? user.total_solved}
          </p>
        </div>

        <div className="qmu-card p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-qmu-muted">
            <Target className="h-4 w-4 text-qmu-brand-ink" />
            <span>{t.dashboard.masteryLabel}</span>
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-qmu-brand-ink">
            {dash?.overall_mastery_score ?? 0}%
          </p>
        </div>

        <div className="qmu-card p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-qmu-muted">
            <RotateCcw className="h-4 w-4 text-qmu-danger" />
            <span>{t.dashboard.dueReviewLabel}</span>
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-qmu-danger">
            {dash?.due_reviews_count ?? 0}
          </p>
        </div>

        <div className="qmu-card col-span-2 p-4 lg:col-span-1">
          <div className="flex items-center gap-2 text-xs font-bold text-qmu-muted">
            <ClipboardCheck className="h-4 w-4 text-qmu-gold" />
            <span>{t.dashboard.examsDoneLabel}</span>
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-qmu-fg">
            {dash?.exams_completed ?? 0}
          </p>
        </div>
      </section>

      {/* Weak Topics Preview + Quick Nav */}
      <section className="grid gap-6 lg:grid-cols-3">
        <div className="qmu-card p-5 lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold">{t.dashboard.weakTopicsTitle}</h2>
            <Link
              href="/mastery"
              className="inline-flex items-center gap-1 text-xs font-extrabold text-qmu-brand-ink hover:underline"
            >
              <span>{t.dashboard.openMasteryMap}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {!dash || dash.weak_topics.length === 0 ? (
            <p className="rounded-xl bg-qmu-surface-2 p-4 text-sm font-semibold text-qmu-muted">
              {t.dashboard.weakTopicsEmpty}
            </p>
          ) : (
            <div className="space-y-3">
              {dash.weak_topics.map((topic) => (
                <div key={topic.topic_id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm font-bold">
                    <span>{topic.name}</span>
                    <span className="text-qmu-danger">{topic.mastery_score}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-qmu-surface-2">
                    <div
                      className="h-full rounded-full bg-qmu-danger-solid transition-all"
                      style={{ width: `${topic.mastery_score}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <Link href="/modules" className="qmu-card block p-5 hover:border-qmu-brand-line">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-qmu-brand-soft text-qmu-brand-ink">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-display text-base font-extrabold">{t.modules.title}</p>
                  <p className="text-xs text-qmu-muted">{t.dashboard.continueLearningCta}</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-qmu-muted" />
            </div>
          </Link>

          <Link href="/exams" className="qmu-card block p-5 hover:border-qmu-brand-line">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-qmu-gold-soft text-qmu-gold">
                  <ClipboardCheck className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-display text-base font-extrabold">{t.exams.title}</p>
                  <p className="text-xs text-qmu-muted">{t.dashboard.takeExamCta}</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-qmu-muted" />
            </div>
          </Link>

          <Link href="/mastery" className="qmu-card block p-5 hover:border-qmu-brand-line">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-qmu-success-soft text-qmu-success">
                  <Map className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-display text-base font-extrabold">{t.mastery.title}</p>
                  <p className="text-xs text-qmu-muted">{t.dashboard.openMasteryMap}</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-qmu-muted" />
            </div>
          </Link>
        </div>
      </section>
    </div>
  );
}

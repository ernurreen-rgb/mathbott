"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import React from "react";
import { MathText } from "@/components/MathText";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

function formatDisplayAnswer(val: unknown, emptyLabel: string): string {
  if (val === null || val === undefined || val === "") return emptyLabel;
  if (Array.isArray(val)) return val.length > 0 ? val.join(", ") : emptyLabel;
  return String(val);
}

export default function ExamAttemptResultPage() {
  const params = useParams<{ attemptId: string }>();
  const attemptId = Number(params.attemptId);
  const { t, user } = useApp();

  const attemptQuery = useQuery({
    queryKey: ["exam", "attempt", attemptId],
    enabled: Boolean(user) && Number.isFinite(attemptId) && attemptId > 0,
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/exams/attempts/{attempt_id}", {
        params: { path: { attempt_id: attemptId } },
      });
      if (error || !data) throw new Error("Attempt not found");
      return data;
    },
  });

  if (attemptQuery.isLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  const res = attemptQuery.data;
  if (!res) {
    return (
      <div className="qmu-card p-8 text-center space-y-3">
        <p className="text-sm font-bold text-qmu-muted">{t.common.emptyState}</p>
        <Link href="/exams" className="qmu-btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          {t.exams.backToExams}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="qmu-card p-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-extrabold uppercase text-qmu-muted">{t.exams.resultTitle}</p>
          <h1 className="mt-1 font-display text-2xl font-extrabold">{res.exam_title}</h1>
          <p className="mt-1 text-xs text-qmu-muted">{new Date(res.completed_at).toLocaleString()}</p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="rounded-2xl bg-qmu-brand-soft px-5 py-3 text-center">
            <p className="text-xs font-bold text-qmu-brand-ink">{t.exams.scoreLabel}</p>
            <p className="font-display text-3xl font-extrabold text-qmu-brand-ink">
              {res.score} / {res.max_score}
            </p>
            <p className="text-xs font-extrabold text-qmu-brand-ink">{res.percentage}%</p>
          </div>
          <div className="flex flex-col gap-2">
            <Link href="/review?context=exam" className="qmu-btn-primary">
              <RotateCcw className="h-4 w-4" />
              <span>{t.exams.reviewMistakesCta}</span>
            </Link>
            <Link href="/exams" className="qmu-btn-secondary">
              <ArrowLeft className="h-4 w-4" />
              <span>{t.exams.backToExams}</span>
            </Link>
          </div>
        </div>
      </section>

      <div className="space-y-4">
        {(res.items ?? []).map((item) => {
          const partial = !item.is_correct && item.score > 0;
          return (
            <div key={item.slot_id} className="qmu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display text-sm font-extrabold text-qmu-muted">#{item.position}</span>
                <span
                  className={`qmu-badge ${
                    item.is_correct
                      ? "bg-qmu-success-soft text-qmu-success"
                      : partial
                        ? "bg-qmu-gold-soft text-qmu-gold"
                        : "bg-qmu-danger-soft text-qmu-danger"
                  }`}
                >
                  {item.is_correct ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {item.score} / {item.max_score} {t.common.pointsShort}
                </span>
              </div>

              <div className="text-base">
                <MathText text={item.text} />
              </div>

              <div className="grid gap-3 rounded-xl bg-qmu-surface-2 p-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-xs font-bold text-qmu-muted">{t.exams.yourAnswer}</p>
                  <p className="mt-0.5 font-mono font-bold text-qmu-fg">
                    {formatDisplayAnswer(item.submitted_answer, t.exams.noAnswer)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-bold text-qmu-muted">{t.exams.expectedAnswer}</p>
                  <p className="mt-0.5 font-mono font-bold text-qmu-success">
                    <MathText text={formatDisplayAnswer(item.expected_answer, "-")} />
                  </p>
                </div>
              </div>

              {item.solution_image_url && (
                <div>
                  <p className="mb-1.5 text-xs font-extrabold uppercase text-qmu-muted">{t.common.solution}</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.solution_image_url}
                    alt="Solution"
                    className="max-h-72 rounded-xl border border-qmu-border bg-white object-contain"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

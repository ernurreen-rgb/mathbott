"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import React, { useState } from "react";
import { ItemPromptCard, type ItemFeedback } from "@/components/ItemPromptCard";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function LessonPage() {
  const params = useParams<{ id: string }>();
  const lessonId = Number(params.id);
  const { t, user, refreshAuth } = useApp();
  const queryClient = useQueryClient();

  const [activeMiniIdx, setActiveMiniIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, unknown>>({});
  const [feedbacks, setFeedbacks] = useState<Record<number, ItemFeedback>>({});

  const lessonQuery = useQuery({
    queryKey: ["lesson", lessonId, user?.id ?? "guest"],
    enabled: Number.isFinite(lessonId) && lessonId > 0,
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/lessons/{lesson_id}", {
        params: { path: { lesson_id: lessonId } },
      });
      if (error || !data) throw new Error("Lesson not found");
      return data;
    },
  });

  const checkMutation = useMutation({
    mutationFn: async ({ lessonItemId, submitted }: { lessonItemId: number; submitted: unknown }) => {
      const { data, error } = await apiClient.POST("/api/v2/lesson-items/{lesson_item_id}/check", {
        params: { path: { lesson_item_id: lessonItemId } },
        body: { submitted_answer: submitted },
      });
      if (error || !data) throw new Error("Failed to check answer");
      return data;
    },
    onSuccess: async (res) => {
      setFeedbacks((prev) => ({
        ...prev,
        [res.lesson_item_id]: {
          isCorrect: res.is_correct,
          solutionImageUrl: res.solution_image_url,
        },
      }));
      await queryClient.invalidateQueries({ queryKey: ["lesson", lessonId] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["mastery"] });
      await queryClient.invalidateQueries({ queryKey: ["review"] });
      if (res.first_time_solved) {
        await refreshAuth();
      }
    },
  });

  if (lessonQuery.isLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  const lesson = lessonQuery.data;
  if (!lesson) {
    return (
      <div className="qmu-card p-8 text-center space-y-3">
        <p className="text-sm font-bold text-qmu-muted">{t.common.emptyState}</p>
        <Link href="/modules" className="qmu-btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          {t.common.back}
        </Link>
      </div>
    );
  }

  const minis = lesson.mini_lessons ?? [];
  const currentMini = minis[activeMiniIdx] ?? minis[0];

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/modules/${lesson.module_id}`}
          className="inline-flex items-center gap-1.5 text-xs font-extrabold text-qmu-muted hover:text-qmu-fg"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>
            {lesson.module_name} / {lesson.section_name}
          </span>
        </Link>
        <h1 className="mt-2 font-display text-2xl font-extrabold sm:text-3xl">
          {lesson.title || `${t.modules.lessonLabel} #${lesson.id}`}
        </h1>
      </div>

      {minis.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {minis.map((ml, idx) => (
            <button
              key={ml.id}
              type="button"
              onClick={() => setActiveMiniIdx(idx)}
              className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
                idx === activeMiniIdx
                  ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                  : "border border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-2"
              }`}
            >
              {ml.title || `${t.modules.miniLessonLabel} ${ml.mini_index}`}
            </button>
          ))}
        </div>
      )}

      {!currentMini || (currentMini.items ?? []).length === 0 ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.emptyState}</div>
      ) : (
        <div className="space-y-5">
          {(currentMini.items ?? []).map((entry, idx) => {
            const isCompleted = entry.status === "completed";
            const fb = feedbacks[entry.lesson_item_id] ?? (
              isCompleted && entry.prompt.solution_image_url
                ? { isCorrect: true, solutionImageUrl: entry.prompt.solution_image_url }
                : null
            );
            return (
              <div key={entry.lesson_item_id} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-extrabold uppercase text-qmu-muted">#{idx + 1}</span>
                  {isCompleted && (
                    <span className="inline-flex items-center gap-1 text-xs font-extrabold text-qmu-success">
                      <CheckCircle2 className="h-4 w-4" />
                      {t.modules.completed}
                    </span>
                  )}
                </div>

                <ItemPromptCard
                  prompt={entry.prompt}
                  value={answers[entry.lesson_item_id] ?? ""}
                  onChange={(val) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [entry.lesson_item_id]: val,
                    }))
                  }
                  onSubmit={() =>
                    checkMutation.mutate({
                      lessonItemId: entry.lesson_item_id,
                      submitted: answers[entry.lesson_item_id] ?? "",
                    })
                  }
                  submitting={
                    checkMutation.isPending && checkMutation.variables?.lessonItemId === entry.lesson_item_id
                  }
                  feedback={fb}
                  reportSurface="lesson"
                  contextRefId={entry.lesson_item_id}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

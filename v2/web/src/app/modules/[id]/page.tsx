"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import React from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function ModuleDetailPage() {
  const params = useParams<{ id: string }>();
  const moduleId = Number(params.id);
  const { t, user } = useApp();

  const modQuery = useQuery({
    queryKey: ["module", moduleId, user?.id ?? "guest"],
    enabled: Number.isFinite(moduleId) && moduleId > 0,
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/modules/{module_id}", {
        params: { path: { module_id: moduleId } },
      });
      if (error || !data) throw new Error("Module not found");
      return data;
    },
  });

  if (modQuery.isLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  const mod = modQuery.data;
  if (!mod) {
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

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/modules"
          className="inline-flex items-center gap-1.5 text-xs font-extrabold text-qmu-muted hover:text-qmu-fg"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t.modules.title}</span>
        </Link>
        <div className="mt-2 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{mod.name}</h1>
            {mod.description && <p className="mt-1 text-sm text-qmu-muted">{mod.description}</p>}
          </div>
          <div className="min-w-[180px] space-y-1">
            <div className="flex justify-between text-xs font-bold text-qmu-muted">
              <span>
                {mod.completed_items}/{mod.total_items} {t.common.tasksCount}
              </span>
              <span className="text-qmu-brand-ink">{mod.progress_percent}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-qmu-surface-2">
              <div className="h-full rounded-full bg-qmu-brand" style={{ width: `${mod.progress_percent}%` }} />
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {(mod.sections ?? []).map((sec) => (
          <section key={sec.id} className="qmu-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-qmu-border pb-3">
              <div>
                <h2 className="font-display text-lg font-extrabold">{sec.name}</h2>
                {sec.description && <p className="text-sm text-qmu-muted">{sec.description}</p>}
              </div>
              <span className="qmu-badge bg-qmu-surface-2 text-qmu-fg-2">
                {sec.completed_items}/{sec.total_items} {t.common.tasksCount}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(sec.lessons ?? []).map((lesson) => {
                const done = lesson.total_items > 0 && lesson.completed_items >= lesson.total_items;
                return (
                  <Link
                    key={lesson.id}
                    href={`/lessons/${lesson.id}`}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-4 transition ${
                      done
                        ? "border-qmu-success-line bg-qmu-success-soft/50"
                        : "border-qmu-border bg-qmu-surface-2/50 hover:border-qmu-brand-line"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold uppercase text-qmu-muted">
                        {t.modules.lessonLabel} {lesson.lesson_number ?? lesson.id}
                      </p>
                      <p className="truncate font-display text-base font-bold text-qmu-fg">
                        {lesson.title || `${t.modules.lessonLabel} #${lesson.id}`}
                      </p>
                      <p className="mt-1 text-xs font-bold text-qmu-muted">
                        {lesson.completed_items}/{lesson.total_items} {t.common.tasksCount}
                      </p>
                    </div>
                    {done ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-qmu-success" />
                    ) : (
                      <ArrowRight className="h-4 w-4 shrink-0 text-qmu-muted" />
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

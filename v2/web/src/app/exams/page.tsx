"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock, History, Play, Trophy } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function ExamsCatalogPage() {
  const { t, user } = useApp();
  const [selectedFolder, setSelectedFolder] = useState<number | "all">("all");

  const catalogQuery = useQuery({
    queryKey: ["exams", "catalog", user?.id ?? "guest"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/exams");
      if (error || !data) throw new Error("Failed to load exams");
      return data;
    },
  });

  const historyQuery = useQuery({
    queryKey: ["exams", "history", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/exams/history", {
        params: { query: { limit: 15 } },
      });
      if (error || !data) throw new Error("Failed to load exam history");
      return data;
    },
  });

  const folders = catalogQuery.data?.folders ?? [];
  const exams = (catalogQuery.data?.exams ?? []).filter((ex) =>
    selectedFolder === "all" ? true : ex.folder_id === selectedFolder,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{t.exams.title}</h1>
        <p className="mt-1 text-sm text-qmu-muted">{t.exams.subtitle}</p>
      </div>

      {folders.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedFolder("all")}
            className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              selectedFolder === "all"
                ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                : "border border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-2"
            }`}
          >
            {t.exams.allFolders}
          </button>
          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setSelectedFolder(folder.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                selectedFolder === folder.id
                  ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                  : "border border-qmu-border bg-qmu-surface text-qmu-fg-2 hover:bg-qmu-surface-2"
              }`}
            >
              {folder.name}
            </button>
          ))}
        </div>
      )}

      {catalogQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="qmu-card h-44 animate-pulse bg-qmu-surface-2/60 p-5" />
          ))}
        </div>
      ) : exams.length === 0 ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.exams.empty}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {exams.map((exam) => (
            <div key={exam.id} className="qmu-card flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="qmu-badge bg-qmu-surface-2 text-qmu-fg-2">
                    {exam.actual_items_count} {t.common.tasksCount}
                  </span>
                  {exam.has_draft && (
                    <span className="qmu-badge bg-qmu-warm-soft text-qmu-warm">
                      <Clock className="h-3 w-3" />
                      {t.exams.resumeExam}
                    </span>
                  )}
                </div>

                <h2 className="mt-3 font-display text-lg font-extrabold">{exam.title}</h2>
                {exam.description && <p className="mt-1 line-clamp-2 text-sm text-qmu-muted">{exam.description}</p>}

                {exam.best_percentage !== null && exam.best_percentage !== undefined && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-qmu-gold-soft px-3 py-2 text-xs font-extrabold text-qmu-gold">
                    <Trophy className="h-4 w-4 shrink-0" />
                    <span>
                      {t.exams.bestResult}: {exam.best_score}/{exam.best_max_score} ({exam.best_percentage}%)
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-5">
                <Link href={`/exams/${exam.id}`} className="qmu-btn-primary w-full">
                  <Play className="h-4 w-4" />
                  <span>{exam.has_draft ? t.exams.resumeExam : t.exams.startExam}</span>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {user && historyQuery.data && historyQuery.data.attempts.length > 0 && (
        <section className="qmu-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-qmu-brand-ink" />
            <h2 className="font-display text-lg font-extrabold">{t.exams.historyTitle}</h2>
          </div>

          <div className="divide-y divide-qmu-border">
            {historyQuery.data.attempts.map((att) => (
              <Link
                key={att.id}
                href={`/exams/attempts/${att.id}`}
                className="flex items-center justify-between gap-4 py-3 hover:opacity-80"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-qmu-fg">{att.exam_title}</p>
                  <p className="text-xs text-qmu-muted">{new Date(att.completed_at).toLocaleString()}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="qmu-badge bg-qmu-brand-soft text-qmu-brand-ink">
                    {att.score}/{att.max_score} ({att.percentage}%)
                  </span>
                  <ArrowRight className="h-4 w-4 text-qmu-muted" />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

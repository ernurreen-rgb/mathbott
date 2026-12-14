"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen } from "lucide-react";
import Link from "next/link";
import React from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function ModulesPage() {
  const { t, user } = useApp();

  const modulesQuery = useQuery({
    queryKey: ["modules", user?.id ?? "guest"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/modules");
      if (error || !data) throw new Error("Failed to load modules");
      return data;
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{t.modules.title}</h1>
        <p className="mt-1 text-sm text-qmu-muted">{t.modules.subtitle}</p>
      </div>

      {!user && (
        <div className="rounded-2xl border border-qmu-brand-line bg-qmu-brand-soft px-4 py-3 text-sm font-semibold text-qmu-brand-ink">
          {t.auth.guestBanner}
        </div>
      )}

      {modulesQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="qmu-card h-40 animate-pulse bg-qmu-surface-2/60 p-5" />
          ))}
        </div>
      ) : !modulesQuery.data || modulesQuery.data.modules.length === 0 ? (
        <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.modules.empty}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {modulesQuery.data.modules.map((mod) => (
            <Link
              key={mod.id}
              href={`/modules/${mod.id}`}
              className="qmu-card flex flex-col justify-between p-5 hover:border-qmu-brand-line"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-qmu-brand-soft text-qmu-brand-ink">
                    {mod.icon ? <span className="text-xl">{mod.icon}</span> : <BookOpen className="h-5 w-5" />}
                  </div>
                  <span className="qmu-badge bg-qmu-surface-2 text-qmu-muted">
                    {mod.sections_count} {t.modules.sectionsCount}
                  </span>
                </div>
                <h2 className="mt-3 font-display text-lg font-extrabold text-qmu-fg">{mod.name}</h2>
                {mod.description && <p className="mt-1 line-clamp-2 text-sm text-qmu-muted">{mod.description}</p>}
              </div>

              <div className="mt-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-qmu-muted">
                  <span>
                    {mod.completed_items} / {mod.total_items} {t.common.tasksCount}
                  </span>
                  <span className="text-qmu-brand-ink">{mod.progress_percent}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-qmu-surface-2">
                  <div
                    className="h-full rounded-full bg-qmu-brand transition-all"
                    style={{ width: `${mod.progress_percent}%` }}
                  />
                </div>
                <div className="flex items-center justify-end gap-1 pt-1 text-xs font-extrabold text-qmu-brand-ink">
                  <span>{t.common.next}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

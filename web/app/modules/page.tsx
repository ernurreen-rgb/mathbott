"use client";
import { ContentIcon } from "@/components/ui/Icon";


import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import AnnouncementBanner from "@/components/modules/AnnouncementBanner";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { dismissAnnouncement, getModulesMap } from "@/lib/api";
import { readClosedAnnouncements, rememberClosedAnnouncement } from "@/lib/announcements";
import { useRequireAuth } from "@/lib/use-require-auth";
import type { Module, StudentAnnouncement } from "@/types";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

const DEBUG_UI = process.env.NEXT_PUBLIC_DEBUG_UI === "true";

const MODULE_GRID_CLASSES = "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 auto-rows-fr";

function ModuleCardSkeleton() {
  return (
    <div className="glass h-full rounded-2xl shadow-xl p-6 border border-white/30">
      <SkeletonLoader variant="rect" width={32} height={32} className="mb-4 rounded-lg" />
      <SkeletonLoader variant="rect" width="60%" height={20} className="mb-6" />
      <SkeletonLoader variant="rect" height={8} className="rounded-full" />
      <SkeletonLoader variant="rect" width="30%" height={12} className="mt-2" />
    </div>
  );
}

export default function ModulesPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const [modules, setModules] = useState<Module[]>([]);
  const [announcement, setAnnouncement] = useState<StudentAnnouncement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchModules = useCallback(async (email: string) => {
    setLoading(true);
    setError(null);
    if (DEBUG_UI) console.log("Fetching modules for email:", email);

    try {
      const { data, error: requestError } = await getModulesMap(email);
      if (requestError) {
        if (process.env.NODE_ENV === "development" || DEBUG_UI) {
          console.error("Error fetching modules:", requestError);
        }
        setError(requestError);
        setModules([]);
      } else {
        setModules(data?.modules || []);
        // Closed on this device already: hidden at once, even before the API has heard of it.
        const next = data?.announcement ?? null;
        setAnnouncement(next && !readClosedAnnouncements(email).includes(next.id) ? next : null);
      }
    } catch (requestError) {
      if (process.env.NODE_ENV === "development" || DEBUG_UI) {
        console.error("Error fetching modules:", requestError);
      }
      setError(tr("modules.loadError"));
      setModules([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const email = session?.user?.email;
    if (!email) {
      if (status !== "loading") setLoading(false);
      return;
    }

    void fetchModules(email);
  }, [fetchModules, session?.user?.email, status]);

  const getProgressColor = (progress?: { completed: boolean; progress: number }) => {
    if (!progress) return "bg-gray-300";
    if (progress.completed) return "bg-green-500";
    if (progress.progress > 0) return "bg-yellow-400";
    return "bg-gray-300";
  };

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="h-11 w-11 animate-spin rounded-full border-4 border-purple-200 border-t-purple-600" />
      </div>
    );
  }

  if (!session) {
    return <AuthRedirectScreen loading={false} />;
  }

  const retry = () => {
    if (session.user?.email) void fetchModules(session.user.email);
  };

  const closeAnnouncement = () => {
    const email = session.user?.email;
    if (!announcement || !email) return;
    rememberClosedAnnouncement(email, announcement.id);
    setAnnouncement(null);
    void dismissAnnouncement(announcement.id, email);
  };

  return (
    <div className="min-h-screen bg-gradient-math animate-gradient pb-20 md:pb-0 relative">
      <div className="absolute inset-0 bg-black/5" />
      <DesktopNav />
      <main className="md:ml-64 flex justify-center px-4 sm:px-6 lg:px-8 py-8 relative z-10">
        <div className="w-full max-w-6xl">
          {announcement ? <AnnouncementBanner announcement={announcement} onClose={closeAnnouncement} /> : null}
          <div className="glass rounded-3xl shadow-2xl p-6 border border-white/30 mb-6">
            <div className="flex items-center justify-between mb-6">
              <h1 className="text-4xl font-bold leading-normal py-1 bg-gradient-to-r from-purple-600 via-pink-600 to-blue-600 dark:from-purple-400 dark:via-pink-400 dark:to-blue-400 bg-clip-text text-transparent">
                {t("modules.mapTitle")}
              </h1>
            </div>

            <div className="min-h-[360px]">
              {loading ? (
                <div className={MODULE_GRID_CLASSES} role="status" aria-label={t("modules.loadingAria")}>
                  {[0, 1, 2].map((index) => (
                    <ModuleCardSkeleton key={index} />
                  ))}
                </div>
              ) : error ? (
                <div className="flex flex-col items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-red-700 sm:flex-row sm:items-center sm:justify-between">
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={retry}
                    className="shrink-0 rounded-xl bg-purple-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-purple-700"
                  >
                    {t("profile.reload")}
                  </button>
                </div>
              ) : modules.length === 0 ? (
                <div className="rounded-2xl border border-white/60 bg-white/60 px-6 py-16 text-center font-semibold text-slate-500">
                  {t("modules.empty")}
                </div>
              ) : (
                <div className={MODULE_GRID_CLASSES}>
                  {modules.map((module) => (
                    <Link key={module.id} href={`/modules/${module.id}`} className="block h-full rounded-2xl">
                      <div className="glass flex h-full flex-col rounded-2xl shadow-xl p-6 border border-white/30 hover:border-purple-400 transition-all">
                        <ContentIcon value={module.icon} fallback="book" size={32} className="mb-4 text-indigo-600" />
                        <h3 className="text-xl font-bold text-gray-800 mb-2">{module.name}</h3>
                        {module.description && (
                          <p className="text-gray-600 text-sm mb-2 line-clamp-2">{module.description}</p>
                        )}
                        <div className="mt-auto pt-2">
                          <div className="w-full bg-gray-200 rounded-full h-2">
                            <div
                              className={`h-2 rounded-full transition-all ${getProgressColor(module.progress)}`}
                              style={{ width: `${(module.progress?.progress || 0) * 100}%` }}
                            />
                          </div>
                          <div className="text-xs text-gray-500 mt-1">
                            {t("modules.sectionsProgress", { done: module.progress?.completed_sections || 0, count: module.progress?.total_sections || 0 })}
                          </div>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
      <MobileNav currentPage="modules" />
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import AnnouncementBanner from "@/components/modules/AnnouncementBanner";
import ModuleMathArt from "@/components/modules/ModuleMathArt";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import DonutRing from "@/components/ui/DonutRing";
import Icon from "@/components/ui/Icon";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { dismissAnnouncement, getModulesMap } from "@/lib/api";
import { readClosedAnnouncements, rememberClosedAnnouncement } from "@/lib/announcements";
import { resolveModuleVisual } from "@/lib/theme/qarqyn";
import { useRequireAuth } from "@/lib/use-require-auth";
import type { Module } from "@/types";
import type { StudentAnnouncement } from "@/types";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

const DEBUG_UI = process.env.NEXT_PUBLIC_DEBUG_UI === "true";

function clampPercent(progress?: number): number {
  const n = Number.isFinite(progress) ? Number(progress) : 0;
  return Math.max(0, Math.min(100, Math.round(n * 100)));
}

function ModuleCardSkeleton() {
  return (
    <div className="qmu-card overflow-hidden">
      <div className="px-4 py-4 flex items-center justify-between" style={{ backgroundColor: "var(--qmu-surface-2)" }}>
        <SkeletonLoader variant="rect" width={44} height={44} className="rounded-2xl" />
        <SkeletonLoader variant="circle" width={38} height={38} />
      </div>
      <div className="p-4 space-y-3">
        <SkeletonLoader variant="rect" width="68%" height={20} className="rounded-lg" />
        <SkeletonLoader variant="rect" width="45%" height={14} className="rounded-md" />
      </div>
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

  // Promote the current active module (first started & incomplete, or first incomplete if none started)
  // to the hero card. It renders ONCE there so each module link is unique on the page.
  const { heroEntry, gridEntries } = useMemo(() => {
    const indexed = modules.map((mod, idx) => ({
      mod,
      idx,
      visual: resolveModuleVisual(mod.name, idx),
      pct: clampPercent(mod.progress?.progress),
      done: Boolean(mod.progress?.completed),
    }));

    if (indexed.length <= 1) {
      return { heroEntry: null, gridEntries: indexed };
    }

    const activeInProgress = indexed.find((entry) => !entry.done && entry.pct > 0);
    const firstIncomplete = indexed.find((entry) => !entry.done);
    const hero = activeInProgress ?? firstIncomplete ?? null;

    if (!hero) {
      return { heroEntry: null, gridEntries: indexed };
    }

    return {
      heroEntry: hero,
      gridEntries: indexed.filter((entry) => entry.mod.id !== hero.mod.id),
    };
  }, [modules]);

  const formatModuleMeta = (mod: Module) => {
    const totalLessons = mod.progress?.total_lessons ?? 0;
    const completedLessons = mod.progress?.completed_lessons ?? 0;
    if (totalLessons > 0) {
      return t("modules.lessonsProgress", { done: completedLessons, count: totalLessons });
    }
    return t("modules.sectionsProgress", {
      done: mod.progress?.completed_sections || 0,
      count: mod.progress?.total_sections || 0,
    });
  };

  if (status === "loading") {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center">
        <div
          className="h-11 w-11 animate-spin rounded-full border-4"
          style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
        />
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
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />

      {/* Mobile brand header */}
      <header
        className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3"
        style={{
          backgroundColor: "var(--qmu-surface)",
          borderBottom: "2px solid var(--qmu-border)",
        }}
      >
        <Link href="/modules" className="flex items-center gap-2.5">
          <span
            className="qmu-display flex h-8 w-8 items-center justify-center rounded-xl text-xs font-extrabold"
            style={{
              backgroundColor: "var(--qmu-brand)",
              color: "var(--qmu-brand-fg)",
              boxShadow: "0 3px 0 var(--qmu-brand-edge)",
            }}
          >
            QM
          </span>
          <span className="qmu-display text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
            QazMath
          </span>
        </Link>
        {!loading && modules.length > 0 && (
          <span
            className="qmu-mono rounded-full px-2.5 py-1 text-xs font-semibold"
            style={{
              backgroundColor: "var(--qmu-surface-2)",
              color: "var(--qmu-muted)",
              border: "1.5px solid var(--qmu-border)",
            }}
          >
            {t("modules.modulesCount", { count: modules.length })}
          </span>
        )}
      </header>

      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-5 sm:py-8">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          {announcement ? <AnnouncementBanner announcement={announcement} onClose={closeAnnouncement} /> : null}

          {/* Page Title Bar */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h1
              className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight"
              style={{ color: "var(--qmu-fg)" }}
            >
              {t("modules.mapTitle")}
            </h1>
            {!loading && modules.length > 0 && (
              <span
                className="qmu-mono hidden md:inline-block text-xs font-semibold"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("modules.modulesCount", { count: modules.length })}
              </span>
            )}
          </div>

          {loading ? (
            <div className="space-y-6" role="status" aria-label={t("modules.loadingAria")}>
              <div className="qmu-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <SkeletonLoader variant="rect" width={60} height={60} className="rounded-2xl shrink-0" />
                  <div className="space-y-2 w-48">
                    <SkeletonLoader variant="rect" width="60%" height={14} className="rounded-full" />
                    <SkeletonLoader variant="rect" width="90%" height={24} className="rounded-lg" />
                    <SkeletonLoader variant="rect" width="75%" height={14} className="rounded-md" />
                  </div>
                </div>
                <SkeletonLoader variant="rect" width={150} height={46} className="rounded-2xl" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {[0, 1, 2].map((index) => (
                  <ModuleCardSkeleton key={index} />
                ))}
              </div>
            </div>
          ) : error ? (
            <div
              className="flex flex-col items-start gap-3 rounded-3xl p-5 sm:flex-row sm:items-center sm:justify-between"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-danger)",
              }}
            >
              <span className="font-bold">{error}</span>
              <button
                type="button"
                onClick={retry}
                className="qmu-btn-primary shrink-0 px-4 py-2 text-sm"
              >
                {t("profile.reload")}
              </button>
            </div>
          ) : modules.length === 0 ? (
            <div
              className="qmu-card px-6 py-16 text-center font-bold"
              style={{ color: "var(--qmu-muted)" }}
            >
              {t("modules.empty")}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Hero Active Module */}
              {heroEntry && (
                <Link
                  href={`/modules/${heroEntry.mod.id}`}
                  className={`${heroEntry.visual.themeClass} qmu-tactile group block rounded-3xl p-5 sm:p-6 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]`}
                  style={{
                    backgroundColor: "var(--qmu-mod-bg)",
                    border: "2px solid var(--qmu-mod-line)",
                    boxShadow: "0 5px 0 var(--qmu-mod-edge)",
                  }}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6">
                    <div className="flex items-start gap-4 min-w-0">
                      <div
                        className="p-2.5 rounded-2xl shrink-0"
                        style={{
                          backgroundColor: "var(--qmu-surface)",
                          border: "2px solid var(--qmu-mod-line)",
                        }}
                      >
                        <ModuleMathArt kind={heroEntry.visual.art} size={48} />
                      </div>
                      <div className="min-w-0">
                        <span
                          className="qmu-display inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wide"
                          style={{
                            backgroundColor: "var(--qmu-brand)",
                            color: "var(--qmu-brand-fg)",
                          }}
                        >
                          {t("modules.currentBadge")} · {heroEntry.pct}%
                        </span>
                        <h2
                          className="qmu-display mt-1.5 text-xl sm:text-2xl font-extrabold leading-tight"
                          style={{ color: "var(--qmu-fg)" }}
                        >
                          {heroEntry.mod.name}
                        </h2>
                        {heroEntry.mod.description?.trim() ? (
                          <p
                            className="mt-1 text-sm font-semibold line-clamp-2"
                            style={{ color: "var(--qmu-fg-2)" }}
                          >
                            {heroEntry.mod.description}
                          </p>
                        ) : null}
                        <div className="mt-3 flex items-center gap-3 max-w-sm">
                          <div
                            className="h-2 flex-1 overflow-hidden rounded-full"
                            style={{ backgroundColor: "var(--qmu-surface)" }}
                          >
                            <div
                              className="h-full rounded-full transition-[width] duration-500"
                              style={{
                                width: `${heroEntry.pct}%`,
                                backgroundColor: "var(--qmu-mod-accent)",
                              }}
                            />
                          </div>
                          <span
                            className="qmu-mono shrink-0 text-xs font-semibold"
                            style={{ color: "var(--qmu-muted)" }}
                          >
                            {formatModuleMeta(heroEntry.mod)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className="qmu-btn-primary inline-flex items-center justify-center gap-2 px-5 py-3 text-sm shrink-0 w-full sm:w-auto">
                      {heroEntry.pct > 0 ? t("mreview.continue") : t("journey.start")}
                      <Icon name="arrowRight" size={16} />
                    </span>
                  </div>
                </Link>
              )}

              {/* Remaining Modules Grid */}
              {gridEntries.length > 0 && (
                <section className="space-y-3.5">
                  {heroEntry && (
                    <h2
                      className="qmu-display text-lg sm:text-xl font-extrabold"
                      style={{ color: "var(--qmu-fg)" }}
                    >
                      {t("modules.otherTitle")}
                    </h2>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 auto-rows-fr">
                    {gridEntries.map(({ mod, visual, pct, done }) => (
                      <Link
                        key={mod.id}
                        href={`/modules/${mod.id}`}
                        className={`${visual.themeClass} qmu-card-interactive group flex h-full flex-col overflow-hidden focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]`}
                      >
                        {/* Colored visual band with math art + progress ring */}
                        <div
                          className="px-4 py-4 flex items-center justify-between gap-3"
                          style={{ backgroundColor: "var(--qmu-mod-bg)" }}
                        >
                          <ModuleMathArt kind={visual.art} size={44} />
                          <DonutRing
                            percent={done ? 100 : pct}
                            size={40}
                            stroke={4}
                            color={done ? "var(--qmu-success-solid)" : "var(--qmu-mod-accent)"}
                          />
                        </div>

                        {/* Module body */}
                        <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
                          <div>
                            <h3
                              className="qmu-display text-base sm:text-lg font-extrabold leading-snug"
                              style={{ color: "var(--qmu-fg)" }}
                            >
                              {mod.name}
                            </h3>
                            {mod.description?.trim() && (
                              <p
                                className="mt-1 text-xs sm:text-sm font-semibold line-clamp-2"
                                style={{ color: "var(--qmu-muted)" }}
                              >
                                {mod.description}
                              </p>
                            )}
                          </div>

                          <div
                            className="pt-2.5 flex items-center justify-between gap-2 text-xs font-bold"
                            style={{ borderTop: "1.5px solid var(--qmu-surface-2)" }}
                          >
                            <span className="qmu-mono" style={{ color: "var(--qmu-muted)" }}>
                              {formatModuleMeta(mod)}
                            </span>
                            <span
                              className="qmu-display inline-flex items-center gap-1 shrink-0 font-extrabold"
                              style={{ color: done ? "var(--qmu-success)" : "var(--qmu-mod-accent)" }}
                            >
                              {done ? (
                                <>
                                  {t("journey.status.completed")} <Icon name="check" size={14} />
                                </>
                              ) : pct > 0 ? (
                                <>
                                  {pct}% <Icon name="arrowRight" size={13} />
                                </>
                              ) : (
                                <>
                                  {t("journey.start")} <Icon name="arrowRight" size={13} />
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </main>

      <MobileNav currentPage="modules" />
    </div>
  );
}

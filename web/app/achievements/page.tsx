"use client";
import Icon, { ContentIcon } from "@/components/ui/Icon";


import Link from "next/link";
import { useState, useEffect, useCallback } from "react";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import MobileNav from "@/components/MobileNav";
import DesktopNav from "@/components/DesktopNav";
import { UserData } from "@/types";
import { getUserData } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-require-auth";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

export default function AchievementsPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const sessionEmail = session?.user?.email || null;
  const [userData, setUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchUserData = useCallback(async () => {
    if (!sessionEmail) return;

    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchError } = await getUserData(sessionEmail);
      if (fetchError) {
        if (process.env.NODE_ENV === "development") {
          console.error("Failed to fetch user data:", fetchError);
        }
        setUserData(null);
        setError(fetchError);
      } else if (data) {
        setUserData(data);
      }
    } catch (err) {
      if (process.env.NODE_ENV === "development") {
        console.error("Error fetching user data:", err);
      }
      setUserData(null);
      setError(tr("achievements.loadError"));
    } finally {
      setLoading(false);
    }
  }, [sessionEmail]);

  useEffect(() => {
    if (sessionEmail) {
      void fetchUserData();
    } else if (status !== "loading") {
      setLoading(false);
    }
  }, [sessionEmail, status, fetchUserData]);

  if (status === "loading" || (session && loading)) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center pb-20 md:pb-0">
        <div className="text-center">
          <div
            className="w-12 h-12 border-4 rounded-full animate-spin mx-auto mb-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
          <div className="font-bold" style={{ color: "var(--qmu-fg-2)" }}>
            {t("common.loading")}
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return <AuthRedirectScreen loading={false} />;
  }

  const unlockedCount = userData?.achievements?.filter((a) => a.unlocked).length || 0;
  const totalCount = userData?.achievements?.length || 0;
  const progressPct = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0;

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-4xl space-y-6">
          <div className="space-y-4">
            <Link
              href="/profile"
              className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              <Icon name="arrowLeft" size={16} />
              <span>{t("common.back")}</span>
            </Link>

            <div className="qmu-card p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight" style={{ color: "var(--qmu-fg)" }}>
                  {t("achievements.all")}
                </h1>
                <span
                  className="qmu-mono inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-sm font-bold"
                  style={{
                    backgroundColor: "var(--qmu-gold-soft)",
                    color: "var(--qmu-gold)",
                    border: "1.5px solid var(--qmu-gold-line)",
                  }}
                >
                  <Icon name="trophy" size={15} />
                  <span>
                    {unlockedCount} / {totalCount}
                  </span>
                </span>
              </div>
              <p className="mt-1.5 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                {t("achievements.unlocked")}: {unlockedCount} / {totalCount}
              </p>
              {totalCount > 0 && (
                <div
                  className="mt-3.5 h-2.5 overflow-hidden rounded-full"
                  style={{ backgroundColor: "var(--qmu-surface-2)" }}
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t("achievements.all")}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${progressPct}%`, backgroundColor: "var(--qmu-gold-solid)" }}
                  />
                </div>
              )}
            </div>
          </div>

          {error ? (
            <div
              className="qmu-card p-8 sm:p-10 text-center space-y-4"
              style={{ borderColor: "var(--qmu-danger-line)" }}
            >
              <div
                className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-danger-soft)",
                  color: "var(--qmu-danger)",
                  border: "2px solid var(--qmu-danger-line)",
                }}
              >
                <Icon name="info" className="w-7 h-7" />
              </div>
              <div role="alert" className="qmu-display text-base font-extrabold" style={{ color: "var(--qmu-danger)" }}>
                {error}
              </div>
              <button
                type="button"
                onClick={() => void fetchUserData()}
                className="qmu-btn-primary px-6 py-2.5 text-sm"
              >
                {t("profile.reload")}
              </button>
            </div>
          ) : userData?.achievements && userData.achievements.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {userData.achievements.map((achievement) => {
                const unlocked = achievement.unlocked;
                return (
                  <div
                    key={achievement.id}
                    className="qmu-tactile flex flex-col items-center rounded-3xl p-5 text-center hover:-translate-y-0.5"
                    style={
                      unlocked
                        ? {
                            backgroundColor: "var(--qmu-surface)",
                            border: "2px solid var(--qmu-gold-line)",
                            boxShadow: "0 4px 0 var(--qmu-gold-line)",
                          }
                        : {
                            backgroundColor: "var(--qmu-surface)",
                            border: "2px solid var(--qmu-border)",
                            boxShadow: "0 4px 0 var(--qmu-card-edge)",
                          }
                    }
                    title={achievement.description}
                  >
                    <div
                      className="mb-3.5 flex h-16 w-16 items-center justify-center rounded-full"
                      style={
                        unlocked
                          ? {
                              backgroundColor: "var(--qmu-gold-soft)",
                              color: "var(--qmu-gold)",
                              border: "3px solid var(--qmu-gold-solid)",
                            }
                          : {
                              backgroundColor: "var(--qmu-surface-2)",
                              color: "var(--qmu-muted)",
                              border: "2px solid var(--qmu-border-strong)",
                            }
                      }
                    >
                      <ContentIcon value={achievement.icon} size={30} />
                    </div>
                    <div
                      className="qmu-display text-sm sm:text-base font-extrabold leading-snug"
                      style={{ color: unlocked ? "var(--qmu-fg)" : "var(--qmu-muted)" }}
                    >
                      {achievement.name}
                    </div>
                    <div
                      className="mt-1.5 text-xs font-semibold leading-relaxed"
                      style={{ color: unlocked ? "var(--qmu-fg-2)" : "var(--qmu-muted)" }}
                    >
                      {achievement.description}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="qmu-card p-10 text-center space-y-3">
              <div
                className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  color: "var(--qmu-muted)",
                  border: "2px solid var(--qmu-border)",
                }}
              >
                <Icon name="award" className="w-7 h-7" />
              </div>
              <div className="font-bold" style={{ color: "var(--qmu-muted)" }}>
                {t("achievements.notLoaded")}
              </div>
            </div>
          )}
        </div>
      </main>

      <MobileNav currentPage="profile" />
    </div>
  );
}


"use client";
import Icon, { ContentIcon } from "@/components/ui/Icon";


import { useSession } from "next-auth/react";
import { useParams } from "next/navigation";
import { useState, useEffect } from "react";
import Link from "next/link";
import MobileNav from "@/components/MobileNav";
import DesktopNav from "@/components/DesktopNav";
import { UserData } from "@/types";
import { getPublicUserDataById, getUserData } from "@/lib/api";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

export default function PublicAchievementsPage() {
  const { data: session } = useSession();
  const params = useParams();
  const { t } = useI18n();
  const sessionEmail = session?.user?.email || null;
  const rawUserId = params?.id ? Number(params.id) : NaN;
  const userId = Number.isInteger(rawUserId) && rawUserId > 0 ? rawUserId : null;
  const [userData, setUserData] = useState<UserData | null>(null);
  const [currentUserData, setCurrentUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setUserData(null);
      setError(tr("publicProfile.badId"));
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const { data, error: fetchError } = await getPublicUserDataById(userId);
        if (cancelled) return;
        if (fetchError) {
          if (process.env.NODE_ENV === "development") {
            console.error("Failed to fetch user data:", fetchError);
          }
          setError(fetchError);
        } else if (data) {
          setUserData(data);
        }
      } catch (err) {
        if (!cancelled) {
          if (process.env.NODE_ENV === "development") {
            console.error("Error fetching user data:", err);
          }
          setError(tr("achievements.loadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (!sessionEmail) {
      setCurrentUserData(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await getUserData(sessionEmail);
        if (!cancelled && data) {
          setCurrentUserData(data);
        }
      } catch {
        // Silently fail - not critical
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionEmail]);

  if (loading) {
    return (
      <div className="qmu-page min-h-screen pb-24 md:pb-12">
        <DesktopNav />
        <MobileNav currentPage="achievements" />
        <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="mx-auto w-full max-w-4xl space-y-5">
            <div className="qmu-card p-6 space-y-3">
              <SkeletonLoader variant="rect" width="40%" height={28} className="rounded-lg" />
              <SkeletonLoader variant="rect" width="100%" height={10} className="rounded-full" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="qmu-card p-5 flex flex-col items-center gap-3">
                  <SkeletonLoader variant="circle" width={64} height={64} />
                  <SkeletonLoader variant="rect" width="70%" height={16} className="rounded-md" />
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (error || !userData) {
    return (
      <div className="qmu-page min-h-screen pb-24 md:pb-12">
        <DesktopNav />
        <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-8">
          <div className="mx-auto w-full max-w-4xl">
            <div className="qmu-card p-10 text-center space-y-4">
              <div
                className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  color: "var(--qmu-muted)",
                  border: "2px solid var(--qmu-border)",
                }}
              >
                <Icon name="info" className="w-7 h-7" />
              </div>
              <div className="qmu-display text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                {error || t("publicProfile.notFound")}
              </div>
              <Link href="/achievements" className="qmu-btn-primary inline-flex items-center px-6 py-3 text-sm">
                {t("achievements.backTo")}
              </Link>
            </div>
          </div>
        </main>
        <MobileNav currentPage="achievements" />
      </div>
    );
  }

  const unlockedCount = userData?.achievements?.filter((a) => a.unlocked).length || 0;
  const totalCount = userData?.achievements?.length || 0;
  const progressPct = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0;
  // Check if this is current user's profile by comparing user IDs
  const isCurrentUser = currentUserData?.id === userData?.id;

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-4xl space-y-6">
          <div className="space-y-4">
            {!isCurrentUser && (
              <Link
                href={`/profile/${userData.id}`}
                className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
              >
                <Icon name="arrowLeft" size={16} />
                <span>{t("achievements.backToProfile")}</span>
              </Link>
            )}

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
                {isCurrentUser
                  ? t("achievements.yoursUnlocked")
                  : t("achievements.userUnlocked", { name: userData.nickname || t("achievements.userFallback") })}
                : {unlockedCount} / {totalCount}
              </p>
              {totalCount > 0 && (
                <div
                  className="mt-3.5 h-2.5 overflow-hidden rounded-full"
                  style={{ backgroundColor: "var(--qmu-surface-2)" }}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${progressPct}%`, backgroundColor: "var(--qmu-gold-solid)" }}
                  />
                </div>
              )}
            </div>
          </div>

          {userData?.achievements && userData.achievements.length > 0 ? (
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

      <MobileNav currentPage="achievements" />
    </div>
  );
}

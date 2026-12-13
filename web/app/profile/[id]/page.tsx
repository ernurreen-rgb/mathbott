"use client";
import Icon from "@/components/ui/Icon";


import { useParams } from "next/navigation";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import MobileNav from "@/components/MobileNav";
import DesktopNav from "@/components/DesktopNav";
import WeekActivityPanel from "../_components/WeekActivityPanel";
import { UserData } from "@/types";
import { getPublicUserDataById } from "@/lib/api";
import { getProfileWeekActivityDaysSet } from "@/lib/week-activity";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

export default function PublicProfilePage() {
  const params = useParams();
  const { t } = useI18n();
  const rawId = typeof params?.id === "string" ? params.id.trim() : "";
  const parsedId = /^\d+$/.test(rawId) ? Number(rawId) : NaN;
  const userId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : null;
  const [userData, setUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [streakAnimated, setStreakAnimated] = useState(false);

  const weekDays = [
    { short: t("week.short.1"), weekDay: 1 }, // Monday
    { short: t("week.short.2"), weekDay: 2 }, // Tuesday
    { short: t("week.short.3"), weekDay: 3 }, // Wednesday
    { short: t("week.short.4"), weekDay: 4 }, // Thursday
    { short: t("week.short.5"), weekDay: 5 }, // Friday
    { short: t("week.short.6"), weekDay: 6 }, // Saturday
    { short: t("week.short.0"), weekDay: 0 }, // Sunday
  ];
  const streakDaysSet = getProfileWeekActivityDaysSet({
    recentActivityTimestamps: userData?.recent_activity_timestamps,
    streak: userData?.streak,
    lastStreakDate: userData?.last_streak_date,
  });

  const fetchUserData = useCallback(async () => {
    if (!userId || isNaN(userId)) return;

    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchError } = await getPublicUserDataById(userId);
      if (fetchError) {
        // Only log in development
        if (process.env.NODE_ENV === "development") {
          console.error("Failed to fetch user data:", fetchError);
        }
        setError(fetchError);
      } else if (data) {
        setUserData(data);
      }
    } catch (err) {
      // Only log in development
      if (process.env.NODE_ENV === "development") {
        console.error("Error fetching user data:", err);
      }
      setError(tr("publicProfile.loadError"));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (userData?.streak && userData.streak > 0) {
      setStreakAnimated(true);
      const timer = setTimeout(() => setStreakAnimated(false), 1500);
      return () => clearTimeout(timer);
    }
  }, [userData?.streak]);

  useEffect(() => {
    if (userId && !isNaN(userId)) {
      fetchUserData();
    } else {
      setError(tr("publicProfile.badId"));
      setLoading(false);
    }
  }, [userId, fetchUserData]);

  if (loading) {
    return (
      <div className="qmu-page min-h-screen pb-24 md:pb-12">
        <DesktopNav />
        <MobileNav currentPage="profile" />
        <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="mx-auto w-full max-w-3xl space-y-5">
            <div className="qmu-card p-6 flex items-center gap-4">
              <SkeletonLoader variant="circle" width={72} height={72} />
              <SkeletonLoader variant="rect" width="40%" height={26} className="rounded-lg" />
            </div>
            <div className="qmu-card p-6">
              <SkeletonLoader variant="rect" width="100%" height={72} className="rounded-2xl" />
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
          <div className="mx-auto w-full max-w-3xl">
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
              <Link href="/modules" className="qmu-btn-primary inline-flex items-center px-6 py-3 text-sm">
                {t("publicProfile.backToModules")}
              </Link>
            </div>
          </div>
        </main>
        <MobileNav currentPage="profile" />
      </div>
    );
  }

  const initial = userData?.nickname?.[0]?.toUpperCase() || null;

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-3xl space-y-5">
          {/* Public Profile Header Card */}
          <section className="qmu-card p-5 sm:p-7">
            <div className="flex items-center gap-4 sm:gap-5">
              <div
                className="qmu-display flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full text-2xl sm:text-3xl font-extrabold"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  color: "var(--qmu-brand-ink)",
                  border: "3px solid var(--qmu-brand)",
                  boxShadow: "0 4px 0 var(--qmu-brand-line)",
                }}
              >
                {initial || <Icon name="user" className="h-8 w-8" />}
              </div>
              <div className="min-w-0 flex-1">
                <h1
                  className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight break-words"
                  style={{ color: "var(--qmu-fg)" }}
                >
                  {userData?.nickname || t("profile.user")}
                </h1>
              </div>
            </div>
          </section>

          <WeekActivityPanel
            streakAnimated={streakAnimated}
            userData={userData}
            weekDays={weekDays}
            streakDaysSet={streakDaysSet}
          />
        </div>
      </main>

      <MobileNav currentPage="profile" />
    </div>
  );
}

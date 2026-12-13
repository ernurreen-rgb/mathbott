"use client";
import Icon from "@/components/ui/Icon";

import StreakReminderCard from "./_components/StreakReminderCard";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { useI18n } from "@/lib/i18n/provider";

import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useRequireAuth } from "@/lib/use-require-auth";
import { signOut } from "next-auth/react";
import Link from "next/link";

/** The student's settings, opened from the profile: streak reminder, language, theme and sign-out. */
export default function SettingsPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const sessionEmail = session?.user?.email || "";

  if (status === "loading") {
    return (
      <div className="qmu-page min-h-screen pb-24 md:pb-12">
        <DesktopNav />
        <MobileNav currentPage="profile" />
        <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="mx-auto w-full max-w-3xl space-y-5">
            <SkeletonLoader variant="rect" width={160} height={38} className="rounded-2xl" />
            <SkeletonLoader variant="rect" width={200} height={32} className="rounded-xl" />
            <div className="qmu-card p-6">
              <SkeletonLoader variant="rect" width="100%" height={48} className="rounded-2xl" />
            </div>
            <div className="qmu-card p-6">
              <SkeletonLoader variant="rect" width="100%" height={48} className="rounded-2xl" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!session) {
    return <AuthRedirectScreen loading={false} />;
  }

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-3xl space-y-6">
          <div className="space-y-4">
            <Link
              href="/profile"
              className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              <Icon name="arrowLeft" size={16} />
              <span>{t("settings.backToProfile")}</span>
            </Link>
            <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight" style={{ color: "var(--qmu-fg)" }}>
              {t("settings.title")}
            </h1>
          </div>

          <div className="space-y-4">
            {sessionEmail && <StreakReminderCard email={sessionEmail} />}

            <section
              aria-labelledby="language-title"
              className="qmu-card flex flex-wrap items-center gap-4 p-5"
            >
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  color: "var(--qmu-brand-ink)",
                  border: "2px solid var(--qmu-brand-line)",
                }}
              >
                <Icon name="globe" className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <h2 id="language-title" className="qmu-display text-base sm:text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {t("language.title")}
                </h2>
                <p className="text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("language.hint")}
                </p>
              </div>
              <LanguageSwitcher className="w-full sm:w-auto" />
            </section>

            <section
              aria-labelledby="theme-title"
              className="qmu-card flex flex-wrap items-center gap-4 p-5"
            >
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  color: "var(--qmu-brand-ink)",
                  border: "2px solid var(--qmu-brand-line)",
                }}
              >
                <Icon name="moon" className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <h2 id="theme-title" className="qmu-display text-base sm:text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {t("theme.title")}
                </h2>
                <p className="text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("theme.hint")}
                </p>
              </div>
              <ThemeSwitcher className="w-full sm:w-auto" />
            </section>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/" })}
                className="qmu-display qmu-tactile w-full rounded-2xl py-3.5 px-6 text-base font-extrabold inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-danger-line)]"
                style={{
                  backgroundColor: "var(--qmu-danger-soft)",
                  color: "var(--qmu-danger)",
                  border: "2px solid var(--qmu-danger-line)",
                  boxShadow: "0 4px 0 var(--qmu-danger-line)",
                }}
              >
                <Icon name="logOut" className="w-5 h-5" />
                <span>{t("profile.signOut")}</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      <MobileNav currentPage="profile" />
    </div>
  );
}

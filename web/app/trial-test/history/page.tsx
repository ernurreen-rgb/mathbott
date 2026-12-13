"use client";
import Icon from "@/components/ui/Icon";

import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import { useRequireAuth } from "@/lib/use-require-auth";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { getTrialTestsAttempted } from "@/lib/api";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";
import { TrialTest } from "@/types";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import MathText from "@/components/ui/MathText";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";

export default function TrialTestHistoryPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const [tests, setTests] = useState<TrialTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchTests = useCallback(async () => {
    if (!session?.user?.email) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await getTrialTestsAttempted(session.user.email);
      if (err) {
        setError(err);
        setTests([]);
      } else if (data) {
        setTests(data);
      } else {
        setTests([]);
      }
    } catch {
      setError(tr("trial.loadError"));
      setTests([]);
    } finally {
      setLoading(false);
    }
  }, [session?.user?.email]);

  useEffect(() => {
    void fetchTests();
  }, [fetchTests]);

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-4xl space-y-6">
          <div className="space-y-4">
            <Link
              href="/trial-test"
              className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            >
              <Icon name="arrowLeft" size={16} />
              <span>{t("trial.allTests")}</span>
            </Link>
            <h1
              className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight"
              style={{ color: "var(--qmu-fg)" }}
            >
              {t("trial.history")}
            </h1>
          </div>

          {loading ? (
            <div role="status" aria-label={t("common.loading")} className="space-y-3">
              {[0, 1, 2].map((index) => (
                <div key={index} className="qmu-card p-5 flex items-center justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <SkeletonLoader variant="rect" width="55%" height={20} className="rounded-lg" />
                    <SkeletonLoader variant="rect" width="38%" height={14} className="rounded-md" />
                  </div>
                  <SkeletonLoader variant="rect" width={110} height={18} className="rounded-md shrink-0" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 rounded-3xl p-5 sm:flex-row sm:items-center sm:justify-between"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-danger)",
              }}
            >
              <span className="text-sm font-bold">{error}</span>
              <button
                type="button"
                onClick={() => void fetchTests()}
                className="qmu-btn-primary shrink-0 px-4 py-2 text-sm"
              >
                {t("profile.reload")}
              </button>
            </div>
          ) : tests.length === 0 ? (
            <div className="qmu-card px-6 py-14 text-center space-y-4">
              <div
                className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  color: "var(--qmu-brand-ink)",
                  border: "2px solid var(--qmu-brand-line)",
                }}
              >
                <Icon name="test" size={28} />
              </div>
              <p className="text-sm sm:text-base font-bold" style={{ color: "var(--qmu-muted)" }}>
                {t("trialHistory.empty")}
              </p>
              <div>
                <Link
                  href="/trial-test"
                  className="qmu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  <span>{t("trialHistory.goToTests")}</span>
                  <Icon name="arrowRight" size={16} />
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {tests.map((test) => (
                <Link
                  key={test.id}
                  href={`/trial-test/${test.id}/results`}
                  className="qmu-card-interactive group flex items-center justify-between gap-4 p-4 sm:p-5 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
                >
                  <div className="min-w-0 flex-1">
                    <h2
                      className="qmu-display text-base sm:text-lg font-extrabold truncate"
                      style={{ color: "var(--qmu-fg)" }}
                    >
                      {test.title}
                    </h2>
                    {test.description?.trim() && (
                      <p
                        className="mt-0.5 text-xs sm:text-sm font-semibold truncate"
                        style={{ color: "var(--qmu-muted)" }}
                      >
                        <MathText text={test.description} />
                      </p>
                    )}
                  </div>
                  <span
                    className="qmu-display inline-flex shrink-0 items-center gap-1.5 text-xs sm:text-sm font-extrabold whitespace-nowrap"
                    style={{ color: "var(--qmu-brand-ink)" }}
                  >
                    <span>{t("trialHistory.viewResults")}</span>
                    <Icon
                      name="arrowRight"
                      size={15}
                      className="transition-transform group-hover:translate-x-0.5"
                    />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </main>
      <MobileNav currentPage="trial-test" />
    </div>
  );
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import ModuleLessonJourney, {
  sortJourneySections,
} from "@/components/modules/ModuleLessonJourney";
import Icon from "@/components/ui/Icon";
import MathText from "@/components/ui/MathText";
import { getModuleDetails } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-require-auth";
import type { ModuleDetails } from "@/types";
import styles from "./ModuleDetail.module.css";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

function PageLoader({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="qmu-page flex min-h-screen items-center justify-center"
    >
      <div
        className="h-12 w-12 animate-spin rounded-full border-4"
        style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
      />
    </div>
  );
}

export default function ModuleDetailPage() {
  const { data: session, status: sessionStatus } = useRequireAuth();
  const { t } = useI18n();
  const params = useParams();
  const rawModuleId = Array.isArray(params.id) ? params.id[0] : params.id;
  const moduleId = Number(rawModuleId);
  const isValidModuleId = Number.isInteger(moduleId) && moduleId > 0;
  const sessionEmail = session?.user?.email || null;

  const [module, setModule] = useState<ModuleDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [guideSectionId, setGuideSectionId] = useState<number | null>(null);
  const didScrollToHashRef = useRef(false);
  const guideButtonRef = useRef<HTMLButtonElement | null>(null);
  const guideCloseButtonRef = useRef<HTMLButtonElement>(null);

  const fetchModule = useCallback(async () => {
    if (!sessionEmail || !isValidModuleId) return;

    setLoading(true);
    setError(null);
    try {
      const { data, error: requestError } = await getModuleDetails(
        moduleId,
        sessionEmail,
      );
      if (requestError) {
        setError(requestError);
        setModule(null);
      } else {
        setModule(data);
      }
    } catch (requestError) {
      if (process.env.NODE_ENV === "development") {
        console.error("Failed to load module:", requestError);
      }
      setError(tr("module.loadFailed"));
      setModule(null);
    } finally {
      setLoading(false);
    }
  }, [isValidModuleId, moduleId, sessionEmail]);

  useEffect(() => {
    didScrollToHashRef.current = false;
  }, [moduleId]);

  useEffect(() => {
    if (sessionStatus === "loading") return;
    if (!isValidModuleId) {
      setError(tr("module.badId"));
      setLoading(false);
      return;
    }
    if (!sessionEmail) {
      setLoading(false);
      return;
    }
    void fetchModule();
  }, [fetchModule, isValidModuleId, sessionEmail, sessionStatus]);

  const sortedSections = useMemo(
    () => sortJourneySections(module?.sections || []),
    [module?.sections],
  );

  useEffect(() => {
    if (didScrollToHashRef.current || sortedSections.length === 0) return;
    const match = window.location.hash.match(/^#section-(\d+)$/);
    if (!match) return;

    const sectionId = Number(match[1]);
    if (!sortedSections.some((section) => section.id === sectionId)) return;

    didScrollToHashRef.current = true;
    const timeoutId = window.setTimeout(() => {
      document.getElementById(`section-${sectionId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [sortedSections]);

  const guideSection = useMemo(
    () =>
      sortedSections.find((section) => section.id === guideSectionId) || null,
    [guideSectionId, sortedSections],
  );

  const openGuide = useCallback((sectionId: number, trigger: HTMLButtonElement) => {
    guideButtonRef.current = trigger;
    setGuideSectionId(sectionId);
  }, []);

  const closeGuide = useCallback(() => {
    setGuideSectionId(null);
    window.requestAnimationFrame(() => guideButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!guideSection) return;
    guideCloseButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeGuide();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeGuide, guideSection]);

  if (sessionStatus === "loading")
    return <PageLoader label={t("module.sessionLoading")} />;

  if (!session) {
    return <AuthRedirectScreen loading={false} />;
  }

  if (loading) return <PageLoader label={t("module.loading")} />;

  if (error || !module) {
    return (
      <div className="qmu-page flex min-h-screen items-center justify-center px-4">
        <div
          role="alert"
          className="qmu-card w-full max-w-md p-7 text-center"
          style={{ borderColor: "var(--qmu-danger-line)" }}
        >
          <div className="text-4xl" style={{ color: "var(--qmu-danger)" }}>
            <Icon name="alert" />
          </div>
          <div className="qmu-display mt-3 font-extrabold" style={{ color: "var(--qmu-danger)" }}>
            {error || t("module.notFound")}
          </div>
          {isValidModuleId && sessionEmail && (
            <button
              type="button"
              onClick={() => void fetchModule()}
              className="qmu-btn-primary mt-5 px-5 py-2.5 text-sm"
            >
              {t("profile.reload")}
            </button>
          )}
          <Link
            href="/modules"
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold hover:underline"
            style={{ color: "var(--qmu-brand-ink)" }}
          >
            <Icon name="arrowLeft" size={16} /> {t("module.backToModules")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.page} qmu-page relative min-h-screen overflow-x-clip pb-28 md:pb-12`}>
      <DesktopNav />

      <main className="relative z-10 px-3 pb-8 pt-4 sm:px-6 sm:pt-5 md:ml-64 lg:px-10">
        <h1 className="sr-only">{module.name}</h1>
        <div className="mx-auto w-full max-w-4xl space-y-4">
          {module.description?.trim() && (
            <div
              className="rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-semibold leading-snug"
              style={{
                backgroundColor: "var(--qmu-surface)",
                border: "2px solid var(--qmu-border)",
                color: "var(--qmu-fg-2)",
              }}
            >
              <MathText text={module.description} />
            </div>
          )}

          {sortedSections.length === 0 ? (
            <div
              className="qmu-card px-6 py-16 text-center"
              style={{ color: "var(--qmu-muted)" }}
            >
              <div className="text-5xl">
                <Icon name="box" />
              </div>
              <div className="qmu-display mt-3 font-extrabold">{t("module.noSections")}</div>
            </div>
          ) : (
            <ModuleLessonJourney sections={sortedSections} onOpenGuide={openGuide} moduleId={moduleId} />
          )}
        </div>
      </main>

      {/* Section Guide Modal ("Анықтамалық") */}
      {guideSection && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0f1420]/70 px-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeGuide();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="module-guide-title"
            className="qmu-page qmu-card w-full max-w-2xl overflow-hidden"
          >
            <div
              className="flex items-center justify-between gap-4 px-5 py-4"
              style={{
                backgroundColor: "var(--qmu-brand)",
                color: "var(--qmu-brand-fg)",
              }}
            >
              <div>
                <div className="qmu-display text-[11px] font-extrabold uppercase tracking-[0.16em] opacity-85">
                  {t("module.guide")}
                </div>
                <h2 id="module-guide-title" className="qmu-display mt-0.5 text-lg sm:text-xl font-extrabold">
                  <MathText text={guideSection.name} />
                </h2>
              </div>
              <button
                ref={guideCloseButtonRef}
                type="button"
                onClick={closeGuide}
                aria-label={t("common.close")}
                className="flex h-10 w-10 items-center justify-center rounded-xl transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-static-white/40"
                style={{
                  backgroundColor: "rgba(255, 255, 255, 0.18)",
                  border: "2px solid rgba(255, 255, 255, 0.28)",
                  color: "#ffffff",
                }}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div
              className="max-h-[70vh] overflow-y-auto whitespace-pre-wrap px-5 py-5 text-sm sm:text-base font-medium leading-relaxed sm:px-7"
              style={{ color: "var(--qmu-fg-2)" }}
            >
              {guideSection.guide?.trim() ? (
                <MathText text={guideSection.guide} />
              ) : (
                <span style={{ color: "var(--qmu-muted)" }}>{t("module.noGuide")}</span>
              )}
            </div>
          </div>
        </div>
      )}

      <MobileNav currentPage="modules" />
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import Icon from "@/components/ui/Icon";
import MathText from "@/components/ui/MathText";
import type { LessonSummary, Section } from "@/types";
import LessonRiver from "./LessonRiver";
import styles from "./ModuleLessonJourney.module.css";
import { useI18n } from "@/lib/i18n/provider";
import { translate, type MessageKey, type Translate } from "@/lib/i18n/translate";
import { planBoatVoyage, type BoatVoyage } from "@/lib/river";

const kazakhT: Translate = (key, params) => translate("kk", key, params);

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Where the boat waited in each module last time: the current lesson of that visit. */
const boatMemoryKey = (moduleId: number) => `qazmath.boat.${moduleId}`;

const readBoatMemory = (moduleId: number): number | null => {
  try {
    const value = Number(window.localStorage.getItem(boatMemoryKey(moduleId)));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

const writeBoatMemory = (moduleId: number, lessonId: number) => {
  try {
    window.localStorage.setItem(boatMemoryKey(moduleId), String(lessonId));
  } catch {
    // Private mode or full storage: the boat simply sails the usual short way next time.
  }
};

export type LessonJourneyStatus = "completed" | "active" | "upcoming" | "locked";

const clamp01 = (value: number | undefined): number =>
  Math.max(0, Math.min(1, Number.isFinite(value) ? Number(value) : 0));

export const sortJourneySections = (sections: Section[]): Section[] =>
  sections.slice().sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);

export const sortJourneyLessons = (lessons: LessonSummary[] = []): LessonSummary[] =>
  lessons.slice().sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      (a.lesson_number ?? 0) - (b.lesson_number ?? 0) ||
      a.id - b.id
  );

export const getLessonDisplayName = (lesson: LessonSummary, t: Translate = kazakhT): string =>
  lesson.title?.trim() || t("journey.lessonN", { n: lesson.lesson_number ?? lesson.id });

export const getLessonDisplayProgress = (lesson: LessonSummary): number => {
  const reportedProgress = clamp01(lesson.progress?.progress);
  const totalMiniLessons = Math.max(
    0,
    lesson.progress?.total_mini_lessons || lesson.mini_lessons?.length || 0
  );
  const completedMiniLessons = Math.max(
    0,
    Math.min(totalMiniLessons, lesson.progress?.completed_mini_lessons || 0)
  );

  if (totalMiniLessons === 0) return reportedProgress;
  const miniLessonProgress = completedMiniLessons / totalMiniLessons;
  if (miniLessonProgress === 1) return 1;
  if (reportedProgress === 1) return miniLessonProgress;
  return Math.max(reportedProgress, miniLessonProgress);
};

export const isLessonJourneyCompleted = (lesson: LessonSummary): boolean => {
  const totalMiniLessons = lesson.progress?.total_mini_lessons || lesson.mini_lessons?.length || 0;
  if (totalMiniLessons > 0) {
    return (lesson.progress?.completed_mini_lessons || 0) >= totalMiniLessons;
  }
  return Boolean(lesson.progress?.completed);
};

export const getNextJourneyLessonId = (sections: Section[]): number | null => {
  for (const section of sortJourneySections(sections)) {
    const lesson = sortJourneyLessons(section.lessons).find(
      (candidate) => !isLessonJourneyCompleted(candidate)
    );
    if (lesson) return lesson.id;
  }
  return null;
};

export const getLessonJourneyStatus = (
  lesson: LessonSummary,
  activeLessonId: number | null
): LessonJourneyStatus => {
  if (isLessonJourneyCompleted(lesson)) return "completed";
  if (lesson.lock) return "locked";
  if (lesson.id === activeLessonId) return "active";
  return "upcoming";
};

const statusAriaLabel: Record<LessonJourneyStatus, MessageKey> = {
  completed: "journey.status.completed",
  active: "journey.status.active",
  upcoming: "journey.status.upcoming",
  locked: "journey.status.locked",
};

function LessonNodeIcon({ lesson, status }: { lesson: LessonSummary; status: LessonJourneyStatus }) {
  if (status === "active") return <Icon name="play" className="h-5 w-5 sm:h-6 sm:w-6" />;
  if (status === "locked") return <Icon name="lock" className="h-5 w-5 sm:h-6 sm:w-6" />;
  return (
    <span className="qmu-display text-lg sm:text-xl font-extrabold">
      {lesson.lesson_number ?? lesson.id}
    </span>
  );
}

function MiniProgressMarks({ lesson, status }: { lesson: LessonSummary; status: LessonJourneyStatus }) {
  const { t } = useI18n();
  const progress = getLessonDisplayProgress(lesson);
  const totalMini = Math.max(0, lesson.progress?.total_mini_lessons || lesson.mini_lessons?.length || 0);
  const doneMini = Math.max(0, Math.min(totalMini || 4, lesson.progress?.completed_mini_lessons || 0));
  const markCount = totalMini > 0 && totalMini <= 6 ? totalMini : 4;
  const filled = totalMini > 0 && totalMini <= 6 ? doneMini : progress > 0 ? Math.ceil(progress * 4) : 0;

  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5">
      <span
        role="img"
        aria-label={t("journey.lessonProgressAria", { percent: Math.round(progress * 100) })}
        className="flex items-center gap-1"
      >
        {Array.from({ length: markCount }).map((_, idx) => (
          <span
            key={idx}
            aria-hidden="true"
            className="h-1.5 w-4 rounded-full"
            style={{
              backgroundColor:
                idx < filled
                  ? status === "completed"
                    ? "var(--qmu-success-solid)"
                    : "var(--qmu-gold-solid)"
                  : "var(--qmu-surface-3)",
            }}
          />
        ))}
      </span>
      <span
        className="qmu-mono text-[11px] font-semibold"
        style={{
          color: status === "locked" ? "var(--qmu-warm)" : "var(--qmu-muted)",
        }}
      >
        {status === "locked"
          ? t("journey.mistakesFirst")
          : totalMini > 0
          ? `${doneMini}/${totalMini}`
          : `${Math.round(progress * 100)}%`}
      </span>
    </span>
  );
}

type LessonTrailProps = {
  lessons: LessonSummary[];
  activeLessonId: number | null;
  seed: number;
  voyage: BoatVoyage | null;
};

/** One section's lessons: nodes on a river, cards on alternating sides (one side on phones). */
function LessonTrail({ lessons, activeLessonId, seed, voyage }: LessonTrailProps) {
  const { t } = useI18n();
  const trailRef = useRef<HTMLOListElement>(null);
  const activeIndex = lessons.findIndex((lesson) => lesson.id === activeLessonId);

  return (
    <ol
      ref={trailRef}
      className={`${styles.trail} w-full list-none`}
      // The current lesson opens the section: leave water above it for the boat.
      data-boat-head={activeIndex === 0 ? "" : undefined}
    >
      <LessonRiver
        trailRef={trailRef}
        activeIndex={activeIndex}
        seed={seed}
        voyageStart={voyage?.start ?? null}
      />
      {lessons.map((lesson, lessonIndex) => {
        const status = getLessonJourneyStatus(lesson, activeLessonId);
        const progress = getLessonDisplayProgress(lesson);
        const title = getLessonDisplayName(lesson, t);
        const side = (lessonIndex + seed) % 2 === 0 ? "left" : "right";

        const nodeBg = status === "active" ? "var(--qmu-brand)" : "var(--qmu-surface)";
        const nodeEdge = status === "active" ? "var(--qmu-brand-edge)" : "var(--qmu-border-strong)";
        const nodeFg = status === "active" ? "#ffffff" : "var(--qmu-muted)";

        return (
          <li key={lesson.id} data-side={side} data-status={status} className={styles.row}>
            <Link
              href={`/lessons/${lesson.id}`}
              aria-current={status === "active" ? "step" : undefined}
              aria-label={`${title}. ${t(statusAriaLabel[status])}. ${Math.round(progress * 100)}%`}
              className={`${styles.rowLink} group rounded-3xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]`}
            >
              <span className={styles.nodeCol}>
                {status === "completed" ? (
                  // Finished lessons keep only an invisible stop, so the river flows freely past them.
                  <span data-river-node="" className={styles.node} />
                ) : (
                  <span
                    data-river-node=""
                    className={`${styles.node} qmu-tactile relative flex shrink-0 items-center justify-center rounded-full group-hover:-translate-y-0.5`}
                    style={{
                      backgroundColor: nodeBg,
                      color: nodeFg,
                      border: status === "active" ? "3px solid rgba(255, 255, 255, 0.28)" : "2px solid var(--qmu-border-strong)",
                      boxShadow: `0 4px 0 ${nodeEdge}`,
                    }}
                  >
                    <LessonNodeIcon lesson={lesson} status={status} />
                  </span>
                )}
              </span>

              <span
                className={`${styles.card} qmu-tactile flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-3.5 py-2 text-left transition-colors group-hover:border-[var(--qmu-brand)]`}
                style={{
                  backgroundColor: status === "active" ? "var(--qmu-brand-soft)" : "var(--qmu-surface)",
                  border: `2px solid ${status === "active" ? "var(--qmu-brand-line)" : "var(--qmu-border)"}`,
                  boxShadow:
                    status === "active" ? "0 3px 0 var(--qmu-brand-line)" : "0 3px 0 var(--qmu-card-edge)",
                }}
              >
                <span className="min-w-0 flex-1">
                  <span
                    className="block text-[13.5px] sm:text-[14.5px] font-bold leading-snug"
                    style={{ color: status === "locked" ? "var(--qmu-muted)" : "var(--qmu-fg)" }}
                  >
                    <MathText text={title} />
                  </span>
                  <MiniProgressMarks lesson={lesson} status={status} />
                </span>
                {status === "active" ? (
                  <span
                    className="qmu-display shrink-0 rounded-xl px-2.5 py-1 text-xs font-extrabold"
                    style={{
                      backgroundColor: "var(--qmu-brand)",
                      color: "var(--qmu-brand-fg)",
                      boxShadow: "0 3px 0 var(--qmu-brand-edge)",
                    }}
                  >
                    {t(progress > 0 ? "journey.continue" : "journey.start")}
                  </span>
                ) : status === "completed" ? (
                  <span
                    className={`${
                      voyage?.finishedLessonId === lesson.id ? `${styles.justDone} ` : ""
                    }flex h-7 w-7 shrink-0 items-center justify-center rounded-full`}
                    style={{
                      backgroundColor: "var(--qmu-success-soft)",
                      border: "2px solid var(--qmu-success-line)",
                      color: "var(--qmu-success)",
                    }}
                  >
                    <Icon name="check" size={16} />
                  </span>
                ) : (
                  <Icon
                    name="chevronRight"
                    size={18}
                    className="shrink-0 transition-transform group-hover:translate-x-0.5"
                    style={{ color: "var(--qmu-muted)" }}
                  />
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

type ModuleLessonJourneyProps = {
  sections: Section[];
  onOpenGuide?: (sectionId: number, trigger: HTMLButtonElement) => void;
  /** Lets the boat remember where it waited, so next visit it sails on from there. */
  moduleId?: number;
};

export default function ModuleLessonJourney({ sections, onOpenGuide, moduleId }: ModuleLessonJourneyProps) {
  const { t } = useI18n();
  const sortedSections = sortJourneySections(sections);
  const activeLessonId = getNextJourneyLessonId(sortedSections);
  const [voyage, setVoyage] = useState<BoatVoyage | null>(null);
  const plannedRef = useRef(false);

  // Before the first paint (and before the river measures itself), so the boat starts where it
  // waited last time instead of jumping there.
  useIsomorphicLayoutEffect(() => {
    if (!moduleId || activeLessonId === null) return;
    if (!plannedRef.current) {
      plannedRef.current = true;
      const ordered = sortedSections.map((section) => ({
        id: section.id,
        lessons: sortJourneyLessons(section.lessons),
      }));
      setVoyage(planBoatVoyage(ordered, readBoatMemory(moduleId), activeLessonId));
    }
    writeBoatMemory(moduleId, activeLessonId);
    // sortedSections is rebuilt every render; the current lesson is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId, activeLessonId]);

  return (
    <div className={`${styles.journey} space-y-6 sm:space-y-8`}>
      {sortedSections.map((section, sectionIndex) => {
        const lessons = sortJourneyLessons(section.lessons);
        const completedCount = lessons.filter(isLessonJourneyCompleted).length;

        return (
          <section
            key={section.id}
            id={`section-${section.id}`}
            className={styles.section}
          >
            {/* Tactile Cobalt Section Banner */}
            <header
              className="relative z-[2] grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-2xl px-4 py-2.5 sm:gap-y-0.5 sm:px-5 sm:py-3"
              style={{
                backgroundColor: "var(--qmu-brand)",
                color: "var(--qmu-brand-fg)",
                boxShadow: "0 4px 0 var(--qmu-brand-edge)",
              }}
            >
              <div className="qmu-display min-w-0 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                {t("journey.sectionN", { n: sectionIndex + 1 })} · {completedCount}/{lessons.length}{" "}
                {t("module.lessonsUnit", { count: lessons.length })}
              </div>

              {onOpenGuide && (
                <button
                  type="button"
                  onClick={(event) => onOpenGuide(section.id, event.currentTarget)}
                  aria-label={t("journey.guideFor", { name: section.name })}
                  title={t("journey.guideFor", { name: section.name })}
                  className="qmu-tactile col-start-2 row-start-1 inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-1 sm:row-span-2 sm:self-center sm:px-3 sm:py-2 text-xs font-extrabold focus:outline-none focus-visible:ring-4 focus-visible:ring-static-white/40"
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.18)",
                    border: "2px solid rgba(255, 255, 255, 0.3)",
                    color: "#ffffff",
                  }}
                >
                  <Icon name="file" size={14} />
                  <span className="qmu-display whitespace-nowrap">{t("module.guide")}</span>
                </button>
              )}

              <div className="col-span-2 min-w-0 sm:col-span-1">
                <h2 className="qmu-display text-base sm:text-lg font-extrabold leading-snug">
                  <MathText text={section.name} />
                </h2>
                {section.description?.trim() && (
                  <p className="mt-0.5 line-clamp-1 max-w-xl text-xs font-semibold opacity-90">
                    <MathText text={section.description} />
                  </p>
                )}
              </div>
            </header>

            {lessons.length === 0 ? (
              <div
                className="qmu-card px-6 py-10 text-center text-sm font-bold"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("journey.noLessons")}
              </div>
            ) : (
              <LessonTrail
                lessons={lessons}
                activeLessonId={activeLessonId}
                seed={sectionIndex}
                voyage={voyage?.sectionId === section.id ? voyage : null}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

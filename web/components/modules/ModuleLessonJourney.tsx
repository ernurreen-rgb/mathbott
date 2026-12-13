"use client";

import Link from "next/link";

import Icon from "@/components/ui/Icon";
import MathText from "@/components/ui/MathText";
import type { LessonSummary, Section } from "@/types";
import styles from "./ModuleLessonJourney.module.css";
import { useI18n } from "@/lib/i18n/provider";
import { translate, type MessageKey, type Translate } from "@/lib/i18n/translate";

const kazakhT: Translate = (key, params) => translate("kk", key, params);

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

const STEP_OFFSETS = ["center", "right", "left", "right", "center"] as const;

function LessonNodeIcon({ lesson, status }: { lesson: LessonSummary; status: LessonJourneyStatus }) {
  if (status === "completed") return <Icon name="check" className="h-7 w-7 sm:h-8 sm:w-8" />;
  if (status === "active") return <Icon name="play" className="h-6 w-6 sm:h-7 sm:w-7" />;
  if (status === "locked") return <Icon name="lock" className="h-6 w-6 sm:h-7 sm:w-7" />;
  return (
    <span className="qmu-display text-xl sm:text-2xl font-extrabold">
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
    <span className="mt-1.5 flex flex-wrap items-center gap-2">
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

type ModuleLessonJourneyProps = {
  sections: Section[];
  onOpenGuide?: (sectionId: number, trigger: HTMLButtonElement) => void;
};

export default function ModuleLessonJourney({ sections, onOpenGuide }: ModuleLessonJourneyProps) {
  const { t } = useI18n();
  const sortedSections = sortJourneySections(sections);
  const activeLessonId = getNextJourneyLessonId(sortedSections);

  return (
    <div className={`${styles.journey} space-y-8 sm:space-y-10`}>
      {sortedSections.map((section, sectionIndex) => {
        const lessons = sortJourneyLessons(section.lessons);
        const completedCount = lessons.filter(isLessonJourneyCompleted).length;

        return (
          <section
            key={section.id}
            id={`section-${section.id}`}
            className={`${styles.section} space-y-5`}
          >
            {/* Tactile Cobalt Section Banner */}
            <header
              className="flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
              style={{
                backgroundColor: "var(--qmu-brand)",
                color: "var(--qmu-brand-fg)",
                boxShadow: "0 5px 0 var(--qmu-brand-edge)",
              }}
            >
              <div className="min-w-0">
                <div className="qmu-display text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                  {t("journey.sectionN", { n: sectionIndex + 1 })} · {completedCount}/{lessons.length}{" "}
                  {t("module.lessonsUnit", { count: lessons.length })}
                </div>
                <h2 className="qmu-display mt-0.5 text-xl sm:text-2xl font-extrabold leading-tight">
                  <MathText text={section.name} />
                </h2>
                {section.description?.trim() && (
                  <p className="mt-1 line-clamp-2 max-w-xl text-xs sm:text-sm font-semibold opacity-90">
                    <MathText text={section.description} />
                  </p>
                )}
              </div>

              {onOpenGuide && (
                <button
                  type="button"
                  onClick={(event) => onOpenGuide(section.id, event.currentTarget)}
                  aria-label={t("journey.guideFor", { name: section.name })}
                  title={t("journey.guideFor", { name: section.name })}
                  className="qmu-tactile inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-2xl px-3.5 py-2.5 text-xs font-extrabold sm:self-center focus:outline-none focus-visible:ring-4 focus-visible:ring-static-white/40"
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.18)",
                    border: "2px solid rgba(255, 255, 255, 0.3)",
                    color: "#ffffff",
                  }}
                >
                  <Icon name="file" size={16} />
                  <span className="qmu-display whitespace-nowrap">{t("module.guide")}</span>
                </button>
              )}
            </header>

            {lessons.length === 0 ? (
              <div
                className="qmu-card px-6 py-10 text-center text-sm font-bold"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("journey.noLessons")}
              </div>
            ) : (
              <ol className={`${styles.lessonTrail} mx-auto flex w-full max-w-xl list-none flex-col items-center gap-5 py-2`}>
                {lessons.map((lesson, lessonIndex) => {
                  const status = getLessonJourneyStatus(lesson, activeLessonId);
                  const progress = getLessonDisplayProgress(lesson);
                  const title = getLessonDisplayName(lesson, t);
                  const offset = STEP_OFFSETS[lessonIndex % STEP_OFFSETS.length];

                  const nodeBg =
                    status === "completed"
                      ? "var(--qmu-success-solid)"
                      : status === "active"
                      ? "var(--qmu-brand)"
                      : "var(--qmu-surface)";
                  const nodeEdge =
                    status === "completed"
                      ? "var(--qmu-success-edge)"
                      : status === "active"
                      ? "var(--qmu-brand-edge)"
                      : "var(--qmu-border-strong)";
                  const nodeFg =
                    status === "completed" || status === "active" ? "#ffffff" : "var(--qmu-muted)";

                  return (
                    <li
                      key={lesson.id}
                      data-offset={offset}
                      className={`${styles.lessonRow} w-full ${status === "active" ? "mt-5" : ""}`}
                    >
                      <Link
                        href={`/lessons/${lesson.id}`}
                        aria-current={status === "active" ? "step" : undefined}
                        aria-label={`${title}. ${t(statusAriaLabel[status])}. ${Math.round(progress * 100)}%`}
                        className="group flex w-full items-center gap-3.5 sm:gap-4 rounded-3xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
                      >
                        {/* 3D Stepping-Stone Node */}
                        <span
                          className="qmu-tactile relative flex h-14 w-14 sm:h-[68px] sm:w-[68px] shrink-0 items-center justify-center rounded-full group-hover:-translate-y-0.5"
                          style={{
                            backgroundColor: nodeBg,
                            color: nodeFg,
                            border:
                              status === "completed" || status === "active"
                                ? "3px solid rgba(255, 255, 255, 0.28)"
                                : "2px solid var(--qmu-border-strong)",
                            boxShadow: `0 6px 0 ${nodeEdge}`,
                          }}
                        >
                          {status === "active" && (
                            <span
                              aria-hidden="true"
                              className="qmu-display absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-xl px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider"
                              style={{
                                backgroundColor: "var(--qmu-surface)",
                                color: "var(--qmu-brand-ink)",
                                border: "2px solid var(--qmu-brand-line)",
                                boxShadow: "0 3px 0 var(--qmu-card-edge)",
                              }}
                            >
                              {t("journey.start")}
                            </span>
                          )}
                          <LessonNodeIcon lesson={lesson} status={status} />
                        </span>

                        {/* Visible Lesson Title Card right beside the stepping stone */}
                        <span
                          className="qmu-tactile flex-1 min-w-0 rounded-2xl px-4 py-3 text-left transition-colors group-hover:border-[var(--qmu-brand)]"
                          style={{
                            backgroundColor:
                              status === "active" ? "var(--qmu-brand-soft)" : "var(--qmu-surface)",
                            border: `2px solid ${
                              status === "active" ? "var(--qmu-brand-line)" : "var(--qmu-border)"
                            }`,
                            boxShadow:
                              status === "active"
                                ? "0 3px 0 var(--qmu-brand-line)"
                                : "0 3px 0 var(--qmu-card-edge)",
                          }}
                        >
                          <span
                            className="block text-[15px] sm:text-base font-bold leading-snug"
                            style={{
                              color: status === "locked" ? "var(--qmu-muted)" : "var(--qmu-fg)",
                            }}
                          >
                            <MathText text={title} />
                          </span>
                          <MiniProgressMarks lesson={lesson} status={status} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}

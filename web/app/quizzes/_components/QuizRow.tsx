import type { CSSProperties } from "react";
import Link from "next/link";
import Icon from "@/components/ui/Icon";
import { Quiz } from "@/types/quiz";
import { useI18n } from "@/lib/i18n/provider";

// The grade tile is the fastest thing to scan in a long list, so school stages get their own world tint.
function gradeTileStyle(grade?: number | null): CSSProperties {
  if (!grade) {
    return {
      backgroundColor: "var(--qmu-surface-2)",
      color: "var(--qmu-muted)",
      border: "1.5px solid var(--qmu-border)",
    };
  }
  if (grade <= 4) {
    return {
      backgroundColor: "var(--qmu-mod-teal-bg)",
      color: "var(--qmu-mod-teal-accent)",
      border: "1.5px solid var(--qmu-mod-teal-line)",
    };
  }
  if (grade <= 6) {
    return {
      backgroundColor: "var(--qmu-mod-sky-bg)",
      color: "var(--qmu-mod-sky-accent)",
      border: "1.5px solid var(--qmu-mod-sky-line)",
    };
  }
  if (grade <= 9) {
    return {
      backgroundColor: "var(--qmu-mod-cobalt-bg)",
      color: "var(--qmu-mod-cobalt-accent)",
      border: "1.5px solid var(--qmu-mod-cobalt-line)",
    };
  }
  return {
    backgroundColor: "var(--qmu-mod-orange-bg)",
    color: "var(--qmu-mod-orange-accent)",
    border: "1.5px solid var(--qmu-mod-orange-line)",
  };
}

export interface QuizRowProps {
  quiz: Quiz;
  busy: boolean;
  signedIn: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onPickTopic: (topic: string) => void;
  onTogglePrivacy: () => void;
  onDelete: () => void;
  onFork: () => void;
  /** Set while the catalog is in selection mode: the row then ticks the quiz instead of opening it. */
  selection?: { selected: boolean; onToggle: () => void };
}

const TITLE =
  "qmu-display line-clamp-2 font-extrabold after:absolute after:inset-0 focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--qmu-brand)] sm:line-clamp-1";

export default function QuizRow({
  quiz,
  busy,
  signedIn,
  menuOpen,
  onToggleMenu,
  onPickTopic,
  onTogglePrivacy,
  onDelete,
  onFork,
  selection,
}: QuizRowProps) {
  const { t } = useI18n();
  const selectable = Boolean(selection && quiz.can_manage);
  const minutes = Math.max(1, Math.round((quiz.duration_seconds || 0) / 60));
  const questions = quiz.question_count || 0;
  const canFork = !quiz.can_manage && quiz.is_public && signedIn;
  const facts = [
    t("catalog.questionsCount", { count: questions }),
    questions > 0 ? t("catalog.minutes", { count: minutes }) : null,
    quiz.play_count ? t("catalog.playedTimes", { count: quiz.play_count }) : null,
  ].filter(Boolean);

  return (
    <li
      className={`group relative flex items-center gap-3 px-3 py-3.5 transition-colors first:rounded-t-[18px] last:rounded-b-[18px] sm:gap-4 sm:px-5 ${
        busy || (selection && !selectable)
          ? "opacity-40"
          : selection?.selected
            ? ""
            : "hover:bg-[var(--qmu-surface-2)]"
      }`}
      style={selection?.selected ? { backgroundColor: "var(--qmu-brand-soft)" } : undefined}
    >
      {selectable && (
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors"
          style={
            selection!.selected
              ? {
                  borderColor: "var(--qmu-brand)",
                  backgroundColor: "var(--qmu-brand)",
                  color: "#ffffff",
                }
              : {
                  borderColor: "var(--qmu-border-strong)",
                  backgroundColor: "var(--qmu-surface)",
                }
          }
        >
          {selection!.selected && <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
      )}

      <div
        className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl"
        style={gradeTileStyle(quiz.grade)}
      >
        {quiz.grade ? (
          <>
            <span className="qmu-mono text-base font-bold leading-none">{quiz.grade}</span>
            <span className="qmu-display mt-0.5 text-[9px] font-extrabold leading-none">{t("catalog.gradeUnit")}</span>
          </>
        ) : (
          <Icon name="quiz" className="h-5 w-5" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        {/* The stretched link makes the whole row open the quiz; real controls sit above it. */}
        {selectable ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selection!.selected}
            onClick={selection!.onToggle}
            className={`${TITLE} text-left`}
            style={{ color: "var(--qmu-fg)" }}
          >
            {quiz.title}
          </button>
        ) : selection ? (
          <span className="qmu-display line-clamp-2 font-extrabold sm:line-clamp-1" style={{ color: "var(--qmu-fg)" }}>
            {quiz.title}
          </span>
        ) : (
          <Link
            href={`/quizzes/${quiz.id}`}
            className={`${TITLE} group-hover:text-[var(--qmu-brand-ink)]`}
            style={{ color: "var(--qmu-fg)" }}
          >
            {quiz.title}
          </Link>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold" style={{ color: "var(--qmu-muted)" }}>
          {quiz.topic &&
            (selection ? (
              <span className="max-w-full truncate font-bold" style={{ color: "var(--qmu-brand-ink)" }}>
                {quiz.topic}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onPickTopic(quiz.topic!)}
                title={t("catalog.topicQuizzes")}
                className="relative z-10 max-w-full truncate font-bold hover:underline"
                style={{ color: "var(--qmu-brand-ink)" }}
              >
                {quiz.topic}
              </button>
            ))}
          {facts.map((fact) => (
            <span key={fact} className="qmu-mono">
              {fact}
            </span>
          ))}
          {!quiz.is_public && (
            // From sm up the switch on the right says "Жеке" itself; a phone only has room for its track.
            <span
              className={`qmu-display items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-extrabold ${
                quiz.can_manage && !selection ? "inline-flex sm:hidden" : "inline-flex"
              }`}
              style={{
                backgroundColor: "var(--qmu-warm-soft)",
                color: "var(--qmu-warm)",
              }}
              title={t("catalog.privateBadgeHint")}
            >
              <Icon name="lock" className="h-3 w-3" />
              {t("catalog.private")}
            </span>
          )}
        </div>
        {quiz.description && (
          <p className="mt-1 hidden text-xs font-semibold md:line-clamp-1" style={{ color: "var(--qmu-muted)" }}>
            {quiz.description}
          </p>
        )}
      </div>

      {!selection && (
        <span
          aria-hidden
          className="qmu-display hidden shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex"
          style={{
            backgroundColor: "var(--qmu-brand)",
            color: "var(--qmu-brand-fg)",
            boxShadow: "0 3px 0 var(--qmu-brand-edge)",
          }}
        >
          <Icon name="play" className="h-3.5 w-3.5" />
          {t("catalog.open")}
        </span>
      )}

      {/* Open or hide the quiz in the catalog right from the list. */}
      {!selection && quiz.can_manage && (
        <button
          type="button"
          role="switch"
          aria-checked={quiz.is_public}
          aria-label={t("catalog.publicAria", { title: quiz.title })}
          title={quiz.is_public ? t("catalog.publicHint") : t("catalog.privateHint")}
          onClick={onTogglePrivacy}
          disabled={busy}
          className="relative z-10 inline-flex shrink-0 items-center gap-2 rounded-xl px-2 py-2 text-xs font-bold transition-colors hover:bg-[var(--qmu-surface-3)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
        >
          <span
            className="qmu-display hidden w-10 text-right font-extrabold sm:inline"
            style={{ color: quiz.is_public ? "var(--qmu-success)" : "var(--qmu-warm)" }}
          >
            {quiz.is_public ? t("catalog.public") : t("catalog.private")}
          </span>
          <span
            aria-hidden
            className="flex h-5 w-9 items-center rounded-full p-0.5 transition-colors"
            style={{
              backgroundColor: quiz.is_public ? "var(--qmu-success-solid)" : "var(--qmu-border-strong)",
            }}
          >
            <span
              className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                quiz.is_public ? "translate-x-4" : ""
              }`}
            />
          </span>
        </button>
      )}

      {!selection && (quiz.can_manage || canFork) && (
        <div data-quiz-menu className={`relative shrink-0 ${menuOpen ? "z-20" : "z-10"}`}>
          <button
            type="button"
            onClick={onToggleMenu}
            disabled={busy}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t("catalog.actionsAria", { title: quiz.title })}
            className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-[var(--qmu-surface-3)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            style={{
              color: menuOpen ? "var(--qmu-fg)" : "var(--qmu-muted)",
              backgroundColor: menuOpen ? "var(--qmu-surface-3)" : undefined,
            }}
          >
            <Icon name={busy ? "loader" : "more"} className={`h-5 w-5 ${busy ? "animate-spin" : ""}`} />
          </button>
          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-full z-30 mt-1.5 w-56 overflow-hidden rounded-2xl py-1 shadow-xl"
              style={{
                backgroundColor: "var(--qmu-surface)",
                border: "2px solid var(--qmu-border)",
              }}
            >
              {quiz.can_manage ? (
                <>
                  <Link
                    role="menuitem"
                    href={`/quizzes/${quiz.id}/edit`}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-bold transition-colors hover:bg-[var(--qmu-surface-2)]"
                    style={{ color: "var(--qmu-fg)" }}
                  >
                    <Icon name="edit" className="h-4 w-4" style={{ color: "var(--qmu-muted)" }} />
                    {t("common.edit")}
                  </Link>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={onDelete}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-bold transition-colors hover:bg-[var(--qmu-danger-soft)]"
                    style={{
                      color: "var(--qmu-danger)",
                      borderTop: "1.5px solid var(--qmu-surface-2)",
                    }}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                    {t("catalog.delete")}
                  </button>
                </>
              ) : (
                <button
                  role="menuitem"
                  type="button"
                  onClick={onFork}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-bold transition-colors hover:bg-[var(--qmu-surface-2)]"
                  style={{ color: "var(--qmu-fg)" }}
                >
                  <Icon name="copy" className="h-4 w-4" style={{ color: "var(--qmu-muted)" }} />
                  {t("catalog.fork")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

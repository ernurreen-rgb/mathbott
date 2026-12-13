"use client";

import ComparisonTableView from "@/components/student/ComparisonTableView";
import MathRender from "@/components/ui/MathRender";
import { apiPath } from "@/lib/api/client";
import { formatComparisonSummary, hasEmptyMcqOptionTexts, parseComparisonTask } from "@/lib/comparison-task";
import { splitLeadingTitle } from "@/lib/context-title";
import { useI18n } from "@/lib/i18n/provider";
import type { ConstructorTask } from "@/types/constructor";

/** A bank task as the constructor lists it: the statement, its picture and its options. */
export default function TaskPreview({ task, compact = false }: { task: ConstructorTask; compact?: boolean }) {
  const { t } = useI18n();
  const { title, body } = splitLeadingTitle(task.text);
  const comparison = parseComparisonTask(body);
  if (compact) {
    const compactText = comparison ? formatComparisonSummary(body) : body;
    return (
      <div className="line-clamp-2 text-sm text-[var(--qmu-fg)]">
        {title && <strong className="text-[var(--qmu-fg)]">{title} </strong>}
        {compactText.trim()
          ? <MathRender latex={compactText} className="text-[var(--qmu-fg)]" />
          : title ? null : <span className="italic text-[var(--qmu-muted)]">{t("constructor.imageTask")}</span>}
      </div>
    );
  }

  const statement = comparison
    ? <ComparisonTableView parts={comparison} compact />
    : body.trim()
      ? <MathRender latex={body} className="text-[var(--qmu-fg)]" />
      : title ? null : <span className="italic text-[var(--qmu-muted)]">{t("constructor.imageTask")}</span>;

  const showOptions = task.answer_mode !== "written" && (task.question_type === "mcq" || task.question_type === "mcq6" || task.question_type === "context" || task.question_type === "select");
  const labelOnly = showOptions && hasEmptyMcqOptionTexts(task.options);
  const options = labelOnly ? task.options : task.options.filter((option) => option.text.trim());
  return (
    <div className="min-w-0 text-[15px] leading-relaxed text-[var(--qmu-fg)]">
      {title && (
        <div data-task-title className="qmu-display mb-1 text-center font-bold text-[var(--qmu-fg)]">
          <MathRender latex={title} />
        </div>
      )}
      {statement}
      {task.image_filename && (
        // The bank picture at its own proportions; a fixed box would crop diagrams.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={apiPath(`images/${task.image_filename}`)}
          alt={t("constructor.taskImageAlt", { id: task.id })}
          loading="lazy"
          className="qm-image-backdrop mt-2 max-h-40 w-auto max-w-full rounded-xl border border-[var(--qmu-border)] object-contain"
        />
      )}
      {task.question_type === "select" && task.subquestions.length > 0 && (
        <ol className="mt-2 space-y-1">
          {task.subquestions.map((subquestion, index) => (
            <li key={index} className="flex gap-1.5">
              <strong className="qmu-mono text-[var(--qmu-fg-2)]">{String.fromCharCode(65 + index)})</strong>
              <MathRender latex={subquestion.text} inline />
            </li>
          ))}
        </ol>
      )}
      {showOptions && options.length > 0 && (
        labelOnly ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {options.map((option) => (
              <div
                key={option.label}
                className="qmu-mono min-w-[2.5rem] rounded-xl border border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-3 py-1 text-center text-sm font-bold text-[var(--qmu-fg-2)]"
              >
                {option.label}
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {options.map((option) => (
              <div key={option.label} className="flex min-w-0 items-baseline gap-1.5">
                <strong className="qmu-mono shrink-0 text-[var(--qmu-fg-2)]">{option.label})</strong>
                <MathRender latex={option.text} inline />
              </div>
            ))}
          </div>
        )
      )}
      {task.question_type === "tf" && (
        <p className="mt-2 text-sm font-semibold text-[var(--qmu-muted)]">{t("constructor.type.tf")}</p>
      )}
    </div>
  );
}

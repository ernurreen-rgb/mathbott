"use client";

import { CheckCircle2, Flag, Sparkles, XCircle } from "lucide-react";
import React, { useState } from "react";
import { MathText } from "@/components/MathText";
import { useApp } from "@/components/Providers";
import { apiClient, type ApiSchemas } from "@/lib/api/client";

type PublicItem = ApiSchemas["PublicItemView"];

const MATH_QUICK_KEYS: { label: string; insert: string }[] = [
  { label: "a/b", insert: "\\frac{}{}" },
  { label: "√x", insert: "\\sqrt{}" },
  { label: "x²", insert: "^2" },
  { label: "±", insert: "\\pm " },
  { label: "≤", insert: "\\le " },
  { label: "≥", insert: "\\ge " },
  { label: "∞", insert: "\\infty" },
  { label: "π", insert: "\\pi" },
  { label: "∪", insert: "\\cup " },
];

export interface ItemFeedback {
  isCorrect: boolean;
  message?: string;
  solutionImageUrl?: string | null;
}

interface ItemPromptCardProps {
  prompt: PublicItem;
  value: unknown;
  onChange: (next: unknown) => void;
  onSubmit?: () => void;
  submitting?: boolean;
  submitLabel?: string;
  feedback?: ItemFeedback | null;
  reportSurface?: "lesson" | "exam" | "quiz" | "bank";
  contextRefId?: number | null;
  badge?: string | null;
  disabled?: boolean;
}

export function ItemPromptCard({
  prompt,
  value,
  onChange,
  onSubmit,
  submitting = false,
  submitLabel,
  feedback,
  reportSurface,
  contextRefId,
  badge,
  disabled = false,
}: ItemPromptCardProps) {
  const { t, user } = useApp();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportMsg, setReportMsg] = useState("");
  const [reportSent, setReportSent] = useState(false);

  const scaleClass =
    prompt.text_scale === "lg"
      ? "text-lg leading-relaxed"
      : prompt.text_scale === "sm"
        ? "text-sm leading-relaxed"
        : "text-base leading-relaxed";

  const handleSendReport = async () => {
    if (!reportSurface || reportMsg.trim().length < 3) return;
    const { error } = await apiClient.POST("/api/v2/reports", {
      body: {
        surface: reportSurface,
        item_id: prompt.item_id,
        context_ref_id: contextRefId ?? null,
        message: reportMsg.trim(),
      },
    });
    if (!error) {
      setReportSent(true);
      setReportMsg("");
      setTimeout(() => {
        setReportOpen(false);
        setReportSent(false);
      }, 1500);
    }
  };

  const renderInput = () => {
    // 1. TRUE / FALSE
    if (prompt.kind === "true_false") {
      const selected = value === true || value === "true" ? true : value === false || value === "false" ? false : null;
      return (
        <div className="grid grid-cols-2 gap-3">
          {[
            { val: true, label: t.solver.trueLabel },
            { val: false, label: t.solver.falseLabel },
          ].map((opt) => (
            <button
              key={String(opt.val)}
              type="button"
              disabled={disabled}
              onClick={() => onChange(opt.val)}
              className={`rounded-xl border-2 px-4 py-3 text-left text-sm font-bold transition ${
                selected === opt.val
                  ? "border-qmu-brand bg-qmu-brand-soft text-qmu-brand-ink"
                  : "border-qmu-border bg-qmu-surface hover:bg-qmu-surface-2"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    }

    // 2. MCQ SINGLE / CONTEXT GROUP (choices mode)
    if (
      (prompt.kind === "mcq_single" || prompt.kind === "context_group") &&
      prompt.answer_mode === "choices"
    ) {
      const selected = typeof value === "string" ? value : "";
      return (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {(prompt.options ?? []).map((opt) => {
            const active = selected === opt.label;
            return (
              <button
                key={opt.label}
                type="button"
                disabled={disabled}
                onClick={() => onChange(opt.label)}
                className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3 text-left transition ${
                  active
                    ? "border-qmu-brand bg-qmu-brand-soft"
                    : "border-qmu-border bg-qmu-surface hover:bg-qmu-surface-2"
                }`}
              >
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                    active ? "bg-qmu-brand text-qmu-brand-fg" : "bg-qmu-surface-2 text-qmu-fg-2"
                  }`}
                >
                  {opt.label}
                </span>
                <MathText text={opt.text} className="text-sm font-semibold text-qmu-fg" />
              </button>
            );
          })}
        </div>
      );
    }

    // 3. MCQ MULTI (choices mode — multi-select checkboxes)
    if (prompt.kind === "mcq_multi" && prompt.answer_mode === "choices") {
      const selectedList = Array.isArray(value) ? value.map(String) : [];
      const toggleLabel = (lbl: string) => {
        if (selectedList.includes(lbl)) {
          onChange(selectedList.filter((x) => x !== lbl));
        } else {
          onChange([...selectedList, lbl].sort());
        }
      };
      return (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {(prompt.options ?? []).map((opt) => {
            const active = selectedList.includes(opt.label);
            return (
              <button
                key={opt.label}
                type="button"
                disabled={disabled}
                onClick={() => toggleLabel(opt.label)}
                className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3 text-left transition ${
                  active
                    ? "border-qmu-brand bg-qmu-brand-soft"
                    : "border-qmu-border bg-qmu-surface hover:bg-qmu-surface-2"
                }`}
              >
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                    active ? "bg-qmu-brand text-qmu-brand-fg" : "bg-qmu-surface-2 text-qmu-fg-2"
                  }`}
                >
                  {opt.label}
                </span>
                <MathText text={opt.text} className="text-sm font-semibold text-qmu-fg" />
              </button>
            );
          })}
        </div>
      );
    }

    // 4. MATCHING (ordered pairs — choices or written mode)
    if (prompt.kind === "matching") {
      const subs = prompt.subquestions ?? [];
      const count = Math.max(subs.length, 2);
      const currentArr = Array.isArray(value) ? value.map(String) : Array<string>(count).fill("");
      const padded = Array.from({ length: count }, (_, idx) => currentArr[idx] ?? "");

      const updateAt = (idx: number, nextVal: string) => {
        const copy = [...padded];
        copy[idx] = nextVal;
        onChange(copy);
      };

      return (
        <div className="space-y-3">
          {prompt.answer_mode === "choices" && (prompt.options ?? []).length > 0 && (
            <div className="grid gap-2 rounded-xl bg-qmu-surface-2 p-3 sm:grid-cols-2">
              {(prompt.options ?? []).map((opt) => (
                <div key={opt.label} className="flex items-center gap-2 text-sm">
                  <span className="font-extrabold text-qmu-brand-ink">{opt.label})</span>
                  <MathText text={opt.text} />
                </div>
              ))}
            </div>
          )}

          {padded.map((slotVal, idx) => (
            <div
              key={idx}
              className="flex flex-col gap-2 rounded-xl border border-qmu-border bg-qmu-surface p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="text-sm font-semibold text-qmu-fg">
                <span className="mr-2 font-extrabold text-qmu-muted">{idx + 1}.</span>
                <MathText text={subs[idx]?.text || `#${idx + 1}`} />
              </div>

              {prompt.answer_mode === "choices" ? (
                <select
                  disabled={disabled}
                  value={slotVal}
                  onChange={(e) => updateAt(idx, e.target.value)}
                  className="rounded-xl border border-qmu-border bg-qmu-surface-2 px-3 py-2 text-sm font-bold text-qmu-fg"
                >
                  <option value="">{t.solver.selectOption}</option>
                  {(prompt.options ?? []).map((opt) => (
                    <option key={opt.label} value={opt.label}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  disabled={disabled}
                  value={slotVal}
                  onChange={(e) => updateAt(idx, e.target.value)}
                  placeholder={t.solver.mathPlaceholder}
                  className="w-full rounded-xl border border-qmu-border bg-qmu-surface-2 px-3 py-2 font-mono text-sm text-qmu-fg sm:w-56"
                />
              )}
            </div>
          ))}
        </div>
      );
    }

    // 5. MCQ MULTI in WRITTEN mode (multi-input fields)
    if (prompt.kind === "mcq_multi" && prompt.answer_mode === "written") {
      const vals = Array.isArray(value) && value.length > 0 ? value.map(String) : ["", ""];
      const updateAt = (idx: number, nextVal: string) => {
        const copy = [...vals];
        copy[idx] = nextVal;
        onChange(copy);
      };
      return (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-qmu-muted">{t.solver.writtenOptionHint}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {vals.map((v, idx) => (
              <input
                key={idx}
                type="text"
                disabled={disabled}
                value={v}
                onChange={(e) => updateAt(idx, e.target.value)}
                placeholder={`#${idx + 1}`}
                className="rounded-xl border border-qmu-border bg-qmu-surface-2 px-3 py-2.5 font-mono text-sm text-qmu-fg focus:border-qmu-brand focus:outline-none"
              />
            ))}
          </div>
        </div>
      );
    }

    // 6. MATH INPUT (and written MCQ_SINGLE / CONTEXT_GROUP) with live KaTeX preview + symbol toolbar
    const textVal = typeof value === "string" ? value : "";
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {MATH_QUICK_KEYS.map((key) => (
            <button
              key={key.label}
              type="button"
              disabled={disabled}
              onClick={() => onChange(`${textVal}${key.insert}`)}
              className="rounded-lg border border-qmu-border bg-qmu-surface-2 px-2.5 py-1 font-mono text-xs font-bold text-qmu-fg hover:bg-qmu-surface-3"
            >
              {key.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          disabled={disabled}
          value={textVal}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSubmit && !submitting) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t.solver.mathPlaceholder}
          className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface-2 px-4 py-3 font-mono text-base text-qmu-fg focus:border-qmu-brand focus:outline-none"
        />
        {textVal.trim() && (
          <div className="rounded-xl border border-qmu-border bg-qmu-surface-2/60 px-3 py-2 text-sm">
            <span className="mr-2 text-xs font-bold text-qmu-muted">{t.solver.previewLabel}:</span>
            <MathText text={textVal} displayOnly />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="qmu-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="qmu-badge bg-qmu-surface-2 text-qmu-fg-2">{prompt.difficulty}</span>
          {badge && (
            <span className="qmu-badge bg-qmu-brand-soft text-qmu-brand-ink">
              <Sparkles className="h-3 w-3" />
              {badge}
            </span>
          )}
          {(prompt.topic_names ?? []).map((name) => (
            <span key={name} className="qmu-badge bg-qmu-surface-2 text-qmu-muted">
              {name}
            </span>
          ))}
        </div>

        {reportSurface && user && (
          <button
            type="button"
            onClick={() => setReportOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-bold text-qmu-muted hover:text-qmu-danger"
          >
            <Flag className="h-3.5 w-3.5" />
            <span>{t.common.reportError}</span>
          </button>
        )}
      </div>

      {prompt.context_text && (
        <div className="rounded-xl border border-qmu-border bg-qmu-surface-2/70 p-4 text-sm text-qmu-fg-2">
          {prompt.context_title && <p className="mb-1 font-bold text-qmu-fg">{prompt.context_title}</p>}
          <MathText text={prompt.context_text} />
        </div>
      )}

      <div className={scaleClass}>
        <MathText text={prompt.text} />
      </div>

      {prompt.image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={prompt.image_url}
          alt="Task illustration"
          className="max-h-72 rounded-xl border border-qmu-border object-contain"
        />
      )}

      <div>{renderInput()}</div>

      {onSubmit && (
        <div className="flex items-center justify-end gap-3 pt-1">
          <button type="button" onClick={onSubmit} disabled={submitting || disabled} className="qmu-btn-primary">
            {submitting ? t.common.loading : submitLabel || t.common.check}
          </button>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border p-4 ${
            feedback.isCorrect
              ? "border-qmu-success-line bg-qmu-success-soft text-qmu-success"
              : "border-qmu-danger-line bg-qmu-danger-soft text-qmu-danger"
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            {feedback.isCorrect ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
            <span>{feedback.message || (feedback.isCorrect ? t.common.correct : t.common.incorrect)}</span>
          </div>
          {feedback.solutionImageUrl && (
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-extrabold uppercase">{t.common.solution}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={feedback.solutionImageUrl}
                alt="Solution"
                className="max-h-80 rounded-xl border border-qmu-border bg-white object-contain"
              />
            </div>
          )}
        </div>
      )}

      {reportOpen && (
        <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-3 space-y-2">
          {reportSent ? (
            <p className="text-xs font-bold text-qmu-success">{t.common.reportSent}</p>
          ) : (
            <>
              <textarea
                rows={2}
                value={reportMsg}
                onChange={(e) => setReportMsg(e.target.value)}
                placeholder={t.common.reportPlaceholder}
                className="w-full rounded-lg border border-qmu-border bg-qmu-surface p-2 text-sm text-qmu-fg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="qmu-btn-secondary py-1.5 text-xs"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendReport()}
                  disabled={reportMsg.trim().length < 3}
                  className="qmu-btn-primary py-1.5 text-xs"
                >
                  {t.common.submit}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

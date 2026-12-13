"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";

type Props = {
  sources: string[];
  selectedSources: string[];
  includeSourceless?: boolean;
  onChange: (next: { sources: string[]; includeSourceless: boolean }) => void;
  allLabel: string;
  noneLabel?: string;
  ariaLabel: string;
  clearAriaLabel: string;
  clearLabel: string;
  doneLabel: string;
  selectedCountLabel: (count: number) => string;
  searchPlaceholder?: string;
  notFoundLabel?: string;
  variant?: "builder" | "admin";
};

/** Multi-select dropdown for task sources with an optional "no source" toggle. */
export default function SourceFilterDropdown({
  sources,
  selectedSources,
  includeSourceless = false,
  onChange,
  allLabel,
  noneLabel,
  ariaLabel,
  clearAriaLabel,
  clearLabel,
  doneLabel,
  selectedCountLabel,
  searchPlaceholder = "",
  notFoundLabel = "",
  variant = "builder",
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();

  const showSourceless = Boolean(noneLabel);
  const effectiveSourceless = showSourceless && includeSourceless;
  const selectedSet = useMemo(() => new Set(selectedSources), [selectedSources]);
  const selectedTotal = selectedSources.length + (effectiveSourceless ? 1 : 0);
  const hasSelection = selectedTotal > 0;
  const filteredSources = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sources.filter((name) => name.toLowerCase().includes(q)) : sources;
  }, [sources, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleSource = (name: string) => {
    const exists = selectedSet.has(name);
    onChange({
      sources: exists ? selectedSources.filter((item) => item !== name) : [...selectedSources, name],
      includeSourceless: effectiveSourceless,
    });
  };

  const singleLabel =
    selectedSources.length === 1 && !effectiveSourceless
      ? selectedSources[0]
      : selectedSources.length === 0 && effectiveSourceless && noneLabel
        ? noneLabel
        : "";
  const triggerLabel = !hasSelection ? allLabel : singleLabel || selectedCountLabel(selectedTotal);

  const isAdmin = variant === "admin";
  const shellClass = isAdmin
    ? `relative flex min-h-[36px] items-center rounded-[7px] border bg-white text-[12px] text-[#596375] dark:text-fg-muted ${
        open ? "border-[#8453dc] ring-2 ring-[#ede6fb] dark:ring-brand-soft" : "border-[#dfe3eb] dark:border-line"
      }`
    : `relative flex w-full items-center rounded-2xl border-2 bg-[var(--qmu-surface)] text-sm text-[var(--qmu-fg)] transition-colors ${
        open
          ? "border-[var(--qmu-brand)] ring-2 ring-[var(--qmu-brand-line)]"
          : "border-[var(--qmu-border)] focus-within:border-[var(--qmu-brand)] focus-within:ring-2 focus-within:ring-[var(--qmu-brand-line)]"
      }`;

  const triggerClass = isAdmin
    ? "flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-[6px] text-left focus:outline-none"
    : "flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left leading-5 focus:outline-none";

  return (
    <div ref={containerRef} className={shellClass}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={triggerClass}
      >
        <span
          className={`truncate ${
            hasSelection
              ? isAdmin
                ? "font-medium text-slate-900"
                : "font-bold text-[var(--qmu-fg)]"
              : isAdmin
                ? ""
                : "font-semibold text-[var(--qmu-fg-2)]"
          }`}
        >
          {triggerLabel}
        </span>
        <Icon
          name="chevronDown"
          className={`h-4 w-4 shrink-0 transition-transform ${
            isAdmin
              ? `text-slate-400 ${open ? "rotate-180 text-purple-600" : ""}`
              : `text-[var(--qmu-muted)] ${open ? "rotate-180 text-[var(--qmu-brand-ink)]" : ""}`
          }`}
        />
      </button>

      {hasSelection && (
        <button
          type="button"
          onClick={() => {
            onChange({ sources: [], includeSourceless: false });
            setQuery("");
          }}
          aria-label={clearAriaLabel}
          className={
            isAdmin
              ? "mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
              : "mr-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--qmu-muted)] hover:bg-[var(--qmu-surface-2)] hover:text-[var(--qmu-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
          }
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      )}

      {open && (
        <div
          className={
            isAdmin
              ? "absolute left-0 top-full z-30 mt-1.5 min-w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg sm:min-w-[240px]"
              : "absolute left-0 top-full z-30 mt-1.5 min-w-full overflow-hidden rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface)] shadow-xl sm:min-w-[240px]"
          }
        >
          {sources.length > 6 && searchPlaceholder && (
            <div className={isAdmin ? "border-b border-slate-100 p-2" : "border-b border-[var(--qmu-border)] p-2"}>
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className={
                  isAdmin
                    ? "w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-purple-400 focus:bg-white focus:outline-none"
                    : "w-full rounded-xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-2.5 py-1.5 text-sm text-[var(--qmu-fg)] placeholder:text-[var(--qmu-muted)] focus:border-[var(--qmu-brand)] focus:bg-[var(--qmu-surface)] focus:outline-none"
                }
              />
            </div>
          )}

          <ul
            id={listboxId}
            role="listbox"
            aria-multiselectable="true"
            aria-label={ariaLabel}
            className="max-h-64 overflow-y-auto py-1 text-sm"
          >
            <li role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={!hasSelection}
                onClick={() => {
                  onChange({ sources: [], includeSourceless: false });
                  setOpen(false);
                  setQuery("");
                }}
                className={
                  isAdmin
                    ? `flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50 ${
                        !hasSelection ? "font-semibold text-purple-800" : "text-slate-800"
                      }`
                    : `flex w-full items-center justify-between px-3 py-2 text-left hover:bg-[var(--qmu-surface-2)] ${
                        !hasSelection ? "font-bold text-[var(--qmu-brand-ink)]" : "text-[var(--qmu-fg)]"
                      }`
                }
              >
                <span>{allLabel}</span>
                {!hasSelection && (
                  <Icon
                    name="check"
                    className={`h-4 w-4 shrink-0 ${isAdmin ? "text-purple-600" : "text-[var(--qmu-brand-ink)]"}`}
                  />
                )}
              </button>
            </li>

            {filteredSources.length === 0 && query.trim() ? (
              <li className={`px-3 py-2 text-center text-xs ${isAdmin ? "text-slate-400" : "text-[var(--qmu-muted)]"}`}>
                {notFoundLabel}
              </li>
            ) : (
              filteredSources.map((name) => {
                const checked = selectedSet.has(name);
                return (
                  <li key={name} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => toggleSource(name)}
                      className={
                        isAdmin
                          ? `flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 ${
                              checked ? "font-semibold text-purple-800" : "text-slate-800"
                            }`
                          : `flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--qmu-surface-2)] ${
                              checked ? "font-bold text-[var(--qmu-brand-ink)]" : "text-[var(--qmu-fg)]"
                            }`
                      }
                    >
                      <span
                        aria-hidden="true"
                        className={
                          isAdmin
                            ? `inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                checked ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white"
                              }`
                            : `inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors ${
                                checked
                                  ? "border-[var(--qmu-brand)] bg-[var(--qmu-brand)] text-white"
                                  : "border-[var(--qmu-border-strong)] bg-[var(--qmu-surface)]"
                              }`
                        }
                      >
                        {checked && <Icon name="check" className="h-3 w-3" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                    </button>
                  </li>
                );
              })
            )}

            {showSourceless && (
              <li
                role="presentation"
                className={isAdmin ? "mt-1 border-t border-slate-100 pt-1" : "mt-1 border-t border-[var(--qmu-border)] pt-1"}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={effectiveSourceless}
                  onClick={() => onChange({ sources: selectedSources, includeSourceless: !effectiveSourceless })}
                  className={
                    isAdmin
                      ? `flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 ${
                          effectiveSourceless ? "font-semibold text-purple-800" : "text-slate-800"
                        }`
                      : `flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--qmu-surface-2)] ${
                          effectiveSourceless ? "font-bold text-[var(--qmu-brand-ink)]" : "text-[var(--qmu-fg)]"
                        }`
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      isAdmin
                        ? `inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            effectiveSourceless ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white"
                          }`
                        : `inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors ${
                            effectiveSourceless
                              ? "border-[var(--qmu-brand)] bg-[var(--qmu-brand)] text-white"
                              : "border-[var(--qmu-border-strong)] bg-[var(--qmu-surface)]"
                          }`
                    }
                  >
                    {effectiveSourceless && <Icon name="check" className="h-3 w-3" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{noneLabel}</span>
                </button>
              </li>
            )}
          </ul>

          {hasSelection && (
            <div
              className={
                isAdmin
                  ? "flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                  : "flex items-center justify-between gap-2 border-t border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-3 py-2 text-xs"
              }
            >
              <button
                type="button"
                onClick={() => {
                  onChange({ sources: [], includeSourceless: false });
                  setQuery("");
                }}
                className={
                  isAdmin
                    ? "font-semibold text-slate-500 hover:text-slate-800"
                    : "font-bold text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
                }
              >
                {clearLabel}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery("");
                  triggerRef.current?.focus();
                }}
                className={
                  isAdmin
                    ? "rounded-lg bg-purple-600 px-3 py-1 font-semibold text-white hover:bg-purple-700"
                    : "qmu-btn-primary px-3 py-1 text-xs"
                }
              >
                {doneLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

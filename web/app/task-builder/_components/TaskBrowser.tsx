"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import { getConstructorSources, getConstructorTasks, getConstructorTaskTwins, getConstructorTopics } from "@/lib/api/constructor";
import { summarizeVisibleSelection } from "@/lib/constructor-selection";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/translate";
import { toggleIncludedTopic } from "@/lib/topic-filter";
import type { ConstructorQuestionType, ConstructorTask, ConstructorTopicNode } from "@/types/constructor";
import SourceFilterDropdown from "@/components/ui/SourceFilterDropdown";
import TaskPreview from "./TaskPreview";
import TopicCombobox from "./TopicCombobox";

const PAGE_SIZE = 100;
const SELECT_ALL_CONFIRM_THRESHOLD = 500;
const LEVELS = ["A", "B", "C"] as const;
const TYPES: Array<{ value: ConstructorQuestionType; label: MessageKey }> = [
  { value: "mcq", label: "constructor.type.mcq" },
  { value: "mcq6", label: "constructor.type.mcq6" },
  { value: "context", label: "constructor.type.context" },
  { value: "input", label: "constructor.type.input" },
  { value: "tf", label: "constructor.type.tf" },
  { value: "select", label: "constructor.type.select" },
];

const selectClass =
  "w-full rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface)] px-3 py-2 text-sm font-semibold text-[var(--qmu-fg)] focus:border-[var(--qmu-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--qmu-brand-line)]";

/** The bank: filters and a page of tasks, each with a button that adds it to the collection. */
export default function TaskBrowser({
  email,
  selectedIds,
  selectedCount,
  maxTasks,
  full,
  onToggle,
  onAddMany,
  onRemoveMany,
}: {
  email: string;
  selectedIds: Set<number>;
  selectedCount: number;
  maxTasks: number;
  full: boolean;
  onToggle: (task: ConstructorTask) => void;
  onAddMany: (tasks: ConstructorTask[]) => void;
  onRemoveMany: (taskIds: number[]) => void;
}) {
  const { t } = useI18n();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [excludedTopics, setExcludedTopics] = useState<string[]>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  // With several sources: tasks found in all of them (the default) or in any one of them.
  const [sourceMatch, setSourceMatch] = useState<"all" | "any">("all");
  const [difficulty, setDifficulty] = useState<"" | (typeof LEVELS)[number]>("");
  const [questionType, setQuestionType] = useState<"" | ConstructorQuestionType>("");
  const [topics, setTopics] = useState<string[]>([]);
  const [topicTree, setTopicTree] = useState<ConstructorTopicNode[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [items, setItems] = useState<ConstructorTask[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectingAll, setSelectingAll] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState(false);
  const [expandedTwinIds, setExpandedTwinIds] = useState<Set<number>>(() => new Set());
  const [twinsByTaskId, setTwinsByTaskId] = useState<Record<number, ConstructorTask[]>>({});
  const [loadingTwinsIds, setLoadingTwinsIds] = useState<Set<number>>(() => new Set());
  const [twinsErrorIds, setTwinsErrorIds] = useState<Set<number>>(() => new Set());
  const generation = useRef(0);
  const mountedRef = useRef(true);
  const inFlightTwinsRef = useRef<Set<number>>(new Set());
  const selectedTopicSet = useMemo(() => new Set(selectedTopics), [selectedTopics]);
  const selectedSourceSet = useMemo(() => new Set(selectedSources), [selectedSources]);
  const visibleSummary = useMemo(
    () => summarizeVisibleSelection(items, selectedIds, selectedCount, maxTasks),
    [items, selectedIds, selectedCount, maxTasks],
  );
  const unlimited = !Number.isFinite(maxTasks);
  const unloadedCount = total !== null ? Math.max(0, total - items.length) : 0;
  const hasMoreMatching = unlimited && unloadedCount > 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchTwins = async (taskId: number) => {
    if (inFlightTwinsRef.current.has(taskId)) return;
    inFlightTwinsRef.current.add(taskId);
    setLoadingTwinsIds((prev) => new Set(prev).add(taskId));
    setTwinsErrorIds((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
    try {
      const result = await getConstructorTaskTwins(taskId, email);
      if (!mountedRef.current) return;
      if (!result.data) {
        setTwinsErrorIds((prev) => new Set(prev).add(taskId));
        return;
      }
      setTwinsByTaskId((prev) => ({ ...prev, [taskId]: result.data!.items }));
    } finally {
      inFlightTwinsRef.current.delete(taskId);
      if (mountedRef.current) {
        setLoadingTwinsIds((prev) => {
          if (!prev.has(taskId)) return prev;
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
      }
    }
  };

  const toggleTwins = (taskId: number) => {
    const isOpen = expandedTwinIds.has(taskId);
    setExpandedTwinIds((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
    if (!isOpen && twinsByTaskId[taskId] === undefined) {
      void fetchTwins(taskId);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    let active = true;
    void Promise.all([getConstructorTopics(email), getConstructorSources(email)]).then(([topicsRes, sourcesRes]) => {
      if (!active) return;
      if (topicsRes.data) {
        setTopics(topicsRes.data.items);
        setTopicTree(topicsRes.data.tree ?? []);
      }
      if (sourcesRes.data) setSources(sourcesRes.data.items);
    });
    return () => {
      active = false;
    };
  }, [email]);

  const query = useMemo(
    () => ({
      search: search || undefined,
      topics: selectedTopics.length > 0 ? selectedTopics : undefined,
      excludeTopics: excludedTopics.length > 0 ? excludedTopics : undefined,
      sources: selectedSources.length > 0 ? selectedSources : undefined,
      topicMatch: selectedTopics.length > 1 ? ("all" as const) : undefined,
      sourceMatch: selectedSources.length > 1 ? sourceMatch : undefined,
      difficulty: difficulty || undefined,
      questionType: questionType || undefined,
    }),
    [search, selectedTopics, excludedTopics, selectedSources, sourceMatch, difficulty, questionType],
  );

  const load = async (offset: number) => {
    const current = ++generation.current;
    setSelectingAll(null);
    setLoading(true);
    setError(false);
    const result = await getConstructorTasks({ ...query, limit: PAGE_SIZE, offset }, email);
    if (current !== generation.current) return;
    setLoading(false);
    if (!result.data) {
      setError(true);
      return;
    }
    const page = result.data;
    setTotal(page.total);
    setItems((previous) => (offset === 0 ? page.items : [...previous, ...page.items]));
  };

  const handleSelectAll = async () => {
    if (selectingAll || loading) return;
    if (!hasMoreMatching) {
      onAddMany(items);
      return;
    }
    let expectedTotal = total ?? items.length;
    if (expectedTotal > SELECT_ALL_CONFIRM_THRESHOLD) {
      if (!window.confirm(t("constructor.selectAllLargeConfirm", { count: expectedTotal }))) return;
    }
    const current = ++generation.current;
    const seen = new Set(items.map((item) => item.id));
    const collected = [...items];
    let nextOffset = items.length;
    setError(false);
    setSelectingAll({ done: collected.length, total: expectedTotal });
    while (nextOffset < expectedTotal) {
      const result = await getConstructorTasks({ ...query, limit: PAGE_SIZE, offset: nextOffset }, email);
      if (current !== generation.current || !mountedRef.current) return;
      if (!result.data) {
        setItems(collected);
        setError(true);
        setSelectingAll(null);
        return;
      }
      const page = result.data;
      expectedTotal = page.total;
      for (const task of page.items) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        collected.push(task);
      }
      nextOffset += page.items.length;
      setTotal(expectedTotal);
      setSelectingAll({ done: Math.min(collected.length, expectedTotal), total: expectedTotal });
      if (!page.has_more || page.items.length === 0) break;
    }
    if (current !== generation.current || !mountedRef.current) return;
    setItems(collected);
    setSelectingAll(null);
    onAddMany(collected);
  };

  useEffect(() => {
    setItems([]);
    setTotal(null);
    void load(0);
    // A new filter starts the list again; `load` reads the same query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, email]);

  return (
    <section aria-labelledby="bank-heading" className="min-w-0">
      <h2 id="bank-heading" className="qmu-display text-lg font-extrabold text-[var(--qmu-fg)]">
        {t("constructor.bank")}
      </h2>
      <div className="mt-3 space-y-2.5">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--qmu-muted)]" />
          <input
            type="search"
            value={searchText}
            maxLength={200}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder={t("constructor.searchPlaceholder")}
            aria-label={t("constructor.searchAria")}
            className="w-full rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface)] py-2.5 pl-10 pr-3 text-sm text-[var(--qmu-fg)] placeholder:text-[var(--qmu-muted)] focus:border-[var(--qmu-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--qmu-brand-line)]"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <TopicCombobox
            topics={topics}
            topicTree={topicTree}
            included={selectedTopics}
            excluded={excludedTopics}
            onChange={({ included, excluded }) => {
              setSelectedTopics(included);
              setExcludedTopics(excluded);
            }}
          />
          <SourceFilterDropdown
            sources={sources}
            selectedSources={selectedSources}
            onChange={({ sources: nextSources }) => {
              setSelectedSources(nextSources);
            }}
            allLabel={t("constructor.allSources")}
            ariaLabel={t("constructor.source")}
            clearAriaLabel={t("constructor.clearSource")}
            clearLabel={t("constructor.clear")}
            doneLabel={t("constructor.done")}
            selectedCountLabel={(count) => t("constructor.selectedSourcesCount", { count })}
            searchPlaceholder={t("constructor.findSource")}
            notFoundLabel={t("constructor.sourceNotFound")}
          />
          <label className="block">
            <span className="sr-only">{t("constructor.type")}</span>
            <select
              value={questionType}
              onChange={(event) => setQuestionType(event.target.value as "" | ConstructorQuestionType)}
              className={selectClass}
            >
              <option value="">{t("constructor.allTypes")}</option>
              {TYPES.map((type) => <option key={type.value} value={type.value}>{t(type.label)}</option>)}
            </select>
          </label>
          <div
            role="group"
            aria-label={t("constructor.level")}
            className="flex rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] p-1"
          >
            {(["", ...LEVELS] as const).map((level) => (
              <button
                key={level || "all"}
                type="button"
                aria-pressed={difficulty === level}
                onClick={() => setDifficulty(level)}
                className={`qmu-display flex-1 rounded-xl px-2 py-1 text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)] ${
                  difficulty === level
                    ? "bg-[var(--qmu-brand)] text-white"
                    : "text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
                }`}
              >
                {level || t("constructor.allLevels")}
              </button>
            ))}
          </div>
        </div>
        {(selectedTopics.length > 0 || excludedTopics.length > 0 || selectedSources.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {selectedSources.length > 1 && (
              <div
                role="group"
                aria-label={t("constructor.sourceMatchAria")}
                className="inline-flex rounded-full border border-[var(--qmu-warm-line)] bg-[var(--qmu-warm-soft)] p-0.5"
              >
                {(["all", "any"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={sourceMatch === mode}
                    onClick={() => setSourceMatch(mode)}
                    title={t(mode === "all" ? "constructor.sourceMatchAllHint" : "constructor.sourceMatchAnyHint")}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-warm)] ${
                      sourceMatch === mode
                        ? "bg-[var(--qmu-warm-solid)] text-white"
                        : "text-[var(--qmu-warm)] hover:opacity-80"
                    }`}
                  >
                    {t(mode === "all" ? "constructor.sourceMatchAll" : "constructor.sourceMatchAny")}
                  </button>
                ))}
              </div>
            )}
            {selectedSources.map((name) => (
              <span
                key={`src-chip-${name}`}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--qmu-warm-line)] bg-[var(--qmu-warm-soft)] py-1 pl-2.5 pr-1.5 text-xs font-bold text-[var(--qmu-warm)]"
              >
                <span>{name}</span>
                <button
                  type="button"
                  onClick={() => setSelectedSources((prev) => prev.filter((item) => item !== name))}
                  aria-label={t("constructor.removeSourceAria", { source: name })}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--qmu-warm)] hover:bg-[var(--qmu-warm-line)]"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </span>
            ))}
            {selectedTopics.map((name) => (
              <span
                key={`inc-${name}`}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] py-1 pl-2.5 pr-1.5 text-xs font-bold text-[var(--qmu-brand-ink)]"
              >
                <span>{name}</span>
                <button
                  type="button"
                  onClick={() => setSelectedTopics((prev) => prev.filter((item) => item !== name))}
                  aria-label={t("constructor.removeTopicAria", { topic: name })}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--qmu-brand-ink)] hover:bg-[var(--qmu-brand-line)]"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </span>
            ))}
            {excludedTopics.map((name) => (
              <span
                key={`exc-${name}`}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--qmu-danger-line)] bg-[var(--qmu-danger-soft)] py-1 pl-2.5 pr-1.5 text-xs font-bold text-[var(--qmu-danger)]"
              >
                <span className="line-through">{name}</span>
                <button
                  type="button"
                  onClick={() => setExcludedTopics((prev) => prev.filter((item) => item !== name))}
                  aria-label={t("constructor.unexcludeTopicAria", { topic: name })}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--qmu-danger)] hover:bg-[var(--qmu-danger-line)]"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm font-semibold text-[var(--qmu-muted)]">
          {total === null ? (loading ? t("constructor.preparingShort") : "") : t("constructor.found", { count: total })}
        </p>
        {visibleSummary.visibleCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {(!visibleSummary.allVisibleSelected || hasMoreMatching) && (
              <button
                type="button"
                disabled={selectingAll !== null || loading || (!hasMoreMatching && visibleSummary.canAddCount === 0)}
                title={!hasMoreMatching && visibleSummary.canAddCount === 0 ? t("constructor.full", { max: maxTasks }) : undefined}
                onClick={() => void handleSelectAll()}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] px-3 py-1.5 text-xs font-bold text-[var(--qmu-brand-ink)] transition-colors hover:border-[var(--qmu-brand)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name={selectingAll ? "loader" : "check"} className={`h-3.5 w-3.5 ${selectingAll ? "animate-spin" : ""}`} />
                {selectingAll
                  ? t("constructor.selectingAll", selectingAll)
                  : hasMoreMatching
                    ? visibleSummary.selectedInView > 0
                      ? t("constructor.selectRemainingVisible", { count: visibleSummary.unselectedInView + unloadedCount })
                      : t("constructor.selectAllVisible", { count: total ?? visibleSummary.visibleCount })
                    : visibleSummary.selectedInView > 0
                      ? t("constructor.selectRemainingVisible", {
                          count: visibleSummary.canAddCount > 0 ? visibleSummary.canAddCount : visibleSummary.unselectedInView,
                        })
                      : t("constructor.selectAllVisible", {
                          count: visibleSummary.canAddCount > 0 ? visibleSummary.canAddCount : visibleSummary.visibleCount,
                        })}
              </button>
            )}
            {visibleSummary.selectedInView > 0 && (
              <button
                type="button"
                disabled={selectingAll !== null}
                onClick={() => onRemoveMany(items.map((item) => item.id))}
                className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
                {t("constructor.deselectVisible", { count: visibleSummary.selectedInView })}
              </button>
            )}
          </div>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-2xl border-2 border-[var(--qmu-danger-line)] bg-[var(--qmu-danger-soft)] p-3 text-sm font-semibold text-[var(--qmu-danger)]"
        >
          {t("constructor.loadError")}{" "}
          <button type="button" onClick={() => void load(items.length)} className="font-extrabold underline">
            {t("constructor.retry")}
          </button>
        </p>
      )}

      <ul className="mt-3 space-y-3">
        {items.map((task) => {
          const added = selectedIds.has(task.id);
          const canToggle = added || !full;
          const twinCount = task.twin_count ?? 0;
          const twinsOpen = expandedTwinIds.has(task.id);
          const loadedTwins = twinsByTaskId[task.id];
          const twinsLoading = loadingTwinsIds.has(task.id);
          const twinsError = twinsErrorIds.has(task.id);
          const selectedTwinsCount = loadedTwins
            ? loadedTwins.reduce((count, twin) => count + (selectedIds.has(twin.id) ? 1 : 0), 0)
            : 0;
          return (
            <li
              key={task.id}
              onClick={(event) => {
                if (!canToggle) return;
                if ((event.target as HTMLElement | null)?.closest("button, a, input, select, textarea, [data-twins-panel]")) return;
                const selection = typeof window !== "undefined" ? window.getSelection() : null;
                if (selection && selection.toString().trim().length > 0) return;
                onToggle(task);
              }}
              style={{
                boxShadow: added ? "0 3px 0 var(--qmu-brand-line)" : "0 3px 0 var(--qmu-card-edge)",
              }}
              className={`rounded-3xl border-2 p-4 sm:p-5 transition-colors ${
                added
                  ? "cursor-pointer border-[var(--qmu-brand)] bg-[var(--qmu-brand-soft)]"
                  : canToggle
                    ? "cursor-pointer border-[var(--qmu-border)] bg-[var(--qmu-surface)] hover:border-[var(--qmu-border-strong)]"
                    : "border-[var(--qmu-border)] bg-[var(--qmu-surface)]"
              }`}
            >
              <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs text-[var(--qmu-muted)]">
                <span className="qmu-mono font-bold">#{task.id}</span>
                <span className="qmu-mono rounded-lg border border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-2 py-0.5 font-extrabold text-[var(--qmu-fg-2)]">
                  {task.difficulty}
                </span>
                {(task.sources || []).map((name) => {
                  const active = selectedSourceSet.has(name);
                  return (
                    <button
                      key={`src-${name}`}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedSources((prev) =>
                          prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
                        );
                      }}
                      aria-pressed={active}
                      aria-label={t("constructor.filterBySourceAria", { source: name })}
                      className={`rounded-lg border px-2 py-0.5 font-bold transition-colors ${
                        active
                          ? "border-[var(--qmu-warm-solid)] bg-[var(--qmu-warm-solid)] text-white"
                          : "border-[var(--qmu-warm-line)] bg-[var(--qmu-warm-soft)] text-[var(--qmu-warm)] hover:border-[var(--qmu-warm-solid)]"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
                {task.topics.map((name) => {
                  const active = selectedTopicSet.has(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        const next = toggleIncludedTopic(
                          { included: selectedTopics, excluded: excludedTopics },
                          name,
                        );
                        setSelectedTopics(next.included);
                        setExcludedTopics(next.excluded);
                      }}
                      aria-pressed={active}
                      className={`rounded-lg border px-2 py-0.5 font-bold transition-colors ${
                        active
                          ? "border-[var(--qmu-brand)] bg-[var(--qmu-brand)] text-white"
                          : "border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] text-[var(--qmu-brand-ink)] hover:border-[var(--qmu-brand)]"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(task);
                  }}
                  disabled={!added && full}
                  aria-pressed={added}
                  aria-label={t(added ? "constructor.removeAddedAria" : "constructor.addAria", { id: task.id })}
                  className={`ml-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs disabled:opacity-40 ${
                    added ? "qmu-btn-primary" : "qmu-btn-secondary"
                  }`}
                >
                  <Icon name={added ? "check" : "plus"} className="h-3.5 w-3.5" />
                  {t(added ? "constructor.added" : "constructor.add")}
                </button>
              </div>
              <TaskPreview task={task} />
              {twinCount > 0 && (
                <div
                  data-twins-panel
                  onClick={(event) => event.stopPropagation()}
                  className="mt-3 cursor-default border-t border-[var(--qmu-border)] pt-2.5"
                >
                  <button
                    type="button"
                    aria-expanded={twinsOpen}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleTwins(task.id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-bold text-[var(--qmu-brand-ink)] transition-colors hover:bg-[var(--qmu-brand-soft)]"
                  >
                    <Icon
                      name="chevronDown"
                      className={`h-3.5 w-3.5 transition-transform ${twinsOpen ? "rotate-180" : ""}`}
                    />
                    <span>{t("constructor.twinsCount", { count: twinCount })}</span>
                    {selectedTwinsCount > 0 && (
                      <span className="rounded-full border border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--qmu-brand-ink)]">
                        {t("constructor.twinsSelectedCount", { count: selectedTwinsCount })}
                      </span>
                    )}
                  </button>
                  {twinsOpen && (
                    <div className="mt-2 space-y-2 rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] p-2.5">
                      {twinsLoading && !loadedTwins ? (
                        <p className="flex items-center gap-2 px-1 py-1.5 text-xs font-semibold text-[var(--qmu-muted)]">
                          <Icon name="loader" className="h-3.5 w-3.5 animate-spin" />
                          {t("constructor.twinsLoading")}
                        </p>
                      ) : twinsError ? (
                        <p role="alert" className="px-1 py-1 text-xs font-semibold text-[var(--qmu-danger)]">
                          {t("constructor.loadError")}{" "}
                          <button
                            type="button"
                            onClick={() => void fetchTwins(task.id)}
                            className="font-extrabold underline"
                          >
                            {t("constructor.retry")}
                          </button>
                        </p>
                      ) : loadedTwins && loadedTwins.length === 0 ? (
                        <p className="px-1 py-1 text-xs font-semibold text-[var(--qmu-muted)]">{t("constructor.twinsEmpty")}</p>
                      ) : loadedTwins ? (
                        loadedTwins.map((twin, twinIndex) => {
                          const twinAdded = selectedIds.has(twin.id);
                          const twinCanToggle = twinAdded || !full;
                          return (
                            <div
                              key={twin.id}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (!twinCanToggle) return;
                                if ((event.target as HTMLElement | null)?.closest("button, a, input, select, textarea")) return;
                                const selection = typeof window !== "undefined" ? window.getSelection() : null;
                                if (selection && selection.toString().trim().length > 0) return;
                                onToggle(twin);
                              }}
                              className={`rounded-2xl border-2 p-3 transition-colors ${
                                twinAdded
                                  ? "cursor-pointer border-[var(--qmu-brand)] bg-[var(--qmu-brand-soft)]"
                                  : twinCanToggle
                                    ? "cursor-pointer border-[var(--qmu-border)] bg-[var(--qmu-surface)] hover:border-[var(--qmu-border-strong)]"
                                    : "border-[var(--qmu-border)] bg-[var(--qmu-surface)]"
                              }`}
                            >
                              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--qmu-muted)]">
                                <span className="qmu-mono font-bold">#{twin.id}</span>
                                <span className="qmu-mono rounded-md border border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-1.5 py-0.5 font-extrabold text-[var(--qmu-fg-2)]">
                                  {twin.difficulty}
                                </span>
                                {(twin.sources || []).map((name) => (
                                  <span
                                    key={`twin-src-${name}`}
                                    className="rounded-md border border-[var(--qmu-warm-line)] bg-[var(--qmu-warm-soft)] px-1.5 py-0.5 font-bold text-[var(--qmu-warm)]"
                                  >
                                    {name}
                                  </span>
                                ))}
                                <span className="rounded-md border border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] px-1.5 py-0.5 font-bold text-[var(--qmu-brand-ink)]">
                                  {t("constructor.twinLabel", { n: twinIndex + 1 })}
                                </span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onToggle(twin);
                                  }}
                                  disabled={!twinAdded && full}
                                  aria-pressed={twinAdded}
                                  aria-label={t(twinAdded ? "constructor.removeAddedAria" : "constructor.addAria", { id: twin.id })}
                                  className={`ml-auto inline-flex items-center gap-1.5 px-3 py-1 text-xs disabled:opacity-40 ${
                                    twinAdded ? "qmu-btn-primary" : "qmu-btn-secondary"
                                  }`}
                                >
                                  <Icon name={twinAdded ? "check" : "plus"} className="h-3.5 w-3.5" />
                                  {t(twinAdded ? "constructor.added" : "constructor.add")}
                                </button>
                              </div>
                              <TaskPreview task={twin} />
                            </div>
                          );
                        })
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {total === 0 && !loading && (
        <p className="mt-4 rounded-3xl border-2 border-dashed border-[var(--qmu-border-strong)] bg-[var(--qmu-surface)] p-6 text-center text-sm font-semibold text-[var(--qmu-muted)]">
          {t("constructor.noTasks")}
        </p>
      )}
      {total !== null && items.length < total && (
        <button
          type="button"
          onClick={() => void load(items.length)}
          disabled={loading || selectingAll !== null}
          className="qmu-btn-secondary mt-4 w-full px-4 py-2.5 text-sm disabled:opacity-50"
        >
          {loading ? t("constructor.preparingShort") : t("constructor.loadMore")}
        </button>
      )}
    </section>
  );
}

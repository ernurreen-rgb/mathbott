"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import { useI18n } from "@/lib/i18n/provider";
import {
  buildTopicTree,
  countSelectedDescendants,
  filterTopics,
  filterTopicTree,
  flattenVisibleTopicTree,
  getDefaultExpandedTopics,
  toggleExcludedTopic,
  toggleIncludedTopic,
  type TopicHierarchyItem,
  type TopicTreeNode,
} from "@/lib/topic-filter";

interface ComboboxOption {
  value: string;
  label: string;
  node?: TopicTreeNode;
  isSearchMatch?: boolean;
}

/**
 * Searchable multi-select topic dropdown supporting both inclusion ("must have tag")
 * and exclusion ("must NOT have tag") inside one control.
 * When topic hierarchy metadata is available, shows only top-level sections initially
 * with collapsible nested subtopics, while search flattens across all levels with breadcrumbs.
 */
export default function TopicCombobox({
  topics,
  topicTree,
  included,
  excluded,
  onChange,
  maxSelected = Number.POSITIVE_INFINITY,
}: {
  topics: string[];
  topicTree?: TopicHierarchyItem[];
  included: string[];
  excluded: string[];
  onChange: (next: { included: string[]; excluded: string[] }) => void;
  maxSelected?: number;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const listboxId = useId();

  const includedSet = useMemo(() => new Set(included), [included]);
  const excludedSet = useMemo(() => new Set(excluded), [excluded]);

  const tree = useMemo(() => {
    const source: TopicHierarchyItem[] =
      topicTree && topicTree.length > 0
        ? topicTree
        : topics.map((name) => ({ name, parent: null }));
    return buildTopicTree(source);
  }, [topics, topicTree]);

  const defaultExpandedNames = useMemo(() => getDefaultExpandedTopics(tree.roots), [tree.roots]);

  // Ensure default-open root sections (e.g. "Алгебра") are automatically open whenever the menu opens.
  useEffect(() => {
    if (!open || defaultExpandedNames.length === 0) return;
    setExpanded((prev) => {
      if (defaultExpandedNames.every((name) => prev.has(name))) return prev;
      const next = new Set(prev);
      for (const name of defaultExpandedNames) next.add(name);
      return next;
    });
  }, [open, defaultExpandedNames]);

  const hasQuery = query.trim().length > 0;
  const hasAnySelection = included.length > 0 || excluded.length > 0;

  const options = useMemo<ComboboxOption[]>(() => {
    if (hasQuery) {
      if (tree.hasHierarchy) {
        return filterTopicTree(tree.roots, query).map((node) => ({
          value: node.name,
          label: node.name,
          node,
          isSearchMatch: true,
        }));
      }
      return filterTopics(topics, query).map((name) => ({ value: name, label: name }));
    }

    if (tree.hasHierarchy) {
      const visibleNodes = flattenVisibleTopicTree(tree.roots, expanded);
      return [
        { value: "", label: t("constructor.allTopics") },
        ...visibleNodes.map((node) => ({ value: node.name, label: node.name, node })),
      ];
    }

    // Flat fallback when no parent/child hierarchy exists yet.
    const pinnedIncluded = included.map((name) => ({ value: name, label: name }));
    const pinnedExcluded = excluded
      .filter((name) => !includedSet.has(name))
      .map((name) => ({ value: name, label: name }));
    const rest = topics
      .filter((name) => !includedSet.has(name) && !excludedSet.has(name))
      .map((name) => ({ value: name, label: name }));
    return [{ value: "", label: t("constructor.allTopics") }, ...pinnedIncluded, ...pinnedExcluded, ...rest];
  }, [tree, topics, query, hasQuery, expanded, included, excluded, includedSet, excludedSet, t]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    if (activeIndex >= options.length && options.length > 0) {
      setActiveIndex(options.length - 1);
    }
  }, [open, activeIndex, options.length]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current.length = options.length;
    const el = optionRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeIndex, options.length]);

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  const toggleExpand = (topicName: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(topicName)) next.delete(topicName);
      else next.add(topicName);
      return next;
    });
    searchInputRef.current?.focus();
  };

  const handleToggleInclude = (optionValue: string) => {
    if (!optionValue) {
      onChange({ included: [], excluded: [] });
      closeMenu(true);
      return;
    }
    onChange(toggleIncludedTopic({ included, excluded }, optionValue, maxSelected));
    if (query) {
      setQuery("");
    }
    searchInputRef.current?.focus();
  };

  const handleToggleExclude = (optionValue: string) => {
    if (!optionValue) return;
    onChange(toggleExcludedTopic({ included, excluded }, optionValue, maxSelected));
    if (query) {
      setQuery("");
    }
    searchInputRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (options.length > 0) {
        setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
      }
    } else if (event.key === "ArrowRight" && !hasQuery && tree.hasHierarchy) {
      const picked = options[activeIndex];
      if (picked?.node && picked.node.children.length > 0 && !expanded.has(picked.node.name)) {
        event.preventDefault();
        toggleExpand(picked.node.name);
      }
    } else if (event.key === "ArrowLeft" && !hasQuery && tree.hasHierarchy) {
      const picked = options[activeIndex];
      if (picked?.node) {
        if (picked.node.children.length > 0 && expanded.has(picked.node.name)) {
          event.preventDefault();
          toggleExpand(picked.node.name);
        } else if (picked.node.parent) {
          const parentIdx = options.findIndex((item) => item.value === picked.node?.parent);
          if (parentIdx >= 0) {
            event.preventDefault();
            setActiveIndex(parentIdx);
          }
        }
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = options[activeIndex];
      if (picked) {
        handleToggleInclude(picked.value);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const triggerLabel = !hasAnySelection
    ? t("constructor.allTopics")
    : included.length > 0 && excluded.length > 0
      ? t("constructor.topicsFilterSummary", { included: included.length, excluded: excluded.length })
      : included.length === 1
        ? included[0]
        : included.length > 1
          ? t("constructor.selectedTopicsCount", { count: included.length })
          : excluded.length === 1
            ? excluded[0]
            : t("constructor.excludedTopicsCount", { count: excluded.length });

  const atIncludeLimit = included.length >= maxSelected;
  const atExcludeLimit = excluded.length >= maxSelected;
  const onlyExcluded = included.length === 0 && excluded.length > 0;
  const onlySingleExcluded = included.length === 0 && excluded.length === 1;

  return (
    <div ref={containerRef} className="relative">
      <div
        className={`flex w-full items-center rounded-2xl border-2 bg-qmu-surface text-sm text-qmu-fg transition-colors ${
          open
            ? "border-qmu-brand ring-2 ring-qmu-brand-line"
            : "border-qmu-border focus-within:border-qmu-brand focus-within:ring-2 focus-within:ring-qmu-brand-line"
        }`}
      >
        <button
          ref={triggerRef}
          type="button"
          aria-label={t("constructor.topic")}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          onClick={() => (open ? closeMenu(false) : setOpen(true))}
          onKeyDown={handleTriggerKeyDown}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left leading-5 focus:outline-none"
        >
          <span
            className={`truncate ${
              onlySingleExcluded
                ? "font-bold text-qmu-danger line-through"
                : onlyExcluded
                  ? "font-bold text-qmu-danger"
                  : hasAnySelection
                    ? "font-bold text-qmu-fg"
                    : "font-semibold text-qmu-fg-2"
            }`}
          >
            {triggerLabel}
          </span>
          <Icon
            name="chevronDown"
            className={`h-4 w-4 shrink-0 text-qmu-muted transition-transform ${open ? "rotate-180 text-qmu-brand-ink" : ""}`}
          />
        </button>

        {hasAnySelection && (
          <button
            type="button"
            onClick={() => {
              onChange({ included: [], excluded: [] });
              setQuery("");
            }}
            aria-label={t("constructor.clearTopic")}
            className="mr-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-qmu-muted hover:bg-qmu-surface-2 hover:text-qmu-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-2xl border-2 border-qmu-border bg-qmu-surface shadow-xl sm:right-auto sm:min-w-[360px] sm:max-w-[440px]">
          <div className="border-b border-qmu-border p-2.5">
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-qmu-muted"
              />
              <input
                ref={searchInputRef}
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={open}
                aria-controls={listboxId}
                aria-activedescendant={options[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined}
                aria-label={t("constructor.findTopic")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t("constructor.findTopic")}
                className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface-2 py-1.5 pl-8 pr-7 text-sm text-qmu-fg placeholder:text-qmu-muted focus:border-qmu-brand focus:bg-qmu-surface focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    setQuery("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label={t("catalog.clearSearch")}
                  className="absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-qmu-muted hover:text-qmu-fg"
                >
                  <Icon name="close" className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <p className="mt-1.5 px-1 text-[11px] font-semibold text-qmu-muted">{t("constructor.topicLegend")}</p>
          </div>

          <ul
            id={listboxId}
            role="listbox"
            aria-multiselectable="true"
            aria-label={t("constructor.topic")}
            className="max-h-[min(26rem,60vh)] overflow-y-auto py-1"
          >
            {options.length === 0 ? (
              <li className="px-3 py-2.5 text-center text-sm font-semibold text-qmu-muted">
                {t("constructor.topicNotFound")}
              </li>
            ) : (
              options.map((option, index) => {
                const isAll = option.value === "";
                const isIncluded = isAll ? !hasAnySelection : includedSet.has(option.value);
                const isExcluded = !isAll && excludedSet.has(option.value);
                const isActive = index === activeIndex;
                const includeDisabled = !isAll && !isIncluded && atIncludeLimit;
                const excludeDisabled = !isAll && !isExcluded && atExcludeLimit;
                const node = option.node;
                const showTreeControls = !isAll && !option.isSearchMatch && tree.hasHierarchy && !!node;
                const hasChildren = showTreeControls && node.children.length > 0;
                const isExpanded = hasChildren && expanded.has(node.name);
                const depth = showTreeControls ? node.depth : 0;
                const nestedSelection =
                  hasChildren && !isExpanded
                    ? countSelectedDescendants(node, includedSet, excludedSet)
                    : { included: 0, excluded: 0 };
                const indentPadding = !showTreeControls
                  ? "pl-3"
                  : depth === 0
                    ? "pl-1.5"
                    : depth === 1
                      ? "pl-5"
                      : depth === 2
                        ? "pl-9"
                        : "pl-12";

                return (
                  <li key={option.value || "__all__"} role="presentation">
                    <div
                      id={`${listboxId}-opt-${index}`}
                      ref={(el) => {
                        optionRefs.current[index] = el;
                      }}
                      role="option"
                      aria-selected={isIncluded || isExcluded}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={`flex items-center gap-1 pr-2 transition-colors ${indentPadding} ${
                        isExcluded
                          ? "bg-qmu-danger-soft"
                          : isActive
                            ? "bg-qmu-brand-soft"
                            : "hover:bg-qmu-surface-2"
                      }`}
                    >
                      {showTreeControls &&
                        (hasChildren ? (
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-expanded={isExpanded}
                            aria-label={t(
                              isExpanded ? "constructor.collapseSubtopicsAria" : "constructor.expandSubtopicsAria",
                              { topic: node.name },
                            )}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleExpand(node.name);
                            }}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-qmu-muted transition-colors hover:bg-qmu-surface-3 hover:text-qmu-fg"
                          >
                            <Icon
                              name="chevronRight"
                              className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-90 text-qmu-brand-ink" : ""}`}
                            />
                          </button>
                        ) : (
                          <span
                            aria-hidden="true"
                            className={`inline-block w-6 shrink-0 ${
                              depth > 0 ? "mr-0.5 h-4 border-l border-qmu-border" : ""
                            }`}
                          />
                        ))}

                      <button
                        type="button"
                        tabIndex={-1}
                        disabled={includeDisabled}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => handleToggleInclude(option.value)}
                        className={`flex min-w-0 flex-1 items-center gap-2.5 py-2 pr-1 text-left text-sm disabled:cursor-not-allowed disabled:opacity-40 ${
                          isExcluded
                            ? "font-bold text-qmu-danger line-through"
                            : isIncluded
                              ? "font-bold text-qmu-brand-ink"
                              : depth === 0 && hasChildren
                                ? "font-bold text-qmu-fg"
                                : depth === 1 && hasChildren
                                  ? "font-semibold text-qmu-fg"
                                  : "text-qmu-fg-2"
                        }`}
                      >
                        {!isAll && (
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors ${
                              isIncluded
                                ? "border-qmu-brand bg-qmu-brand text-white"
                                : "border-qmu-border-strong bg-qmu-surface"
                            }`}
                          >
                            {isIncluded && <Icon name="check" className="h-3 w-3" />}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{option.label}</span>
                          {option.isSearchMatch && node && node.path.length > 0 && (
                            <span className="block truncate text-[11px] font-normal text-qmu-muted no-underline">
                              {node.path.join(" › ")}
                            </span>
                          )}
                        </span>
                        {hasChildren && (
                          <span className="flex shrink-0 items-center gap-1">
                            {nestedSelection.included > 0 && (
                              <span className="rounded-full bg-qmu-brand-soft border border-qmu-brand-line px-1.5 py-0.5 text-[10px] font-bold text-qmu-brand-ink">
                                +{nestedSelection.included}
                              </span>
                            )}
                            {nestedSelection.excluded > 0 && (
                              <span className="rounded-full bg-qmu-danger-soft border border-qmu-danger-line px-1.5 py-0.5 text-[10px] font-bold text-qmu-danger">
                                −{nestedSelection.excluded}
                              </span>
                            )}
                            <span
                              title={t("constructor.subtopicsCountAria", { count: node.descendantCount })}
                              className="qmu-mono rounded-full bg-qmu-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-qmu-muted"
                            >
                              {node.descendantCount}
                            </span>
                          </span>
                        )}
                        {isAll && isIncluded && <Icon name="check" className="h-4 w-4 shrink-0 text-qmu-brand-ink" />}
                      </button>

                      {!isAll && (
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={excludeDisabled}
                          aria-pressed={isExcluded}
                          onMouseDown={(event) => event.preventDefault()}
                          aria-label={t(
                            isExcluded ? "constructor.unexcludeTopicAria" : "constructor.excludeTopicAria",
                            { topic: option.label },
                          )}
                          title={t(
                            isExcluded ? "constructor.unexcludeTopicAria" : "constructor.excludeTopicAria",
                            { topic: option.label },
                          )}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleToggleExclude(option.value);
                          }}
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sm font-bold leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                            isExcluded
                              ? "bg-qmu-danger-solid text-white hover:bg-qmu-danger-hover"
                              : "text-qmu-muted hover:bg-qmu-danger-soft hover:text-qmu-danger"
                          }`}
                        >
                          −
                        </button>
                      )}
                    </div>
                  </li>
                );
              })
            )}
          </ul>

          {hasAnySelection && (
            <div className="flex items-center justify-between gap-2 border-t border-qmu-border bg-qmu-surface-2 px-3 py-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  onChange({ included: [], excluded: [] });
                  searchInputRef.current?.focus();
                }}
                className="font-bold text-qmu-muted hover:text-qmu-fg"
              >
                {t("constructor.clear")}
              </button>
              <button
                type="button"
                onClick={() => closeMenu(true)}
                className="qmu-btn-primary px-3 py-1 text-xs"
              >
                {t("constructor.done")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

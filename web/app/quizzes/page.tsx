"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import Icon from "@/components/ui/Icon";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { deleteQuiz, forkQuiz, getQuizCatalog, setQuizCatalogFields, updateQuiz } from "@/lib/api/quizzes";
import { Quiz, QuizCatalog, QuizCatalogSort } from "@/types/quiz";
import QuizBulkBar from "./_components/QuizBulkBar";
import QuizRow from "./_components/QuizRow";
import { useI18n } from "@/lib/i18n/provider";
import { tr, type MessageKey } from "@/lib/i18n/translate";

const PAGE_SIZE = 24;
const MAX_SELECTED = 200; // the API's limit for one bulk change
const SORTS: Array<{ value: QuizCatalogSort; label: MessageKey }> = [
  { value: "newest", label: "catalog.sort.newest" },
  { value: "popular", label: "catalog.sort.popular" },
];
const number = new Intl.NumberFormat("ru-RU");
const HIDE_SCROLLBAR = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

interface Filters {
  scope: "all" | "mine";
  visibility?: "public" | "private";
  q: string;
  grade?: number;
  topic: string;
  untagged: boolean;
  sort: QuizCatalogSort;
  page: number;
}

/** The catalog state lives in the URL, so Back from a quiz returns to the same search, filters and page. */
function readFilters(params: URLSearchParams | null): Filters {
  const get = (key: string) => params?.get(key) || "";
  const grade = Number(get("grade"));
  const page = Number(get("page"));
  const visibility = get("visibility");
  const scope = get("scope") === "mine" ? "mine" : "all";
  return {
    scope,
    visibility: scope === "mine" && (visibility === "public" || visibility === "private") ? visibility : undefined,
    q: get("q").trim().slice(0, 100),
    grade: Number.isInteger(grade) && grade >= 1 && grade <= 11 ? grade : undefined,
    topic: get("untagged") === "1" ? "" : get("topic").slice(0, 80),
    untagged: get("untagged") === "1",
    sort: SORTS.some((s) => s.value === get("sort")) ? (get("sort") as QuizCatalogSort) : "newest",
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

function writeFilters(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.scope === "mine") params.set("scope", "mine");
  if (filters.visibility) params.set("visibility", filters.visibility);
  if (filters.q) params.set("q", filters.q);
  if (filters.grade) params.set("grade", String(filters.grade));
  if (filters.untagged) params.set("untagged", "1");
  else if (filters.topic) params.set("topic", filters.topic);
  if (filters.sort !== "newest") params.set("sort", filters.sort);
  if (filters.page > 1) params.set("page", String(filters.page));
  return params.toString();
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="qmu-display shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-extrabold transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
      style={
        active
          ? {
              backgroundColor: "var(--qmu-brand)",
              color: "var(--qmu-brand-fg)",
              border: "2px solid var(--qmu-brand)",
            }
          : {
              backgroundColor: "var(--qmu-surface)",
              color: "var(--qmu-fg-2)",
              border: "2px solid var(--qmu-border)",
            }
      }
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex shrink-0 gap-1 rounded-2xl p-1"
      style={{
        backgroundColor: "var(--qmu-surface-2)",
        border: "2px solid var(--qmu-border)",
      }}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className="qmu-display rounded-xl px-3 py-1.5 text-xs sm:text-sm font-extrabold transition-all focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            style={
              selected
                ? {
                    backgroundColor: "var(--qmu-surface)",
                    color: "var(--qmu-brand-ink)",
                    border: "1.5px solid var(--qmu-brand-line)",
                    boxShadow: "0 2px 0 var(--qmu-card-edge)",
                  }
                : {
                    backgroundColor: "transparent",
                    color: "var(--qmu-muted)",
                    border: "1.5px solid transparent",
                  }
            }
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Page numbers around the current one: 1 … 4 5 6 … 42. */
function pageWindow(current: number, last: number): Array<number | "gap"> {
  const pages = new Set([1, last, current - 1, current, current + 1].filter((p) => p >= 1 && p <= last));
  const sorted = Array.from(pages).sort((a, b) => a - b);
  return sorted.flatMap((page, index) => (index > 0 && page - sorted[index - 1] > 1 ? ["gap" as const, page] : [page]));
}

function QuizzesCatalog() {
  const router = useRouter();
  const pathname = usePathname() || "/quizzes";
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const { t } = useI18n();
  const email = session?.user?.email || undefined;

  const urlFilters = useMemo(() => readFilters(searchParams), [searchParams]);
  // "My quizzes" needs an account; a shared ?scope=mine link falls back to the public catalog.
  const filters = useMemo<Filters>(
    () =>
      urlFilters.scope === "mine" && status === "unauthenticated"
        ? { ...urlFilters, scope: "all", visibility: undefined }
        : urlFilters,
    [urlFilters, status]
  );

  const [catalog, setCatalog] = useState<QuizCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [topicFilter, setTopicFilter] = useState("");
  const [showRail, setShowRail] = useState(false);
  // Selection mode: null when off, otherwise the picked quiz ids (kept across pages and searches).
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [applying, setApplying] = useState(false);
  const [knownTopics, setKnownTopics] = useState<string[]>([]);

  const setFilters = useCallback(
    (patch: Partial<Filters>) => {
      // Any change except paging starts again from the first page.
      const next = { ...filters, page: 1, ...patch };
      if (next.scope !== "mine") next.visibility = undefined;
      const query = writeFilters(next);
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [filters, pathname, router]
  );

  // --- Search box: typed text is local, the URL follows after a pause ---
  const [searchText, setSearchText] = useState(urlFilters.q);
  const pushedQuery = useRef(urlFilters.q);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const q = searchText.trim();
    if (q === pushedQuery.current) return;
    const timer = setTimeout(() => {
      pushedQuery.current = q;
      setFilters({ q });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, setFilters]);
  useEffect(() => {
    // The URL changed from outside the box (reset, Back): show that query.
    if (filters.q !== pushedQuery.current) {
      pushedQuery.current = filters.q;
      setSearchText(filters.q);
    }
  }, [filters.q]);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  // --- Loading ---
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    const { data, error: loadError } = await getQuizCatalog(
      {
        scope: filters.scope,
        visibility: filters.visibility,
        q: filters.q,
        grade: filters.grade,
        topic: filters.topic,
        untagged: filters.untagged,
        sort: filters.sort,
        limit: PAGE_SIZE,
        offset: (filters.page - 1) * PAGE_SIZE,
      },
      email
    );
    if (id !== request.current) return; // a newer search already replaced this one
    if (loadError || !data) {
      setError(loadError || tr("catalog.loadError"));
    } else {
      setError(null);
      setCatalog(data);
      if (data.facets.topics.length > 0) setShowRail(true);
      // Filters hide topics from the counts; the bulk bar should still suggest every topic seen.
      setKnownTopics((known) => {
        const names = new Set([...known, ...data.facets.topics.map((t) => t.topic)]);
        return names.size === known.length ? known : Array.from(names).sort((a, b) => a.localeCompare(b, "kk"));
      });
    }
    setLoading(false);
  }, [filters, email]);
  useEffect(() => {
    if (status !== "loading") void load();
  }, [load, status]);

  const total = catalog?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    // A page past the end (a deleted quiz, a stale link) snaps back to the last one.
    if (catalog && !loading && filters.page > lastPage) setFilters({ page: lastPage });
  }, [catalog, loading, filters.page, lastPage, setFilters]);

  const goToPage = (page: number) => {
    setFilters({ page });
    window.scrollTo({ top: 0 });
  };

  // --- Row actions ---
  useEffect(() => {
    if (openMenuId === null) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as Element).closest?.("[data-quiz-menu]")) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [openMenuId]);

  const handleDelete = async (quiz: Quiz) => {
    setOpenMenuId(null);
    if (!confirm(t("catalog.confirmDelete", { title: quiz.title }))) return;
    setBusyId(quiz.id);
    const result = await deleteQuiz(quiz.id, email);
    setBusyId(null);
    if (result.error) return void toast.error(result.error);
    toast.success(t("catalog.deleted"));
    void load();
  };

  const handleTogglePrivacy = async (quiz: Quiz) => {
    setOpenMenuId(null);
    setBusyId(quiz.id);
    const result = await updateQuiz(quiz.id, { is_public: !quiz.is_public }, email);
    setBusyId(null);
    if (result.error || !result.data) return void toast.error(result.error || t("catalog.privacyFailed"));
    toast.success(quiz.is_public ? t("catalog.nowPrivate") : t("catalog.nowPublic"));
    // Flip the switch at once; the reload then settles counts and drops the row if a filter excludes it now.
    setCatalog(
      (current) =>
        current && {
          ...current,
          items: current.items.map((item) => (item.id === quiz.id ? { ...item, is_public: !quiz.is_public } : item)),
        }
    );
    void load();
  };

  const handleFork = async (quiz: Quiz) => {
    setOpenMenuId(null);
    setBusyId(quiz.id);
    const { data: forked, error: forkError } = await forkQuiz(quiz.id, email);
    if (forkError || !forked) {
      setBusyId(null);
      return void toast.error(forkError || t("catalog.forkFailed"));
    }
    toast.success(t("catalog.forked"));
    router.push(`/quizzes/${forked.id}/edit`);
  };

  // --- Selection mode ---
  const pageIds = (catalog?.items || []).filter((quiz) => quiz.can_manage).map((quiz) => quiz.id);
  const pageSelected = selected !== null && pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleSelected = (ids: number[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (!on) next.delete(id);
      else if (next.size < MAX_SELECTED || next.has(id)) next.add(id);
      else {
        toast.error(t("catalog.maxSelected", { count: MAX_SELECTED }));
        break;
      }
    }
    setSelected(next);
  };
  const applyToSelected = async (change: { grade?: number | null; topic?: string }) => {
    if (!selected?.size) return;
    setApplying(true);
    const { data, error: applyError } = await setQuizCatalogFields(Array.from(selected), change, email);
    setApplying(false);
    if (applyError || !data) return void toast.error(applyError || t("catalog.bulkFailed"));
    toast.success(t("catalog.bulkDone", { count: data.updated }));
    setSelected(null);
    void load();
  };

  // --- Filter lists: keep the selected value visible even when nothing matches it ---
  const grades = useMemo(() => {
    const list = catalog?.facets.grades || [];
    return filters.grade && !list.some((g) => g.grade === filters.grade)
      ? [...list, { grade: filters.grade, count: 0 }].sort((a, b) => a.grade - b.grade)
      : list;
  }, [catalog, filters.grade]);
  const topics = useMemo(() => {
    // Kazakh alphabetical order; the database only knows code points.
    const list = [...(catalog?.facets.topics || [])].sort((a, b) => a.topic.localeCompare(b.topic, "kk"));
    return filters.topic && !list.some((t) => t.topic === filters.topic) ? [{ topic: filters.topic, count: 0 }, ...list] : list;
  }, [catalog, filters.topic]);
  const untaggedCount = catalog?.facets.untagged ?? 0;
  const visibleTopics = useMemo(() => {
    const needle = topicFilter.trim().toLocaleLowerCase("kk");
    return needle ? topics.filter((t) => t.topic.toLocaleLowerCase("kk").includes(needle)) : topics;
  }, [topics, topicFilter]);
  const topicTotal = topics.reduce((sum, t) => sum + t.count, 0) + untaggedCount;

  const hasFilters = Boolean(filters.q || filters.grade || filters.topic || filters.untagged || filters.visibility);
  const resetFilters = () => setFilters({ q: "", grade: undefined, topic: "", untagged: false, visibility: undefined });
  const rail = showRail || Boolean(filters.topic) || filters.untagged;
  const items = catalog?.items || [];
  const firstLoad = loading && !catalog;

  const topicButton = (label: string, count: number, active: boolean, onClick: () => void, key?: string) => (
    <li key={key ?? label}>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-bold transition-colors hover:bg-[var(--qmu-surface-2)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
        style={
          active
            ? {
                backgroundColor: "var(--qmu-brand-soft)",
                color: "var(--qmu-brand-ink)",
              }
            : {
                color: "var(--qmu-fg-2)",
              }
        }
      >
        <span className="min-w-0 break-words">{label}</span>
        <span
          className="qmu-mono shrink-0 text-xs tabular-nums"
          style={{ color: active ? "var(--qmu-brand-ink)" : "var(--qmu-muted)" }}
        >
          {number.format(count)}
        </span>
      </button>
    </li>
  );

  return (
    <div className={`qmu-page min-h-screen md:pl-64 ${selected ? "pb-56 md:pb-28" : "pb-24 md:pb-12"}`}>
      <DesktopNav currentPage="quizzes" />
      <MobileNav currentPage="quizzes" />

      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
          <h1
            className="qmu-display mr-auto text-2xl sm:text-3xl font-extrabold tracking-tight"
            style={{ color: "var(--qmu-fg)" }}
          >
            {t("nav.quizzes")}
          </h1>
          <Link
            href="/quiz/history"
            className="qmu-display inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition-colors hover:bg-[var(--qmu-surface-2)]"
            style={{ color: "var(--qmu-muted)" }}
          >
            <Icon name="clock" className="h-4 w-4" />
            {t("history.title")}
          </Link>
          {/* On a phone the two main actions share one full-width line under the title. */}
          <div className="order-last flex w-full gap-2.5 sm:order-none sm:w-auto">
            <Link
              href="/join"
              className="qmu-btn-secondary inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm"
            >
              <Icon name="logIn" className="h-4 w-4" style={{ color: "var(--qmu-brand-ink)" }} />
              {t("history.joinByPin")}
            </Link>
            <Link
              href="/quizzes/create"
              className="qmu-btn-primary inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm"
            >
              <Icon name="plus" className="h-4 w-4" />
              {t("catalog.new")}
            </Link>
          </div>
        </header>

        {/* Search stays in reach while the list scrolls */}
        <div
          className="sticky top-0 z-20 -mx-4 mt-4 px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
          style={{
            background: "linear-gradient(to bottom, var(--qmu-page) 82%, transparent)",
          }}
        >
          <div className="relative">
            <Icon
              name="search"
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2"
              style={{ color: "var(--qmu-muted)" }}
            />
            <input
              ref={searchRef}
              type="search"
              value={searchText}
              maxLength={100}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={t("catalog.searchPlaceholder")}
              aria-label={t("catalog.searchAria")}
              className="h-12 w-full rounded-2xl pl-12 pr-11 text-base font-semibold transition-shadow focus:outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)] [&::-webkit-search-cancel-button]:hidden"
              style={{
                backgroundColor: "var(--qmu-surface)",
                border: "2px solid var(--qmu-border)",
                color: "var(--qmu-fg)",
                boxShadow: "0 3px 0 var(--qmu-card-edge)",
              }}
            />
            {searchText ? (
              <button
                type="button"
                onClick={() => {
                  setSearchText("");
                  searchRef.current?.focus();
                }}
                aria-label={t("catalog.clearSearch")}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full hover:bg-[var(--qmu-surface-2)]"
                style={{ color: "var(--qmu-muted)" }}
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            ) : (
              <kbd
                className="qmu-mono pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs font-semibold md:block"
                style={{
                  border: "1.5px solid var(--qmu-border)",
                  color: "var(--qmu-muted)",
                  backgroundColor: "var(--qmu-surface-2)",
                }}
              >
                /
              </kbd>
            )}
          </div>
        </div>

        {/* Scope and grade */}
        <div className={`-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 ${HIDE_SCROLLBAR}`}>
          {session && (
            <Segmented
              label={t("catalog.scopeLabel")}
              value={filters.scope}
              onChange={(scope) => setFilters({ scope })}
              options={[
                { value: "all", label: t("catalog.scopeAll") },
                { value: "mine", label: t("catalog.scopeMine") },
              ]}
            />
          )}
          {filters.scope === "mine" && (
            <Segmented
              label={t("catalog.visibilityLabel")}
              value={filters.visibility || "any"}
              onChange={(visibility) => setFilters({ visibility: visibility === "any" ? undefined : visibility })}
              options={[
                { value: "any", label: t("catalog.all") },
                { value: "public", label: t("catalog.public") },
                { value: "private", label: t("catalog.private") },
              ]}
            />
          )}
          {grades.length > 0 && (
            <>
              {session && (
                <span className="mx-1 hidden h-6 w-0.5 shrink-0 sm:block" style={{ backgroundColor: "var(--qmu-border)" }} />
              )}
              <span className="shrink-0 text-sm font-bold" style={{ color: "var(--qmu-muted)" }}>
                {t("catalog.grade")}
              </span>
              <Chip active={!filters.grade} onClick={() => setFilters({ grade: undefined })}>
                {t("catalog.all")}
              </Chip>
              {grades.map((g) => (
                <Chip
                  key={g.grade}
                  active={filters.grade === g.grade}
                  onClick={() => setFilters({ grade: filters.grade === g.grade ? undefined : g.grade })}
                >
                  {g.grade}
                </Chip>
              ))}
            </>
          )}
        </div>

        {/* Topics on small screens: one scrollable line */}
        {rail && (
          <div className={`-mx-4 mt-2.5 flex items-center gap-2 overflow-x-auto px-4 pb-1 lg:hidden ${HIDE_SCROLLBAR}`}>
            <Chip active={!filters.topic && !filters.untagged} onClick={() => setFilters({ topic: "", untagged: false })}>
              {t("catalog.allTopics")}
            </Chip>
            {/* The picked topic leads the line, or it would sit somewhere off screen. */}
            {[...topics]
              .sort((a, b) => Number(b.topic === filters.topic) - Number(a.topic === filters.topic))
              .map((topicItem) => (
                <Chip
                  key={topicItem.topic}
                  active={filters.topic === topicItem.topic}
                  onClick={() =>
                    setFilters({ topic: filters.topic === topicItem.topic ? "" : topicItem.topic, untagged: false })
                  }
                >
                  {topicItem.topic} <span className="qmu-mono ml-1 font-normal opacity-75">{number.format(topicItem.count)}</span>
                </Chip>
              ))}
            {untaggedCount > 0 && (
              <Chip active={filters.untagged} onClick={() => setFilters({ topic: "", untagged: !filters.untagged })}>
                {t("catalog.noTopic")} <span className="qmu-mono ml-1 font-normal opacity-75">{number.format(untaggedCount)}</span>
              </Chip>
            )}
          </div>
        )}

        <div className="mt-5 flex items-start gap-6">
          {rail && (
            <aside
              aria-label={t("catalog.topicsAria")}
              className="qmu-card sticky top-[84px] hidden max-h-[calc(100vh-108px)] w-60 shrink-0 flex-col p-2.5 lg:flex"
            >
              <h2
                className="qmu-display px-3 pb-1.5 pt-1.5 text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: "var(--qmu-muted)" }}
              >
                {t("catalog.topics")}
              </h2>
              {topics.length > 10 && (
                <input
                  type="search"
                  value={topicFilter}
                  onChange={(event) => setTopicFilter(event.target.value)}
                  placeholder={t("catalog.findTopic")}
                  aria-label={t("catalog.findTopic")}
                  className="mx-1 mb-2 mt-1 rounded-xl px-3 py-1.5 text-sm font-semibold focus:outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)]"
                  style={{
                    backgroundColor: "var(--qmu-surface-2)",
                    border: "1.5px solid var(--qmu-border)",
                    color: "var(--qmu-fg)",
                  }}
                />
              )}
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                {!topicFilter.trim() &&
                  topicButton(
                    t("catalog.allTopics"),
                    topicTotal,
                    !filters.topic && !filters.untagged,
                    () => setFilters({ topic: "", untagged: false }),
                    "__all"
                  )}
                {visibleTopics.map((topicItem) =>
                  topicButton(topicItem.topic, topicItem.count, filters.topic === topicItem.topic, () =>
                    setFilters({ topic: topicItem.topic, untagged: false })
                  )
                )}
                {!topicFilter.trim() &&
                  untaggedCount > 0 &&
                  topicButton(
                    t("catalog.noTopic"),
                    untaggedCount,
                    filters.untagged,
                    () => setFilters({ topic: "", untagged: true }),
                    "__untagged"
                  )}
                {visibleTopics.length === 0 && topicFilter.trim() && (
                  <li className="px-3 py-2 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                    {t("catalog.topicNotFound")}
                  </li>
                )}
              </ul>
            </aside>
          )}

          <section className="min-w-0 flex-1" aria-busy={loading}>
            <div
              className="mb-2.5 flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm font-semibold"
              style={{ color: "var(--qmu-muted)" }}
            >
              <span role="status">
                {firstLoad
                  ? t("common.loading")
                  : total === 0
                    ? ""
                    : hasFilters
                      ? t("catalog.foundCount", { count: total, n: number.format(total) })
                      : t("catalog.totalCount", { count: total, n: number.format(total) })}
              </span>
              {hasFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 font-bold hover:underline"
                  style={{ color: "var(--qmu-brand-ink)" }}
                >
                  <Icon name="close" className="h-3.5 w-3.5" />
                  {t("catalog.clearFilters")}
                </button>
              )}
              {pageIds.length > 0 && selected === null && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    setSelected(new Set());
                  }}
                  className="inline-flex items-center gap-1 font-bold hover:underline"
                  style={{ color: "var(--qmu-brand-ink)" }}
                >
                  <Icon name="checkCircle" className="h-3.5 w-3.5" />
                  {t("catalog.selectSeveral")}
                </button>
              )}
              <div role="group" aria-label={t("catalog.sortAria")} className="ml-auto flex items-center gap-1">
                {SORTS.map((sort) => {
                  const active = filters.sort === sort.value;
                  return (
                    <button
                      key={sort.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilters({ sort: sort.value })}
                      className="qmu-display rounded-xl px-2.5 py-1 text-xs sm:text-sm font-extrabold transition-colors"
                      style={
                        active
                          ? { backgroundColor: "var(--qmu-surface-2)", color: "var(--qmu-fg)" }
                          : { color: "var(--qmu-muted)" }
                      }
                    >
                      {t(sort.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            {firstLoad ? (
              <ul className="qmu-card divide-y overflow-hidden" style={{ borderColor: "var(--qmu-border)" }} aria-hidden>
                {Array.from({ length: 6 }, (_, i) => (
                  <li
                    key={i}
                    className="flex items-center gap-4 px-4 py-4"
                    style={i > 0 ? { borderTop: "1.5px solid var(--qmu-surface-2)" } : undefined}
                  >
                    <SkeletonLoader variant="rect" width={44} height={44} className="shrink-0 rounded-xl" />
                    <span className="flex-1 space-y-2">
                      <SkeletonLoader variant="rect" width="42%" height={18} className="rounded-md" />
                      <SkeletonLoader variant="rect" width="28%" height={13} className="rounded-md" />
                    </span>
                  </li>
                ))}
              </ul>
            ) : error ? (
              <div
                role="alert"
                className="rounded-3xl p-8 text-center space-y-4"
                style={{
                  backgroundColor: "var(--qmu-danger-soft)",
                  border: "2px solid var(--qmu-danger-line)",
                  color: "var(--qmu-danger)",
                }}
              >
                <p className="font-bold">{error}</p>
                <button type="button" onClick={() => void load()} className="qmu-btn-primary px-5 py-2.5 text-sm">
                  {t("common.retry")}
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="qmu-card px-5 py-14 text-center space-y-3">
                <div
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
                  style={{
                    backgroundColor: "var(--qmu-brand-soft)",
                    border: "2px solid var(--qmu-brand-line)",
                    color: "var(--qmu-brand-ink)",
                  }}
                >
                  <Icon name={hasFilters ? "search" : "layers"} className="h-7 w-7" />
                </div>
                {hasFilters ? (
                  <>
                    <h2 className="qmu-display text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                      {t("catalog.nothingFound")}
                    </h2>
                    <p className="mx-auto max-w-sm text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                      {t("catalog.nothingFoundHint")}
                    </p>
                    <div className="pt-2">
                      <button type="button" onClick={resetFilters} className="qmu-btn-primary px-5 py-2.5 text-sm">
                        {t("catalog.clearFilters")}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 className="qmu-display text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                      {filters.scope === "mine" ? t("catalog.noneMine") : t("catalog.none")}
                    </h2>
                    <p className="mx-auto max-w-sm text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                      {t("catalog.createHint")}
                    </p>
                    <div className="pt-2">
                      <Link href="/quizzes/create" className="qmu-btn-primary inline-flex px-5 py-2.5 text-sm">
                        {t("catalog.create")}
                      </Link>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <ul
                className={`qmu-card divide-y overflow-hidden transition-opacity ${loading ? "opacity-60" : ""}`}
                style={{ borderColor: "var(--qmu-border)" }}
              >
                {items.map((quiz) => (
                  <QuizRow
                    key={quiz.id}
                    quiz={quiz}
                    busy={busyId === quiz.id}
                    signedIn={Boolean(session)}
                    menuOpen={openMenuId === quiz.id}
                    onToggleMenu={() => setOpenMenuId(openMenuId === quiz.id ? null : quiz.id)}
                    onPickTopic={(topic) => setFilters({ topic, untagged: false })}
                    onTogglePrivacy={() => void handleTogglePrivacy(quiz)}
                    onDelete={() => void handleDelete(quiz)}
                    onFork={() => void handleFork(quiz)}
                    selection={
                      selected
                        ? {
                            selected: selected.has(quiz.id),
                            onToggle: () => toggleSelected([quiz.id], !selected.has(quiz.id)),
                          }
                        : undefined
                    }
                  />
                ))}
              </ul>
            )}

            {!error && lastPage > 1 && items.length > 0 && (
              <nav aria-label={t("catalog.pagesAria")} className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <span className="qmu-mono text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {number.format((filters.page - 1) * PAGE_SIZE + 1)}–{number.format(Math.min(filters.page * PAGE_SIZE, total))} /{" "}
                  {number.format(total)}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={filters.page <= 1}
                    onClick={() => goToPage(filters.page - 1)}
                    aria-label={t("catalog.prevPage")}
                    className="qmu-btn-secondary flex h-10 w-10 items-center justify-center p-0 disabled:opacity-40"
                  >
                    <Icon name="chevronLeft" className="h-4 w-4" />
                  </button>
                  {pageWindow(filters.page, lastPage).map((page, index) =>
                    page === "gap" ? (
                      <span key={`gap-${index}`} className="px-1 font-bold" style={{ color: "var(--qmu-muted)" }}>
                        …
                      </span>
                    ) : (
                      <button
                        key={page}
                        type="button"
                        onClick={() => goToPage(page)}
                        aria-current={page === filters.page ? "page" : undefined}
                        className={`qmu-mono h-10 min-w-10 rounded-xl px-2.5 text-sm font-bold ${
                          page === filters.page ? "qmu-btn-primary" : "qmu-btn-secondary"
                        }`}
                      >
                        {page}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    disabled={filters.page >= lastPage}
                    onClick={() => goToPage(filters.page + 1)}
                    aria-label={t("catalog.nextPage")}
                    className="qmu-btn-secondary flex h-10 w-10 items-center justify-center p-0 disabled:opacity-40"
                  >
                    <Icon name="chevronRight" className="h-4 w-4" />
                  </button>
                </div>
              </nav>
            )}
          </section>
        </div>
      </main>

      {selected && (
        <QuizBulkBar
          count={selected.size}
          pageCount={pageIds.length}
          pageSelected={pageSelected}
          topics={knownTopics}
          busy={applying}
          onTogglePage={() => toggleSelected(pageIds, !pageSelected)}
          onApply={(change) => void applyToSelected(change)}
          onCancel={() => setSelected(null)}
        />
      )}
    </div>
  );
}

export default function QuizzesCatalogPage() {
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense fallback={<div className="qmu-page min-h-screen" />}>
      <QuizzesCatalog />
    </Suspense>
  );
}

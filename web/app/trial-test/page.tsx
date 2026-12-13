"use client";

import { Suspense, useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  getTrialTests,
  getTrialTestFolders,
  getTrialTestDraftIds,
} from "@/lib/api";
import { TrialTest, TrialTestFolder } from "@/types";
import { folderAncestors, sortFolders } from "@/lib/trial-folders";
import { useRequireAuth } from "@/lib/use-require-auth";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import Icon from "@/components/ui/Icon";
import MathText from "@/components/ui/MathText";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useI18n } from "@/lib/i18n/provider";
import { tr } from "@/lib/i18n/translate";

const FOLDER_WORLDS = [
  "qmu-mod-cobalt",
  "qmu-mod-teal",
  "qmu-mod-orange",
  "qmu-mod-violet",
  "qmu-mod-rose",
  "qmu-mod-sky",
] as const;

function TrialCardSkeleton() {
  return (
    <div className="qmu-card overflow-hidden">
      <div className="h-1.5 w-full" style={{ backgroundColor: "var(--qmu-surface-2)" }} />
      <div className="p-5 space-y-4">
        <div className="space-y-2">
          <SkeletonLoader variant="rect" width="76%" height={20} className="rounded-lg" />
          <SkeletonLoader variant="rect" width="52%" height={14} className="rounded-md" />
        </div>
        <div
          className="pt-3 flex items-center justify-between"
          style={{ borderTop: "1.5px solid var(--qmu-surface-2)" }}
        >
          <SkeletonLoader variant="rect" width={72} height={14} className="rounded-md" />
          <SkeletonLoader variant="rect" width={92} height={32} className="rounded-xl" />
        </div>
      </div>
    </div>
  );
}

function TrialTestListPageContent() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname() || "/trial-test";
  const searchParams = useSearchParams();
  const legacyFolder = searchParams?.get("folder")?.trim() || null;
  const folderIdParam = searchParams?.get("folderId");
  const [folderTree, setFolderTree] = useState<TrialTestFolder[]>([]);
  const selectedFolder = useMemo(() => {
    if (folderIdParam !== null && folderIdParam !== undefined) {
      const id = Number(folderIdParam);
      return /^\d+$/.test(folderIdParam) && Number.isSafeInteger(id) && id > 0 ? id : -1;
    }
    return legacyFolder ? folderTree.find((f) => f.parent_id === null && f.name === legacyFolder)?.id ?? -1 : null;
  }, [folderIdParam, legacyFolder, folderTree]);
  const [tests, setTests] = useState<TrialTest[]>([]);
  const [draftTestIds, setDraftTestIds] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const navigateFolder = useCallback((id: number | null, replace = false) => {
    const params = new URLSearchParams(searchParams?.toString() || "");
    params.delete("folder");
    if (id === null) params.delete("folderId");
    else params.set("folderId", String(id));
    const query = params.toString();
    router[replace ? "replace" : "push"](query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  useEffect(() => {
    if (legacyFolder && !folderIdParam && selectedFolder !== null && selectedFolder > 0) navigateFolder(selectedFolder, true);
  }, [legacyFolder, folderIdParam, selectedFolder, navigateFolder]);

  const fetchTests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [response, folderResponse] = await Promise.all([getTrialTests(), getTrialTestFolders()]);
      const { data } = response;
      const err = response.error || folderResponse.error;
      if (!err) setFolderTree(folderResponse.data || []);
      if (err) {
        if (process.env.NODE_ENV === "development") {
          console.error("Error fetching trial tests:", err);
        }
        setError(err);
        setTests([]);
      } else if (data) {
        setTests(data);
      } else {
        setTests([]);
      }
    } catch (err) {
      if (process.env.NODE_ENV === "development") {
        console.error("Error fetching trial tests:", err);
      }
      setError(tr("trial.loadError"));
      setTests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchDraftIds = useCallback(async () => {
    if (!session?.user?.email) return;
    try {
      const { data } = await getTrialTestDraftIds(session.user.email);
      if (data?.test_ids) {
        setDraftTestIds(new Set(data.test_ids));
      }
    } catch {
      setDraftTestIds(new Set());
    }
  }, [session?.user?.email]);

  useEffect(() => {
    if (status !== "authenticated") return;
    void fetchTests();
  }, [status, fetchTests]);

  useEffect(() => {
    if (status !== "authenticated" || !session?.user?.email) return;
    void fetchDraftIds();
  }, [status, session?.user?.email, fetchDraftIds]);

  const folders = useMemo(() => folderTree.filter((f) => f.parent_id === selectedFolder).sort(sortFolders), [folderTree, selectedFolder]);
  const currentFolder = folderTree.find((f) => f.id === selectedFolder);
  const ancestors = folderAncestors(folderTree, selectedFolder);
  const currentFolderTests = tests.filter((t) => t.folder_id === selectedFolder);

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          {/* Header Section */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1
              className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight"
              style={{ color: "var(--qmu-fg)" }}
            >
              {t("trial.title")}
            </h1>
            {selectedFolder === null && (
              <Link
                href="/trial-test/history"
                className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm whitespace-nowrap focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
              >
                <span>{t("trial.history")}</span>
                <Icon name="arrowRight" size={16} />
              </Link>
            )}
          </div>

          {/* Folder Navigation & Breadcrumbs */}
          {selectedFolder !== null && !loading && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigateFolder(currentFolder?.parent_id ?? null)}
                  className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
                >
                  <Icon name="arrowLeft" size={16} />
                  <span>{t("common.back")}</span>
                </button>
                <nav
                  aria-label={t("trial.breadcrumbAria")}
                  className="flex flex-wrap items-center gap-1.5 text-sm font-semibold break-words"
                  style={{ color: "var(--qmu-muted)" }}
                >
                  <button
                    type="button"
                    className="font-bold hover:underline focus:outline-none focus-visible:underline"
                    style={{ color: "var(--qmu-brand-ink)" }}
                    onClick={() => navigateFolder(null)}
                  >
                    {t("trial.allTests")}
                  </button>
                  {ancestors.map((folder, index) => (
                    <span key={folder.id} className="inline-flex min-w-0 items-center gap-1.5">
                      <span aria-hidden="true">/</span>
                      {index === ancestors.length - 1 ? (
                        <span aria-current="page" className="font-bold" style={{ color: "var(--qmu-fg)" }}>
                          {folder.name}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="font-bold hover:underline focus:outline-none focus-visible:underline"
                          style={{ color: "var(--qmu-brand-ink)" }}
                          onClick={() => navigateFolder(folder.id)}
                        >
                          {folder.name}
                        </button>
                      )}
                    </span>
                  ))}
                </nav>
              </div>
            </div>
          )}

          {loading ? (
            <div
              role="status"
              aria-label={t("trial.listLoading")}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5"
            >
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <TrialCardSkeleton key={index} />
              ))}
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 rounded-3xl p-5 sm:flex-row sm:items-center sm:justify-between"
              style={{
                backgroundColor: "var(--qmu-danger-soft)",
                border: "2px solid var(--qmu-danger-line)",
                color: "var(--qmu-danger)",
              }}
            >
              <span className="text-sm font-bold">{error}</span>
              <button
                type="button"
                onClick={() => void fetchTests()}
                className="qmu-btn-primary shrink-0 px-4 py-2 text-sm"
              >
                {t("profile.reload")}
              </button>
            </div>
          ) : selectedFolder !== null && !currentFolder ? (
            <div className="qmu-card px-6 py-14 text-center font-bold" style={{ color: "var(--qmu-muted)" }}>
              {t("trial.folderNotFound")}
            </div>
          ) : (
            <div className="space-y-6">
              {folders.length > 0 && (
                <ul
                  aria-label={t("trial.foldersAria")}
                  className={
                    selectedFolder === null
                      ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 auto-rows-fr"
                      : "qmu-card overflow-hidden"
                  }
                >
                  {folders.map((folder, index) => {
                    const worldClass = FOLDER_WORLDS[index % FOLDER_WORLDS.length];
                    return (
                      <li
                        key={folder.id}
                        className="min-w-0"
                        style={
                          selectedFolder !== null && index > 0
                            ? { borderTop: "1.5px solid var(--qmu-border)" }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          onClick={() => navigateFolder(folder.id)}
                          className={
                            selectedFolder === null
                              ? `${worldClass} qmu-card-interactive group flex h-full w-full flex-col overflow-hidden text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]`
                              : "group flex min-h-[56px] w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--qmu-surface-2)] focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-[var(--qmu-brand-line)] sm:px-5"
                          }
                        >
                          {selectedFolder === null ? (
                            <>
                              <div
                                aria-hidden="true"
                                className="h-1.5 w-full shrink-0"
                                style={{ backgroundColor: "var(--qmu-mod-accent)" }}
                              />
                              <div className="flex flex-1 w-full flex-col justify-between gap-5 p-5">
                                <h2
                                  className="qmu-display line-clamp-2 break-words text-base sm:text-lg font-extrabold leading-snug"
                                  style={{ color: "var(--qmu-fg)" }}
                                >
                                  {folder.name}
                                </h2>
                                <div
                                  className="flex items-center justify-between gap-2 pt-3"
                                  style={{ borderTop: "1.5px solid var(--qmu-surface-2)" }}
                                >
                                  <span
                                    className="qmu-mono text-xs font-semibold whitespace-nowrap"
                                    style={{ color: "var(--qmu-muted)" }}
                                  >
                                    {t("trial.testsCount", { count: folder.test_count })}
                                  </span>
                                  <Icon
                                    name="arrowRight"
                                    size={16}
                                    className="shrink-0 transition-transform group-hover:translate-x-0.5"
                                    style={{ color: "var(--qmu-mod-accent)" }}
                                  />
                                </div>
                              </div>
                            </>
                          ) : (
                            <>
                              <span
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                                style={{
                                  backgroundColor: "var(--qmu-brand-soft)",
                                  color: "var(--qmu-brand-ink)",
                                  border: "1.5px solid var(--qmu-brand-line)",
                                }}
                              >
                                <Icon name="folder" size={18} />
                              </span>
                              <h2
                                className="qmu-display min-w-0 flex-1 break-words text-sm sm:text-base font-extrabold leading-snug"
                                style={{ color: "var(--qmu-fg)" }}
                              >
                                {folder.name}
                              </h2>
                              <span
                                className="qmu-mono shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold"
                                style={{
                                  backgroundColor: "var(--qmu-surface-2)",
                                  color: "var(--qmu-muted)",
                                }}
                              >
                                {t("trial.testsCount", { count: folder.test_count })}
                              </span>
                              <Icon
                                name="chevronRight"
                                size={18}
                                className="shrink-0 transition-transform group-hover:translate-x-0.5"
                                style={{ color: "var(--qmu-muted)" }}
                              />
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {currentFolderTests.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 auto-rows-fr">
                  {currentFolderTests.map((test) => {
                    const hasDraft = draftTestIds.has(test.id);
                    return (
                      <Link
                        key={test.id}
                        href={`/trial-test/${test.id}`}
                        className="qmu-card-interactive group flex h-full flex-col overflow-hidden focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
                      >
                        <div
                          aria-hidden="true"
                          className="h-1.5 w-full shrink-0"
                          style={{
                            backgroundColor: hasDraft ? "var(--qmu-warm-solid)" : "var(--qmu-brand)",
                          }}
                        />
                        <div className="flex flex-1 flex-col justify-between gap-4 p-5">
                          <div className="min-w-0">
                            <h3
                              className="qmu-display text-base sm:text-lg font-extrabold leading-snug break-words"
                              style={{ color: "var(--qmu-fg)" }}
                            >
                              {test.title}
                            </h3>
                            {test.description?.trim() && (
                              <p
                                className="mt-1.5 line-clamp-2 text-xs sm:text-sm font-semibold leading-relaxed"
                                style={{ color: "var(--qmu-muted)" }}
                              >
                                <MathText text={test.description} />
                              </p>
                            )}
                          </div>

                          <div
                            className="flex items-center justify-between gap-3 pt-3"
                            style={{ borderTop: "1.5px solid var(--qmu-surface-2)" }}
                          >
                            <span
                              className="qmu-mono text-xs font-semibold"
                              style={{ color: "var(--qmu-muted)" }}
                            >
                              {t("trial.tasksCount", { count: test.task_count || 0 })}
                            </span>
                            <span
                              className="qmu-display inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-extrabold"
                              style={
                                hasDraft
                                  ? {
                                      backgroundColor: "var(--qmu-warm-solid)",
                                      color: "#ffffff",
                                      boxShadow: "0 3px 0 var(--qmu-warm-edge)",
                                    }
                                  : {
                                      backgroundColor: "var(--qmu-brand)",
                                      color: "var(--qmu-brand-fg)",
                                      boxShadow: "0 3px 0 var(--qmu-brand-edge)",
                                    }
                              }
                            >
                              {hasDraft ? t("mreview.continue") : t("journey.start")}
                              <Icon name="arrowRight" size={14} />
                            </span>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}

              {folders.length === 0 && currentFolderTests.length === 0 && (
                <div className="qmu-card px-6 py-14 text-center font-bold" style={{ color: "var(--qmu-muted)" }}>
                  {t("trial.empty")}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
      <MobileNav currentPage="trial-test" />
    </div>
  );
}

export default function TrialTestListPage() {
  return (
    <Suspense
      fallback={
        <div className="qmu-page flex min-h-screen items-center justify-center">
          <div
            className="h-11 w-11 animate-spin rounded-full border-4"
            style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
          />
        </div>
      }
    >
      <TrialTestListPageContent />
    </Suspense>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import BankWorksheetDocument, { type WorksheetAnswer } from "@/components/admin/BankWorksheetDocument";
import Icon from "@/components/ui/Icon";
import {
  createTaskCollection,
  deleteTaskCollection,
  exportTaskCollection,
  getTaskCollection,
  trackCollectionMutation,
  updateTaskCollection,
} from "@/lib/api/constructor";
import { answerKey, customCollectionTitle, downloadCollectionPptx, reorderItems, worksheetTasks } from "@/lib/constructor-export";
import { addTasksUpToLimit, removeTasksByIds } from "@/lib/constructor-selection";
import type { WorksheetTask } from "@/lib/bank-worksheet";
import { useI18n } from "@/lib/i18n/provider";
import { DEFAULT_PPTX_FONT, isPptxFont, PPTX_FONTS, type PptxFont } from "@/lib/pptx/fonts";
import { useIsAdmin } from "@/lib/use-is-admin";
import type { ConstructorTask, TaskCollection, TaskCollectionSummary } from "@/types/constructor";
import BackgroundPicker from "./BackgroundPicker";
import TaskBrowser from "./TaskBrowser";
import TaskPreview from "./TaskPreview";

const MAX_TASKS = 100;
const MAX_COLLECTIONS = 50;
const SAVE_DELAY_MS = 800;

type SaveState = "saved" | "dirty" | "saving" | "error";
type Step = "pick" | "files";
type Draft = { title: string; header: string; font: PptxFont; ids: number[] };
type PdfDocument = { title: string; brand: string; tasks: WorksheetTask[]; answers: WorksheetAnswer[] };

const EMPTY_DRAFT_COLLECTION: TaskCollection = {
  id: 0,
  title: "",
  header_text: "",
  pptx_font: DEFAULT_PPTX_FONT,
  title_image: null,
  background_image: null,
  created_at: null,
  updated_at: null,
  tasks: [],
};

const snapshot = (draft: Draft) => JSON.stringify([customCollectionTitle(draft.title), draft.header.trim(), draft.font, draft.ids]);

const isChunkLoadError = (problem: unknown): boolean =>
  problem instanceof Error &&
  (problem.name === "ChunkLoadError" ||
    /Loading chunk|ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed/i.test(problem.message));

export default function CollectionEditor({ collectionId, email, author }: { collectionId: number | null; email: string; author: string }) {
  const { t, locale } = useI18n();
  const isAdmin = useIsAdmin(email);
  const [activeId, setActiveId] = useState<number | null>(collectionId);
  const [collection, setCollection] = useState<TaskCollection | null>(
    collectionId === null ? EMPTY_DRAFT_COLLECTION : null,
  );
  const [loadError, setLoadError] = useState<"missing" | "failed" | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [title, setTitle] = useState("");
  const [font, setFont] = useState<PptxFont>(DEFAULT_PPTX_FONT);
  const [header, setHeader] = useState("");
  const [tasks, setTasks] = useState<ConstructorTask[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [step, setStep] = useState<Step>("pick");
  const [includeAnswers, setIncludeAnswers] = useState(true);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [busy, setBusy] = useState<"pdf" | "pptx" | null>(null);
  const [progress, setProgress] = useState("");
  const [downloadError, setDownloadError] = useState<{ message: string; reload?: boolean } | null>(null);
  const [pdfDocument, setPdfDocument] = useState<PdfDocument | null>(null);

  const activeIdRef = useRef<number | null>(collectionId);
  const draft = useRef<Draft>({ title: "", header: "", font: DEFAULT_PPTX_FONT, ids: [] });
  const loadedRef = useRef(collectionId === null);
  const mountedRef = useRef(true);
  const headerTouchedRef = useRef(false);
  const fontTouchedRef = useRef(false);
  const defaultTitleRef = useRef(t("constructor.defaultTitle"));
  const saved = useRef(
    collectionId === null
      ? snapshot({ title: "", header: "", font: DEFAULT_PPTX_FONT, ids: [] })
      : "",
  );
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const pdfRoot = useRef<HTMLDivElement>(null);
  const selectionListRef = useRef<HTMLOListElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const abort = useRef<AbortController | null>(null);

  const ids = useMemo(() => tasks.map((task) => task.id), [tasks]);
  const selectedIds = useMemo(() => new Set(ids), [ids]);
  const unlimitedTasks = isAdmin || collection?.max_tasks === null;
  const maxTasks = unlimitedTasks ? Number.POSITIVE_INFINITY : (collection?.max_tasks ?? MAX_TASKS);
  const isAtTaskLimit = tasks.length >= maxTasks;
  draft.current = { title, header, font, ids };
  defaultTitleRef.current = t("constructor.defaultTitle");

  useEffect(() => {
    if (collectionId === null) {
      loadedRef.current = true;
      return () => {
        abort.current?.abort();
      };
    }
    let active = true;
    loadedRef.current = false;
    void getTaskCollection(collectionId, email).then((result) => {
      if (!active) return;
      if (!result.data) {
        setLoadError(result.status === 404 ? "missing" : "failed");
        return;
      }
      const loaded = result.data;
      const initialTitle = customCollectionTitle(loaded.title);
      loadedRef.current = true;
      activeIdRef.current = loaded.id;
      setActiveId(loaded.id);
      setCollection(loaded);
      setTitle(initialTitle);
      const loadedFont = isPptxFont(loaded.pptx_font) ? loaded.pptx_font : DEFAULT_PPTX_FONT;
      setHeader(loaded.header_text);
      setFont(loadedFont);
      setTasks(loaded.tasks);
      saved.current = snapshot({
        title: initialTitle, header: loaded.header_text, font: loadedFont, ids: loaded.tasks.map((task) => task.id),
      });
    });
    return () => {
      active = false;
      abort.current?.abort();
    };
  }, [collectionId, email]);

  /** Save what is on screen, after any save already under way. Resolves false when saving failed. */
  const flush = useCallback((options?: { keepalive?: boolean }): Promise<boolean> => {
    if (!loadedRef.current) return Promise.resolve(true);
    const run = saving.current.then(async () => {
      const current = draft.current;
      // Never persist a brand-new or emptied 0-task collection.
      if (current.ids.length === 0) return true;
      const key = snapshot(current);
      if (activeIdRef.current !== null && key === saved.current) return true;
      if (mountedRef.current) {
        setSaveState("saving");
        setLimitReached(false);
      }

      let targetId = activeIdRef.current;
      let effectiveHeader = current.header.trim();
      let effectiveFont = current.font;
      let latest = current;

      if (targetId === null) {
        const createdResult = await createTaskCollection(
          current.title.trim() || defaultTitleRef.current,
          email,
          options,
        );
        if (!createdResult.data) {
          if (mountedRef.current) {
            if (createdResult.status === 409) setLimitReached(true);
            setSaveState("error");
          }
          return false;
        }
        const created = createdResult.data;
        const inheritedFont = isPptxFont(created.pptx_font) ? created.pptx_font : DEFAULT_PPTX_FONT;
        const inheritedHeader = created.header_text || "";
        targetId = created.id;
        activeIdRef.current = created.id;

        if (!headerTouchedRef.current) {
          effectiveHeader = inheritedHeader.trim();
          draft.current = { ...draft.current, header: inheritedHeader };
        }
        if (!fontTouchedRef.current) {
          effectiveFont = inheritedFont;
          draft.current = { ...draft.current, font: inheritedFont };
        }
        if (mountedRef.current) {
          setActiveId(created.id);
          setCollection(created);
          if (!headerTouchedRef.current) setHeader(inheritedHeader);
          if (!fontTouchedRef.current) setFont(inheritedFont);
          if (typeof window !== "undefined") {
            window.history.replaceState(null, "", `/task-builder/${created.id}`);
          }
        }

        // Re-read the latest draft so tasks toggled while POST was in flight are included.
        latest = draft.current;
        if (latest.ids.length === 0) {
          saved.current = snapshot({
            title: customCollectionTitle(created.title),
            header: effectiveHeader,
            font: effectiveFont,
            ids: [],
          });
          if (mountedRef.current) setSaveState("saved");
          return true;
        }
        if (headerTouchedRef.current) effectiveHeader = latest.header.trim();
        if (fontTouchedRef.current) effectiveFont = latest.font;
      }

      const result = await updateTaskCollection(targetId, {
        title: latest.title.trim() || defaultTitleRef.current,
        header_text: effectiveHeader,
        pptx_font: effectiveFont,
        task_ids: latest.ids,
      }, email, options);
      if (!result.data) {
        if (mountedRef.current) setSaveState("error");
        return false;
      }
      const canonicalSavedKey = snapshot({
        title: customCollectionTitle(result.data.title),
        header: effectiveHeader,
        font: effectiveFont,
        ids: latest.ids,
      });
      saved.current = canonicalSavedKey;
      if (mountedRef.current) {
        setSaveState(snapshot(draft.current) === canonicalSavedKey ? "saved" : "dirty");
      }
      return true;
    });
    saving.current = run;
    return trackCollectionMutation(run);
  }, [email]);

  /** If an existing collection has 0 tasks when leaving, delete it so no empty drafts clutter the list. */
  const deleteEmptyIfNeeded = useCallback((options?: { keepalive?: boolean }): Promise<boolean> => {
    if (!loadedRef.current) return Promise.resolve(true);
    const run = saving.current.then(async () => {
      const targetId = activeIdRef.current;
      if (targetId === null || draft.current.ids.length > 0) return true;
      activeIdRef.current = null;
      await deleteTaskCollection(targetId, email, options);
      return true;
    });
    saving.current = run;
    return trackCollectionMutation(run);
  }, [email]);

  useEffect(() => {
    if (!collection) return;
    if (ids.length === 0) {
      setSaveState("saved");
      return;
    }
    if (activeIdRef.current !== null && snapshot({ title, header, font, ids }) === saved.current) {
      setSaveState((prev) => (prev === "dirty" ? "saved" : prev));
      return;
    }
    setSaveState("dirty");
    const delay = activeIdRef.current === null ? 0 : SAVE_DELAY_MS;
    const timer = setTimeout(() => void flush(), delay);
    return () => clearTimeout(timer);
  }, [collection, title, header, font, ids, flush]);

  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = (event: PageTransitionEvent) => {
      if (draft.current.ids.length === 0) {
        if (!event.persisted) {
          void deleteEmptyIfNeeded({ keepalive: true });
        }
        return;
      }
      void flush({ keepalive: true });
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      mountedRef.current = false;
      dragCleanupRef.current?.();
      window.removeEventListener("pagehide", onPageHide);
      if (draft.current.ids.length === 0) {
        void deleteEmptyIfNeeded({ keepalive: true });
      } else {
        void flush({ keepalive: true });
      }
    };
  }, [flush, deleteEmptyIfNeeded]);

  useEffect(() => {
    if (saveState === "saved") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  const toggle = (task: ConstructorTask) => {
    setTasks((current) => {
      if (current.some((item) => item.id === task.id)) return current.filter((item) => item.id !== task.id);
      if (current.length >= maxTasks) return current;
      return [...current, task];
    });
  };

  const addMany = (candidates: ConstructorTask[]) => {
    setTasks((current) => addTasksUpToLimit(current, candidates, maxTasks));
  };

  const removeMany = (idsToRemove: number[]) => {
    setTasks((current) => removeTasksByIds(current, new Set(idsToRemove)));
  };

  const clearAllTasks = () => {
    if (tasks.length === 0 || busy !== null) return;
    if (!window.confirm(t("constructor.removeAllTasksConfirm", { count: tasks.length }))) return;
    setTasks([]);
  };

  const move = (index: number, direction: -1 | 1) => {
    setTasks((current) => reorderItems(current, index, index + direction));
  };

  const startTaskDrag = (event: React.PointerEvent<HTMLLIElement>, taskId: number) => {
    if (tasks.length < 2) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) return;
    // On touch screens, require grabbing the dedicated handle so normal vertical scrolling still works.
    if (event.pointerType === "touch" && !target?.closest("[data-drag-handle]")) return;

    if (event.pointerType === "mouse") {
      event.preventDefault();
    }

    const pointerId = event.pointerId;
    const startY = event.clientY;
    let active = event.pointerType === "touch";
    if (active) {
      setDraggingId(taskId);
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!active) {
        if (Math.abs(moveEvent.clientY - startY) < 5) return;
        active = true;
        setDraggingId(taskId);
        document.body.style.userSelect = "none";
      }
      moveEvent.preventDefault();

      // Gentle auto-scroll near viewport top/bottom edges.
      const edge = 64;
      if (moveEvent.clientY < edge) {
        window.scrollBy(0, -10);
      } else if (moveEvent.clientY > window.innerHeight - edge) {
        window.scrollBy(0, 10);
      }

      const listEl = selectionListRef.current;
      if (!listEl) return;
      const rows = Array.from(listEl.querySelectorAll<HTMLLIElement>("[data-task-item-id]"));
      const currentIndex = rows.findIndex((row) => Number(row.dataset.taskItemId) === taskId);
      if (currentIndex < 0) return;

      let targetIndex = currentIndex;
      for (let i = 0; i < currentIndex; i += 1) {
        const rect = rows[i].getBoundingClientRect();
        if (moveEvent.clientY < rect.top + rect.height * 0.5) {
          targetIndex = i;
          break;
        }
      }
      if (targetIndex === currentIndex) {
        for (let i = rows.length - 1; i > currentIndex; i -= 1) {
          const rect = rows[i].getBoundingClientRect();
          if (moveEvent.clientY > rect.top + rect.height * 0.5) {
            targetIndex = i;
            break;
          }
        }
      }

      if (targetIndex !== currentIndex) {
        setTasks((current) => {
          const from = current.findIndex((item) => item.id === taskId);
          if (from < 0 || from === targetIndex) return current;
          return reorderItems(current, from, targetIndex);
        });
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      document.body.style.userSelect = "";
      setDraggingId(null);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      cleanup();
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  const onImageChange = (summary: TaskCollectionSummary) => {
    setCollection((current) => (current ? { ...current, title_image: summary.title_image, background_image: summary.background_image } : current));
  };

  /** Save, then read the collection back with answers: the files show exactly what was saved. */
  const exported = async (kind: "pdf" | "pptx"): Promise<TaskCollection> => {
    if (!(await flush())) throw new Error("save");
    const targetId = activeIdRef.current;
    if (targetId === null) throw new Error("save");
    const result = await exportTaskCollection(targetId, email, {
      format: kind,
      includeAnswers,
    });
    if (!result.data) throw new Error("export");
    return result.data;
  };

  const cancelDownload = () => {
    abort.current?.abort();
    abort.current = null;
    setBusy(null);
    setProgress("");
    setPdfDocument(null);
  };

  const download = async (kind: "pdf" | "pptx") => {
    if (busy || !tasks.length) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(kind);
    setDownloadError(null);
    setProgress(t("constructor.preparingShort"));
    const onProgress = (done: number, total: number) => {
      if (!controller.signal.aborted) setProgress(t("constructor.preparing", { done, total }));
    };
    try {
      const full = await exported(kind);
      if (kind === "pptx") {
        await downloadCollectionPptx(full, {
          language: locale,
          author: header.trim() || author,
          includeAnswers,
          signal: controller.signal,
          onProgress,
        });
      } else {
        const pdfTitle = customCollectionTitle(full.title);
        flushSync(() => setPdfDocument({
          title: pdfTitle,
          brand: full.header_text,
          tasks: worksheetTasks(full.tasks),
          answers: includeAnswers ? answerKey(full.tasks, locale) : [],
        }));
        const documentRoot = pdfRoot.current?.firstElementChild;
        if (!(documentRoot instanceof HTMLElement)) throw new Error("render");
        const { exportBankWorksheet } = await import("@/lib/export-bank-worksheet");
        await exportBankWorksheet(documentRoot, pdfTitle, onProgress, controller.signal, { author: full.header_text || author });
      }
    } catch (problem) {
      if (!controller.signal.aborted) {
        console.error("Constructor download failed", problem);
        if (isChunkLoadError(problem)) {
          setDownloadError({ message: t("constructor.refreshToDownload"), reload: true });
        } else if (locale === "kk" && problem instanceof Error && /^[А-ЯЁӘҒҚҢӨҰҮҺІ]/.test(problem.message)) {
          setDownloadError({ message: problem.message });
        } else {
          setDownloadError({ message: t("constructor.downloadFailed") });
        }
      }
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy(null);
        setProgress("");
        setPdfDocument(null);
      }
    }
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-16 text-center">
        <div className="qmu-card p-8">
          <p className="qmu-display text-base font-bold text-[var(--qmu-fg)]">
            {t(loadError === "missing" ? "constructor.notFound" : "constructor.loadError")}
          </p>
          <Link
            href="/task-builder"
            className="qmu-btn-primary mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm"
          >
            {t("constructor.back")}
          </Link>
        </div>
      </div>
    );
  }
  if (!collection) {
    return (
      <div className="mx-auto max-w-6xl px-4 pt-6">
        <div className="h-12 w-72 animate-pulse rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)]" />
      </div>
    );
  }

  const statusText = {
    saved: t("constructor.saved"),
    dirty: t("constructor.unsaved"),
    saving: t("constructor.saving"),
    error: t("constructor.saveFailed"),
  }[saveState];

  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 pt-6 sm:px-6 lg:px-8">
      <Link
        href="/task-builder"
        className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
      >
        <Icon name="arrowLeft" className="h-4 w-4" />
        {t("constructor.back")}
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t("constructor.collectionTitle")}</span>
          <input
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t("constructor.collectionTitle")}
            className="qmu-display w-full rounded-2xl border-2 border-transparent bg-transparent px-2.5 py-1.5 text-2xl font-extrabold text-[var(--qmu-fg)] placeholder:font-semibold placeholder:text-[var(--qmu-muted)] hover:border-[var(--qmu-border)] focus:border-[var(--qmu-brand)] focus:bg-[var(--qmu-surface)] focus:outline-none sm:text-3xl"
          />
        </label>
        {(activeId !== null || tasks.length > 0) && (
          <p
            role="status"
            className={`flex items-center gap-1.5 text-xs font-bold ${
              saveState === "error" ? "text-[var(--qmu-danger)]" : "text-[var(--qmu-muted)]"
            }`}
          >
            <Icon name={saveState === "saved" ? "checkCircle" : saveState === "error" ? "alert" : "clock"} className="h-4 w-4" />
            {limitReached ? t("constructor.limitReached", { max: MAX_COLLECTIONS }) : statusText}
            {saveState === "error" && !limitReached && (
              <button type="button" onClick={() => void flush()} className="font-extrabold underline">
                {t("constructor.retry")}
              </button>
            )}
          </p>
        )}
      </div>

      <div
        role="tablist"
        aria-label={t("constructor.stepsAria")}
        className="mt-4 inline-flex w-full rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] p-1 sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={step === "pick"}
          onClick={() => setStep("pick")}
          className={`qmu-display inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-colors sm:flex-none ${
            step === "pick"
              ? "bg-[var(--qmu-brand)] text-white"
              : "text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
          }`}
        >
          <span
            className={`qmu-mono inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-extrabold ${
              step === "pick" ? "bg-white/20 text-white" : "bg-[var(--qmu-surface)] text-[var(--qmu-fg-2)]"
            }`}
          >
            1
          </span>
          {t("constructor.stepPick")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={step === "files"}
          disabled={tasks.length === 0 && busy === null}
          onClick={() => setStep("files")}
          className={`qmu-display inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none ${
            step === "files"
              ? "bg-[var(--qmu-brand)] text-white"
              : "text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
          }`}
        >
          <span
            className={`qmu-mono inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-extrabold ${
              step === "files" ? "bg-white/20 text-white" : "bg-[var(--qmu-surface)] text-[var(--qmu-fg-2)]"
            }`}
          >
            2
          </span>
          {t("constructor.stepFiles")}
          {tasks.length > 0 && (
            <span
              className={`qmu-mono rounded-full px-2 py-0.5 text-xs font-extrabold ${
                step === "files"
                  ? "bg-white/20 text-white"
                  : "border border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] text-[var(--qmu-brand-ink)]"
              }`}
            >
              {tasks.length}
            </span>
          )}
        </button>
      </div>

      {/* Step 1: full-width task browser (kept mounted so filters and loaded pages stay intact). */}
      <div className={step === "pick" ? "mt-5" : "hidden"}>
        <TaskBrowser
          email={email}
          selectedIds={selectedIds}
          selectedCount={tasks.length}
          maxTasks={maxTasks}
          full={isAtTaskLimit}
          onToggle={toggle}
          onAddMany={addMany}
          onRemoveMany={removeMany}
        />

        {tasks.length > 0 && (
          <div className="sticky bottom-20 z-20 mt-6 md:bottom-4">
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-[var(--qmu-brand-line)] bg-[var(--qmu-surface)] px-4 py-3 shadow-xl"
              style={{ boxShadow: "0 6px 24px rgba(15, 20, 32, 0.16), 0 4px 0 var(--qmu-brand-line)" }}
            >
              <div className="flex flex-wrap items-center gap-2.5 text-sm">
                <span className="qmu-mono inline-flex h-7 min-w-[28px] items-center justify-center rounded-full border border-[var(--qmu-brand-line)] bg-[var(--qmu-brand-soft)] px-2 font-extrabold text-[var(--qmu-brand-ink)]">
                  {tasks.length}
                </span>
                <span className="qmu-display font-bold text-[var(--qmu-fg)]">
                  {unlimitedTasks
                    ? t("constructor.selectedSummaryUnlimited", { count: tasks.length })
                    : t("constructor.selectedSummary", { count: tasks.length, max: maxTasks })}
                </span>
                {isAtTaskLimit && (
                  <span className="text-xs font-bold text-[var(--qmu-warm)]">{t("constructor.full", { max: maxTasks })}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep("files");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="qmu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
              >
                {t("constructor.proceedToFiles")}
                <Icon name="arrowRight" className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Step 2: selected tasks order on the left, file settings and downloads on the right. */}
      {step === "files" && (
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
          <section aria-labelledby="selection-heading" className="qmu-card min-w-0 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <h2 id="selection-heading" className="qmu-display text-lg font-extrabold text-[var(--qmu-fg)]">
                  {t("constructor.selection")}
                </h2>
                <span className="qmu-mono text-xs font-bold text-[var(--qmu-muted)]">
                  {unlimitedTasks
                    ? t("constructor.taskCount", { count: tasks.length })
                    : t("constructor.selectionCount", { count: tasks.length, max: maxTasks })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tasks.length > 0 && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={clearAllTasks}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[var(--qmu-danger-line)] bg-[var(--qmu-danger-soft)] px-3 py-1.5 text-xs font-bold text-[var(--qmu-danger)] transition-colors hover:border-[var(--qmu-danger-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                    {t("constructor.removeAllTasks")}
                  </button>
                )}
                {!isAtTaskLimit && (
                  <button
                    type="button"
                    onClick={() => setStep("pick")}
                    className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                  >
                    <Icon name="plus" className="h-3.5 w-3.5 text-[var(--qmu-brand-ink)]" />
                    {t("constructor.addMoreTasks")}
                  </button>
                )}
              </div>
            </div>
            {tasks.length === 0 ? (
              <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] p-6 text-center">
                <p className="text-sm font-semibold text-[var(--qmu-muted)]">{t("constructor.selectionEmpty")}</p>
                <button
                  type="button"
                  onClick={() => setStep("pick")}
                  className="qmu-btn-primary mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-sm"
                >
                  <Icon name="arrowLeft" className="h-4 w-4" />
                  {t("constructor.stepPick")}
                </button>
              </div>
            ) : (
              <ol ref={selectionListRef} className="mt-4 space-y-2.5">
                {tasks.map((task, index) => {
                  const isDragging = draggingId === task.id;
                  return (
                    <li
                      key={task.id}
                      data-task-item-id={task.id}
                      onPointerDown={(event) => startTaskDrag(event, task.id)}
                      title={tasks.length > 1 ? t("constructor.dragToReorder") : undefined}
                      className={`flex items-start gap-2 rounded-2xl border-2 p-3 transition-colors ${
                        isDragging
                          ? "relative z-10 cursor-grabbing border-[var(--qmu-brand)] bg-[var(--qmu-brand-soft)] shadow-md ring-2 ring-[var(--qmu-brand-line)]"
                          : tasks.length > 1
                            ? "cursor-grab border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] hover:border-[var(--qmu-brand-line)]"
                            : "border-[var(--qmu-border)] bg-[var(--qmu-surface-2)]"
                      }`}
                    >
                      {tasks.length > 1 && (
                        <span
                          data-drag-handle
                          aria-hidden="true"
                          className="mt-0.5 flex shrink-0 touch-none items-center justify-center rounded p-0.5 text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
                        >
                          <svg className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
                            <circle cx="5.5" cy="3.5" r="1.25" />
                            <circle cx="10.5" cy="3.5" r="1.25" />
                            <circle cx="5.5" cy="8" r="1.25" />
                            <circle cx="10.5" cy="8" r="1.25" />
                            <circle cx="5.5" cy="12.5" r="1.25" />
                            <circle cx="10.5" cy="12.5" r="1.25" />
                          </svg>
                        </span>
                      )}
                      <span className="qmu-mono min-w-[1.75rem] shrink-0 pt-0.5 text-right text-sm font-extrabold text-[var(--qmu-fg-2)]">
                        {index + 1}.
                      </span>
                      <div className="min-w-0 flex-1"><TaskPreview task={task} compact /></div>
                      <div className="flex shrink-0 gap-0.5">
                        <button
                          type="button"
                          onClick={() => move(index, -1)}
                          disabled={index === 0}
                          aria-label={t("constructor.moveUpAria", { n: index + 1 })}
                          className="rounded-lg p-1 text-[var(--qmu-muted)] hover:bg-[var(--qmu-surface)] hover:text-[var(--qmu-fg)] disabled:opacity-30"
                        >
                          <Icon name="chevronUp" className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(index, 1)}
                          disabled={index === tasks.length - 1}
                          aria-label={t("constructor.moveDownAria", { n: index + 1 })}
                          className="rounded-lg p-1 text-[var(--qmu-muted)] hover:bg-[var(--qmu-surface)] hover:text-[var(--qmu-fg)] disabled:opacity-30"
                        >
                          <Icon name="chevronDown" className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggle(task)}
                          aria-label={t("constructor.removeAria", { n: index + 1 })}
                          className="rounded-lg p-1 text-[var(--qmu-muted)] hover:bg-[var(--qmu-danger-soft)] hover:text-[var(--qmu-danger)]"
                        >
                          <Icon name="close" className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {isAtTaskLimit && <p className="mt-2 text-xs font-bold text-[var(--qmu-warm)]">{t("constructor.full", { max: maxTasks })}</p>}
          </section>

          <aside className="lg:sticky lg:top-4 lg:self-start">
            <section aria-labelledby="files-heading" className="qmu-card p-4 sm:p-5">
              <h2 id="files-heading" className="qmu-display text-lg font-extrabold text-[var(--qmu-fg)]">
                {t("constructor.files")}
              </h2>
              <label className="mt-3 block">
                <span className="qmu-display text-xs font-bold text-[var(--qmu-fg-2)]">{t("constructor.pdfHeader")}</span>
                <input
                  value={header}
                  maxLength={120}
                  onChange={(event) => {
                    headerTouchedRef.current = true;
                    setHeader(event.target.value);
                  }}
                  className="mt-1.5 w-full rounded-xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-3 py-2 text-sm text-[var(--qmu-fg)] focus:border-[var(--qmu-brand)] focus:bg-[var(--qmu-surface)] focus:outline-none"
                />
                <span className="mt-1 block text-xs font-semibold text-[var(--qmu-muted)]">{t("constructor.pdfHeaderHint")}</span>
              </label>
              <label className="mt-4 block">
                <span className="qmu-display text-xs font-bold text-[var(--qmu-fg-2)]">{t("constructor.pptxFont")}</span>
                <select
                  value={font}
                  onChange={(event) => {
                    fontTouchedRef.current = true;
                    setFont(isPptxFont(event.target.value) ? event.target.value : DEFAULT_PPTX_FONT);
                  }}
                  className="mt-1.5 w-full rounded-xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] px-3 py-2 text-sm font-semibold text-[var(--qmu-fg)] focus:border-[var(--qmu-brand)] focus:bg-[var(--qmu-surface)] focus:outline-none"
                >
                  {PPTX_FONTS.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
                {/* A sample in the chosen font, as the browser has it; the deck itself only names the font. */}
                <span className="mt-1.5 block truncate text-base text-[var(--qmu-fg)]" style={{ fontFamily: `"${font}", Arial, sans-serif` }}>
                  Есеп №1: Аа Әә Ғғ Ұұ 123
                </span>
                <span className="mt-1 block text-xs font-semibold text-[var(--qmu-muted)]">{t("constructor.pptxFontHint")}</span>
              </label>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <BackgroundPicker collectionId={activeId ?? 0} email={email} kind="title" filename={collection.title_image}
                  disabled={busy !== null || activeId === null} onChange={onImageChange} />
                <BackgroundPicker collectionId={activeId ?? 0} email={email} kind="background" filename={collection.background_image}
                  disabled={busy !== null || activeId === null} onChange={onImageChange} />
              </div>
              <p className="mt-2 text-xs font-semibold text-[var(--qmu-muted)]">{t("constructor.imageFormats")}</p>

              <div className="mt-4">
                <span className="qmu-display block text-xs font-bold text-[var(--qmu-fg-2)]">{t("constructor.answersOption")}</span>
                <div
                  role="group"
                  aria-label={t("constructor.answersOption")}
                  className="mt-1.5 flex rounded-2xl border-2 border-[var(--qmu-border)] bg-[var(--qmu-surface-2)] p-1"
                >
                  {([true, false] as const).map((value) => (
                    <button
                      key={value ? "with" : "without"}
                      type="button"
                      disabled={busy !== null}
                      aria-pressed={includeAnswers === value}
                      onClick={() => setIncludeAnswers(value)}
                      className={`qmu-display flex-1 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 ${
                        includeAnswers === value
                          ? "bg-[var(--qmu-brand)] text-white"
                          : "text-[var(--qmu-muted)] hover:text-[var(--qmu-fg)]"
                      }`}
                    >
                      {t(value ? "constructor.withAnswers" : "constructor.withoutAnswers")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void download("pdf")}
                  disabled={busy !== null || tasks.length === 0}
                  className="qmu-btn-secondary inline-flex items-center justify-center gap-2 px-3 py-2.5 text-sm disabled:opacity-50"
                >
                  <Icon name={busy === "pdf" ? "loader" : "file"} className={`h-4 w-4 text-[var(--qmu-brand-ink)] ${busy === "pdf" ? "animate-spin" : ""}`} />
                  {t("constructor.downloadPdf")}
                </button>
                <button
                  type="button"
                  onClick={() => void download("pptx")}
                  disabled={busy !== null || tasks.length === 0}
                  className="qmu-btn-primary inline-flex items-center justify-center gap-2 px-3 py-2.5 text-sm"
                >
                  <Icon name={busy === "pptx" ? "loader" : "download"} className={`h-4 w-4 ${busy === "pptx" ? "animate-spin" : ""}`} />
                  {t("constructor.downloadPptx")}
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--qmu-muted)]">
                <p role="status">
                  {progress || t(includeAnswers ? "constructor.downloadHint" : "constructor.downloadHintNoAnswers")}
                </p>
                {busy !== null && (
                  <button
                    type="button"
                    onClick={cancelDownload}
                    className="shrink-0 font-bold text-[var(--qmu-fg-2)] underline hover:text-[var(--qmu-fg)]"
                  >
                    {t("constructor.cancelDownload")}
                  </button>
                )}
              </div>
              {downloadError && (
                <p
                  role="alert"
                  className="mt-2 rounded-xl border border-[var(--qmu-danger-line)] bg-[var(--qmu-danger-soft)] p-2.5 text-xs font-semibold text-[var(--qmu-danger)]"
                >
                  {downloadError.message}
                  {downloadError.reload && (
                    <>
                      {" "}
                      <button type="button" onClick={() => window.location.reload()} className="font-extrabold underline">
                        {t("constructor.reloadPage")}
                      </button>
                    </>
                  )}
                </p>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* The PDF is drawn from this offscreen document, like the trial-test worksheet. */}
      <div ref={pdfRoot} aria-hidden="true" style={{ position: "fixed", left: "-20000px", top: 0 }}>
        {pdfDocument && (
          <BankWorksheetDocument
            title={pdfDocument.title}
            tasks={pdfDocument.tasks}
            brand={pdfDocument.brand}
            language={locale}
            answerKey={pdfDocument.answers}
            allowEmptyHeader
          />
        )}
      </div>
    </main>
  );
}

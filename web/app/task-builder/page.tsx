"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import Icon from "@/components/ui/Icon";
import { deleteTaskCollection, listTaskCollections } from "@/lib/api/constructor";
import { useI18n } from "@/lib/i18n/provider";
import { useRequireAuth } from "@/lib/use-require-auth";
import type { TaskCollectionList } from "@/types/constructor";
import { formatCollectionDate } from "./_components/format";

export default function ConstructorPage() {
  const { data: session, status } = useRequireAuth();
  const email = session?.user?.email || "";
  const router = useRouter();
  const { t, intlLocale } = useI18n();
  const [list, setList] = useState<TaskCollectionList | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!email) return;
    const result = await listTaskCollections(email);
    if (result.error || !result.data) {
      setError(t("constructor.loadError"));
      return;
    }
    setError(null);
    setList(result.data);
  }, [email, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = () => {
    if (!email || !list) return;
    if (list.items.length >= list.max_collections) {
      setError(t("constructor.limitReached", { max: list.max_collections }));
      return;
    }
    router.push("/task-builder/new");
  };

  const remove = async (id: number, title: string) => {
    if (!email || !window.confirm(t("constructor.deleteConfirm", { title }))) return;
    const result = await deleteTaskCollection(id, email);
    if (result.error) {
      setError(t("constructor.loadError"));
      return;
    }
    setList((current) => (current ? { ...current, items: current.items.filter((item) => item.id !== id) } : current));
  };

  if (status === "loading" || !session) {
    return <AuthRedirectScreen loading={status === "loading"} shell />;
  }

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-10 md:pl-64">
      <DesktopNav currentPage="constructor" />
      <MobileNav currentPage="constructor" />
      <main className="mx-auto max-w-[68rem] px-4 pt-6 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="mr-auto min-w-0">
            <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight text-qmu-fg">
              {t("constructor.title")}
            </h1>
            <p className="mt-1 max-w-2xl text-sm font-semibold text-qmu-muted">
              {t("constructor.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={create}
            disabled={!list}
            className="qmu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm shrink-0"
          >
            <Icon name="plus" className="h-4 w-4" />
            {t("constructor.new")}
          </button>
        </header>

        {error && (
          <p
            role="alert"
            className="mt-5 rounded-2xl border-2 border-qmu-danger-line bg-qmu-danger-soft p-3.5 text-sm font-semibold text-qmu-danger"
          >
            {error}
          </p>
        )}

        {!list && !error ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2" aria-busy="true">
            {[0, 1, 2, 3].map((index) => (
              <div
                key={index}
                className="h-32 animate-pulse rounded-3xl border-2 border-qmu-border bg-qmu-surface-2"
              />
            ))}
          </div>
        ) : list && list.items.length === 0 ? (
          // The whole empty area starts the first set, like the «Жаңа жинақ» button.
          <button
            type="button"
            onClick={create}
            className="group mt-6 block w-full rounded-3xl border-2 border-dashed border-qmu-border-strong bg-qmu-surface p-10 text-center transition-colors hover:border-qmu-brand hover:bg-qmu-brand-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-qmu-brand-line bg-qmu-brand-soft text-qmu-brand-ink">
              <Icon name="layers" className="h-7 w-7" />
            </div>
            <span className="qmu-display mt-3.5 block text-sm font-bold text-qmu-fg-2 group-hover:text-qmu-brand-ink">
              {t("constructor.empty")}
            </span>
          </button>
        ) : list ? (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {list.items.map((item) => (
              <li key={item.id} className="qmu-card flex flex-col p-5">
                <Link
                  href={`/task-builder/${item.id}`}
                  className="qmu-display text-lg font-extrabold text-qmu-fg transition-colors hover:text-qmu-brand-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand rounded-md"
                >
                  <span className="line-clamp-2 break-words">{item.title}</span>
                </Link>
                <p className="mt-1 text-xs font-semibold text-qmu-muted">
                  <span className="qmu-mono font-bold text-qmu-fg-2">
                    {t("constructor.taskCount", { count: item.task_count ?? 0 })}
                  </span>
                  {item.updated_at ? ` · ${t("constructor.updated", { date: formatCollectionDate(item.updated_at, intlLocale) })}` : ""}
                </p>
                <div className="mt-4 flex items-center gap-2 pt-3 border-t border-qmu-border">
                  <Link
                    href={`/task-builder/${item.id}`}
                    className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                  >
                    <Icon name="edit" className="h-3.5 w-3.5 text-qmu-brand-ink" />
                    {t("constructor.open")}
                  </Link>
                  <button
                    type="button"
                    onClick={() => void remove(item.id, item.title)}
                    aria-label={t("constructor.deleteAria", { title: item.title })}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-qmu-muted transition-colors hover:bg-qmu-danger-soft hover:text-qmu-danger"
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                    {t("constructor.delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </main>
    </div>
  );
}

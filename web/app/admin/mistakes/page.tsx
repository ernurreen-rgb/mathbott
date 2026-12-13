"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import Icon from "@/components/ui/Icon";
import MathRender from "@/components/ui/MathRender";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { getAdminMistakeAnalytics } from "@/lib/api";
import { hasContentAccess } from "@/lib/admin-access";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import type { MistakeAnalyticsPeriod, MistakeAnalyticsResponse, MistakeReviewCounts } from "@/types";

const PERIODS: Array<{ value: MistakeAnalyticsPeriod; label: string }> = [
  { value: "7d", label: "7 күн" },
  { value: "30d", label: "30 күн" },
  { value: "all", label: "Барлық уақыт" },
];
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** Resolved / weak / not yet reviewed share of a group's first-attempt mistakes. */
function ReviewBar({ counts }: { counts: MistakeReviewCounts }) {
  const total = counts.mistakes || 1;
  return <div className="min-w-[9rem]">
    <div className="flex h-2 overflow-hidden rounded-full bg-qmu-surface-3" role="img"
      aria-label={`Түзетілді ${counts.resolved}, әлсіз тұс ${counts.weak}, талданбаған ${counts.pending}`}>
      <div className="bg-qmu-success-solid" style={{ width: `${(counts.resolved / total) * 100}%` }} />
      <div className="bg-qmu-warm-solid" style={{ width: `${(counts.weak / total) * 100}%` }} />
    </div>
    <div className="mt-1 flex gap-2 text-xs text-qmu-muted">
      <span className="text-qmu-success font-semibold">✓ {counts.resolved}</span>
      <span className="text-qmu-gold font-semibold">! {counts.weak}</span>
      <span>… {counts.pending}</span>
    </div>
  </div>;
}

function Tile({ label, value, hint, tone = "text-qmu-fg" }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return <div className="qmu-card p-4">
    <div className="text-xs font-bold uppercase tracking-wide text-qmu-muted">{label}</div>
    <div className={`mt-1.5 text-2xl font-extrabold ${tone}`}>{value}</div>
    {hint && <div className="mt-1 text-xs text-qmu-muted">{hint}</div>}
  </div>;
}

export default function MistakeAnalyticsPage() {
  const { data: session, status } = useSession();
  const email = session?.user?.email || null;
  const { access, loading: accessLoading, allowed } = useAdminPageAccess("any", status, email);
  const canManageContent = hasContentAccess(access?.role);
  const [period, setPeriod] = useState<MistakeAnalyticsPeriod>("30d");
  const [moduleId, setModuleId] = useState<number | null>(null);
  const [data, setData] = useState<MistakeAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!email || !allowed) return;
    setLoading(true);
    const { data: result, error: err } = await getAdminMistakeAnalytics(email, { period, moduleId });
    setData(result); setError(err); setLoading(false);
  }, [email, allowed, period, moduleId]);
  useEffect(() => { void load(); }, [load]);

  if (status === "loading" || accessLoading || (allowed && loading && !data && !error)) {
    return <div className="qmu-page min-h-screen pb-20 md:pb-0">
      <DesktopNav /><MobileNav currentPage="admin" />
      <div className="container mx-auto px-4 pt-20 md:pt-8 md:ml-64">
        <SkeletonLoader variant="card" className="mb-4" /><SkeletonLoader variant="card" className="mb-4" />
      </div>
    </div>;
  }

  if (!allowed) {
    return <div className="qmu-page min-h-screen flex items-center justify-center"><div className="text-xl font-bold text-qmu-fg">Қолжетім жоқ</div></div>;
  }

  const summary = data?.summary;
  return <div className="qmu-page min-h-screen pb-20 md:pb-0">
    <DesktopNav />
    <MobileNav currentPage="admin" />
    <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-8">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg">Қателер талдауы</h1>
            <p className="text-sm text-qmu-muted mt-1">Мини-сабақтардағы бірінші әрекет қателері және оларды егіздермен талдау нәтижесі</p>
          </div>
          <Link href="/admin" className="qmu-btn-secondary self-start px-3.5 py-2 text-sm">Артқа</Link>
        </div>

        <div className="qmu-card p-4 flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl border-2 border-qmu-border bg-qmu-surface-2 p-1 gap-1" role="group" aria-label="Кезең">
            {PERIODS.map((item) => <button key={item.value} type="button" aria-pressed={period === item.value}
              onClick={() => setPeriod(item.value)}
              className={`rounded-lg px-3 py-1.5 text-sm font-bold transition-colors ${period === item.value ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge" : "text-qmu-fg-2 hover:bg-qmu-surface hover:text-qmu-fg"}`}>
              {item.label}
            </button>)}
          </div>
          <select aria-label="Модуль" value={moduleId ?? ""} onChange={(event) => setModuleId(event.target.value ? Number(event.target.value) : null)}
            className="max-w-full rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-2 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none">
            <option value="">Барлық модульдер</option>
            {data?.modules.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}
          </select>
          {loading && <span className="text-sm text-qmu-muted" role="status">Жаңартылуда...</span>}
        </div>

        {error && <div role="alert" className="rounded-xl border border-qmu-danger-line bg-qmu-danger-soft p-4 text-sm text-qmu-danger">{error}</div>}

        {summary && <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Бірінші әрекеттер" value={summary.first_attempts} />
            <Tile label="Қате" value={summary.mistakes} hint={`${percent(summary.mistake_rate)} бірінші әрекеттен`} tone="text-qmu-danger" />
            <Tile label="Түзетілді" value={summary.resolved} hint="Егізді дұрыс шығарды" tone="text-qmu-success" />
            <Tile label="Әлсіз тұс" value={summary.weak} hint="Барлық егізде қате" tone="text-qmu-gold" />
            <Tile label="Талданбаған" value={summary.pending} hint="Талдау әлі өтпеген" />
            <Tile label="Егізі жоқ есептер" value={`${summary.tasks_without_twins} / ${summary.tasks_with_mistakes}`} hint="Қатесі бар есептер ішінде" />
          </div>

          <section className="qmu-card p-5" aria-labelledby="mistake-tasks">
            <h2 id="mistake-tasks" className="qmu-display text-lg font-bold text-qmu-fg">Ең көп қате кететін есептер</h2>
            <p className="mb-3 text-sm text-qmu-muted">Егізі жоқ есептер талдауда сол есепті қайталайды — алдымен оларға егіз қосыңыз.</p>
            {!data.tasks.length ? <p className="py-6 text-center text-qmu-muted">Бұл кезеңде бірінші әрекет қатесі жоқ.</p>
              : <div className="overflow-x-auto"><table className="w-full min-w-[46rem] text-left text-sm">
                <thead><tr className="border-b border-qmu-border text-xs uppercase tracking-wide text-qmu-muted">
                  <th className="py-2 pr-3 font-bold">Есеп</th><th className="py-2 pr-3 font-bold">Қате</th>
                  <th className="py-2 pr-3 font-bold">Талдау</th><th className="py-2 font-bold">Егіздер</th>
                </tr></thead>
                <tbody className="divide-y divide-qmu-border">{data.tasks.map((task) => <tr key={task.task_id} className="align-top text-qmu-fg">
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-qmu-fg break-words"><MathRender latex={task.text_preview} /></div>
                    <div className="mt-1 text-xs text-qmu-muted">
                      {task.location.module_name} · <Link className="hover:text-qmu-brand-ink hover:underline" href={`/lessons/${task.location.lesson_id}`}>
                        {task.location.lesson_title || `${task.location.lesson_number ?? ""}-сабақ`}</Link> · {task.location.mini_index}-кіші сабақ
                      {task.topics.length > 0 && ` · ${task.topics.join(", ")}`}
                    </div>
                  </td>
                  <td className="py-3 pr-3 whitespace-nowrap"><span className="font-bold text-qmu-danger">{task.mistakes}</span> / {task.attempted}
                    <div className="text-xs text-qmu-muted">{percent(task.mistake_rate)}</div></td>
                  <td className="py-3 pr-3"><ReviewBar counts={task} /></td>
                  <td className="py-3 whitespace-nowrap">
                    <div className={task.twin_count ? "text-qmu-fg-2 font-medium" : "font-bold text-qmu-gold"}>
                      {task.twin_count ? `${task.twin_count} егіз` : "Егіз жоқ"}{task.twin_draft_count ? ` + ${task.twin_draft_count} жоба` : ""}
                    </div>
                    {canManageContent && task.bank_task_id && (
                      <Link href={`/admin/bank?task=${task.bank_task_id}&mode=twins`} className="text-xs font-semibold text-qmu-brand-ink hover:underline">
                        Банктегі егіздер <Icon name="arrowRight" />
                      </Link>
                    )}
                  </td>
                </tr>)}</tbody>
              </table></div>}
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <section className="qmu-card p-5" aria-labelledby="mistake-topics">
              <h2 id="mistake-topics" className="qmu-display mb-3 text-lg font-bold text-qmu-fg">Тақырыптар</h2>
              {!data.topics.length ? <p className="py-6 text-center text-qmu-muted">Дерек жоқ.</p>
                : <div className="overflow-x-auto"><table className="w-full min-w-[28rem] text-left text-sm">
                  <thead><tr className="border-b border-qmu-border text-xs uppercase tracking-wide text-qmu-muted">
                    <th className="py-2 pr-3 font-bold">Тақырып</th><th className="py-2 pr-3 font-bold">Қате</th>
                    <th className="py-2 pr-3 font-bold">Оқушылар</th><th className="py-2 font-bold">Талдау</th>
                  </tr></thead>
                  <tbody className="divide-y divide-qmu-border">{data.topics.map((topic) => <tr key={topic.topic} className="text-qmu-fg">
                    <td className="py-2.5 pr-3 text-qmu-fg font-medium">{topic.topic}</td>
                    <td className="py-2.5 pr-3 font-bold text-qmu-danger">{topic.mistakes}</td>
                    <td className="py-2.5 pr-3">{topic.students}</td>
                    <td className="py-2.5"><ReviewBar counts={topic} /></td>
                  </tr>)}</tbody>
                </table></div>}
            </section>

            <section className="qmu-card p-5" aria-labelledby="mistake-students">
              <h2 id="mistake-students" className="qmu-display text-lg font-bold text-qmu-fg">Оқушылардың әлсіз тұстары</h2>
              <p className="mb-3 text-sm text-qmu-muted">Әлсіз тұсы көп оқушылар жоғарыда. Әлсіз тұс — барлық егізде қате кеткен есеп.</p>
              {!data.students.length ? <p className="py-6 text-center text-qmu-muted">Дерек жоқ.</p>
                : <div className="overflow-x-auto"><table className="w-full min-w-[28rem] text-left text-sm">
                  <thead><tr className="border-b border-qmu-border text-xs uppercase tracking-wide text-qmu-muted">
                    <th className="py-2 pr-3 font-bold">Оқушы</th><th className="py-2 pr-3 font-bold">Қате</th>
                    <th className="py-2 pr-3 font-bold">Әлсіз тұс</th><th className="py-2 font-bold">Әлсіз тақырыптар</th>
                  </tr></thead>
                  <tbody className="divide-y divide-qmu-border">{data.students.map((student) => <tr key={student.user_id} className="align-top text-qmu-fg">
                    <td className="py-2.5 pr-3">
                      <Link href={`/profile/${student.user_id}`} className="font-semibold text-qmu-fg hover:text-qmu-brand-ink hover:underline">{student.nickname || `Оқушы #${student.user_id}`}</Link>
                      {student.email && <div className="text-xs text-qmu-muted break-all">{student.email}</div>}
                    </td>
                    <td className="py-2.5 pr-3">{student.mistakes}<div className="text-xs font-semibold text-qmu-success">✓ {student.resolved}</div></td>
                    <td className={`py-2.5 pr-3 font-bold ${student.weak ? "text-qmu-gold" : "text-qmu-muted"}`}>{student.weak}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap gap-1">{student.weak_topics.map((topic) => <span key={topic} className="rounded-lg border border-qmu-gold-line bg-qmu-gold-soft px-2 py-0.5 text-xs font-semibold text-qmu-gold">{topic}</span>)}</div>
                    </td>
                  </tr>)}</tbody>
                </table></div>}
            </section>
          </div>
        </>}
      </div>
    </main>
  </div>;
}

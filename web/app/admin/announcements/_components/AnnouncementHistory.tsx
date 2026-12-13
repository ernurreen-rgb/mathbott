"use client";

import { PUSH_STATUS_LABELS } from "@/lib/announcements";
import { formatShortDateTime } from "@/lib/date-format";
import type { AdminAnnouncement } from "@/types";

const PUSH_BADGE: Record<AdminAnnouncement["push"]["status"], string> = {
  none: "bg-qmu-surface-2 text-qmu-fg-2 border border-qmu-border",
  disabled: "bg-qmu-surface-2 text-qmu-fg-2 border border-qmu-border",
  sending: "bg-qmu-brand-soft text-qmu-brand-ink border border-qmu-brand-line",
  partial: "bg-qmu-gold-soft text-qmu-gold border border-qmu-gold-line",
  done: "bg-qmu-success-soft text-qmu-success border border-qmu-success-line",
};

function when(value: string | null, now: Date): string {
  return value ? formatShortDateTime(value, "kk", now) : "—";
}

/** Past announcements: when and by whom, push delivery counts, and how many students closed it. */
export default function AnnouncementHistory({
  items,
  canManage,
  busyId,
  now = new Date(),
  onEnd,
  onResume,
}: {
  items: AdminAnnouncement[];
  canManage: boolean;
  busyId: number | null;
  now?: Date;
  onEnd: (item: AdminAnnouncement) => void;
  onResume: (item: AdminAnnouncement) => void;
}) {
  return (
    <section className="qmu-card p-5 sm:p-6" aria-labelledby="announcement-history-title">
      <h2 id="announcement-history-title" className="qmu-display text-xl font-bold text-qmu-fg">
        Жіберілген хабарландырулар
      </h2>
      {items.length === 0 ? (
        <div className="mt-4 rounded-xl border-2 border-dashed border-qmu-border bg-qmu-surface-2 p-6 text-center text-sm text-qmu-muted">
          Әзірге хабарландыру жоқ
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {items.map((item) => {
            const push = item.push;
            const showCounts = push.status !== "none" && push.status !== "disabled";
            return (
              <li
                key={item.id}
                data-announcement-id={item.id}
                className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex rounded-lg px-2 py-0.5 text-xs font-bold border ${
                          item.active
                            ? "bg-qmu-success-soft text-qmu-success border-qmu-success-line"
                            : "bg-qmu-surface text-qmu-muted border-qmu-border"
                        }`}
                      >
                        {item.active ? "Белсенді" : "Аяқталған"}
                      </span>
                      <span className={`inline-flex rounded-lg px-2 py-0.5 text-xs font-bold ${PUSH_BADGE[push.status]}`}>
                        {PUSH_STATUS_LABELS[push.status]}
                      </span>
                    </div>
                    <h3 className="mt-2 break-words text-base font-bold text-qmu-fg">{item.title}</h3>
                    <p className="mt-1 whitespace-pre-line break-words text-sm text-qmu-fg-2">{item.body}</p>
                    {item.link_path ? (
                      <p className="mt-1 break-all text-xs text-qmu-muted">Сілтеме: {item.link_path}</p>
                    ) : null}
                  </div>
                  {canManage ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {push.can_resume ? (
                        <button
                          type="button"
                          onClick={() => onResume(item)}
                          disabled={busyId !== null}
                          className="rounded-xl bg-qmu-warm-solid px-3 py-1.5 text-sm font-bold text-white hover:bg-qmu-warm-hover shadow-qmu-warm disabled:opacity-60"
                        >
                          {busyId === item.id ? "Жіберілуде..." : "Жіберуді жалғастыру"}
                        </button>
                      ) : null}
                      {item.active ? (
                        <button
                          type="button"
                          onClick={() => onEnd(item)}
                          disabled={busyId !== null}
                          className="qmu-btn-secondary px-3 py-1.5 text-sm disabled:opacity-60"
                        >
                          Аяқтау
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs text-qmu-muted sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="inline">Жіберді: </dt>
                    <dd className="inline break-all text-qmu-fg-2 font-medium">
                      {when(item.created_at, now)}, {item.created_by_email || "—"}
                    </dd>
                  </div>
                  {item.ended_at ? (
                    <div>
                      <dt className="inline">Аяқталды: </dt>
                      <dd className="inline break-all text-qmu-fg-2 font-medium">
                        {when(item.ended_at, now)}
                        {item.ended_by_email ? `, ${item.ended_by_email}` : ""}
                      </dd>
                    </div>
                  ) : null}
                  {showCounts ? (
                    <div>
                      <dt className="inline">Push: </dt>
                      <dd className="inline text-qmu-fg-2 font-medium" data-testid="push-counts">
                        жеткізілді {push.sent}, қате {push.failed}, ескірген жазылым өшірілді {push.removed}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="inline">Баннерді жапқандар: </dt>
                    <dd className="inline text-qmu-fg-2 font-medium">{item.dismissed_count}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

"use client";

import { PUSH_STATUS_LABELS } from "@/lib/announcements";
import { formatShortDateTime } from "@/lib/date-format";
import type { AdminAnnouncement } from "@/types";

const PUSH_BADGE: Record<AdminAnnouncement["push"]["status"], string> = {
  none: "bg-gray-100 text-gray-700",
  disabled: "bg-gray-100 text-gray-700",
  sending: "bg-blue-100 text-blue-700",
  partial: "bg-amber-100 text-amber-800",
  done: "bg-green-100 text-green-700",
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
    <section className="glass rounded-2xl border border-white/30 p-4 sm:p-6" aria-labelledby="announcement-history-title">
      <h2 id="announcement-history-title" className="text-xl font-semibold text-gray-900">
        Жіберілген хабарландырулар
      </h2>
      {items.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-gray-300 bg-white/60 p-6 text-center text-gray-600">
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
                className="rounded-xl border border-gray-200 bg-white/70 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex rounded px-2 py-0.5 text-xs font-semibold ${
                          item.active ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {item.active ? "Белсенді" : "Аяқталған"}
                      </span>
                      <span className={`inline-flex rounded px-2 py-0.5 text-xs font-semibold ${PUSH_BADGE[push.status]}`}>
                        {PUSH_STATUS_LABELS[push.status]}
                      </span>
                    </div>
                    <h3 className="mt-2 break-words text-base font-bold text-gray-900">{item.title}</h3>
                    <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-700">{item.body}</p>
                    {item.link_path ? (
                      <p className="mt-1 break-all text-xs text-gray-500">Сілтеме: {item.link_path}</p>
                    ) : null}
                  </div>
                  {canManage ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {push.can_resume ? (
                        <button
                          type="button"
                          onClick={() => onResume(item)}
                          disabled={busyId !== null}
                          className="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                        >
                          {busyId === item.id ? "Жіберілуде..." : "Жіберуді жалғастыру"}
                        </button>
                      ) : null}
                      {item.active ? (
                        <button
                          type="button"
                          onClick={() => onEnd(item)}
                          disabled={busyId !== null}
                          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                        >
                          Аяқтау
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs text-gray-600 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="inline">Жіберді: </dt>
                    <dd className="inline break-all text-gray-800">
                      {when(item.created_at, now)}, {item.created_by_email || "—"}
                    </dd>
                  </div>
                  {item.ended_at ? (
                    <div>
                      <dt className="inline">Аяқталды: </dt>
                      <dd className="inline break-all text-gray-800">
                        {when(item.ended_at, now)}
                        {item.ended_by_email ? `, ${item.ended_by_email}` : ""}
                      </dd>
                    </div>
                  ) : null}
                  {showCounts ? (
                    <div>
                      <dt className="inline">Push: </dt>
                      <dd className="inline text-gray-800" data-testid="push-counts">
                        жеткізілді {push.sent}, қате {push.failed}, ескірген жазылым өшірілді {push.removed}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="inline">Баннерді жапқандар: </dt>
                    <dd className="inline text-gray-800">{item.dismissed_count}</dd>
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

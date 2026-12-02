"use client";

import Link from "next/link";

import Icon from "@/components/ui/Icon";
import { safeAnnouncementPath } from "@/lib/announcements";
import { useI18n } from "@/lib/i18n/provider";
import type { StudentAnnouncement } from "@/types";

/**
 * An admin announcement on top of the modules map. The title and text are rendered as text
 * (never as HTML), and the link only ever goes to a page of this site.
 * Without onClose (the admin page's preview) there is no close button.
 */
export default function AnnouncementBanner({
  announcement,
  onClose,
}: {
  announcement: Pick<StudentAnnouncement, "id" | "title" | "body" | "link_path">;
  onClose?: () => void;
}) {
  const { t } = useI18n();
  const link = safeAnnouncementPath(announcement.link_path);
  const titleId = `announcement-${announcement.id}-title`;

  return (
    <section
      aria-labelledby={titleId}
      data-announcement-id={announcement.id}
      className="mb-6 flex items-start gap-3 rounded-2xl border border-purple-200 bg-purple-50 p-4 shadow-sm sm:gap-4 sm:p-5"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-600 text-white">
        <Icon name="bell" size={22} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold uppercase tracking-wide text-purple-700">{t("modules.announcement.label")}</p>
        <h2 id={titleId} className="mt-0.5 break-words text-lg font-bold text-gray-900">
          {announcement.title}
        </h2>
        <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-700">{announcement.body}</p>
        {link ? (
          <Link
            href={link}
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-purple-700"
          >
            {t("modules.announcement.open")} <Icon name="arrowRight" />
          </Link>
        ) : null}
      </div>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label={t("modules.announcement.close")}
          title={t("modules.announcement.close")}
          className="-mr-1 -mt-1 shrink-0 rounded-lg p-2 text-gray-500 transition-colors hover:bg-white/70 hover:text-gray-800"
        >
          <Icon name="close" size={20} />
        </button>
      ) : null}
    </section>
  );
}

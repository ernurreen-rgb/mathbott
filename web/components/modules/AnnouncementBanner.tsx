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
      className="mb-6 flex items-start gap-3.5 rounded-3xl p-4 sm:gap-4 sm:p-5"
      style={{
        backgroundColor: "var(--qmu-brand-soft)",
        border: "2px solid var(--qmu-brand-line)",
        boxShadow: "0 4px 0 var(--qmu-brand-line)",
      }}
    >
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
        style={{
          backgroundColor: "var(--qmu-brand)",
          color: "var(--qmu-brand-fg)",
          boxShadow: "0 3px 0 var(--qmu-brand-edge)",
        }}
      >
        <Icon name="bell" size={22} />
      </div>
      <div className="min-w-0 flex-1">
        <p
          className="qmu-display text-[11px] font-extrabold uppercase tracking-wider"
          style={{ color: "var(--qmu-brand-ink)" }}
        >
          {t("modules.announcement.label")}
        </p>
        <h2
          id={titleId}
          className="qmu-display mt-0.5 break-words text-lg font-extrabold"
          style={{ color: "var(--qmu-fg)" }}
        >
          {announcement.title}
        </h2>
        <p
          className="mt-1 whitespace-pre-line break-words text-sm font-semibold"
          style={{ color: "var(--qmu-fg-2)" }}
        >
          {announcement.body}
        </p>
        {link ? (
          <Link
            href={link}
            className="qmu-btn-primary mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-sm"
          >
            {t("modules.announcement.open")} <Icon name="arrowRight" size={16} />
          </Link>
        ) : null}
      </div>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label={t("modules.announcement.close")}
          title={t("modules.announcement.close")}
          className="-mr-1 -mt-1 shrink-0 rounded-xl p-2 transition-colors hover:bg-[var(--qmu-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
          style={{ color: "var(--qmu-muted)" }}
        >
          <Icon name="close" size={20} />
        </button>
      ) : null}
    </section>
  );
}

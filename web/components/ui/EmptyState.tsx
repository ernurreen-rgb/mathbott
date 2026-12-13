import type { ReactNode } from "react";
import Icon, { type IconName } from "@/components/ui/Icon";

/**
 * The one empty-list block of the student pages: an icon tile, an optional title, a line of
 * text and an optional action, so "nothing here yet" looks the same in every section.
 */
export default function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: IconName;
  title?: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="qmu-card px-5 py-14 text-center space-y-3">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-qmu-brand-soft border-2 border-qmu-brand-line text-qmu-brand-ink">
        <Icon name={icon} className="h-7 w-7" />
      </div>
      {title ? <h2 className="qmu-display text-lg font-extrabold text-qmu-fg">{title}</h2> : null}
      {text ? <p className="mx-auto max-w-sm text-sm font-semibold text-qmu-muted">{text}</p> : null}
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

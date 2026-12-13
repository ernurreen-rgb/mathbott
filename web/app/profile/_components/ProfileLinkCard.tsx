import Link from "next/link";

import Icon, { type IconName } from "@/components/ui/Icon";

type Props = {
  href: string;
  icon: IconName;
  /** Semantic color accent for the icon tile. */
  tone?: "gold" | "brand" | "warm";
  /** Optional custom classes if a caller overrides tile styling. */
  iconClassName?: string;
  title: string;
  hint: string;
};

const TONE_STYLE = {
  gold: {
    backgroundColor: "var(--qmu-gold-soft)",
    color: "var(--qmu-gold)",
    border: "2px solid var(--qmu-gold-line)",
  },
  brand: {
    backgroundColor: "var(--qmu-brand-soft)",
    color: "var(--qmu-brand-ink)",
    border: "2px solid var(--qmu-brand-line)",
  },
  warm: {
    backgroundColor: "var(--qmu-warm-soft)",
    color: "var(--qmu-warm)",
    border: "2px solid var(--qmu-warm-line)",
  },
} as const;

/** A card on the profile that opens another page: icon, title, hint and a chevron. */
export default function ProfileLinkCard({ href, icon, tone = "brand", iconClassName, title, hint }: Props) {
  return (
    <Link
      href={href}
      className="qmu-card-interactive group flex items-center gap-4 p-5 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
    >
      <span
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${iconClassName ?? ""}`}
        style={iconClassName ? undefined : TONE_STYLE[tone]}
      >
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="qmu-display block text-base sm:text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
          {title}
        </span>
        <span className="block text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
          {hint}
        </span>
      </span>
      <Icon
        name="chevronRight"
        className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5"
        style={{ color: "var(--qmu-muted)" }}
      />
    </Link>
  );
}

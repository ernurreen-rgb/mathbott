"use client";

import Icon, { type IconName } from "@/components/ui/Icon";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/translate";
import { THEME_PREFERENCES, type ThemePreference } from "@/lib/theme/preference";
import { useTheme } from "@/lib/theme/provider";

const OPTIONS: Record<ThemePreference, { label: MessageKey; icon: IconName }> = {
  system: { label: "theme.system", icon: "monitor" },
  light: { label: "theme.light", icon: "sun" },
  dark: { label: "theme.dark", icon: "moon" },
};

/** Light, dark or follow the device; the same segmented look as LanguageSwitcher. */
export default function ThemeSwitcher({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const { preference, setPreference } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label={t("theme.title")}
      className={`inline-flex gap-1 rounded-2xl p-1 ${className}`}
      style={{
        backgroundColor: "var(--qmu-surface-2)",
        border: "2px solid var(--qmu-border)",
      }}
    >
      {THEME_PREFERENCES.map((option) => {
        const selected = option === preference;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            data-theme-option={option}
            onClick={() => setPreference(option)}
            className="qmu-display inline-flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-bold transition-all focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
            style={
              selected
                ? {
                    backgroundColor: "var(--qmu-surface)",
                    color: "var(--qmu-brand-ink)",
                    border: "2px solid var(--qmu-brand-line)",
                    boxShadow: "0 2px 0 var(--qmu-card-edge)",
                  }
                : {
                    backgroundColor: "transparent",
                    color: "var(--qmu-muted)",
                    border: "2px solid transparent",
                  }
            }
          >
            <Icon name={OPTIONS[option].icon} className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <span>{t(OPTIONS[option].label)}</span>
          </button>
        );
      })}
    </div>
  );
}

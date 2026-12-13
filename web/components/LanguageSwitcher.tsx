"use client";

import { LOCALES, LOCALE_LABELS } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/provider";

interface LanguageSwitcherProps {
  className?: string;
  /** "light" sits on white cards, "glass" on the purple gradient of /join. */
  tone?: "light" | "glass";
}

export default function LanguageSwitcher({ className = "", tone = "light" }: LanguageSwitcherProps) {
  const { locale, setLocale, t } = useI18n();

  if (tone === "glass") {
    return (
      <div
        role="radiogroup"
        aria-label={t("language.title")}
        className={`inline-flex rounded-2xl p-1 bg-static-white/20 ring-1 ring-static-white/30 ${className}`}
      >
        {LOCALES.map((code) => {
          const selected = code === locale;
          return (
            <button
              key={code}
              type="button"
              role="radio"
              aria-checked={selected}
              lang={code}
              onClick={() => setLocale(code)}
              className={`qmu-display min-h-[36px] flex-1 rounded-xl px-3 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-static-white ${
                selected ? "bg-white text-blue-700 shadow-sm" : "text-white/90 hover:bg-static-white/15"
              }`}
            >
              {LOCALE_LABELS[code]}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label={t("language.title")}
      className={`inline-flex gap-1 rounded-2xl p-1 ${className}`}
      style={{
        backgroundColor: "var(--qmu-surface-2)",
        border: "2px solid var(--qmu-border)",
      }}
    >
      {LOCALES.map((code) => {
        const selected = code === locale;
        return (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={selected}
            lang={code}
            onClick={() => setLocale(code)}
            className="qmu-display min-h-[38px] flex-1 rounded-xl px-3.5 text-sm font-bold transition-all focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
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
            {LOCALE_LABELS[code]}
          </button>
        );
      })}
    </div>
  );
}

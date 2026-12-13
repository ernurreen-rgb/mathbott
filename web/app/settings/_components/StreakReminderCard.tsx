"use client";

import Icon from "@/components/ui/Icon";
import type { ReminderState } from "@/lib/push-reminders";
import { useStreakReminder } from "@/lib/use-streak-reminder";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/translate";

const DESCRIPTIONS: Record<Exclude<ReminderState, "unsupported">, MessageKey> = {
  off: "profile.reminder.off",
  on: "profile.reminder.on",
  denied: "profile.reminder.denied",
  install: "profile.reminder.install",
};

/** Settings switch for the daily streak reminder; hidden where the browser has no Web Push. */
export default function StreakReminderCard({ email }: { email: string }) {
  const { state, busy, error, enable, disable } = useStreakReminder(email, { sync: true });
  const { t } = useI18n();
  if (!state || state === "unsupported") return null;
  const on = state === "on";
  const switchable = state === "on" || state === "off";

  return (
    <section className="qmu-card flex items-start gap-4 p-5">
      <span
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
        style={{
          backgroundColor: "var(--qmu-warm-soft)",
          color: "var(--qmu-warm)",
          border: "2px solid var(--qmu-warm-line)",
        }}
      >
        <Icon name="bell" className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1">
        <h2
          id="streak-reminder-title"
          className="qmu-display text-base sm:text-lg font-extrabold"
          style={{ color: "var(--qmu-fg)" }}
        >
          {t("profile.reminder.title")}
        </h2>
        <p id="streak-reminder-description" className="text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
          {t(DESCRIPTIONS[state])}
        </p>
        {error && (
          <p role="alert" className="mt-1.5 text-sm font-bold" style={{ color: "var(--qmu-danger)" }}>
            {error}
          </p>
        )}
      </div>
      {switchable && (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="streak-reminder-title"
          aria-describedby="streak-reminder-description"
          disabled={busy}
          onClick={() => void (on ? disable() : enable())}
          className="relative mt-1 h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
          style={{
            backgroundColor: on ? "var(--qmu-brand)" : "var(--qmu-surface-3)",
            border: `2px solid ${on ? "var(--qmu-brand-edge)" : "var(--qmu-border-strong)"}`,
          }}
        >
          <span
            aria-hidden="true"
            className={`absolute left-0 top-0.5 h-6 w-6 rounded-full bg-static-white shadow transition-transform motion-reduce:transition-none ${
              on ? "translate-x-6" : "translate-x-0.5"
            }`}
          />
        </button>
      )}
    </section>
  );
}

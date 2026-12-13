"use client";
import Icon from "@/components/ui/Icon";

import { UserData } from "@/types";
import { useI18n } from "@/lib/i18n/provider";

type Props = {
  streakAnimated: boolean;
  userData: UserData | null;
  weekDays: { short: string; weekDay: number; }[];
  streakDaysSet: Set<number>;
};

export default function WeekActivityPanel({ streakAnimated, userData, weekDays, streakDaysSet }: Props) {
  const { t } = useI18n();
  const streak = userData?.streak || 0;

  return (
    <section className="qmu-card p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="qmu-display text-lg font-extrabold" style={{ color: "var(--qmu-fg)" }}>
          {t("profile.weekStreak")}
        </h2>

        <div
          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 ${
            streakAnimated ? "animate-pulse motion-reduce:animate-none" : ""
          }`}
          style={{
            backgroundColor: streak > 0 ? "var(--qmu-warm-soft)" : "var(--qmu-surface-2)",
            color: streak > 0 ? "var(--qmu-warm)" : "var(--qmu-muted)",
            border: `1.5px solid ${streak > 0 ? "var(--qmu-warm-line)" : "var(--qmu-border)"}`,
          }}
        >
          <Icon name="flame" className="h-4 w-4" />
          <span className="qmu-mono text-sm font-bold">{streak}</span>
          <span className="qmu-display text-xs font-extrabold">
            {t("profile.streakDays", { count: streak })}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-2">
        {weekDays.map((day) => {
          const isActive = streakDaysSet.has(day.weekDay);
          return (
            <div key={day.short} className="flex flex-col items-center gap-2">
              <div
                className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full transition-transform ${
                  isActive && streakAnimated ? "animate-bounce motion-reduce:animate-none" : ""
                }`}
                style={
                  isActive
                    ? {
                        backgroundColor: "var(--qmu-warm-solid)",
                        color: "#ffffff",
                        boxShadow: "0 3px 0 var(--qmu-warm-edge)",
                      }
                    : {
                        backgroundColor: "var(--qmu-surface-2)",
                        color: "var(--qmu-muted)",
                        border: "2px solid var(--qmu-border)",
                      }
                }
              >
                <Icon name="flame" className="h-5 w-5" />
              </div>
              <span
                className="qmu-display text-xs font-bold"
                style={{ color: isActive ? "var(--qmu-fg)" : "var(--qmu-muted)" }}
              >
                {day.short}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

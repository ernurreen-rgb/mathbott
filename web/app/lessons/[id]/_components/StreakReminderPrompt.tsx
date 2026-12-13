"use client";

import { useEffect, useRef, useState } from "react";

import Icon from "@/components/ui/Icon";
import { recordReminderPromptEvent, type ReminderPromptAction } from "@/lib/api";
import type { ReminderState } from "@/lib/push-reminders";
import {
  isReminderPromptDue,
  readReminderPromptRecord,
  snoozeReminderPrompt,
  writeReminderPromptRecord,
} from "@/lib/reminder-prompt";
import { useStreakReminder } from "@/lib/use-streak-reminder";
import { useI18n } from "@/lib/i18n/provider";

// enable: the browser can ask for notifications; install: an iPhone or iPad, where Web Push only
// works once QazMath is added to the home screen.
type Offer = "enable" | "install";

function offerFor(state: ReminderState): Offer | null {
  if (state === "install") return "install";
  if (state === "off" && typeof Notification !== "undefined" && Notification.permission === "default") return "enable";
  return null;
}

/**
 * The daily streak reminder, offered on the mini-lesson summary, the moment a student has just kept
 * the streak going. "Кейін" puts it off for a few days (lib/reminder-prompt.ts). What the device
 * could do and what the student chose are recorded, to see how many students can get reminders at all.
 * The switch on /settings stays available either way.
 */
export default function StreakReminderPrompt({ email }: { email: string }) {
  const { state, busy, error, enable } = useStreakReminder(email);
  const { t } = useI18n();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [enabled, setEnabled] = useState(false);
  // The device's state when the summary appeared; turning reminders on changes `state` later.
  const deviceState = useRef<ReminderState | null>(null);

  const report = (action: ReminderPromptAction) => {
    if (deviceState.current) void recordReminderPromptEvent(email, deviceState.current, action);
  };

  useEffect(() => {
    if (state === null || deviceState.current !== null) return;
    deviceState.current = state;
    report("seen");
    const next = offerFor(state);
    if (next && isReminderPromptDue(readReminderPromptRecord(), Date.now())) {
      setOffer(next);
      report("offered");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (enabled) {
    return (
      <p
        role="status"
        className="mt-5 inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold"
        style={{
          backgroundColor: "var(--qmu-success-soft)",
          color: "var(--qmu-success)",
          border: "1.5px solid var(--qmu-success-line)",
        }}
      >
        <Icon name="checkCircle" size={16} /> {t("prompt.enabled")}
      </p>
    );
  }
  if (!offer) return null;

  const snooze = () => {
    writeReminderPromptRecord(snoozeReminderPrompt(readReminderPromptRecord(), Date.now()));
    report("snoozed");
    setOffer(null);
  };

  const turnOn = async () => {
    const ok = await enable();
    report(ok ? "enabled" : "failed");
    setEnabled(ok);
  };

  return (
    <section
      aria-labelledby="streak-reminder-offer-title"
      className="mt-5 w-full max-w-sm rounded-2xl p-4 text-left"
      style={{
        backgroundColor: "var(--qmu-warm-soft)",
        border: "2px solid var(--qmu-warm-line)",
        boxShadow: "0 4px 0 var(--qmu-warm-line)",
      }}
    >
      <div className="flex items-start gap-3">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-static-white"
          style={{
            backgroundColor: "var(--qmu-warm-solid)",
            boxShadow: "0 3px 0 var(--qmu-warm-edge)",
          }}
        >
          <Icon name="bell" className="h-5 w-5" />
        </span>
        <p className="text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
          <span
            id="streak-reminder-offer-title"
            className="qmu-display block text-base font-extrabold"
            style={{ color: "var(--qmu-fg)" }}
          >
            {t("prompt.title")}
          </span>
          {offer === "enable"
            ? t("prompt.askEnable")
            : t("prompt.iosInstall")}
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm font-bold" style={{ color: "var(--qmu-danger)" }}>
          {error}
        </p>
      )}
      <div className="mt-3.5 flex gap-2.5">
        {offer === "enable" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void turnOn()}
            className="qmu-btn-warm h-10 flex-1 px-3 text-sm"
          >
            {t("prompt.enable")}
          </button>
        )}
        <button
          type="button"
          onClick={snooze}
          className="qmu-btn-secondary h-10 flex-1 px-3 text-sm"
        >
          {offer === "enable" ? t("prompt.later") : t("prompt.gotIt")}
        </button>
      </div>
    </section>
  );
}

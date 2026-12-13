"use client";
import Icon from "@/components/ui/Icon";

import Link from "next/link";
import { UserData } from "@/types";
import type { Dispatch, SetStateAction } from "react";
import { useI18n } from "@/lib/i18n/provider";

type Props = {
  userData: UserData | null;
  isEditingNickname: boolean;
  handleSaveNickname: (e: React.FormEvent) => Promise<void>;
  nickname: string;
  setNickname: Dispatch<SetStateAction<string>>;
  saving: boolean;
  setIsEditingNickname: Dispatch<SetStateAction<boolean>>;
  setMessage: Dispatch<SetStateAction<{ type: "success" | "error"; text: string; } | null>>;
  message: { type: "success" | "error"; text: string; } | null;
};

export default function ProfileHeader({
  userData,
  isEditingNickname,
  handleSaveNickname,
  nickname,
  setNickname,
  saving,
  setIsEditingNickname,
  setMessage,
  message,
}: Props) {
  const { t } = useI18n();
  const initial = userData?.nickname?.[0]?.toUpperCase() || userData?.email?.[0]?.toUpperCase() || null;

  return (
    <section className="qmu-card relative mb-6 p-5 sm:p-7">
      {/* Settings gear button — always accessible in top-right corner */}
      <Link
        href="/settings"
        title={t("settings.title")}
        aria-label={t("settings.title")}
        className="qmu-tactile absolute right-4 top-4 sm:right-5 sm:top-5 z-20 inline-flex h-10 w-10 items-center justify-center rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
        style={{
          backgroundColor: "var(--qmu-surface-2)",
          color: "var(--qmu-fg-2)",
          border: "2px solid var(--qmu-border)",
          boxShadow: "0 2px 0 var(--qmu-card-edge)",
        }}
      >
        <Icon name="gear" className="h-5 w-5" />
      </Link>

      {/* pr-12 keeps name / nickname input clear of the settings button */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5 pr-12">
        <div
          className="qmu-display flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full text-2xl sm:text-3xl font-extrabold"
          style={{
            backgroundColor: "var(--qmu-brand-soft)",
            color: "var(--qmu-brand-ink)",
            border: "3px solid var(--qmu-brand)",
            boxShadow: "0 4px 0 var(--qmu-brand-line)",
          }}
        >
          {initial || <Icon name="user" className="h-8 w-8" />}
        </div>

        <div className="min-w-0 flex-1">
          {isEditingNickname ? (
            <form onSubmit={handleSaveNickname} className="space-y-2.5 max-w-md">
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder={t("profile.nicknamePlaceholder")}
                maxLength={50}
                className="w-full rounded-2xl px-4 py-2.5 text-lg font-bold outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)]"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  color: "var(--qmu-fg)",
                  border: "2px solid var(--qmu-brand)",
                }}
                autoFocus
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  aria-label={t("profile.saveNickname")}
                  disabled={saving || !nickname.trim() || nickname.trim() === (userData?.nickname || "")}
                  className="qmu-btn-primary px-4 py-2 text-sm inline-flex items-center justify-center gap-1.5"
                >
                  {saving ? "..." : <Icon name="check" size={16} />}
                </button>
                <button
                  type="button"
                  aria-label={t("profile.cancelEdit")}
                  onClick={() => {
                    setIsEditingNickname(false);
                    setNickname(userData?.nickname || "");
                    setMessage(null);
                  }}
                  className="qmu-btn-secondary px-4 py-2 text-sm inline-flex items-center justify-center"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight break-words"
                style={{ color: "var(--qmu-fg)" }}
              >
                {userData?.nickname || userData?.email || t("profile.user")}
              </h1>
              <button
                type="button"
                onClick={() => {
                  setIsEditingNickname(true);
                  setNickname(userData?.nickname || "");
                  setMessage(null);
                }}
                className="qmu-tactile inline-flex h-8 w-8 items-center justify-center rounded-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
                style={{
                  backgroundColor: "var(--qmu-surface-2)",
                  color: "var(--qmu-muted)",
                  border: "1.5px solid var(--qmu-border)",
                }}
                title={t("profile.changeNickname")}
                aria-label={t("profile.changeNickname")}
              >
                <Icon name="edit" className="h-4 w-4" />
              </button>
            </div>
          )}

          {userData?.email && (
            <p className="mt-1 text-sm font-semibold break-words" style={{ color: "var(--qmu-muted)" }}>
              {userData.email}
            </p>
          )}

          {message && (
            <div
              role="status"
              className="mt-2.5 inline-flex items-center rounded-xl px-3 py-1.5 text-xs font-bold"
              style={
                message.type === "success"
                  ? {
                      backgroundColor: "var(--qmu-success-soft)",
                      color: "var(--qmu-success)",
                      border: "1.5px solid var(--qmu-success-line)",
                    }
                  : {
                      backgroundColor: "var(--qmu-danger-soft)",
                      color: "var(--qmu-danger)",
                      border: "1.5px solid var(--qmu-danger-line)",
                    }
              }
            >
              {message.text}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

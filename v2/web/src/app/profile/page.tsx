"use client";

import { useMutation } from "@tanstack/react-query";
import { LogOut, Moon, Sun } from "lucide-react";
import React, { useEffect, useState } from "react";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

export default function ProfilePage() {
  const { t, user, authLoading, locale, setLocale, theme, toggleTheme, logout, refreshAuth } = useApp();
  const [nickname, setNickname] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [devEmail, setDevEmail] = useState("");
  const [devLoginError, setDevLoginError] = useState<string | null>(null);
  const isDevMode = process.env.NODE_ENV !== "production";

  useEffect(() => {
    if (user?.nickname) {
      setNickname(user.nickname);
    }
  }, [user?.nickname]);

  const devLoginMutation = useMutation({
    mutationFn: async (email: string) => {
      const { data, error } = await apiClient.POST("/api/v2/auth/dev-login", {
        body: { email },
      });
      if (error || !data) throw new Error("Dev login failed");
      return data;
    },
    onSuccess: async () => {
      setDevLoginError(null);
      await refreshAuth();
    },
    onError: () => {
      setDevLoginError("Dev login error");
    },
  });

  const saveNickMutation = useMutation({
    mutationFn: async (nextNick: string) => {
      const { data, error } = await apiClient.PATCH("/api/v2/users/me/nickname", {
        body: { nickname: nextNick },
      });
      if (error || !data) throw new Error("Failed to save nickname");
      return data;
    },
    onSuccess: async () => {
      setSavedNotice(true);
      await refreshAuth();
      window.setTimeout(() => setSavedNotice(false), 2000);
    },
  });

  if (authLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{t.profile.title}</h1>

      {!user ? (
        <div className="qmu-card p-8 text-center space-y-4">
          <p className="text-sm text-qmu-muted">{t.auth.signInPromptBody}</p>
          <a href="/api/v2/auth/google/start?next=/profile" className="qmu-btn-primary">
            {t.auth.signInGoogle}
          </a>
          {isDevMode && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (devEmail.trim()) devLoginMutation.mutate(devEmail.trim());
              }}
              className="mx-auto mt-4 max-w-sm space-y-2 border-t border-qmu-border pt-4 text-left"
            >
              <label htmlFor="dev-email" className="block text-xs font-bold text-qmu-muted">
                Dev login (local only)
              </label>
              <div className="flex gap-2">
                <input
                  id="dev-email"
                  type="email"
                  required
                  value={devEmail}
                  onChange={(e) => setDevEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="flex-1 rounded-xl border border-qmu-border bg-qmu-surface-2 px-3 py-2 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={devLoginMutation.isPending || !devEmail.trim()}
                  className="qmu-btn-secondary"
                >
                  {devLoginMutation.isPending ? t.common.loading : "Dev Login"}
                </button>
              </div>
              {devLoginError && <p className="text-xs font-bold text-qmu-danger">{devLoginError}</p>}
            </form>
          )}
        </div>
      ) : (
        <div className="qmu-card p-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-bold text-qmu-muted">{t.profile.email}</p>
              <p className="mt-1 font-mono text-sm font-semibold">{user.email}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-qmu-muted">{t.profile.role}</p>
              <p className="mt-1 text-sm font-bold">{user.admin_role || t.profile.studentRole}</p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (nickname.trim()) saveNickMutation.mutate(nickname.trim());
            }}
            className="space-y-2 border-t border-qmu-border pt-4"
          >
            <label htmlFor="nickname" className="block text-xs font-bold text-qmu-muted">
              {t.profile.nickname}
            </label>
            <div className="flex gap-2">
              <input
                id="nickname"
                type="text"
                maxLength={40}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder={t.profile.nicknamePlaceholder}
                className="flex-1 rounded-xl border border-qmu-border bg-qmu-surface-2 px-3.5 py-2.5 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none"
              />
              <button
                type="submit"
                disabled={saveNickMutation.isPending || !nickname.trim()}
                className="qmu-btn-primary"
              >
                {saveNickMutation.isPending ? t.common.saving : savedNotice ? t.common.saved : t.common.save}
              </button>
            </div>
          </form>

          <div className="flex justify-end border-t border-qmu-border pt-4">
            <button
              type="button"
              onClick={() => void logout()}
              className="qmu-btn-secondary text-qmu-danger hover:border-qmu-danger-line"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.auth.signOut}</span>
            </button>
          </div>
        </div>
      )}

      {/* Language & Theme preferences (available even for guests) */}
      <div className="qmu-card p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm font-bold">{t.profile.language}</span>
          <div className="flex gap-2">
            {(["kk", "ru"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLocale(lang)}
                className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                  locale === lang
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "border border-qmu-border bg-qmu-surface-2 text-qmu-fg-2"
                }`}
              >
                {lang === "kk" ? "Қазақша" : "Русский"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-qmu-border pt-4">
          <span className="text-sm font-bold">{t.profile.theme}</span>
          <button type="button" onClick={toggleTheme} className="qmu-btn-secondary">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span>{theme === "dark" ? t.profile.light : t.profile.dark}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

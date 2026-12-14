"use client";

import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiClient, type ApiSchemas } from "@/lib/api/client";
import { MESSAGES, type Locale, type Messages } from "@/lib/i18n/messages";

type Theme = "light" | "dark";
type UserProfile = ApiSchemas["UserProfileResponse"];

interface AppContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: Messages;
  theme: Theme;
  toggleTheme: () => void;
  user: UserProfile | null;
  authLoading: boolean;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function AppContextBridge({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [locale, setLocaleState] = useState<Locale>("kk");
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    try {
      const savedLocale = window.localStorage.getItem("qm_locale");
      if (savedLocale === "kk" || savedLocale === "ru") {
        setLocaleState(savedLocale);
      }
      const attrTheme = document.documentElement.getAttribute("data-theme");
      if (attrTheme === "dark" || attrTheme === "light") {
        setTheme(attrTheme);
      }
    } catch {
      // Storage disabled in restricted contexts
    }
  }, []);

  const authQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/auth/me");
      if (error || !data) {
        return { authenticated: false, user: null };
      }
      return data;
    },
    staleTime: 60_000,
    retry: false,
  });

  const user = authQuery.data?.authenticated ? (authQuery.data.user ?? null) : null;

  // Sync locale from server profile once authenticated
  useEffect(() => {
    if (user?.locale === "kk" || user?.locale === "ru") {
      setLocaleState(user.locale);
      try {
        window.localStorage.setItem("qm_locale", user.locale);
      } catch {
        // ignore
      }
    }
  }, [user?.locale]);

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next);
      try {
        window.localStorage.setItem("qm_locale", next);
      } catch {
        // ignore
      }
      if (user) {
        void apiClient.PATCH("/api/v2/users/me/locale", { body: { locale: next } });
      }
    },
    [user],
  );

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {
        window.localStorage.setItem("qm_theme", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const logout = useCallback(async () => {
    await apiClient.POST("/api/v2/auth/logout");
    queryClient.clear();
    await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
  }, [queryClient]);

  const refreshAuth = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
  }, [queryClient]);

  const value = useMemo<AppContextValue>(
    () => ({
      locale,
      setLocale,
      t: MESSAGES[locale],
      theme,
      toggleTheme,
      user,
      authLoading: authQuery.isLoading,
      logout,
      refreshAuth,
    }),
    [locale, setLocale, theme, toggleTheme, user, authQuery.isLoading, logout, refreshAuth],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AppContextBridge>{children}</AppContextBridge>
    </QueryClientProvider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used inside <Providers>");
  }
  return ctx;
}

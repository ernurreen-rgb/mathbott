"use client";

import {
  BookOpen,
  ClipboardCheck,
  Flame,
  Home,
  Map,
  Moon,
  RotateCcw,
  Sun,
  User as UserIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import { useApp } from "@/components/Providers";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { locale, setLocale, t, theme, toggleTheme, user, authLoading } = useApp();

  const navItems = [
    { href: "/", label: t.nav.home, icon: Home, exact: true },
    { href: "/modules", label: t.nav.modules, icon: BookOpen, exact: false },
    { href: "/exams", label: t.nav.exams, icon: ClipboardCheck, exact: false },
    { href: "/mastery", label: t.nav.mastery, icon: Map, exact: false },
    { href: "/review", label: t.nav.review, icon: RotateCcw, exact: false },
    { href: "/profile", label: t.nav.profile, icon: UserIcon, exact: false },
  ];

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-screen bg-qmu-page text-qmu-fg pb-20 md:pb-8">
      <header className="sticky top-0 z-30 border-b border-qmu-border bg-qmu-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2 font-display text-xl font-extrabold tracking-tight">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge">
                Q
              </span>
              <span>{t.brand}</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href, item.exact);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition ${
                      active
                        ? "bg-qmu-brand-soft text-qmu-brand-ink"
                        : "text-qmu-fg-2 hover:bg-qmu-surface-2 hover:text-qmu-fg"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {user && (
              <div
                className="hidden items-center gap-1.5 rounded-xl border border-qmu-warm-line bg-qmu-warm-soft px-3 py-1.5 text-sm font-extrabold text-qmu-warm sm:flex"
                title={t.dashboard.streakLabel}
              >
                <Flame className="h-4 w-4" />
                <span>{user.streak}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setLocale(locale === "kk" ? "ru" : "kk")}
              className="rounded-xl border border-qmu-border bg-qmu-surface-2 px-2.5 py-1.5 text-xs font-extrabold uppercase text-qmu-fg hover:bg-qmu-surface-3"
              aria-label="Switch language"
            >
              {locale === "kk" ? "ҚАЗ" : "РУС"}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-qmu-border bg-qmu-surface-2 text-qmu-fg hover:bg-qmu-surface-3"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {!authLoading && !user && (
              <a
                href={`/api/v2/auth/google/start?next=${encodeURIComponent(pathname || "/")}`}
                className="qmu-btn-primary text-xs sm:text-sm"
              >
                {t.auth.signInGoogle}
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>

      {/* Mobile bottom tab bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-qmu-border bg-qmu-surface/95 backdrop-blur md:hidden">
        <div className="grid grid-cols-6 gap-1 px-1 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href, item.exact);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[11px] font-bold ${
                  active ? "text-qmu-brand-ink" : "text-qmu-muted"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

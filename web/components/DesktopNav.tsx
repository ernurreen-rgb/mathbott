"use client";
import Icon from "@/components/ui/Icon";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { useIsAdmin } from "@/lib/use-is-admin";
import { useI18n } from "@/lib/i18n/provider";
import { useDesktopNav } from "@/lib/desktop-nav-context";

interface DesktopNavProps {
  currentPage?: "modules" | "profile" | "admin" | "trial-test" | "achievements" | "quizzes" | "constructor";
}

function SidebarIcon({ className = "w-5 h-5" }: { className?: string }) {
  return <Icon name="sidebar" className={className} />;
}

export default function DesktopNav(_props: DesktopNavProps) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { t } = useI18n();
  const isAdmin = useIsAdmin(session?.user?.email);
  const { isCollapsed, toggleNav } = useDesktopNav();

  // Admin and task-builder keep the legacy palette & chrome untouched.
  const isLegacyArea = Boolean(
    pathname?.startsWith("/admin") || pathname?.startsWith("/task-builder")
  );

  const navItems = [
    {
      id: "modules",
      label: t("nav.modules"),
      href: "/modules",
      icon: <Icon name="book" className="w-5 h-5" />,
    },
    {
      id: "trial-test",
      label: t("nav.trialTest"),
      href: "/trial-test",
      icon: <Icon name="test" className="w-5 h-5" />,
    },
    {
      id: "quizzes",
      label: t("nav.quizzes"),
      href: "/quizzes",
      icon: <Icon name="quiz" className="w-5 h-5" />,
    },
    {
      id: "constructor",
      label: t("nav.constructor"),
      href: "/task-builder",
      icon: <Icon name="layers" className="w-5 h-5" />,
    },
    {
      id: "profile",
      label: t("nav.profile"),
      href: "/profile",
      icon: <Icon name="user" className="w-5 h-5" />,
    },
  ];

  if (isAdmin) {
    navItems.push({
      id: "admin",
      label: t("nav.admin"),
      href: "/admin/",
      icon: <Icon name="shield" className="w-5 h-5" />,
    });
  }

  const isNavItemActive = (item: (typeof navItems)[number]) =>
    pathname === item.href ||
    (item.id === "modules" && (pathname?.startsWith("/modules/") || pathname?.startsWith("/lessons"))) ||
    (item.id === "quizzes" && (pathname?.startsWith("/quizzes/") || pathname?.startsWith("/quiz/"))) ||
    // /settings and /achievements open from the profile and have no nav item of their own.
    (item.href === "/profile" &&
      (pathname?.startsWith("/profile") ||
        pathname?.startsWith("/settings") ||
        pathname?.startsWith("/achievements"))) ||
    (item.id === "admin" && pathname?.startsWith("/admin")) ||
    (item.href === "/trial-test" && pathname?.startsWith("/trial-test")) ||
    (item.id === "constructor" && pathname?.startsWith("/task-builder"));

  if (isLegacyArea) {
    return (
      <nav
        className={`hidden md:flex fixed left-0 top-0 h-full bg-white/95 backdrop-blur-md border-r border-gray-200/80 shadow-sm z-30 flex-col py-3 select-none transition-[width] duration-300 ease-in-out motion-reduce:transition-none ${
          isCollapsed ? "w-16" : "w-64"
        }`}
        role="navigation"
        aria-label={t("nav.mainAria")}
      >
        {!isCollapsed ? (
          <div className="flex items-center justify-between px-4 pb-3 mb-2 border-b border-gray-200/40">
            <Link
              href="/modules"
              className="flex items-center gap-2.5 group focus:outline-none focus:ring-2 focus:ring-purple-500 rounded-lg"
            >
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white font-black text-xs shadow-sm group-hover:scale-105 transition-transform flex-shrink-0">
                QM
              </div>
              <span className="font-extrabold text-gray-800 text-base tracking-tight group-hover:text-purple-600 transition-colors whitespace-nowrap">
                QazMath
              </span>
            </Link>
            <div className="relative group">
              <button
                type="button"
                onClick={toggleNav}
                aria-label={t("nav.collapseAria")}
                title={`${t("nav.collapse")} (Ctrl+B)`}
                className="p-1.5 rounded-xl bg-white/70 hover:bg-purple-100 text-gray-500 hover:text-purple-700 border border-gray-200/60 shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <SidebarIcon className="w-5 h-5" />
              </button>
              <div className="pointer-events-none absolute right-0 top-full mt-2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gray-900/95 text-white text-xs font-medium shadow-xl whitespace-nowrap z-50">
                <div className="absolute bottom-full right-3 border-4 border-transparent border-b-gray-900/95" />
                <span>{t("nav.collapse")}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-gray-800 text-[10px] font-mono text-gray-300 border border-gray-700">
                  Ctrl+B
                </kbd>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex justify-center px-2 pb-3 mb-2 border-b border-gray-200/40">
            <div className="relative group">
              <button
                type="button"
                onClick={toggleNav}
                aria-label={t("nav.expandAria")}
                title={`${t("nav.expand")} (Ctrl+B)`}
                className="relative flex items-center justify-center w-10 h-10 rounded-xl hover:bg-purple-100/80 transition-all focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white font-black text-xs shadow-sm transition-all duration-200 group-hover:opacity-0 group-hover:scale-75">
                  QM
                </div>
                <div className="absolute inset-0 flex items-center justify-center text-gray-600 group-hover:text-purple-700 opacity-0 group-hover:opacity-100 scale-75 group-hover:scale-100 transition-all duration-200">
                  <SidebarIcon className="w-5 h-5" />
                </div>
              </button>
              <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gray-900/95 text-white text-xs font-medium shadow-xl whitespace-nowrap z-50">
                <div className="absolute right-full top-1/2 -translate-y-1/2 border-4 border-transparent border-r-gray-900/95" />
                <span>{t("nav.expand")}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-gray-800 text-[10px] font-mono text-gray-300 border border-gray-700">
                  Ctrl+B
                </kbd>
              </div>
            </div>
          </div>
        )}

        <div
          className={`flex flex-col gap-2 flex-1 ${
            isCollapsed ? "px-2 items-center overflow-visible" : "px-4 overflow-y-auto"
          }`}
        >
          {navItems.map((item) => {
            const isActive = isNavItemActive(item);
            if (isCollapsed) {
              return (
                <div key={item.id} className="relative group">
                  <Link
                    href={item.href}
                    aria-label={item.label}
                    aria-current={isActive ? "page" : undefined}
                    className={`w-10 h-10 flex items-center justify-center rounded-xl transition-all focus:outline-none focus:ring-2 focus:ring-purple-500 ${
                      isActive
                        ? "bg-indigo-100 text-indigo-700 ring-1 ring-inset ring-indigo-200/70"
                        : "text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                    }`}
                  >
                    <div className="flex-shrink-0" aria-hidden="true">
                      {item.icon}
                    </div>
                  </Link>
                  <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center px-3 py-1.5 rounded-lg bg-gray-900/95 text-white text-xs font-medium shadow-xl whitespace-nowrap z-50">
                    <div className="absolute right-full top-1/2 -translate-y-1/2 border-4 border-transparent border-r-gray-900/95" />
                    <span>{item.label}</span>
                  </div>
                </div>
              );
            }
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl transition-all focus:outline-none focus:ring-2 focus:ring-purple-500 ${
                  isActive
                    ? "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/70"
                    : "text-slate-600 hover:bg-slate-100 hover:text-indigo-700"
                }`}
              >
                <div className="flex-shrink-0" aria-hidden="true">
                  {item.icon}
                </div>
                <span className="font-semibold">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    );
  }

  // Student UI — "Қарқын" (Spatial Play) sidebar
  return (
    <nav
      className={`qmu-page hidden md:flex fixed left-0 top-0 h-full z-30 flex-col py-4 select-none transition-[width] duration-300 ease-in-out motion-reduce:transition-none ${
        isCollapsed ? "w-16" : "w-64"
      }`}
      style={{
        backgroundColor: "var(--qmu-surface)",
        borderRight: "2px solid var(--qmu-border)",
      }}
      role="navigation"
      aria-label={t("nav.mainAria")}
    >
      {/* Header */}
      {!isCollapsed ? (
        <div
          className="flex items-center justify-between px-4 pb-4 mb-3"
          style={{ borderBottom: "2px solid var(--qmu-border)" }}
        >
          <Link
            href="/modules"
            className="flex items-center gap-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)] rounded-xl"
          >
            <div
              className="qmu-display qmu-tactile w-9 h-9 rounded-2xl flex items-center justify-center font-extrabold text-xs shrink-0"
              style={{
                backgroundColor: "var(--qmu-brand)",
                color: "var(--qmu-brand-fg)",
                boxShadow: "0 3px 0 var(--qmu-brand-edge)",
              }}
            >
              QM
            </div>
            <span
              className="qmu-display font-extrabold text-lg whitespace-nowrap"
              style={{ color: "var(--qmu-fg)" }}
            >
              QazMath
            </span>
          </Link>
          <div className="relative group">
            <button
              type="button"
              onClick={toggleNav}
              aria-label={t("nav.collapseAria")}
              title={`${t("nav.collapse")} (Ctrl+B)`}
              className="qmu-tactile p-1.5 rounded-xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
              style={{
                backgroundColor: "var(--qmu-surface-2)",
                color: "var(--qmu-muted)",
                border: "1.5px solid var(--qmu-border)",
              }}
            >
              <SidebarIcon className="w-5 h-5" />
            </button>
            <div className="pointer-events-none absolute right-0 top-full mt-2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141824] text-static-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
              <span>{t("nav.collapse")}</span>
              <kbd className="qmu-mono px-1.5 py-0.5 rounded bg-static-white/15 text-[10px]">
                Ctrl+B
              </kbd>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="flex justify-center px-2 pb-4 mb-3"
          style={{ borderBottom: "2px solid var(--qmu-border)" }}
        >
          <div className="relative group">
            <button
              type="button"
              onClick={toggleNav}
              aria-label={t("nav.expandAria")}
              title={`${t("nav.expand")} (Ctrl+B)`}
              className="relative flex items-center justify-center w-10 h-10 rounded-2xl transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
              style={{ backgroundColor: "var(--qmu-surface-2)" }}
            >
              <div
                className="qmu-display w-9 h-9 rounded-2xl flex items-center justify-center font-extrabold text-xs transition-all duration-200 group-hover:opacity-0 group-hover:scale-75"
                style={{
                  backgroundColor: "var(--qmu-brand)",
                  color: "var(--qmu-brand-fg)",
                  boxShadow: "0 3px 0 var(--qmu-brand-edge)",
                }}
              >
                QM
              </div>
              <div
                className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 scale-75 group-hover:scale-100 transition-all duration-200"
                style={{ color: "var(--qmu-brand-ink)" }}
              >
                <SidebarIcon className="w-5 h-5" />
              </div>
            </button>
            <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141824] text-static-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
              <span>{t("nav.expand")}</span>
              <kbd className="qmu-mono px-1.5 py-0.5 rounded bg-static-white/15 text-[10px]">
                Ctrl+B
              </kbd>
            </div>
          </div>
        </div>
      )}

      {/* Nav items */}
      <div
        className={`flex flex-col gap-1.5 flex-1 ${
          isCollapsed ? "px-2 items-center overflow-visible" : "px-3.5 overflow-y-auto"
        }`}
      >
        {navItems.map((item) => {
          const isActive = isNavItemActive(item);

          if (isCollapsed) {
            return (
              <div key={item.id} className="relative group">
                <Link
                  href={item.href}
                  aria-label={item.label}
                  aria-current={isActive ? "page" : undefined}
                  className="w-11 h-11 flex items-center justify-center rounded-2xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
                  style={{
                    backgroundColor: isActive ? "var(--qmu-brand-soft)" : "transparent",
                    color: isActive ? "var(--qmu-brand-ink)" : "var(--qmu-muted)",
                    border: isActive ? "2px solid var(--qmu-brand-line)" : "2px solid transparent",
                  }}
                >
                  <span className="shrink-0" aria-hidden="true">
                    {item.icon}
                  </span>
                </Link>
                <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center px-3 py-1.5 rounded-xl bg-[#141824] text-static-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
                  <span>{item.label}</span>
                </div>
              </div>
            );
          }

          return (
            <Link
              key={item.id}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl font-bold text-[15px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)] hover:bg-[var(--qmu-surface-2)]"
              style={{
                backgroundColor: isActive ? "var(--qmu-brand-soft)" : undefined,
                color: isActive ? "var(--qmu-brand-ink)" : "var(--qmu-muted)",
                border: isActive ? "2px solid var(--qmu-brand-line)" : "2px solid transparent",
              }}
            >
              <span className="shrink-0" aria-hidden="true">
                {item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

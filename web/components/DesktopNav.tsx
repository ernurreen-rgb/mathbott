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

  return (
    <nav
      className={`qmu-page hidden md:flex fixed left-0 top-0 h-full z-30 flex-col py-4 select-none bg-qmu-surface border-r-2 border-qmu-border transition-[width] duration-300 ease-in-out motion-reduce:transition-none ${
        isCollapsed ? "w-16" : "w-64"
      }`}
      role="navigation"
      aria-label={t("nav.mainAria")}
    >
      {/* Header */}
      {!isCollapsed ? (
        <div className="flex items-center justify-between px-4 pb-4 mb-3 border-b-2 border-qmu-border">
          <Link
            href="/modules"
            className="flex items-center gap-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand rounded-xl"
          >
            <div className="qmu-display qmu-tactile w-9 h-9 rounded-2xl flex items-center justify-center font-extrabold text-xs shrink-0 bg-qmu-brand text-qmu-brand-fg shadow-[0_3px_0_var(--qmu-brand-edge)]">
              QM
            </div>
            <span className="qmu-display font-extrabold text-lg text-qmu-fg whitespace-nowrap">
              QazMath
            </span>
          </Link>
          <div className="relative group">
            <button
              type="button"
              onClick={toggleNav}
              aria-label={t("nav.collapseAria")}
              title={`${t("nav.collapse")} (Ctrl+B)`}
              className="qmu-tactile p-1.5 rounded-xl bg-qmu-surface-2 text-qmu-muted border-2 border-qmu-border hover:text-qmu-fg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand"
            >
              <SidebarIcon className="w-5 h-5" />
            </button>
            <div className="pointer-events-none absolute right-0 top-full mt-2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141824] text-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
              <span>{t("nav.collapse")}</span>
              <kbd className="qmu-mono px-1.5 py-0.5 rounded bg-white/15 text-[10px]">
                Ctrl+B
              </kbd>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex justify-center px-2 pb-4 mb-3 border-b-2 border-qmu-border">
          <div className="relative group">
            <button
              type="button"
              onClick={toggleNav}
              aria-label={t("nav.expandAria")}
              title={`${t("nav.expand")} (Ctrl+B)`}
              className="relative flex items-center justify-center w-10 h-10 rounded-2xl bg-qmu-surface-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand"
            >
              <div className="qmu-display w-9 h-9 rounded-2xl flex items-center justify-center font-extrabold text-xs bg-qmu-brand text-qmu-brand-fg shadow-[0_3px_0_var(--qmu-brand-edge)] transition-all duration-200 group-hover:opacity-0 group-hover:scale-75">
                QM
              </div>
              <div className="absolute inset-0 flex items-center justify-center text-qmu-brand-ink opacity-0 group-hover:opacity-100 scale-75 group-hover:scale-100 transition-all duration-200">
                <SidebarIcon className="w-5 h-5" />
              </div>
            </button>
            <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141824] text-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
              <span>{t("nav.expand")}</span>
              <kbd className="qmu-mono px-1.5 py-0.5 rounded bg-white/15 text-[10px]">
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
                  className={`w-11 h-11 flex items-center justify-center rounded-2xl border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand ${
                    isActive
                      ? "bg-qmu-brand-soft text-qmu-brand-ink border-qmu-brand-line"
                      : "bg-transparent text-qmu-muted border-transparent hover:bg-qmu-surface-2 hover:text-qmu-fg"
                  }`}
                >
                  <span className="shrink-0" aria-hidden="true">
                    {item.icon}
                  </span>
                </Link>
                <div className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center px-3 py-1.5 rounded-xl bg-[#141824] text-white text-xs font-semibold shadow-xl whitespace-nowrap z-50">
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
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl border-2 font-bold text-[15px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand ${
                isActive
                  ? "bg-qmu-brand-soft text-qmu-brand-ink border-qmu-brand-line"
                  : "text-qmu-muted border-transparent hover:bg-qmu-surface-2 hover:text-qmu-fg"
              }`}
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

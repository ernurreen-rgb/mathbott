"use client";
import Icon from "@/components/ui/Icon";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { useIsAdmin } from "@/lib/use-is-admin";
import { useI18n } from "@/lib/i18n/provider";

interface MobileNavProps {
  currentPage?: "modules" | "profile" | "admin" | "trial-test" | "achievements" | "quizzes" | "constructor";
}

export default function MobileNav({ currentPage }: MobileNavProps) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { t } = useI18n();
  const isAdmin = useIsAdmin(session?.user?.email);

  // Admin and task-builder keep the legacy mobile bar untouched.
  const isLegacyArea = Boolean(
    currentPage === "admin" ||
      currentPage === "constructor" ||
      pathname?.startsWith("/admin") ||
      pathname?.startsWith("/task-builder")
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

  // Only admins get the admin panel link
  if (isAdmin) {
    navItems.push({
      id: "admin",
      label: t("nav.admin"),
      href: "/admin/",
      icon: <Icon name="shield" className="w-5 h-5" />,
    });
  }

  const gridCols =
    navItems.length >= 6
      ? "grid-cols-6"
      : navItems.length === 5
      ? "grid-cols-5"
      : navItems.length === 4
      ? "grid-cols-4"
      : "grid-cols-3";

  const isNavItemActive = (item: (typeof navItems)[number]) =>
    currentPage === item.id ||
    pathname === item.href ||
    (item.id === "modules" && (pathname?.startsWith("/modules/") || pathname?.startsWith("/lessons"))) ||
    (item.id === "quizzes" && (pathname?.startsWith("/quizzes/") || pathname?.startsWith("/quiz/"))) ||
    // /settings and /achievements open from the profile and have no nav item of their own.
    (item.id === "profile" &&
      (pathname?.startsWith("/profile") ||
        pathname?.startsWith("/settings") ||
        pathname?.startsWith("/achievements"))) ||
    (item.id === "admin" && pathname?.startsWith("/admin")) ||
    (item.href === "/trial-test" && pathname?.startsWith("/trial-test")) ||
    (item.id === "constructor" && pathname?.startsWith("/task-builder"));

  if (isLegacyArea) {
    return (
      <nav
        className="fixed bottom-0 left-0 right-0 glass border-t border-white/30 pb-[env(safe-area-inset-bottom)] shadow-2xl md:hidden z-50"
        role="navigation"
        aria-label={t("nav.mobileAria")}
      >
        <div className={`grid ${gridCols} h-16`}>
          {navItems.map((item) => {
            const isActive = isNavItemActive(item);
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                className={`flex flex-col items-center justify-center gap-1 transition-all focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 rounded-t-lg ${
                  isActive
                    ? "text-indigo-700 bg-indigo-50 font-bold"
                    : "text-slate-500 hover:text-indigo-700 hover:bg-slate-50"
                }`}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span
                  className={`w-full truncate px-0.5 text-center font-medium leading-tight ${
                    navItems.length >= 6 ? "text-[10px]" : "text-xs"
                  }`}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    );
  }

  // Student UI — "Қарқын" floating rounded dock
  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-50 px-2.5 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden pointer-events-none"
      style={{
        background: "linear-gradient(to top, var(--qmu-page) 68%, transparent)",
      }}
    >
      <nav
        className="qmu-page pointer-events-auto rounded-2xl p-1.5"
        style={{
          backgroundColor: "var(--qmu-surface)",
          border: "2px solid var(--qmu-border)",
          boxShadow: "0 4px 0 var(--qmu-card-edge), 0 12px 28px rgba(15, 20, 32, 0.14)",
        }}
        role="navigation"
        aria-label={t("nav.mobileAria")}
      >
        <div className={`grid ${gridCols} gap-0.5`}>
          {navItems.map((item) => {
            const isActive = isNavItemActive(item);
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                className="flex flex-col items-center justify-center gap-1 py-1.5 px-0.5 rounded-xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qmu-brand)]"
                style={{
                  backgroundColor: isActive ? "var(--qmu-brand-soft)" : "transparent",
                  color: isActive ? "var(--qmu-brand-ink)" : "var(--qmu-muted)",
                }}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span
                  className={`w-full truncate text-center font-extrabold leading-none ${
                    navItems.length >= 6 ? "text-[9.5px]" : "text-[10.5px]"
                  }`}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

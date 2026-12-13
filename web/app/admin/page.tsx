"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import DesktopNav from "@/components/DesktopNav";
import Icon, { type IconName } from "@/components/ui/Icon";
import MobileNav from "@/components/MobileNav";
import { checkAdminStatus } from "@/lib/api";
import { isAllowedForPage, type AdminPageKey } from "@/lib/admin-access";
import { showToast } from "@/lib/toast";
import { trViewer } from "@/lib/i18n/translate";
import type { AdminCheckResponse } from "@/types";

type AdminCardConfig = {
  title: string;
  href: string;
  icon: IconName;
  section: AdminPageKey;
};

export default function AdminPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [adminCheck, setAdminCheck] = useState<AdminCheckResponse | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);

  useEffect(() => {
    const sessionEmail = session?.user?.email;
    if (status === "loading") return;
    if (!sessionEmail) {
      router.push("/");
      return;
    }

    let cancelled = false;
    setAccessLoading(true);

    void (async () => {
      const { data, error } = await checkAdminStatus(sessionEmail);
      if (cancelled) return;

      if (error || !data?.is_admin) {
        showToast.error(trViewer("common.noAccess"));
        router.push("/");
        setAdminCheck(null);
        setAccessLoading(false);
        return;
      }

      setAdminCheck(data);
      setAccessLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [session?.user?.email, status, router]);

  const cards = useMemo<AdminCardConfig[]>(
    () => [
      {
        title: "CMS",
        href: "/admin/cms",
        icon: "layers",
        section: "content",
      },
      {
        title: "Статистика",
        href: "/admin/statistics",
        icon: "chart",
        section: "review",
      },
      {
        title: "Қателер талдауы",
        href: "/admin/mistakes",
        icon: "target",
        section: "any",
      },
      {
        title: "Хабарламалар",
        href: "/admin/reports",
        icon: "report",
        section: "review",
      },
      {
        title: "Сынақ тесттері",
        href: "/admin/trial-tests",
        icon: "test",
        section: "content",
      },
      {
        title: "Банк",
        href: "/admin/bank",
        icon: "folder",
        section: "content",
      },
      {
        title: "Банк сапасы",
        href: "/admin/bank/quality",
        icon: "compass",
        section: "content",
      },
      {
        title: "Банк аудиті",
        href: "/admin/bank/audit",
        icon: "audit",
        section: "review",
      },
      {
        title: "Өндіріс денсаулығы",
        href: "/admin/ops",
        icon: "support",
        section: "review",
      },
      {
        title: "Хабарландырулар",
        href: "/admin/announcements",
        icon: "bell",
        section: "review",
      },
      {
        title: "Рөлдерді басқару",
        href: "/admin/roles",
        icon: "shield",
        section: "super",
      },
      {
        title: "Нұсқаулар",
        href: "/admin/guides",
        icon: "book",
        section: "content",
      },
    ],
    []
  );

  const visibleCards = useMemo(() => {
    const role = adminCheck?.role ?? null;
    return cards.filter((card) => isAllowedForPage(card.section, role));
  }, [cards, adminCheck?.role]);

  const rowCount = Math.max(1, Math.ceil(visibleCards.length / 3));
  const rowCountClass = rowCount <= 3 ? "md:grid-rows-3" : "md:grid-rows-4";

  if (status === "loading" || accessLoading) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="qmu-display text-lg font-bold text-qmu-muted">Жүктелуде...</div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen md:h-screen md:max-h-screen md:overflow-hidden pb-24 md:pb-0 relative flex flex-col">
      <DesktopNav />
      <MobileNav currentPage="admin" />
      <main className="md:ml-64 flex-1 flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-5 lg:py-6 relative z-10 min-h-0">
        <div className="w-full max-w-6xl mx-auto flex-1 flex flex-col min-h-0">
          <div className="mb-4 lg:mb-5 shrink-0">
            <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg mb-1">
              Әкімші панелі
            </h1>
            <p className="text-xs sm:text-sm font-semibold text-qmu-muted">Платформаны басқару</p>
          </div>

          <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${rowCountClass} gap-3.5 lg:gap-4 flex-1 min-h-0`}>
            {visibleCards.map((card) => (
              <AdminCard
                key={card.href}
                title={card.title}
                href={card.href}
                icon={card.icon}
              />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

function AdminCard({
  title,
  href,
  icon,
}: {
  title: string;
  href: string;
  icon: IconName;
}) {
  return (
    <Link href={href} className="group block h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-qmu-brand rounded-3xl">
      <div className="qmu-card-interactive px-4 sm:px-5 py-3.5 sm:py-4 cursor-pointer h-full flex items-center justify-between gap-3.5">
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
          <div className="flex h-11 w-11 sm:h-12 sm:w-12 lg:h-14 lg:w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-qmu-brand-line bg-qmu-brand-soft text-qmu-brand-ink group-hover:bg-qmu-brand group-hover:text-white group-hover:border-qmu-brand transition-colors">
            <Icon name={icon} size={26} />
          </div>
          <h3 className="qmu-display text-base sm:text-lg font-extrabold text-qmu-fg group-hover:text-qmu-brand-ink transition-colors truncate">
            {title}
          </h3>
        </div>
        <div className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-qmu-muted group-hover:text-qmu-brand-ink group-hover:bg-qmu-brand-soft transition-colors">
          <Icon name="arrowRight" className="w-4 h-4 transform group-hover:translate-x-0.5 transition-transform" />
        </div>
      </div>
    </Link>
  );
}

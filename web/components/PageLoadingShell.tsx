"use client";

import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useI18n } from "@/lib/i18n/provider";

/**
 * Loading state of a student page that has the side and bottom menus: the menus stay in place
 * and the content area shows a neutral outline, so nothing jumps in when the page is ready.
 */
export default function PageLoadingShell({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-8">
      <DesktopNav />
      <MobileNav />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div role="status" aria-label={label || t("common.loading")} className="mx-auto w-full max-w-5xl space-y-5">
          <SkeletonLoader variant="rect" width="42%" height={32} className="rounded-xl" />
          {[0, 1, 2].map((index) => (
            <div key={index} className="qmu-card p-5 space-y-3">
              <SkeletonLoader variant="rect" width="55%" height={20} className="rounded-lg" />
              <SkeletonLoader variant="rect" width="80%" height={14} className="rounded-md" />
              <SkeletonLoader variant="rect" width="35%" height={14} className="rounded-md" />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

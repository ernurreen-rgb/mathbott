"use client";

import { useRef, useState } from "react";
import AuthRedirectScreen from "@/components/AuthRedirectScreen";
import MobileNav from "@/components/MobileNav";
import DesktopNav from "@/components/DesktopNav";
import { API_URL } from "@/lib/constants";
import { showToast } from "@/lib/toast";
import { useRequireAuth } from "@/lib/use-require-auth";
import { useI18n } from "@/lib/i18n/provider";

export default function ExportPage() {
  const { data: session, status } = useRequireAuth();
  const { t } = useI18n();
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);

  if (status === "loading" || !session?.user?.email) {
    return <AuthRedirectScreen loading={status === "loading"} />;
  }

  const handleExport = async (format: "json" | "csv") => {
    if (!session?.user?.email || exportingRef.current) return;

    exportingRef.current = true;
    setExporting(true);
    try {
      const url = `${API_URL}/api/export/user/${encodeURIComponent(session.user.email)}?format=${format}`;
      const response = await fetch(url, {
        cache: "no-store",
        signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(45_000) : undefined,
      });
      
      if (!response.ok) {
        throw new Error(t("export.failed"));
      }

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = `user_data_${session.user.email}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Delay revocation so Safari/iOS WebKit can finish initiating the download.
      setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 10_000);

      showToast.success(t("export.done", { format: format.toUpperCase() }));
    } catch (error: any) {
      showToast.error(error?.message || t("export.error"));
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-12">
      <DesktopNav />
      <MobileNav currentPage="profile" />

      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mx-auto w-full max-w-2xl space-y-5">
          <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
            {t("export.title")}
          </h1>

          <div className="qmu-card p-6 space-y-5">
            <p className="text-sm sm:text-base font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
              {t("export.intro")}
            </p>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={() => handleExport("json")}
                disabled={exporting}
                aria-label={t("export.asFormatAria", { format: "JSON" })}
                className="qmu-btn-primary flex-1 px-6 py-3 text-sm"
              >
                {exporting ? t("export.exporting") : t("export.button", { format: "JSON" })}
              </button>

              <button
                type="button"
                onClick={() => handleExport("csv")}
                disabled={exporting}
                aria-label={t("export.asFormatAria", { format: "CSV" })}
                className="qmu-btn-success flex-1 px-6 py-3 text-sm"
              >
                {exporting ? t("export.exporting") : t("export.button", { format: "CSV" })}
              </button>
            </div>
          </div>

          <div
            className="rounded-3xl p-5 sm:p-6"
            style={{
              backgroundColor: "var(--qmu-brand-soft)",
              border: "2px solid var(--qmu-brand-line)",
            }}
          >
            <h2 className="qmu-display font-extrabold text-base mb-2.5" style={{ color: "var(--qmu-fg)" }}>
              {t("export.includes")}
            </h2>
            <ul className="list-disc list-inside text-sm font-semibold space-y-1.5" style={{ color: "var(--qmu-fg-2)" }}>
              <li>{t("export.item.user")}</li>
              <li>{t("export.item.taskProgress")}</li>
              <li>{t("export.item.solutions")}</li>
              <li>{t("export.item.achievements")}</li>
              <li>{t("export.item.moduleProgress")}</li>
            </ul>
          </div>
        </div>
      </main>
    </div>
  );
}


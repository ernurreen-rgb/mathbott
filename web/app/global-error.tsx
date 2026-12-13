"use client";
import Icon from "@/components/ui/Icon";
import { localeFromCookieString } from "@/lib/i18n/config";
import { translate } from "@/lib/i18n/translate";
import { useEffect } from "react";
import { reportClientError } from "@/lib/error-report";


export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportClientError(error, "react");
  }, [error]);
  // Rendered instead of the root layout, so there is no I18nProvider here.
  const locale = localeFromCookieString(typeof document === "undefined" ? "" : document.cookie);
  return (
    <html lang={locale}>
      <body>
        <div className="qmu-page min-h-screen flex items-center justify-center p-4">
          <div className="qmu-card max-w-md w-full p-7 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-qmu-danger-soft text-qmu-danger border border-qmu-danger-line">
              <Icon name="alert" size={28} />
            </div>
            <h1 className="qmu-display text-2xl font-extrabold text-qmu-fg mb-2">
              {translate(locale, "error.criticalTitle")}
            </h1>
            <p className="text-sm text-qmu-muted mb-5">
              {translate(locale, "error.criticalBody")}
            </p>
            <button
              onClick={reset}
              className="qmu-btn-primary px-6 py-2.5 text-sm"
            >
              {translate(locale, "common.retry")}
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}


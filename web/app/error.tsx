"use client";
import Icon from "@/components/ui/Icon";


import { useEffect } from "react";
import { useI18n } from "@/lib/i18n/provider";
import { reportClientError } from "@/lib/error-report";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useI18n();
  useEffect(() => {
    console.error("Application error:", error);
    reportClientError(error, "react");
  }, [error]);

  return (
    <div className="qmu-page min-h-screen flex items-center justify-center p-4">
      <div className="qmu-card max-w-md w-full p-7 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-qmu-danger-line bg-qmu-danger-soft text-qmu-danger">
          <Icon name="alert" className="h-7 w-7" />
        </div>
        <h1 className="qmu-display text-2xl font-extrabold text-qmu-fg mb-2">
          {t("error.title")}
        </h1>
        <p className="text-sm font-semibold text-qmu-muted mb-5">
          {t("error.body")}
        </p>
        {error.message && (
          <details className="text-left mb-5">
            <summary className="cursor-pointer text-xs font-bold text-qmu-muted mb-2">
              {t("common.techDetails")}
            </summary>
            <pre className="qmu-mono text-xs bg-qmu-surface-2 border border-qmu-border text-qmu-fg-2 p-3 rounded-xl overflow-auto max-h-32">
              {error.message}
            </pre>
          </details>
        )}
        <div className="flex flex-wrap gap-3 justify-center">
          <button
            type="button"
            onClick={reset}
            className="qmu-btn-primary px-6 py-2.5 text-sm"
          >
            {t("common.retry")}
          </button>
          <button
            type="button"
            onClick={() => {
              window.location.href = "/";
            }}
            className="qmu-btn-secondary px-6 py-2.5 text-sm"
          >
            {t("common.toHome")}
          </button>
        </div>
      </div>
    </div>
  );
}


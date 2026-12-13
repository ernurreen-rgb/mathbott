"use client";

import { useSession, signIn } from "next-auth/react";
import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { DEFAULT_AUTHENTICATED_PATH, resolveSafeCallbackPath } from "@/lib/use-require-auth";
import { useI18n } from "@/lib/i18n/provider";

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#ffffff"
        d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.49a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.05-4.4 3.05-7.5Z"
      />
      <path
        fill="#ffffff"
        fillOpacity="0.92"
        d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10.2 10.2 0 0 0 12 22Z"
      />
      <path
        fill="#ffffff"
        fillOpacity="0.86"
        d="M6.28 13.74A6.14 6.14 0 0 1 5.96 12c0-.6.11-1.19.32-1.74V7.62H2.87A10.2 10.2 0 0 0 1.8 12c0 1.65.4 3.21 1.07 4.38l3.41-2.64Z"
      />
      <path
        fill="#ffffff"
        d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.99 14.76 2 12 2 8.01 2 4.56 4.29 2.87 7.62l3.41 2.64C7.09 7.85 9.34 6.05 12 6.05Z"
      />
    </svg>
  );
}

function HomeSpinner({ label }: { label: string }) {
  return (
    <div className="qmu-page min-h-screen flex items-center justify-center px-4">
      <div className="text-center">
        <div
          className="mx-auto mb-4 h-11 w-11 animate-spin rounded-full border-4"
          style={{ borderColor: "var(--qmu-brand-line)", borderTopColor: "var(--qmu-brand)" }}
        />
        <p className="font-bold" style={{ color: "var(--qmu-fg-2)" }}>
          {label}
        </p>
      </div>
    </div>
  );
}

function HomeContent() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const callbackUrl = resolveSafeCallbackPath(
    searchParams?.get("callbackUrl"),
    DEFAULT_AUTHENTICATED_PATH,
  );

  useEffect(() => {
    if (status === "authenticated") {
      router.replace(callbackUrl);
    }
  }, [status, router, callbackUrl]);

  if (status === "loading") {
    return <HomeSpinner label={t("common.loading")} />;
  }

  if (!session) {
    return (
      <div className="qmu-page min-h-screen flex flex-col">
        <header className="flex items-center justify-end px-4 py-4 sm:px-8">
          <LanguageSwitcher />
        </header>

        <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-4">
          <div className="w-full max-w-md">
            <div className="qmu-card p-7 sm:p-9 text-center">
              {/* Tactile 3D brand tile */}
              <div
                className="qmu-display mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-3xl text-xl font-extrabold"
                style={{
                  backgroundColor: "var(--qmu-brand)",
                  color: "var(--qmu-brand-fg)",
                  boxShadow: "0 5px 0 var(--qmu-brand-edge)",
                }}
              >
                QM
              </div>

              <h1
                className="qmu-display text-3xl sm:text-4xl font-extrabold tracking-tight"
                style={{ color: "var(--qmu-fg)" }}
              >
                QazMath
              </h1>

              <p
                className="mt-2.5 text-base font-semibold leading-relaxed"
                style={{ color: "var(--qmu-fg-2)" }}
              >
                {t("home.tagline")}
              </p>

              {/* Subtle decorative math glyphs strip */}
              <div
                aria-hidden="true"
                className="qmu-math mt-6 mb-7 flex items-center justify-center gap-3 select-none"
              >
                {["+", "×", "π", "√", "="].map((glyph, idx) => (
                  <span
                    key={glyph}
                    className="flex h-10 w-10 items-center justify-center rounded-2xl text-base font-bold"
                    style={{
                      backgroundColor:
                        idx === 2 ? "var(--qmu-brand-soft)" : "var(--qmu-surface-2)",
                      color: idx === 2 ? "var(--qmu-brand-ink)" : "var(--qmu-muted)",
                      border: `1.5px solid ${
                        idx === 2 ? "var(--qmu-brand-line)" : "var(--qmu-border)"
                      }`,
                    }}
                  >
                    {glyph}
                  </span>
                ))}
              </div>

              <button
                type="button"
                onClick={() => signIn("google", { callbackUrl })}
                className="qmu-btn-primary w-full py-3.5 px-6 text-base inline-flex items-center justify-center gap-3 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--qmu-brand-line)]"
              >
                <GoogleMark />
                <span>{t("home.signInGoogle")}</span>
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return <HomeSpinner label={t("home.redirecting")} />;
}

export default function Home() {
  return <HomeWithFallback />;
}

function HomeWithFallback() {
  const { t } = useI18n();
  return (
    <Suspense fallback={<HomeSpinner label={t("common.loading")} />}>
      <HomeContent />
    </Suspense>
  );
}

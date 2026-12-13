"use client";

import Link from "next/link";
import PageLoadingShell from "@/components/PageLoadingShell";
import { useEffect, useState } from "react";
import { buildLoginRedirectHref } from "@/lib/use-require-auth";
import { useI18n } from "@/lib/i18n/provider";

interface AuthRedirectScreenProps {
  loading?: boolean;
  label?: string;
  /** The page has the side and bottom menus: wait inside its outline instead of a bare spinner. */
  shell?: boolean;
}

/** Shown while auth is resolving or redirecting an unauthenticated visitor to the login page. */
export default function AuthRedirectScreen({
  loading = true,
  label,
  shell = false,
}: AuthRedirectScreenProps) {
  const [loginHref, setLoginHref] = useState("/");
  const { t } = useI18n();

  useEffect(() => {
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    setLoginHref(buildLoginRedirectHref(currentPath));
  }, []);

  const text = label || (loading ? t("common.loading") : t("auth.redirecting"));

  if (loading && shell) return <PageLoadingShell label={text} />;

  return (
    <div className="qmu-page min-h-screen flex items-center justify-center px-4">
      <div className="text-center">
        <div
          className="w-11 h-11 border-4 rounded-full animate-spin mx-auto mb-4 border-qmu-brand-line border-t-qmu-brand"
        />
        <p className="font-bold text-qmu-fg-2">
          {text}
        </p>
        {!loading && (
          <Link
            href={loginHref}
            className="qmu-display mt-4 inline-block text-sm font-bold hover:underline text-qmu-brand-ink"
          >
            {t("auth.goToLogin")}
          </Link>
        )}
      </div>
    </div>
  );
}

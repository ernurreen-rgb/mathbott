
import Icon from "@/components/ui/Icon";
import Link from "next/link";
import { getServerT } from "@/lib/i18n/server";

export default async function NotFound() {
  const { t } = await getServerT();
  return (
    <div className="qmu-page min-h-screen flex items-center justify-center p-4">
      <div className="qmu-card max-w-md w-full p-7 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-qmu-brand-soft text-qmu-brand-ink border border-qmu-brand-line">
          <Icon name="search" size={28} />
        </div>
        <h1 className="qmu-display text-2xl font-extrabold text-qmu-fg mb-2">
          {t("notFound.title")}
        </h1>
        <p className="text-sm text-qmu-muted mb-5">
          {t("notFound.body")}
        </p>
        <Link
          href="/"
          className="qmu-btn-primary inline-flex items-center justify-center px-6 py-2.5 text-sm"
        >
          {t("common.backToHome")}
        </Link>
      </div>
    </div>
  );
}


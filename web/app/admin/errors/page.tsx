"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { getAdminErrors, setAdminErrorResolved } from "@/lib/api";
import { isAllowedForPage } from "@/lib/admin-access";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import type { ErrorLogEntry, ErrorLogList, ErrorLogSource, ErrorLogStatus } from "@/types";
import styles from "../statistics/Statistics.module.css";
import ErrorLogView from "./_components/ErrorLogView";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.page}>
      <DesktopNav />
      <main className={`${styles.main} md:ml-64`}><div className={styles.shell}>{children}</div></main>
      <MobileNav currentPage="admin" />
    </div>
  );
}

export default function AdminErrorsPage() {
  const { data: session, status } = useSession();
  const email = session?.user?.email || null;
  const { access, loading: accessLoading } = useAdminPageAccess("review", status, email);
  const authorized = !accessLoading && !!access?.is_admin && isAllowedForPage("review", access.role);

  const [source, setSource] = useState<ErrorLogSource>("all");
  const [view, setView] = useState<ErrorLogStatus>("open");
  const [data, setData] = useState<ErrorLogList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!email || !authorized) return;
    const id = ++requestId.current;
    setLoading(true);
    const result = await getAdminErrors(email, { source, status: view });
    if (id !== requestId.current) return; // a newer filter won
    setLoading(false);
    if (result.data) setData(result.data);
    setError(result.error);
  }, [email, authorized, source, view]);

  useEffect(() => { void load(); }, [load]);

  const resolve = useCallback(async (entry: ErrorLogEntry, resolved: boolean) => {
    if (!email) return;
    setBusy(entry.fingerprint);
    const result = await setAdminErrorResolved(entry.fingerprint, resolved, email);
    setBusy(null);
    if (result.error) {
      setError(result.error);
      return;
    }
    await load();
  }, [email, load]);

  if (status === "loading" || accessLoading) {
    return <Shell><div className={styles.skeletonBlock} style={{ height: 420 }} role="status" aria-busy="true" aria-label="Жүктелуде" /></Shell>;
  }
  if (!session || !authorized) return <Shell><p className={styles.empty}>Қолжетім жоқ.</p></Shell>;

  return (
    <Shell>
      <nav className={styles.breadcrumbs} aria-label="Навигация">
        <Link href="/admin">Әкімші панелі</Link><span aria-hidden="true">/</span>
        <span aria-current="page">Жүйе қателері</span>
      </nav>
      {error && (
        <div role="alert" className={styles.alert} style={{ marginBottom: 16 }}>
          <span>{error}</span>
          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={() => void load()}>Қайталау</button>
        </div>
      )}
      {!data ? (loading || !error ? <div className={styles.skeletonBlock} style={{ height: 420 }} role="status" aria-busy="true" aria-label="Жүктелуде" /> : null) : (
        <div className={styles.panel} data-stale={loading} aria-busy={loading}>
          <ErrorLogView data={data} source={source} status={view} onSource={setSource} onStatus={setView}
            onResolve={(entry, resolved) => void resolve(entry, resolved)} busy={busy} />
        </div>
      )}
    </Shell>
  );
}

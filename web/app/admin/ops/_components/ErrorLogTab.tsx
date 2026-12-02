"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAdminErrors, setAdminErrorResolved } from "@/lib/api";
import type { ErrorLogEntry, ErrorLogList, ErrorLogSource, ErrorLogStatus } from "@/types";
import styles from "../../statistics/Statistics.module.css";
import ErrorLogView from "./ErrorLogView";

// The statistics workspace tokens without its full-page frame: the tab sits inside the ops page.
const SCOPE = { minHeight: 0, paddingBottom: 0, background: "transparent" } as const;

type Props = {
  email: string;
  /** Called with the open/resolved totals after every load, for the KPI tile above the tabs. */
  onTotals: (totals: ErrorLogList["totals"]) => void;
  /** Changes when the page's «Жаңарту» is pressed. */
  refreshKey: number;
};

/** The error log tab of /admin/ops: grouped API and browser errors (bot/routes/admin/errors.py). */
export default function ErrorLogTab({ email, onTotals, refreshKey }: Props) {
  const [source, setSource] = useState<ErrorLogSource>("all");
  const [view, setView] = useState<ErrorLogStatus>("open");
  const [data, setData] = useState<ErrorLogList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    const result = await getAdminErrors(email, { source, status: view });
    if (id !== requestId.current) return; // a newer filter won
    setLoading(false);
    if (result.data) {
      setData(result.data);
      onTotals(result.data.totals);
    }
    setError(result.error);
  }, [email, source, view, onTotals]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const resolve = useCallback(async (entry: ErrorLogEntry, resolved: boolean) => {
    setBusy(entry.fingerprint);
    const result = await setAdminErrorResolved(entry.fingerprint, resolved, email);
    setBusy(null);
    if (result.error) {
      setError(result.error);
      return;
    }
    await load();
  }, [email, load]);

  return (
    <div className={styles.page} style={SCOPE}>
      {error && (
        <div role="alert" className={styles.alert} style={{ marginBottom: 16 }}>
          <span>{error}</span>
          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={() => void load()}>Қайталау</button>
        </div>
      )}
      {!data ? (loading || !error ? <div className={styles.skeletonBlock} style={{ height: 360 }} role="status" aria-busy="true" aria-label="Жүктелуде" /> : null) : (
        <div className={styles.panel} data-stale={loading} aria-busy={loading}>
          <ErrorLogView data={data} source={source} status={view} onSource={setSource} onStatus={setView}
            onResolve={(entry, resolved) => void resolve(entry, resolved)} busy={busy} />
        </div>
      )}
    </div>
  );
}

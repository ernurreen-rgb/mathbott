"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import {
  getAdminErrors,
  getAdminOpsBackups,
  getAdminOpsHealthSummary,
  getAdminOpsHealthTimeseries,
  getAdminOpsIncidents,
} from "@/lib/api";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import BackupStatusCard from "./_components/BackupStatusCard";
import ErrorLogTab from "./_components/ErrorLogTab";
import type {
  BackupStatus,
  ErrorLogList,
  OpsHealthSummary,
  OpsHealthTimeseriesPoint,
  OpsIncident,
  OpsTimeseriesRange,
} from "@/types";

type OpsTab = "health" | "errors";
const TABS: Array<{ key: OpsTab; label: string }> = [
  { key: "health", label: "Денсаулық" },
  { key: "errors", label: "Қателер" },
];

const RANGE_TO_STEP: Record<OpsTimeseriesRange, "1m" | "5m" | "1h"> = {
  "1h": "1m",
  "24h": "5m",
  "7d": "1h",
};

function fmtPercent(value: number): string {
  return `${Number(value || 0).toFixed(2)}%`;
}

function fmtMs(value: number): string {
  return `${Number(value || 0).toFixed(0)} мс`;
}

function fmtTsShort(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export default function AdminOpsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const email = session?.user?.email || "";
  const { loading: accessLoading, allowed } = useAdminPageAccess("review", status, email || null);

  const [range, setRange] = useState<OpsTimeseriesRange>("24h");
  const [incidentStatus, setIncidentStatus] = useState<"open" | "resolved" | "all">("open");
  const [incidentSeverity, setIncidentSeverity] = useState<"critical" | "high" | "medium" | "all">("all");

  const [summary, setSummary] = useState<OpsHealthSummary | null>(null);
  const [timeseries, setTimeseries] = useState<OpsHealthTimeseriesPoint[]>([]);
  const [incidents, setIncidents] = useState<OpsIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupStatus | null>(null);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [tab, setTab] = useState<OpsTab>("health");
  const [tabReady, setTabReady] = useState(false);
  const [errorTotals, setErrorTotals] = useState<ErrorLogList["totals"] | null>(null);
  const [errorsRefresh, setErrorsRefresh] = useState(0);

  // ?tab=errors opens the error log (old /admin/errors links redirect here).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "errors") setTab("errors");
    setTabReady(true);
  }, []);

  useEffect(() => {
    if (!tabReady) return;
    const url = new URL(window.location.href);
    if (tab === "errors") url.searchParams.set("tab", "errors");
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [tab, tabReady]);

  // Only the counts, for the tile: the list itself loads in the tab.
  const loadErrorTotals = useCallback(async () => {
    if (!email) return;
    const { data } = await getAdminErrors(email, { source: "all", status: "open", limit: 1 });
    if (data) setErrorTotals(data.ready ? data.totals : null);
  }, [email]);

  // Backups change once a night: loaded on open and on «Жаңарту», not on the 30-second refresh.
  const loadBackups = useCallback(async () => {
    if (!email) return;
    setBackupsLoading(true);
    const { data, error: backupsLoadError } = await getAdminOpsBackups(email);
    if (data) setBackups(data);
    setBackupsError(backupsLoadError);
    setBackupsLoading(false);
  }, [email]);

  const load = useCallback(
    async (silent: boolean = false) => {
      if (!email) return;
      if (!silent) setLoading(true);
      if (silent) setRefreshing(true);
      setError(null);

      const step = RANGE_TO_STEP[range];
      const [summaryRes, timeseriesRes, incidentsRes] = await Promise.all([
        getAdminOpsHealthSummary(email),
        getAdminOpsHealthTimeseries(email, { range, step }),
        getAdminOpsIncidents(email, {
          status: incidentStatus,
          severity: incidentSeverity,
          limit: 20,
          offset: 0,
        }),
      ]);

      const firstError = summaryRes.error || timeseriesRes.error || incidentsRes.error;
      if (firstError) {
        setError(firstError);
        toast.error(`Ops жүктеу қатесі: ${firstError}`);
      } else {
        setSummary(summaryRes.data);
        setTimeseries(timeseriesRes.data?.items || []);
        setIncidents(incidentsRes.data?.items || []);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [email, range, incidentStatus, incidentSeverity]
  );

  useEffect(() => {
    if (accessLoading) return;
    if (status === "unauthenticated") {
      router.push("/");
      return;
    }
    if (allowed && email) {
      void load(false);
    }
  }, [status, email, load, router, accessLoading, allowed]);

  useEffect(() => {
    if (allowed && email) {
      void loadBackups();
      void loadErrorTotals();
    }
  }, [allowed, email, loadBackups, loadErrorTotals]);

  // The health charts refresh every 30 s while they are on screen.
  useEffect(() => {
    if (!allowed || !email || tab !== "health") return;
    const id = setInterval(() => {
      void load(true);
    }, 30_000);
    return () => clearInterval(id);
  }, [allowed, email, load, tab]);

  const statusBadgeClass = useMemo(() => {
    switch (summary?.service_status) {
      case "healthy":
        return "bg-qmu-success-soft text-qmu-success border-qmu-success-line";
      case "degraded":
        return "bg-qmu-gold-soft text-qmu-gold border-qmu-gold-line";
      case "down":
        return "bg-qmu-danger-soft text-qmu-danger border-qmu-danger-line";
      default:
        return "bg-qmu-surface-2 text-qmu-fg-2 border-qmu-border";
    }
  }, [summary?.service_status]);

  if (status === "loading" || accessLoading || (allowed && loading)) {
    return (
      <div className="qmu-page min-h-screen pb-20 md:pb-0">
        <DesktopNav />
        <MobileNav currentPage="admin" />
        <div className="container mx-auto px-4 pt-20 md:pt-8 md:ml-64">
          <SkeletonLoader variant="card" className="mb-4" />
          <SkeletonLoader variant="card" className="mb-4" />
          <SkeletonLoader variant="card" className="mb-4" />
        </div>
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="text-xl font-bold text-qmu-fg">Қолжетім жоқ</div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen pb-20 md:pb-0">
      <DesktopNav />
      <MobileNav currentPage="admin" />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg">Өндіріс денсаулығы</h1>
              <p className="text-sm text-qmu-muted mt-1">Қате, кешігу және инцидент мониторингі</p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/admin"
                className="qmu-btn-secondary px-3.5 py-2 text-sm"
              >
                Артқа
              </Link>
              <button
                onClick={() => {
                  if (tab === "errors") {
                    setErrorsRefresh((value) => value + 1);
                    return;
                  }
                  void load(true);
                  void loadBackups();
                  void loadErrorTotals();
                }}
                className="qmu-btn-primary px-3.5 py-2 text-sm"
              >
                {refreshing ? "Жаңартылуда..." : "Жаңарту"}
              </button>
            </div>
          </div>

          <div role="tablist" aria-label="Бөлім" className="inline-flex rounded-xl border-2 border-qmu-border bg-qmu-surface p-1 gap-1">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={tab === item.key}
                onClick={() => setTab(item.key)}
                className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors ${
                  tab === item.key
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "text-qmu-fg-2 hover:bg-qmu-surface-2 hover:text-qmu-fg"
                }`}
              >
                {item.label}
                {item.key === "errors" && errorTotals && errorTotals.open > 0 ? (
                  <span
                    className={`ml-2 inline-flex min-w-[1.5rem] justify-center rounded-full px-1.5 text-xs font-bold ${
                      tab === item.key ? "bg-white/25 text-white" : "bg-qmu-danger-soft text-qmu-danger"
                    }`}
                  >
                    {errorTotals.open}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          {tab === "errors" ? (
            <ErrorLogTab email={email} onTotals={setErrorTotals} refreshKey={errorsRefresh} />
          ) : (
          <>
          {error ? (
            <div className="rounded-xl border border-qmu-danger-line bg-qmu-danger-soft p-4 text-sm font-medium text-qmu-danger">
              {error}
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <KpiCard
              label="Service"
              value={summary?.service_status || "-"}
              extra={summary?.updated_at ? `Жаңарту: ${summary.updated_at}` : ""}
              valueClass={`inline-flex px-2.5 py-0.5 rounded-lg border text-lg ${statusBadgeClass}`}
            />
            <KpiCard
              label="DB"
              value={summary?.database_status || "-"}
              valueClass={
                summary?.database_status === "ok"
                  ? "text-qmu-success font-bold"
                  : "text-qmu-danger font-bold"
              }
            />
            <KpiCard label="5m Error Rate" value={fmtPercent(summary?.error_rate_5m || 0)} />
            <KpiCard label="5m P95" value={fmtMs(summary?.p95_ms_5m || 0)} />
            <KpiCard label="Open Incidents" value={String(summary?.open_incidents || 0)} />
            <button
              type="button"
              onClick={() => setTab("errors")}
              className="text-left rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-qmu-brand"
              aria-label={`Ашық қателер: ${errorTotals ? errorTotals.open : "белгісіз"}. Журналды ашу`}
            >
              <KpiCard
                label="Ашық қателер"
                value={errorTotals ? String(errorTotals.open) : "-"}
                extra="Журналды ашу →"
                valueClass={errorTotals && errorTotals.open > 0 ? "text-qmu-danger" : ""}
              />
            </button>
          </div>

          <BackupStatusCard status={backups} error={backupsError} loading={backupsLoading} />

          <div className="qmu-card p-5">
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <label className="text-sm font-semibold text-qmu-fg-2 flex items-center gap-2">
                Кезең
                <select
                  className="rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-1.5 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none"
                  value={range}
                  onChange={(e) => setRange(e.target.value as OpsTimeseriesRange)}
                >
                  <option value="1h">1 сағат</option>
                  <option value="24h">24 сағат</option>
                  <option value="7d">7 күн</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <ChartCard title="Requests vs Errors">
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={timeseries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--qmu-border)" />
                    <XAxis dataKey="ts" tickFormatter={fmtTsShort} minTickGap={30} stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <YAxis stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <Tooltip contentStyle={{ backgroundColor: "var(--qmu-surface)", borderColor: "var(--qmu-border)", borderRadius: 12, color: "var(--qmu-fg)" }} />
                    <Legend />
                    <Line type="monotone" dataKey="requests" stroke="#2563eb" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="errors" stroke="#dc2626" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartCard>

              <ChartCard title="Error Rate %">
                <ResponsiveContainer width="100%" height={280}>
                  <AreaChart data={timeseries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--qmu-border)" />
                    <XAxis dataKey="ts" tickFormatter={fmtTsShort} minTickGap={30} stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <YAxis stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <Tooltip contentStyle={{ backgroundColor: "var(--qmu-surface)", borderColor: "var(--qmu-border)", borderRadius: 12, color: "var(--qmu-fg)" }} formatter={(val: any) => `${Number(val || 0).toFixed(2)}%`} />
                    <Legend />
                    <Area type="monotone" dataKey="error_rate" stroke="#d97706" fill="var(--qmu-gold-soft)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </ChartCard>

              <ChartCard title="P95 Latency">
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={timeseries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--qmu-border)" />
                    <XAxis dataKey="ts" tickFormatter={fmtTsShort} minTickGap={30} stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <YAxis stroke="var(--qmu-muted)" tick={{ fill: "var(--qmu-muted)", fontSize: 12 }} />
                    <Tooltip contentStyle={{ backgroundColor: "var(--qmu-surface)", borderColor: "var(--qmu-border)", borderRadius: 12, color: "var(--qmu-fg)" }} formatter={(val: any) => `${Number(val || 0).toFixed(0)} ms`} />
                    <Legend />
                    <Line type="monotone" dataKey="p95_ms" stroke="#ea580c" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartCard>
            </div>
          </div>

          <div className="qmu-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="qmu-display text-xl font-bold text-qmu-fg">Инциденттер</h2>
              <div className="flex flex-wrap gap-2">
                <select
                  className="rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-1.5 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none"
                  value={incidentStatus}
                  onChange={(e) => setIncidentStatus(e.target.value as "open" | "resolved" | "all")}
                >
                  <option value="open">Ашық</option>
                  <option value="resolved">Жабық</option>
                  <option value="all">Барлығы</option>
                </select>
                <select
                  className="rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-1.5 text-sm font-semibold text-qmu-fg focus:border-qmu-brand focus:outline-none"
                  value={incidentSeverity}
                  onChange={(e) =>
                    setIncidentSeverity(e.target.value as "critical" | "high" | "medium" | "all")
                  }
                >
                  <option value="all">Severity: барлығы</option>
                  <option value="critical">critical</option>
                  <option value="high">high</option>
                  <option value="medium">medium</option>
                </select>
              </div>
            </div>

            {incidents.length === 0 ? (
              <div className="rounded-xl border-2 border-dashed border-qmu-border bg-qmu-surface-2 p-6 text-center text-sm text-qmu-muted">
                Инциденттер табылмады
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-qmu-muted border-b border-qmu-border">
                      <th className="py-2.5 pr-3 font-bold">Уақыты</th>
                      <th className="py-2.5 pr-3 font-bold">Түрі</th>
                      <th className="py-2.5 pr-3 font-bold">Severity</th>
                      <th className="py-2.5 pr-3 font-bold">Status</th>
                      <th className="py-2.5 pr-3 font-bold">Occurrences</th>
                      <th className="py-2.5 pr-3 font-bold">Тақырып</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-qmu-border">
                    {incidents.map((incident) => (
                      <tr key={incident.id} className="align-top text-qmu-fg">
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <div>{incident.first_seen_at}</div>
                          <div className="text-xs text-qmu-muted">Соңғы: {incident.last_seen_at}</div>
                        </td>
                        <td className="py-3 pr-3">{incident.kind}</td>
                        <td className="py-3 pr-3">
                          <SeverityBadge severity={incident.severity} />
                        </td>
                        <td className="py-3 pr-3">
                          <span
                            className={`inline-flex rounded-lg border px-2 py-0.5 text-xs font-bold ${
                              incident.status === "open"
                                ? "bg-qmu-danger-soft text-qmu-danger border-qmu-danger-line"
                                : "bg-qmu-success-soft text-qmu-success border-qmu-success-line"
                            }`}
                          >
                            {incident.status}
                          </span>
                        </td>
                        <td className="py-3 pr-3 font-semibold">{incident.occurrences}</td>
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-qmu-fg">{incident.title}</div>
                          <div className="text-qmu-muted">{incident.message}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </>
          )}
        </div>
      </main>
    </div>
  );
}

function KpiCard({
  label,
  value,
  extra,
  valueClass,
}: {
  label: string;
  value: string;
  extra?: string;
  valueClass?: string;
}) {
  return (
    <div className="qmu-card p-4 h-full">
      <div className="text-xs font-bold uppercase tracking-wide text-qmu-muted">{label}</div>
      <div className={`mt-2 text-2xl font-extrabold text-qmu-fg ${valueClass || ""}`}>{value}</div>
      {extra ? <div className="mt-2 text-xs text-qmu-muted">{extra}</div> : null}
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-qmu-border bg-qmu-surface-2 p-3.5">
      <h3 className="mb-2 text-sm font-bold text-qmu-fg-2">{title}</h3>
      {children}
    </div>
  );
}

function SeverityBadge({ severity }: { severity: OpsIncident["severity"] }) {
  const cls =
    severity === "critical"
      ? "bg-qmu-danger-soft text-qmu-danger border-qmu-danger-line"
      : severity === "high"
      ? "bg-qmu-warm-soft text-qmu-warm border-qmu-warm-line"
      : "bg-qmu-gold-soft text-qmu-gold border-qmu-gold-line";
  return <span className={`inline-flex rounded-lg border px-2 py-0.5 text-xs font-bold ${cls}`}>{severity}</span>;
}

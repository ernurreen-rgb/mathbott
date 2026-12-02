"use client";

import { useState } from "react";
import type { ErrorLogEntry, ErrorLogList, ErrorLogSource, ErrorLogStatus } from "@/types";
import styles from "../../statistics/Statistics.module.css";
import own from "../Errors.module.css";
import { formatAgo, formatDateTime, formatNumber } from "../../statistics/_components/format";
import { Card, Empty, Sparkline } from "../../statistics/_components/primitives";

type ResolveHandler = (entry: ErrorLogEntry, resolved: boolean) => void;

type Props = {
  data: ErrorLogList;
  source: ErrorLogSource;
  status: ErrorLogStatus;
  onSource: (value: ErrorLogSource) => void;
  onStatus: (value: ErrorLogStatus) => void;
  /** Marks a group fixed (true) or open again (false). */
  onResolve: ResolveHandler;
  /** Fingerprint of the group being changed right now. */
  busy: string | null;
};

const SOURCES: Array<{ key: ErrorLogSource; label: string }> = [
  { key: "all", label: "Барлығы" }, { key: "server", label: "Сервер" }, { key: "client", label: "Браузер" },
];
const STATUSES: Array<{ key: ErrorLogStatus; label: string }> = [
  { key: "open", label: "Ашық" }, { key: "resolved", label: "Шешілген" }, { key: "all", label: "Барлығы" },
];
const EMPTY_TEXT: Record<ErrorLogStatus, string> = {
  open: "Ашық қате жоқ.", resolved: "Шешілген қате жоқ.", all: "Журнал бос.",
};

function ErrorRow({ entry, onResolve, busy }: { entry: ErrorLogEntry; onResolve: ResolveHandler; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const where = [entry.method, entry.path].filter(Boolean).join(" ") || "—";
  const resolved = Boolean(entry.resolved_at);
  return (
    <li className={own.row} data-error={entry.fingerprint}>
      <div>
        <div className={own.tags}>
          <span className={styles.badge} data-tone={entry.source === "server" ? "bad" : "warn"}>
            {entry.source === "server" ? "Сервер" : "Браузер"}
          </span>
          {resolved && <span className={styles.badge} data-tone="good">Шешілді</span>}
          {entry.today > 0 && <span className={styles.badge} data-tone="accent">Бүгін: {formatNumber(entry.today)}</span>}
        </div>
        <button type="button" className={own.toggle} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <span className={own.name}>{entry.name}</span>{entry.message ? `: ${entry.message}` : ""}
        </button>
        <div className={styles.cellSub}>
          {where} · соңғы рет {formatAgo(entry.last_seen_at)}
          {entry.last_user_nickname ? ` · ${entry.last_user_nickname}` : ""}
        </div>
      </div>
      <div className={own.side}>
        <div className={own.trend} title="Соңғы 14 күн"><Sparkline values={entry.series} /></div>
        <div className={own.counts}>{formatNumber(entry.count)}<small>барлығы</small></div>
        <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={busy}
          onClick={() => onResolve(entry, !resolved)}>
          {resolved ? "Қайта ашу" : "Шешілді"}
        </button>
      </div>
      {open && (
        <div className={own.details}>
          <dl className={own.facts}>
            <div><dt>Алғаш рет</dt><dd>{formatDateTime(entry.first_seen_at)}</dd></div>
            <div><dt>Соңғы рет</dt><dd>{formatDateTime(entry.last_seen_at)}</dd></div>
            <div><dt>Соңғы 7 күнде</dt><dd>{formatNumber(entry.last_7_days)} рет</dd></div>
            {entry.resolved_at && <div><dt>Шешілген</dt><dd>{formatDateTime(entry.resolved_at)}</dd></div>}
            {entry.release && <div><dt>Нұсқа</dt><dd>{entry.release}</dd></div>}
            {entry.last_request_id && <div><dt>Сұрау ID</dt><dd>{entry.last_request_id}</dd></div>}
            {entry.user_agent && <div><dt>Браузер</dt><dd>{entry.user_agent}</dd></div>}
          </dl>
          {entry.stack ? <pre className={own.stack}>{entry.stack}</pre> : <p className={styles.cellSub}>Стек жоқ.</p>}
        </div>
      )}
    </li>
  );
}

export default function ErrorLogView({ data, source, status, onSource, onStatus, onResolve, busy }: Props) {
  return <>
    <header className={styles.header}>
      <div>
        <h1 className={styles.title}>Жүйе қателері</h1>
        <p className={styles.subtitle}>
          API мен оқушылар браузеріндегі қателер. Бірдей қателер бір жолға біріктіріледі:{" "}
          <strong>{formatNumber(data.totals.open)} ашық</strong>, {formatNumber(data.totals.resolved)} шешілген.
        </p>
      </div>
      <div className={styles.controls}>
        <div className={styles.segmented} role="group" aria-label="Күйі">
          {STATUSES.map((item) => (
            <button key={item.key} type="button" className={styles.segment} aria-pressed={status === item.key}
              onClick={() => onStatus(item.key)}>{item.label}</button>
          ))}
        </div>
        <div className={styles.segmented} role="group" aria-label="Көзі">
          {SOURCES.map((item) => (
            <button key={item.key} type="button" className={styles.segment} aria-pressed={source === item.key}
              onClick={() => onSource(item.key)}>{item.label}</button>
          ))}
        </div>
      </div>
    </header>

    {!data.ready ? (
      <div role="status" className={styles.alert}>
        <span>Журнал әлі іске қосылмаған: дерекқорға 0028_error_log миграциясы қолданылмаған.</span>
      </div>
    ) : (
      <Card title="Қателер" hint="Жолды басып, стек пен толық мәліметті ашыңыз. Шешілген қате қайта шықса, ол өзі ашыққа оралады. 30 күн қайталанбаған қате журналдан өшеді.">
        {!data.errors.length ? <Empty>{EMPTY_TEXT[status]}</Empty> : (
          <ul>
            {data.errors.map((entry) => (
              <ErrorRow key={entry.fingerprint} entry={entry} onResolve={onResolve} busy={busy === entry.fingerprint} />
            ))}
          </ul>
        )}
      </Card>
    )}
  </>;
}

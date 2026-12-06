/**
 * Errors in students' browsers, sent to the admin error log (/admin/ops?tab=errors, bot/routes/client_errors.py).
 *
 * Reports go straight to the API through the site's proxy with keepalive, like request timings.
 * A page sends at most MAX_REPORTS_PER_PAGE reports and each distinct error once, so a broken
 * render loop cannot flood the log; noise from browser extensions and harmless browser warnings
 * is dropped before sending.
 */
import { apiPath } from "@/lib/api/client";
import { reloadOnceForChunkError } from "@/lib/chunk-recovery";

export const MAX_REPORTS_PER_PAGE = 5;
const MAX_STACK = 8000;
const RELEASE = (process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "").slice(0, 12);

export type ErrorKind = "error" | "unhandledrejection" | "react";
export type ClientErrorReport = {
  kind: ErrorKind;
  name: string;
  message: string;
  stack: string;
  page: string;
  release: string;
  user_agent: string;
};

const NOISE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /Non-Error promise rejection captured/i,
  /^AbortError/i,
  /The (user aborted|operation was aborted)/i,
  // A request that never got an answer (offline, a dropped connection, the page left): the network,
  // not a bug. Slow and failed requests are measured separately (lib/request-timing.ts).
  /^TypeError: (Load failed|Failed to fetch|NetworkError when attempting to fetch resource\.?|cancelled|Network request failed)$/i,
];
const EXTENSION_FRAME = /(chrome|moz|safari(-web)?)-extension:\/\//i;

/** What an unknown thrown value says about itself. */
export function describeError(value: unknown): { name: string; message: string; stack: string } {
  if (value instanceof Error) {
    return { name: value.name || "Error", message: value.message || "", stack: value.stack || "" };
  }
  if (typeof value === "string") return { name: "Error", message: value, stack: "" };
  try {
    return { name: "NonError", message: JSON.stringify(value)?.slice(0, 500) ?? String(value), stack: "" };
  } catch {
    return { name: "NonError", message: String(value), stack: "" };
  }
}

/** Whether an error is worth an admin's attention. */
export function shouldReport(name: string, message: string, stack: string): boolean {
  const text = `${name}: ${message}`;
  if (NOISE.some((pattern) => pattern.test(message) || pattern.test(text))) return false;
  if (name === "AbortError") return false;
  // Every frame from an extension: the error is not ours.
  const frames = stack.split("\n").filter((line) => /:\d+:\d+\)?\s*$/.test(line));
  if (frames.length > 0 && frames.every((line) => EXTENSION_FRAME.test(line))) return false;
  return Boolean(name || message);
}

export function buildReport(kind: ErrorKind, value: unknown, extraStack = ""): ClientErrorReport | null {
  const { name, message, stack } = describeError(value);
  if (!shouldReport(name, message, stack)) return null;
  const fullStack = extraStack ? `${stack}\n\nReact component stack:${extraStack}` : stack;
  return {
    kind,
    name: name.slice(0, 120),
    message: message.slice(0, 2000),
    stack: fullStack.slice(0, MAX_STACK),
    page: typeof location === "undefined" ? "/" : location.pathname.slice(0, 300) || "/",
    release: RELEASE,
    user_agent: typeof navigator === "undefined" ? "" : navigator.userAgent.slice(0, 300),
  };
}

let sentThisPage = 0;
const seenThisPage = new Set<string>();

/** Sends one error report, then reloads the page once if a script file failed to load; never throws. */
export function reportClientError(value: unknown, kind: ErrorKind = "error", componentStack = ""): void {
  try {
    sendReport(value, kind, componentStack);
    // keepalive lets the report finish while the page reloads.
    reloadOnceForChunkError(value);
  } catch {
    // Reporting must never break the page it reports on.
  }
}

function sendReport(value: unknown, kind: ErrorKind, componentStack: string): void {
  if (typeof window === "undefined" || sentThisPage >= MAX_REPORTS_PER_PAGE) return;
  const report = buildReport(kind, value, componentStack);
  if (!report) return;
  const key = `${report.name}|${report.message}|${report.page}`;
  if (seenThisPage.has(key)) return;
  seenThisPage.add(key);
  sentThisPage += 1;
  void fetch(apiPath("client-errors"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => undefined);
}

let installed = false;

/** Window-level listeners for errors no component caught. Safe to call more than once. */
export function installGlobalErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => reportClientError(event.error ?? event.message, "error"));
  window.addEventListener("unhandledrejection", (event) => reportClientError(event.reason, "unhandledrejection"));
}

/** For tests: forget what this page already sent. */
export function resetErrorReportingForTests(): void {
  sentThisPage = 0;
  seenThisPage.clear();
}

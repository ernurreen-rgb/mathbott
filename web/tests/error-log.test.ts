import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ErrorLogView from "@/app/admin/ops/_components/ErrorLogView";
import {
  buildReport,
  describeError,
  MAX_REPORTS_PER_PAGE,
  reportClientError,
  resetErrorReportingForTests,
  shouldReport,
} from "@/lib/error-report";
import type { ErrorLogEntry, ErrorLogList } from "@/types";

// Browser errors sent to the admin error log, and the log itself (the «Қателер» tab of /admin/ops?tab=errors).

describe("which browser errors are reported", () => {
  it("describes errors, strings and other thrown values", () => {
    const error = new TypeError("x is undefined");
    expect(describeError(error)).toMatchObject({ name: "TypeError", message: "x is undefined" });
    expect(describeError("plain text")).toEqual({ name: "Error", message: "plain text", stack: "" });
    expect(describeError({ code: 7 })).toEqual({ name: "NonError", message: '{"code":7}', stack: "" });
  });

  it("drops browser noise and errors coming only from extensions", () => {
    expect(shouldReport("Error", "ResizeObserver loop completed with undelivered notifications.", "")).toBe(false);
    expect(shouldReport("Error", "Script error.", "")).toBe(false);
    expect(shouldReport("AbortError", "signal is aborted without reason", "")).toBe(false);
    expect(shouldReport("Error", "The user aborted a request.", "")).toBe(false);
    const extensionOnly = "TypeError: x\n    at a (chrome-extension://abcdef/content.js:1:20)";
    expect(shouldReport("TypeError", "x", extensionOnly)).toBe(false);
    const ours = `${extensionOnly}\n    at b (https://qazmath.vercel.app/_next/static/chunks/page.js:3:40)`;
    expect(shouldReport("TypeError", "x", ours)).toBe(true);
    expect(shouldReport("TypeError", "Cannot read properties of null (reading 'id')", "")).toBe(true);
  });

  it("builds a bounded report with the React component stack", () => {
    const error = new Error("m".repeat(3000));
    error.stack = "s".repeat(9000);
    const report = buildReport("react", error, "\n    at TaskCard");
    expect(report).not.toBeNull();
    expect(report!.kind).toBe("react");
    expect(report!.message).toHaveLength(2000);
    expect(report!.stack).toHaveLength(8000);
    expect(buildReport("react", new Error("boom"), "\n    at TaskCard")!.stack).toContain("React component stack:\n    at TaskCard");
    expect(buildReport("error", new Error("ResizeObserver loop limit exceeded"))).toBeNull();
  });
});

describe("sending reports", () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response("{}")));

  beforeEach(() => {
    resetErrorReportingForTests();
    fetchMock.mockClear();
    vi.stubGlobal("window", {});
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { pathname: "/lessons/12" });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone)" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("posts each distinct error once, with keepalive and no email", () => {
    reportClientError(new TypeError("x is undefined"));
    reportClientError(new TypeError("x is undefined"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/client-errors$/);
    expect(init).toMatchObject({ method: "POST", keepalive: true, credentials: "same-origin" });
    expect(JSON.parse(String(init.body))).toMatchObject({
      kind: "error", name: "TypeError", message: "x is undefined", page: "/lessons/12", user_agent: "Mozilla/5.0 (iPhone)",
    });
  });

  it("sends at most a few reports from one page", () => {
    for (let index = 0; index < MAX_REPORTS_PER_PAGE + 3; index += 1) reportClientError(new Error(`failure ${index}`));
    expect(fetchMock).toHaveBeenCalledTimes(MAX_REPORTS_PER_PAGE);
  });

  it("never throws, even when fetch itself does", () => {
    fetchMock.mockImplementationOnce(() => { throw new Error("offline"); });
    expect(() => reportClientError(new Error("first"))).not.toThrow();
  });
});

const entry = (overrides: Partial<ErrorLogEntry> = {}): ErrorLogEntry => ({
  fingerprint: "a".repeat(64), source: "client", name: "TypeError", message: "Cannot read properties of null",
  path: "/lessons/:id", method: "", stack: "TypeError: Cannot read properties of null\n    at TaskCard (page.js:1:20)",
  user_agent: "Mozilla/5.0 (iPhone)", release: "c869fa2", last_request_id: "", last_user_nickname: "Айша",
  count: 12, today: 3, last_7_days: 9, series: [0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 3, 0, 3, 3],
  first_seen_at: "2026-11-25T08:00:00Z", last_seen_at: "2026-12-02T09:30:00Z", resolved_at: null,
  ...overrides,
});

const list = (overrides: Partial<ErrorLogList> = {}): ErrorLogList => ({
  ready: true, days: [], totals: { open: 2, resolved: 1 },
  errors: [entry(), entry({ fingerprint: "b".repeat(64), source: "server", name: "KeyError", message: "'sort_order'",
    method: "GET", path: "/api/admin/statistics/quiz-sessions/:id", today: 0, last_user_nickname: null })],
  ...overrides,
});

const render = (props: Partial<Parameters<typeof ErrorLogView>[0]> = {}) =>
  renderToStaticMarkup(createElement(ErrorLogView, {
    data: list(), source: "all", status: "open", onSource: () => {}, onStatus: () => {}, onResolve: () => {}, busy: null,
    ...props,
  }));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the admin error log page", () => {
  it("lists each group with its source, place, count and who hit it last", () => {
    const words = text(render());
    expect(words).toContain("Жүйе қателері");
    expect(words).toContain("2 ашық");
    expect(words).toContain("TypeError : Cannot read properties of null");
    expect(words).toContain("/lessons/:id");
    expect(words).toContain("Айша");
    expect(words).toContain("Бүгін: 3");
    expect(words).toContain("GET /api/admin/statistics/quiz-sessions/:id");
    expect(words).toMatch(/Сервер.*KeyError/);
    expect(words.match(/Шешілді/g)).toHaveLength(2);
  });

  it("offers to reopen a resolved group and disables the one being changed", () => {
    const markup = render({
      status: "resolved", busy: "a".repeat(64),
      data: list({ errors: [entry({ resolved_at: "2026-12-02T10:00:00Z" })] }),
    });
    expect(text(markup)).toContain("Қайта ашу");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Қайта ашу/);
  });

  it("explains an empty log and a database without the migration", () => {
    expect(text(render({ data: list({ errors: [] }) }))).toContain("Ашық қате жоқ.");
    expect(text(render({ status: "all", data: list({ errors: [] }) }))).toContain("Журнал бос.");
    expect(text(render({ data: list({ ready: false, errors: [] }) }))).toContain("0028_error_log");
  });

  it("marks the chosen filters as pressed", () => {
    const markup = render({ source: "server", status: "all" });
    expect(markup).toMatch(/aria-pressed="true"[^>]*>Сервер</);
    expect(markup).toMatch(/aria-pressed="true"[^>]*>Барлығы</);
    expect(markup).toMatch(/aria-pressed="false"[^>]*>Ашық</);
  });
});

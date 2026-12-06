import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isChunkLoadError, reloadOnceForChunkError } from "@/lib/chunk-recovery";
import { reportClientError, resetErrorReportingForTests, shouldReport } from "@/lib/error-report";
import { isNetworkFailure, sendWithNetworkRetry } from "@/lib/quiz-network";

// Quiz pages riding out weak connections: a resent answer, a reload after a failed script file,
// and network noise kept out of the admin error log.

describe("a dropped connection during a quiz", () => {
  const ok = { data: { saved: true }, error: null, status: 200 };
  const offline = { data: null, error: "Failed to fetch" };
  const conflict = { data: null, error: "Game session is not active", status: 409 };

  it("is told apart from an answer the API refused", () => {
    expect(isNetworkFailure(offline)).toBe(true);
    expect(isNetworkFailure(conflict)).toBe(false);
    expect(isNetworkFailure(ok)).toBe(false);
  });

  it("gets the answer sent once more on its own", async () => {
    const send = vi.fn().mockResolvedValueOnce(offline).mockResolvedValueOnce(ok);
    await expect(sendWithNetworkRetry(send, () => true, 0)).resolves.toEqual(ok);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("is tried only twice, and not at all again once the player moved on", async () => {
    const stillOffline = vi.fn().mockResolvedValue(offline);
    await expect(sendWithNetworkRetry(stillOffline, () => true, 0)).resolves.toEqual(offline);
    expect(stillOffline).toHaveBeenCalledTimes(2);
    const left = vi.fn().mockResolvedValue(offline);
    await sendWithNetworkRetry(left, () => false, 0);
    expect(left).toHaveBeenCalledTimes(1);
  });

  it("never repeats a request the API answered", async () => {
    const send = vi.fn().mockResolvedValue(conflict);
    await expect(sendWithNetworkRetry(send, () => true, 0)).resolves.toEqual(conflict);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("a script file that failed to load", () => {
  const chunkError = Object.assign(new Error("Loading chunk 168 failed. (timeout: https://qazmath.vercel.app/_next/static/chunks/428ea25f.js)"), { name: "ChunkLoadError" });
  let stored: Record<string, string>;
  const storage = { getItem: (key: string) => stored[key] ?? null, setItem: (key: string, value: string) => { stored[key] = value; } };

  beforeEach(() => {
    stored = {};
    vi.stubGlobal("window", { location: { pathname: "/quiz/play/65" } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is recognised from the browsers' messages", () => {
    expect(isChunkLoadError(chunkError)).toBe(true);
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /x.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new TypeError("x is undefined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it("reloads the page once, not again within a minute", () => {
    const reload = vi.fn();
    expect(reloadOnceForChunkError(chunkError, { storage, reload, now: 1_000 })).toBe(true);
    expect(reloadOnceForChunkError(chunkError, { storage, reload, now: 30_000 })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnceForChunkError(chunkError, { storage, reload, now: 62_000 })).toBe(true);
    expect(reloadOnceForChunkError(chunkError, { storage, reload, now: 63_000, path: "/modules" })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it("does nothing for other errors or without storage to remember the try", () => {
    const reload = vi.fn();
    expect(reloadOnceForChunkError(new Error("boom"), { storage, reload })).toBe(false);
    expect(reloadOnceForChunkError(chunkError, { storage: null, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("is reported and then reloaded from the error reporter", () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("{}")));
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/quiz/play/65", reload }, sessionStorage: storage });
    vi.stubGlobal("location", { pathname: "/quiz/play/65" });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone)" });
    vi.stubGlobal("fetch", fetchMock);
    resetErrorReportingForTests();
    reportClientError(chunkError, "react");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("network noise in the error log", () => {
  it("is not reported", () => {
    for (const message of ["Load failed", "Failed to fetch", "NetworkError when attempting to fetch resource.", "cancelled"]) {
      expect(shouldReport("TypeError", message, ""), message).toBe(false);
    }
    expect(shouldReport("TypeError", "Cannot read properties of null (reading 'id')", "")).toBe(true);
    expect(shouldReport("Error", "Failed to fetch quiz 12", "")).toBe(true);
  });
});

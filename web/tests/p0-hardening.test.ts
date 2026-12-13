import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as proxyGet } from "@/app/api/backend/[...path]/route";
import { clearApiGetCache, fetchWithErrorHandling } from "@/lib/api/client";
import { heartbeatPresence } from "@/lib/api/user";
import { syncGuestQuizResults } from "@/lib/quiz-guest-sync";
import {
  listQuizPlayers,
  listSessionGuestQuizPlayers,
  saveQuizPlayer,
} from "@/lib/quiz-player-storage";
import type { QuizPlayerCredentials } from "@/types/quiz";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("P0 frontend hardening regressions", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearApiGetCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearApiGetCache();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps unlinked guest quiz tokens in sessionStorage only and never auto-claims localStorage tokens on a shared PC", async () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    const events: string[] = [];

    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("window", {
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        return true;
      },
    });

    const guestA: QuizPlayerCredentials = {
      sessionId: 101,
      participantId: 11,
      token: "a".repeat(48),
      nickname: "Student A",
      avatarColor: "#2563eb:fox",
    };
    expect(saveQuizPlayer(guestA)).toBe(true);
    expect(local.length).toBe(0);
    expect(session.length).toBeGreaterThan(0);

    // Simulate a legacy unlinked guest token left in localStorage by a previous student on a shared PC,
    // while the current student opens a fresh tab (empty sessionStorage) and signs in.
    session.clear();
    local.setItem("quiz_player_202_22", JSON.stringify({
      sessionId: 202,
      participantId: 22,
      token: "b".repeat(48),
      nickname: "Previous Student",
      avatarColor: "#15803d:owl",
    }));

    expect(listSessionGuestQuizPlayers()).toEqual([]);
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const claimedFromSharedPc = await syncGuestQuizResults("student-b@example.com");
    expect(claimedFromSharedPc).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // Playing as a guest in the current tab and signing in right after DOES claim the tab's own result.
    saveQuizPlayer(guestA, false);
    expect(listSessionGuestQuizPlayers()).toHaveLength(1);

    const claimCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      claimCalls.push(url);
      if (url.includes("/user/web/")) {
        return new Response(JSON.stringify({ id: 5, email: "student-a@example.com" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ linked: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const claimedOwn = await syncGuestQuizResults("student-a@example.com");
    expect(claimedOwn).toBe(1);
    expect(claimCalls.some((u) => u.includes("/quiz-sessions/101/claim"))).toBe(true);
    expect(claimCalls.some((u) => u.includes("/quiz-sessions/202/claim"))).toBe(false);
    // Once explicitly linked, it is persisted under student-a's accountEmail.
    expect(listQuizPlayers().find((p) => p.sessionId === 101)?.accountEmail).toBe("student-a@example.com");
  });

  it("presence heartbeat does not clear the short-lived GET cache", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("presence/heartbeat")) {
        expect(init?.method).toBe("POST");
        return new Response(JSON.stringify({ type: "presence_snapshot", users: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await fetchWithErrorHandling("/api/backend/modules/map");
    await heartbeatPresence("student@example.com", "/modules");
    await fetchWithErrorHandling("/api/backend/modules/map");

    // 1st GET + 1 heartbeat POST; 2nd GET served from cache (not wiped by heartbeat).
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("handles GET requests with a multipart/form-data content-type header without crashing", async () => {
    let forwardedInit: RequestInit | undefined;
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      forwardedInit = init;
      return new Response(JSON.stringify({ status: "healthy" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const req = new NextRequest("http://localhost:3000/api/backend/health", {
      method: "GET",
      headers: {
        "content-type": "multipart/form-data; boundary=----FakeBoundary",
      },
    });

    const res = await proxyGet(req, { params: Promise.resolve({ path: ["health"] }) });
    expect(res.status).toBe(200);
    expect(forwardedInit?.method).toBe("GET");
    expect(forwardedInit?.body).toBeUndefined();
  });
});

import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import robots from "@/app/robots";
import { SIGNED_IN_SECTIONS } from "@/lib/robots";

const require = createRequire(import.meta.url);
// The function Next.js turns app/robots.ts into the served text with.
const { resolveRobots } = require("next/dist/build/webpack/loaders/metadata/resolve-route-data") as {
  resolveRobots: (data: ReturnType<typeof robots>) => string;
};

const appDir = path.resolve(__dirname, "..", "app");
const text = resolveRobots(robots());

type Rule = { allow: boolean; pattern: string };
const rules: Rule[] = text
  .split("\n")
  .map((line) => /^(Allow|Disallow):\s*(\S+)$/.exec(line))
  .filter((match): match is RegExpExecArray => match !== null)
  .map(([, kind, pattern]) => ({ allow: kind === "Allow", pattern }));

/** RFC 9309: "*" is any run of characters, a final "$" ends the match, the longest match wins, Allow wins a tie. */
function crawlable(pathAndQuery: string): boolean {
  let best: Rule | undefined;
  for (const rule of rules) {
    const anchored = rule.pattern.endsWith("$");
    const body = anchored ? rule.pattern.slice(0, -1) : rule.pattern;
    const source = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    if (!new RegExp(`^${source}${anchored ? "$" : ""}`).test(pathAndQuery)) continue;
    const longer = !best || rule.pattern.length > best.pattern.length;
    const tieWonByAllow = best && rule.pattern.length === best.pattern.length && rule.allow;
    if (longer || tieWonByAllow) best = rule;
  }
  return best ? best.allow : true;
}

describe("robots.txt", () => {
  it("speaks to every crawler", () => {
    expect(text.split("\n")[0]).toBe("User-Agent: *");
  });

  it("leaves the landing page and what it needs to render open", () => {
    for (const open of ["/", "/_next/static/chunks/main.js", "/_next/static/css/app.css", "/icons/icon-192.png", "/favicon.ico", "/manifest.webmanifest"]) {
      expect({ path: open, crawlable: crawlable(open) }).toEqual({ path: open, crawlable: true });
    }
  });

  it("closes the signed-in sections, the API and the login page reached from them", () => {
    const closed = [
      "/modules",
      "/modules/5",
      "/lessons/12/review/3",
      "/quiz/play/abc",
      "/quizzes",
      "/trial-test/7",
      "/profile",
      "/settings",
      "/admin/bank",
      "/join",
      "/api/backend/health",
      "/api/auth/session",
      "/?callbackUrl=%2Fmodules",
    ];
    for (const page of closed) {
      expect({ path: page, crawlable: crawlable(page) }).toEqual({ path: page, crawlable: false });
    }
  });

  it("lists every top-level section of app/, so a new one is not crawled by accident", () => {
    const sections = readdirSync(appDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      // api/ is closed as a whole; route groups, private folders and dynamic segments add no path of their own.
      .filter((name) => name !== "api" && !/^[([_@]/.test(name))
      .map((name) => `/${name}`);
    expect([...SIGNED_IN_SECTIONS].sort()).toEqual(sections.sort());
  });
});

import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { GET, HEAD } from "@/app/api/stray-prefetch/route";

const require = createRequire(import.meta.url);
type Condition = { type: string; key: string; value?: string };
type Rewrite = { source: string; destination: string; has?: Condition[]; missing?: Condition[] };
const nextConfig = require(path.resolve(__dirname, "..", "next.config.js")) as {
  rewrites: () => Promise<{ beforeFiles: Rewrite[] }>;
};

// The same test Next.js runs for `has` and `missing` header conditions.
function conditionHolds(condition: Condition, headers: Headers): boolean {
  const value = headers.get(condition.key);
  if (value === null) return false;
  return condition.value === undefined || new RegExp(`^${condition.value}$`).test(value);
}

function rewritten(rule: Rewrite, headers: Record<string, string>): boolean {
  const request = new Headers(headers);
  return (
    (rule.has ?? []).every((condition) => conditionHolds(condition, request)) &&
    (rule.missing ?? []).every((condition) => !conditionHolds(condition, request))
  );
}

describe("stray router prefetch on a page request", async () => {
  const { beforeFiles } = await nextConfig.rewrites();
  const rule = beforeFiles.find((entry) => entry.destination === "/api/stray-prefetch");

  it("is rewritten before any page renders", () => {
    expect(rule).toBeDefined();
    expect(rule?.source).toBe("/:path*");
  });

  it("catches Next-Router-Prefetch without RSC: 1, the request that threw on '/'", () => {
    expect(rewritten(rule!, { "next-router-prefetch": "1" })).toBe(true);
    expect(rewritten(rule!, { "next-router-prefetch": "1", rsc: "0" })).toBe(true);
  });

  it("leaves real client-router requests and plain page requests alone", () => {
    expect(rewritten(rule!, { "next-router-prefetch": "1", rsc: "1" })).toBe(false);
    expect(rewritten(rule!, { rsc: "1" })).toBe(false);
    expect(rewritten(rule!, { accept: "text/html" })).toBe(false);
  });

  it("answers with a plain, uncached 400", async () => {
    for (const handler of [GET, HEAD]) {
      const response = handler();
      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });
});

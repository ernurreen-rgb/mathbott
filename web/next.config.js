const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { buildContentSecurityPolicy } = require("./lib/csp");

const CSP_HEADER = "Content-Security-Policy";

/**
 * 'sha256-...' sources for the inline scripts of a file in public/, so the CSP
 * follows the file instead of a hash copied by hand. The HTML parser turns
 * CRLF into LF before the browser hashes a script, so this does the same.
 */
function inlineScriptHashes(publicFile) {
  const html = readFileSync(path.join(__dirname, "public", publicFile), "utf8");
  return [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes = ""]) => !/\ssrc\s*=/i.test(attributes))
    .map(([, , body]) => body.replace(/\r\n?/g, "\n"))
    .map((body) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
}

// Pages get a per-request nonce CSP from middleware.ts. Everything that
// middleware skips gets a static CSP here (no inline scripts at all), so no
// response carries two CSP headers. Keep in sync with the middleware matcher;
// tests/csp.test.ts checks that every path gets exactly one CSP.
const STATIC_CSP_SOURCES = [
  "/api/:path*",
  "/_next/static/:path*",
  "/_next/image",
  "/favicon.ico",
  "/icons/:path*",
  "/.well-known/:path*",
  // The CSP of the worker script also governs the worker's own fetches.
  "/sw.js",
  "/manifest.webmanifest",
  "/robots.txt",
];
const staticContentSecurityPolicy = buildContentSecurityPolicy();
// The offline page is cached by the service worker and must work with no
// network, so its small inline script is allowed by hash.
const offlineContentSecurityPolicy = buildContentSecurityPolicy({
  scriptHashes: inlineScriptHashes("offline.html"),
});

const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
];

// A page request with Next-Router-Prefetch but without "RSC: 1" is rendered by
// Next.js as a prefetch, which with no loading.tsx in the app throws
// "location is not defined" on the server. The Next.js client always sends
// "RSC: 1" with a prefetch, so such a request is never a real visitor's page.
// Middleware cannot see router headers, so this rewrite sends it to a plain 400
// (app/api/stray-prefetch/route.ts); tests/stray-prefetch.test.ts checks it.
const STRAY_PREFETCH_REWRITE = {
  source: "/:path*",
  has: [{ type: "header", key: "next-router-prefetch" }],
  missing: [{ type: "header", key: "rsc", value: "1" }],
  destination: "/api/stray-prefetch",
};

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    domains: [],
  },
  async rewrites() {
    return { beforeFiles: [STRAY_PREFETCH_REWRITE], afterFiles: [], fallback: [] };
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      ...STATIC_CSP_SOURCES.map((source) => ({
        source,
        headers: [{ key: CSP_HEADER, value: staticContentSecurityPolicy }],
      })),
      {
        source: "/offline.html",
        headers: [{ key: CSP_HEADER, value: offlineContentSecurityPolicy }],
      },
      {
        // Browsers must always revalidate the service worker script so
        // updates are picked up on the next load.
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ];
  },
};

module.exports = nextConfig;

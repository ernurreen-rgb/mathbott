import type { NextConfig } from "next";

const internalApiUrl = (process.env.INTERNAL_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  async rewrites() {
    // In production Caddy routes /api/v2/* directly to api:8000 before Next.js;
    // in local dev (without Caddy) Next.js transparently proxies /api/v2/* on the same origin.
    return [
      {
        source: "/api/v2/:path*",
        destination: `${internalApiUrl}/api/v2/:path*`,
      },
    ];
  },
};

export default nextConfig;

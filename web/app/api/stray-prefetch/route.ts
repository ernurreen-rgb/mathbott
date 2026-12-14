/**
 * Answer for a page request that says it is a client-router prefetch
 * (Next-Router-Prefetch) but is not an RSC request (no "RSC: 1"). The Next.js
 * client never sends that; bots and replayed prefetches do. Rendered as a page,
 * Next.js treats it as a prefetch: with no loading.tsx in the app it leaves the
 * page segment out, and the layout router then fetches it during server
 * rendering and throws "ReferenceError: location is not defined" (seen on "/"
 * on 13 Dec 2026). Middleware never sees these router headers, so
 * next.config.js rewrites such requests here.
 */
export const dynamic = "force-dynamic";

function badRequest(): Response {
  return new Response("Bad Request", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const GET = badRequest;
export const HEAD = badRequest;

import type { MetadataRoute } from "next";

/**
 * Sections that need a Google sign-in. An anonymous visitor (and so a search
 * engine) gets the page rendered on the server and is then sent to the login
 * page at /?callbackUrl=..., so crawling them indexes nothing and only spends
 * Active CPU from the Vercel Hobby budget. tests/robots.test.ts checks that
 * every top-level section of app/ is listed here.
 */
export const SIGNED_IN_SECTIONS = [
  "/achievements",
  "/admin",
  "/join",
  "/lessons",
  "/modules",
  "/profile",
  "/quiz",
  "/quizzes",
  "/settings",
  "/task-builder",
  "/trial-test",
] as const;

/**
 * The landing page stays open; so do /_next/static, /icons and the manifest,
 * which a search engine needs to render it.
 */
export function buildRobots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        ...SIGNED_IN_SECTIONS,
        "/api/",
        // The login page reached from a signed-in section: the same page as "/".
        "/*?callbackUrl=",
      ],
    },
  };
}

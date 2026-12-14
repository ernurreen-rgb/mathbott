import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export type ApiSchemas = components["schemas"];

/**
 * Single-origin typed API client backed by FastAPI OpenAPI 3.1 schema.
 * Uses relative URLs so Caddy (prod) and Next.js rewrite (dev) share one origin
 * with HostOnly `qm_session` cookies — zero CORS preflights and zero HMAC proxy.
 */
export const apiClient = createClient<paths>({
  baseUrl: "",
  credentials: "include",
});

export function extractApiError(error: unknown, fallback = "Request failed"): string {
  if (typeof error === "object" && error !== null && "detail" in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

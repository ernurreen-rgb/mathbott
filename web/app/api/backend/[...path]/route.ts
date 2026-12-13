/**
 * Next.js API route that proxies requests to the FastAPI backend.
 * It is the trusted boundary for backend admin access in production.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";

import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import {
  MAX_PROXY_BODY_BYTES,
  normalizeProxyRequestBody,
  readBoundedRequestBody,
} from "@/lib/proxy-request-body";
import {
  pathRequiresProxyUserEmail,
  pathSupportsOptionalProxyIdentity,
} from "@/lib/proxy-auth-paths";
import {
  isQuizEntryRequest,
  proxyClientKeySignature,
  proxyClientNetworkKey,
  PROXY_CLIENT_KEY_HEADER,
  PROXY_CLIENT_KEY_SIGNATURE_HEADER,
  quizEntryClientKey,
  quizEntryClientSignature,
  QUIZ_ENTRY_KEY_HEADER,
  QUIZ_ENTRY_SIGNATURE_HEADER,
} from "@/lib/quiz-entry-identity";

// Matches the API function limit: AI twin drafts can take most of a minute.
export const maxDuration = 60;

const BACKEND_URL = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/+$/, "");
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const PROXY_FETCH_TIMEOUT_MS = 55_000;
const INTERNAL_PROXY_SHARED_SECRET =
  process.env.INTERNAL_PROXY_SHARED_SECRET?.trim() ||
  (IS_PRODUCTION ? "" : "dev-internal-proxy-secret-change-me");
const KNOWN_PROXY_PLACEHOLDER_SECRETS = new Set([
  "replace-with-a-random-32-char-secret",
  "dev-internal-proxy-secret-change-me",
]);
const KNOWN_NEXTAUTH_PLACEHOLDER_SECRETS = new Set([
  "replace-with-a-random-32-char-secret",
  "dev-secret-key-change-in-production",
  "your-secret-key-here",
]);

// The first request this function instance serves waited for it to start (a cold start).
let servedARequest = false;

/**
 * Server-Timing for students' devices (lib/request-timing.ts): the API's own part ("app",
 * "api-cold"), this proxy's call to the API ("api") and all of this proxy's time ("proxy").
 * Whatever a device waited beyond "proxy" was spent on its network.
 */
function proxyServerTiming(startedAt: number, upstreamMs: number | null, upstreamTiming: string | null): string {
  const parts: string[] = [];
  if (upstreamTiming) parts.push(upstreamTiming.slice(0, 200));
  if (upstreamMs !== null) parts.push(`api;dur=${upstreamMs.toFixed(1)}`);
  parts.push(`proxy;dur=${(performance.now() - startedAt).toFixed(1)}`);
  if (!servedARequest) {
    servedARequest = true;
    parts.push("proxy-cold");
  }
  return parts.join(", ");
}

const STRIP_REQUEST_HEADERS = new Set([
  "authorization",
  "connection",
  "content-length",
  "cookie",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-real-ip",
  "x-proxy-request-ts",
  "x-proxy-request-signature",
  "x-proxy-request-nonce",
  "x-proxy-request-signature-v2",
  QUIZ_ENTRY_KEY_HEADER,
  QUIZ_ENTRY_SIGNATURE_HEADER,
  PROXY_CLIENT_KEY_HEADER,
  PROXY_CLIENT_KEY_SIGNATURE_HEADER,
  "x-proxy-user-email",
  "x-proxy-body-sha256",
  "x-proxy-content-type",
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(request, params);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(request, params);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(request, params);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(request, params);
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(request, params);
}

function isMutatingMethod(method: string): boolean {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

function tryGetOrigin(value: string | null): string | null {
  if (!value || !value.trim()) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function isTrustedOrigin(request: NextRequest): boolean {
  const configuredOrigin = tryGetOrigin(process.env.NEXTAUTH_URL || null);
  const appOrigin = IS_PRODUCTION
    ? configuredOrigin
    : configuredOrigin || tryGetOrigin(request.nextUrl.origin);
  if (!appOrigin) return false;
  // If Origin header is present (including "null"), never fall back to Referer.
  const rawOrigin = request.headers.get("origin");
  if (rawOrigin !== null) {
    const parsedOrigin = tryGetOrigin(rawOrigin);
    return parsedOrigin !== null && parsedOrigin === appOrigin;
  }
  const refererOrigin = tryGetOrigin(request.headers.get("referer"));
  return refererOrigin !== null && refererOrigin === appOrigin;
}

function buildProxySignature({
  method,
  path,
  rawQuery,
  userEmail,
  timestamp,
  nonce,
  bodySha256,
  contentType,
}: {
  method: string;
  path: string;
  rawQuery: string;
  userEmail: string;
  timestamp: string;
  nonce?: string;
  bodySha256?: string;
  contentType?: string;
}): string {
  const canonicalPayloadParts = [
    method.toUpperCase(),
    path,
    rawQuery,
    userEmail,
    timestamp,
  ];
  if (nonce !== undefined) {
    canonicalPayloadParts.push(nonce);
  }
  if (bodySha256 !== undefined) {
    canonicalPayloadParts.push(bodySha256);
    canonicalPayloadParts.push(contentType || "");
  }
  const canonicalPayload = canonicalPayloadParts.join("\n");
  return createHmac("sha256", INTERNAL_PROXY_SHARED_SECRET)
    .update(canonicalPayload, "utf8")
    .digest("hex");
}

async function prepareBodyForProxy(
  body: BodyInit | undefined,
  contentType: string,
  method: string
): Promise<{ body: BodyInit | undefined; bodySha256?: string; contentType: string }> {
  if (!isMutatingMethod(method)) {
    return { body, contentType };
  }

  body = normalizeProxyRequestBody(body, contentType);

  if (body instanceof FormData) {
    const serialized = new Request("http://internal.local", {
      method,
      body,
    });
    const buffer = Buffer.from(await serialized.arrayBuffer());
    const serializedContentType = serialized.headers.get("content-type") || contentType;
    return {
      body: buffer,
      bodySha256: createHash("sha256").update(buffer).digest("hex"),
      contentType: serializedContentType,
    };
  }

  const bodyBytes =
    typeof body === "string"
      ? Buffer.from(body, "utf8")
      : body instanceof Buffer
        ? body
        : body
          ? Buffer.from(await new Response(body).arrayBuffer())
          : Buffer.alloc(0);

  return {
    body,
    bodySha256: createHash("sha256").update(bodyBytes).digest("hex"),
    contentType,
  };
}

async function getProxyUserEmail(request: NextRequest): Promise<string | null> {
  const nextAuthSecret =
    process.env.NEXTAUTH_SECRET?.trim() ||
    (IS_PRODUCTION ? "" : "dev-secret-key-change-in-production");
  if (!nextAuthSecret) {
    return null;
  }
  if (IS_PRODUCTION && KNOWN_NEXTAUTH_PLACEHOLDER_SECRETS.has(nextAuthSecret)) {
    return null;
  }
  const token = await getToken({
    req: request,
    secret: nextAuthSecret,
  });
  const email = typeof token?.email === "string" ? token.email.trim().toLowerCase() : "";
  return email || null;
}

function hasInvalidPathSegment(segments: string[]): boolean {
  if (!segments.length) return true;
  for (const raw of segments) {
    if (!raw || raw === "." || raw === ".." || raw.includes("\0") || raw.includes("/") || raw.includes("\\")) {
      return true;
    }
    try {
      const decoded = decodeURIComponent(raw);
      if (
        !decoded ||
        decoded === "." ||
        decoded === ".." ||
        decoded.includes("\0") ||
        decoded.includes("/") ||
        decoded.includes("\\")
      ) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function encodeBackendPath(pathSegments: string[]): string {
  return pathSegments.map((segment) => encodeURIComponent(segment)).join("/");
}

function normalizeEmail(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isEmailPathSegment(value: string | null | undefined): boolean {
  const normalized = normalizeEmail(value);
  return /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(normalized);
}

function pathContainsPrivateEmail(pathSegments: string[]): boolean {
  const privateSegment = pathSegments[2];
  return (
    ((pathSegments[0] === "user" && pathSegments[1] === "web") ||
      (pathSegments[0] === "export" && pathSegments[1] === "user")) &&
    isEmailPathSegment(privateSegment)
  );
}

function replacePrivatePathEmail(pathSegments: string[], proxyUserEmail: string): string[] {
  const nextSegments = [...pathSegments];
  if (pathContainsPrivateEmail(nextSegments)) {
    nextSegments[2] = proxyUserEmail;
  }
  return nextSegments;
}

function hasEmailSearchParam(searchParams: URLSearchParams): boolean {
  // Presence matters even when the first value is blank. set() below replaces
  // every occurrence so the backend cannot select a different repeated value.
  return searchParams.has("email");
}

function isJsonContentType(mediaType: string): boolean {
  return !mediaType || mediaType === "application/json" ||
    (mediaType.startsWith("application/") && mediaType.endsWith("+json"));
}

function redactPath(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) => {
      try {
        const decoded = decodeURIComponent(segment);
        if (decoded.includes("@")) return "[email]";
        if (decoded.length >= 24 && /^[A-Za-z0-9_-]+$/.test(decoded)) return "[token]";
      } catch {
        return "[invalid]";
      }
      return segment;
    })
    .join("/");
}

function redactBackendUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${redactPath(parsed.pathname)}${parsed.search ? "?[redacted]" : ""}`;
  } catch {
    return "[unparseable backend url]";
  }
}

async function proxyRequest(
  request: NextRequest,
  params: Promise<{ path: string[] }>
) {
  const startedAt = performance.now();
  let upstreamMs: number | null = null;
  try {
    const resolvedParams = await params;
    const originalPathSegments = [...resolvedParams.path];
    const apiPathSegments =
      originalPathSegments[0] === "api" ? originalPathSegments.slice(1) : originalPathSegments;
    if (hasInvalidPathSegment(apiPathSegments)) {
      return NextResponse.json({ detail: "Invalid request path" }, { status: 400 });
    }
    let effectivePathSegments = [...apiPathSegments];
    const searchParams = new URLSearchParams(request.nextUrl.searchParams);
    const preliminaryBackendRequestPath = `/api/${encodeBackendPath(effectivePathSegments)}`;
    const isAdminPath = preliminaryBackendRequestPath.startsWith("/api/admin/");
    const hasPrivatePathEmail = pathContainsPrivateEmail(effectivePathSegments);

    if (IS_PRODUCTION && !INTERNAL_PROXY_SHARED_SECRET) {
      return NextResponse.json(
        { detail: "INTERNAL_PROXY_SHARED_SECRET is not configured" },
        { status: 500 }
      );
    }
    if (IS_PRODUCTION && KNOWN_PROXY_PLACEHOLDER_SECRETS.has(INTERNAL_PROXY_SHARED_SECRET)) {
      return NextResponse.json(
        { detail: "INTERNAL_PROXY_SHARED_SECRET must not use a documented placeholder value" },
        { status: 500 }
      );
    }

    if (IS_PRODUCTION && isMutatingMethod(request.method) && !isTrustedOrigin(request)) {
      return NextResponse.json(
        { detail: "Cross-origin write requests are forbidden" },
        { status: 403 }
      );
    }

    const rawContentLength = request.headers.get("content-length");
    if (rawContentLength) {
      const parsedLength = Number(rawContentLength);
      if (Number.isFinite(parsedLength) && parsedLength > MAX_PROXY_BODY_BYTES) {
        return NextResponse.json(
          { detail: "Request body is too large" },
          { status: 413 }
        );
      }
    }

    const preliminaryRequiresProxyUserEmail =
      isAdminPath ||
      pathRequiresProxyUserEmail(effectivePathSegments, request.method, searchParams) ||
      hasPrivatePathEmail ||
      hasEmailSearchParam(searchParams);

    let sessionEmailResolved = false;
    let cachedSessionEmail: string | null = null;
    if (preliminaryRequiresProxyUserEmail) {
      cachedSessionEmail = await getProxyUserEmail(request);
      sessionEmailResolved = true;
      if (!cachedSessionEmail) {
        return NextResponse.json(
          { detail: "Authenticated session is required" },
          { status: 401 }
        );
      }
    }

    let body: BodyInit | undefined;
    const contentType = request.headers.get("content-type") || "";
    const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
    const isJsonBody = isJsonContentType(mediaType);
    const isMultipartBody = mediaType === "multipart/form-data";
    let bodyHasEmail = false;

    if (isJsonBody && isMutatingMethod(request.method)) {
      const rawBuffer = await readBoundedRequestBody(request, MAX_PROXY_BODY_BYTES);
      if (rawBuffer === null) {
        return NextResponse.json({ detail: "Request body is too large" }, { status: 413 });
      }
      const rawBody = rawBuffer.toString("utf8");
      if (rawBody) {
        try {
          const payload = JSON.parse(rawBody);
          if (
            payload &&
            typeof payload === "object" &&
            !Array.isArray(payload) &&
            Object.prototype.hasOwnProperty.call(payload, "email")
          ) {
            bodyHasEmail = true;
          }
          body = rawBody;
        } catch {
          // Never sign JSON we could not inspect. Backend parsers may accept
          // encodings (e.g. UTF-16) that JSON.parse(request.text()) rejects.
          return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
        }
      } else {
        body = rawBody;
      }
    } else if (isMultipartBody && isMutatingMethod(request.method)) {
      const rawBuffer = await readBoundedRequestBody(request, MAX_PROXY_BODY_BYTES);
      if (rawBuffer === null) {
        return NextResponse.json({ detail: "Request body is too large" }, { status: 413 });
      }
      let formData: FormData;
      try {
        formData = await new Response(new Uint8Array(rawBuffer), {
          headers: { "content-type": contentType },
        }).formData();
      } catch {
        return NextResponse.json({ detail: "Invalid multipart request body" }, { status: 400 });
      }
      bodyHasEmail = formData.has("email");
      // Only re-serialize FormData when email needs rewriting; otherwise forward the bounded buffer directly.
      body = bodyHasEmail ? formData : rawBuffer;
    } else if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        const rawBuffer = await readBoundedRequestBody(request, MAX_PROXY_BODY_BYTES);
        if (rawBuffer === null) {
          return NextResponse.json({ detail: "Request body is too large" }, { status: 413 });
        }
        if (mediaType === "application/x-www-form-urlencoded" || mediaType.startsWith("text/")) {
          const rawBody = rawBuffer.toString("utf8");
          bodyHasEmail = new URLSearchParams(rawBody).has("email");
          body = rawBody;
        } else {
          body = rawBuffer;
        }
      } catch {
        body = undefined;
      }
    }

    const requiresProxyUserEmail = preliminaryRequiresProxyUserEmail || bodyHasEmail;

    let proxyUserEmail = "";
    const hasOptionalIdentity = pathSupportsOptionalProxyIdentity(effectivePathSegments);
    if (requiresProxyUserEmail || hasOptionalIdentity) {
      const sessionEmail = sessionEmailResolved
        ? cachedSessionEmail
        : await getProxyUserEmail(request);
      if (!sessionEmail && requiresProxyUserEmail) {
        return NextResponse.json(
          { detail: "Authenticated session is required" },
          { status: 401 }
        );
      }
      proxyUserEmail = sessionEmail || "";
      if (hasEmailSearchParam(searchParams)) {
        searchParams.set("email", proxyUserEmail);
      }
      if (hasPrivatePathEmail) {
        effectivePathSegments = replacePrivatePathEmail(effectivePathSegments, proxyUserEmail);
      }
      if (isJsonBody && typeof body === "string" && body) {
        try {
          const payload = JSON.parse(body);
          if (
            payload &&
            typeof payload === "object" &&
            !Array.isArray(payload) &&
            Object.prototype.hasOwnProperty.call(payload, "email")
          ) {
            body = JSON.stringify({ ...payload, email: proxyUserEmail });
          }
        } catch {
          return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
        }
      } else if (body instanceof FormData && body.has("email")) {
        body.set("email", proxyUserEmail);
      } else if (
        typeof body === "string" &&
        body &&
        mediaType === "application/x-www-form-urlencoded"
      ) {
        const formParams = new URLSearchParams(body);
        if (formParams.has("email")) {
          formParams.set("email", proxyUserEmail);
          body = formParams.toString();
        }
      }
    }

    // Keep spaces in URL form so forwarding preserves the exact signed bytes.
    // Literal plus signs stay encoded as %2B by URLSearchParams.
    const searchString = searchParams.toString().replace(/\+/g, "%20");
    const backendPath = `api/${encodeBackendPath(effectivePathSegments)}`;
    const backendSignaturePath = `/api/${effectivePathSegments.join("/")}`;
    const url = `${BACKEND_URL}/${backendPath}${searchString ? `?${searchString}` : ""}`;

    console.log(
      `[Proxy] ${request.method} ${redactPath(request.nextUrl.pathname)} -> ${redactBackendUrl(url)}`
    );

    const headers = new Headers();
    request.headers.forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (STRIP_REQUEST_HEADERS.has(lowerKey)) {
        return;
      }
      if (lowerKey === "content-type" && isMultipartBody && isMutatingMethod(request.method)) {
        return;
      }
      headers.set(key, value);
    });

    const preparedBody = await prepareBodyForProxy(body, contentType, request.method);
    body = preparedBody.body;
    if (
      (body instanceof Buffer && body.byteLength > MAX_PROXY_BODY_BYTES) ||
      (typeof body === "string" && Buffer.byteLength(body, "utf8") > MAX_PROXY_BODY_BYTES)
    ) {
      return NextResponse.json({ detail: "Request body is too large" }, { status: 413 });
    }
    const signedBodySha256 = preparedBody.bodySha256;
    const outboundContentType = (preparedBody.contentType || "").trim();
    const signedContentType = outboundContentType.toLowerCase();

    if (outboundContentType) {
      // Preserve exact parameter case (RFC 2046 multipart boundaries are case-sensitive).
      headers.set("Content-Type", outboundContentType);
    } else if (contentType.includes("application/json") && body) {
      headers.set("Content-Type", "application/json");
    }

    if (INTERNAL_PROXY_SHARED_SECRET) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = randomUUID();
      const legacySignature = buildProxySignature({
        method: request.method,
        path: backendSignaturePath,
        rawQuery: searchString,
        userEmail: proxyUserEmail,
        timestamp,
      });
      const signatureV2 = buildProxySignature({
        method: request.method,
        path: backendSignaturePath,
        rawQuery: searchString,
        userEmail: proxyUserEmail,
        timestamp,
        nonce,
        bodySha256: signedBodySha256,
        contentType: signedBodySha256 ? signedContentType : undefined,
      });
      headers.set("X-Proxy-Request-Ts", timestamp);
      headers.set("X-Proxy-Request-Nonce", nonce);
      headers.set("X-Proxy-Request-Signature", legacySignature);
      headers.set("X-Proxy-Request-Signature-V2", signatureV2);
      const clientIdentityOptions = {
        vercel: process.env.VERCEL === "1",
        trustedIpHeader: process.env.TRUSTED_CLIENT_IP_HEADER,
      };
      const proxyClientKey = proxyClientNetworkKey(
        request.headers,
        INTERNAL_PROXY_SHARED_SECRET,
        clientIdentityOptions,
      );
      if (proxyClientKey) {
        headers.set(PROXY_CLIENT_KEY_HEADER, proxyClientKey);
        headers.set(
          PROXY_CLIENT_KEY_SIGNATURE_HEADER,
          proxyClientKeySignature({
            clientKey: proxyClientKey,
            timestamp,
            nonce,
            requestSignature: signatureV2,
            secret: INTERNAL_PROXY_SHARED_SECRET,
          }),
        );
      }
      if (isQuizEntryRequest(request.method, effectivePathSegments)) {
        const clientKey = quizEntryClientKey(
          request.headers,
          INTERNAL_PROXY_SHARED_SECRET,
          clientIdentityOptions,
        );
        headers.set(QUIZ_ENTRY_KEY_HEADER, clientKey);
        headers.set(QUIZ_ENTRY_SIGNATURE_HEADER, quizEntryClientSignature({
          clientKey, timestamp, nonce, requestSignature: signatureV2, secret: INTERNAL_PROXY_SHARED_SECRET,
        }));
      }
      if (signedBodySha256) {
        headers.set("X-Proxy-Body-Sha256", signedBodySha256);
        headers.set("X-Proxy-Content-Type", signedContentType);
      }
      if (proxyUserEmail) {
        headers.set("X-Proxy-User-Email", proxyUserEmail);
      }
    }

    const upstreamStartedAt = performance.now();
    const response = await fetch(url, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS),
    });

    const responseContentType = (response.headers.get("content-type") || "").toLowerCase();
    const responseDisposition = (response.headers.get("content-disposition") || "").toLowerCase();
    const isBinary =
      responseContentType.startsWith("image/") ||
      responseContentType.includes("application/octet-stream") ||
      responseContentType.includes("application/pdf") ||
      responseContentType.includes("application/zip") ||
      responseContentType.includes("text/csv") ||
      responseDisposition.includes("attachment");

    let nextResponse: NextResponse;
    if (isBinary) {
      const buffer = Buffer.from(await response.arrayBuffer());
      upstreamMs = performance.now() - upstreamStartedAt;
      nextResponse = new NextResponse(buffer, {
        status: response.status,
        statusText: response.statusText,
      });
    } else {
      const data = await response.text();
      upstreamMs = performance.now() - upstreamStartedAt;

      if (!response.ok) {
        console.error(`Backend API error (${response.status}):`, redactBackendUrl(url));
        console.error("Response:", data.substring(0, 500));
      }

      const trimmed = data.trim();
      const looksLikeJson =
        responseContentType.includes("application/json") ||
        trimmed.startsWith("{") ||
        trimmed.startsWith("[");

      if (looksLikeJson && trimmed) {
        try {
          nextResponse = NextResponse.json(JSON.parse(data), {
            status: response.status,
            statusText: response.statusText,
          });
        } catch {
          nextResponse = new NextResponse(data, {
            status: response.status,
            statusText: response.statusText,
          });
        }
      } else {
        nextResponse = new NextResponse(data || null, {
          status: response.status,
          statusText: response.statusText,
        });
      }
    }

    response.headers.forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey === "content-length" ||
        lowerKey === "content-encoding" ||
        lowerKey === "transfer-encoding" ||
        lowerKey === "connection" ||
        lowerKey === "keep-alive" ||
        lowerKey === "set-cookie" ||
        lowerKey.startsWith("access-control-")
      ) {
        return;
      }
      nextResponse.headers.set(key, value);
    });
    nextResponse.headers.set(
      "Server-Timing",
      proxyServerTiming(startedAt, upstreamMs, response.headers.get("server-timing")),
    );

    return nextResponse;
  } catch (error: unknown) {
    console.error("Proxy error:", error);
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    const headers = { "Server-Timing": proxyServerTiming(startedAt, upstreamMs, null) };
    if (isTimeout) {
      return NextResponse.json({ detail: "Backend request timed out" }, { status: 504, headers });
    }
    const detail =
      !IS_PRODUCTION && error instanceof Error && error.message ? error.message : "Proxy error";
    return NextResponse.json({ detail }, { status: 500, headers });
  }
}

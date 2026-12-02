// Announcements from the admin panel (bot/services/announcements.py): the modules map banner,
// its "closed" memory on this device, and the admin page's texts.
import type {
  AdminAnnouncementPush,
  AnnouncementDelivery,
  Module,
  ModulesMapResponse,
  StudentAnnouncement,
} from "@/types";

// The API's limits (bot/services/announcements.py); the form counts down to them.
export const ANNOUNCEMENT_TITLE_MAX = 80;
export const ANNOUNCEMENT_BODY_MAX = 300;
export const ANNOUNCEMENT_LINK_MAX = 200;

const DISMISSED_KEY_PREFIX = "qazmath.announcements-closed:";
const DISMISSED_KEEP = 20;

/**
 * A path inside the site, or null. Same rules as the API and the service worker (safeAppPath):
 * never another site ("//host", "/\host", "https://..."), never /api.
 */
export function safeAnnouncementPath(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > ANNOUNCEMENT_LINK_MAX) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/[\u0000- \u007F"<>`]/.test(value)) return null;
  try {
    const base = "https://qazmath.invalid";
    const parsed = new URL(value, base);
    if (parsed.origin !== base || parsed.pathname.startsWith("//")) return null;
    if (parsed.pathname === "/api" || parsed.pathname.startsWith("/api/")) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function asAnnouncement(value: unknown): StudentAnnouncement | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "number" || typeof item.title !== "string" || typeof item.body !== "string") return null;
  if (!item.title.trim() || !item.body.trim()) return null;
  return {
    id: item.id,
    title: item.title,
    body: item.body,
    link_path: safeAnnouncementPath(item.link_path),
    created_at: typeof item.created_at === "string" ? item.created_at : null,
  };
}

/** The map with its banner; an API from before the announcements answers with the plain list. */
export function normalizeModulesMap(data: unknown): ModulesMapResponse {
  if (Array.isArray(data)) return { modules: data as Module[], announcement: null };
  if (data && typeof data === "object") {
    const value = data as Record<string, unknown>;
    return {
      modules: Array.isArray(value.modules) ? (value.modules as Module[]) : [],
      announcement: asAnnouncement(value.announcement),
    };
  }
  return { modules: [], announcement: null };
}

function dismissedKey(email: string): string {
  return `${DISMISSED_KEY_PREFIX}${email.trim().toLowerCase()}`;
}

/**
 * Announcements this account closed on this device. The API remembers it too (on every device);
 * this copy hides the banner at once and covers the minute the API may still serve it.
 */
export function readClosedAnnouncements(email: string | null | undefined): number[] {
  if (!email) return [];
  try {
    const raw = globalThis.localStorage?.getItem(dismissedKey(email));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is number => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

export function rememberClosedAnnouncement(email: string | null | undefined, id: number): void {
  if (!email) return;
  try {
    const ids = [id, ...readClosedAnnouncements(email).filter((known) => known !== id)].slice(0, DISMISSED_KEEP);
    globalThis.localStorage?.setItem(dismissedKey(email), JSON.stringify(ids));
  } catch {
    // Private mode or storage turned off: the API still remembers it.
  }
}

/** The key that makes sending idempotent: one per confirmation, so a double click sends once. */
export function makeClientRequestId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What the admin typed into "Сілтеме": a path, or this site's full URL turned into its path. */
export function linkInputToPath(input: string, siteOrigin: string): string {
  const value = input.trim();
  if (!value) return "";
  if (siteOrigin && value.toLowerCase().startsWith(siteOrigin.toLowerCase())) {
    const rest = value.slice(siteOrigin.length);
    return rest.startsWith("/") ? rest : `/${rest}`;
  }
  return value;
}

export type AnnouncementFormErrors = Partial<Record<"title" | "body" | "link", string>>;

/** The form's own check before the confirmation (the API checks the same again). */
export function validateAnnouncementForm(
  form: { title: string; body: string; link: string },
  siteOrigin: string
): AnnouncementFormErrors {
  const errors: AnnouncementFormErrors = {};
  const title = form.title.trim();
  const body = form.body.trim();
  if (!title) errors.title = "Тақырыпты жазыңыз.";
  else if (title.length > ANNOUNCEMENT_TITLE_MAX) errors.title = `Тақырып ${ANNOUNCEMENT_TITLE_MAX} таңбадан аспауы керек.`;
  if (!body) errors.body = "Мәтінді жазыңыз.";
  else if (body.length > ANNOUNCEMENT_BODY_MAX) errors.body = `Мәтін ${ANNOUNCEMENT_BODY_MAX} таңбадан аспауы керек.`;
  const link = linkInputToPath(form.link, siteOrigin);
  if (link && !safeAnnouncementPath(link)) errors.link = "Сілтеме сайттың ішіндегі бет болуы керек, мысалы /modules/1.";
  return errors;
}

export const PUSH_STATUS_LABELS: Record<AdminAnnouncementPush["status"], string> = {
  none: "Push жіберілмеді",
  disabled: "Push бапталмаған",
  sending: "Жіберілуде",
  partial: "Толық жіберілмеді",
  done: "Жіберілді",
};

export function deliverySummary(delivery: Pick<AnnouncementDelivery, "sent" | "failed" | "removed">): string {
  return `Жеткізілді: ${delivery.sent}, қате: ${delivery.failed}, ескірген жазылым өшірілді: ${delivery.removed}`;
}

/** FastAPI's 422 answer is a JSON list; show its messages instead of the raw JSON. */
export function readableApiError(error: string): string {
  try {
    const parsed = JSON.parse(error);
    if (Array.isArray(parsed)) {
      const messages = parsed
        .map((item) => (typeof item?.msg === "string" ? item.msg.replace(/^Value error, /, "") : ""))
        .filter(Boolean);
      if (messages.length) return messages.join(" ");
    }
  } catch {
    // Not JSON: already a readable message.
  }
  return error;
}

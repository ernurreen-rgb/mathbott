import { apiPath, fetchWithErrorHandling } from "./client";
import type { AdminAnnouncementCreateRequest, AdminAnnouncementList, AdminAnnouncementSendResponse } from "@/types";

const withEmail = (path: string, email: string) => `${apiPath(path)}?email=${encodeURIComponent(email)}`;
// Sending pushes runs inside the request for about 30 s; the proxy allows 55 s.
const SEND_TIMEOUT_MS = 58_000;

export async function getAdminAnnouncements(email: string) {
  return fetchWithErrorHandling<AdminAnnouncementList>(withEmail("admin/announcements", email), { cache: "no-store" });
}

export async function createAdminAnnouncement(email: string, payload: AdminAnnouncementCreateRequest) {
  return fetchWithErrorHandling<AdminAnnouncementSendResponse>(withEmail("admin/announcements", email), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

export async function endAdminAnnouncement(email: string, id: number) {
  return fetchWithErrorHandling<AdminAnnouncementSendResponse>(withEmail(`admin/announcements/${id}/end`, email), {
    method: "POST",
  });
}

export async function resumeAdminAnnouncementPush(email: string, id: number) {
  return fetchWithErrorHandling<AdminAnnouncementSendResponse>(withEmail(`admin/announcements/${id}/push/resume`, email), {
    method: "POST",
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

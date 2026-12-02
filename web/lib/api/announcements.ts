import { apiPath, fetchWithErrorHandling } from "./client";

// Closing the modules map banner: the proxy replaces the email with the signed-in account.
export async function dismissAnnouncement(id: number, email: string) {
  return fetchWithErrorHandling<{ dismissed: boolean }>(
    `${apiPath(`announcements/${id}/dismiss`)}?email=${encodeURIComponent(email)}`,
    { method: "POST" }
  );
}

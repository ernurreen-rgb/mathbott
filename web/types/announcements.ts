import type { Module } from "./curriculum";

/** The banner on the modules map (GET /api/modules/map?include=announcement). */
export interface StudentAnnouncement {
  id: number;
  title: string;
  body: string;
  /** A path inside the site, e.g. "/modules/3". */
  link_path: string | null;
  created_at: string | null;
}

export interface ModulesMapResponse {
  modules: Module[];
  announcement: StudentAnnouncement | null;
}

export type AnnouncementPushStatus = "none" | "disabled" | "sending" | "partial" | "done";

export interface AdminAnnouncementPush {
  status: AnnouncementPushStatus;
  sent: number;
  failed: number;
  removed: number;
  started_at: string | null;
  finished_at: string | null;
  /** A partial delivery, or one whose sender stopped: «Жалғастыру» sends to the remaining devices. */
  can_resume: boolean;
}

export interface AdminAnnouncement {
  id: number;
  title: string;
  body: string;
  link_path: string | null;
  created_at: string | null;
  created_by_email: string | null;
  ended_at: string | null;
  ended_by_email: string | null;
  active: boolean;
  dismissed_count: number;
  push: AdminAnnouncementPush;
}

export interface AdminAnnouncementList {
  items: AdminAnnouncement[];
  can_send: boolean;
  push: { enabled: boolean; devices: number; students: number };
}

export interface AnnouncementDelivery {
  status: "done" | "partial";
  sent: number;
  failed: number;
  removed: number;
  error?: boolean;
}

export interface AdminAnnouncementCreateRequest {
  title: string;
  body: string;
  link_path: string | null;
  send_push: boolean;
  client_request_id: string;
}

export interface AdminAnnouncementSendResponse {
  announcement: AdminAnnouncement;
  created?: boolean;
  delivery: AnnouncementDelivery | null;
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import toast from "react-hot-toast";

import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import {
  createAdminAnnouncement,
  endAdminAnnouncement,
  getAdminAnnouncements,
  resumeAdminAnnouncementPush,
} from "@/lib/api";
import {
  deliverySummary,
  linkInputToPath,
  makeClientRequestId,
  readableApiError,
  validateAnnouncementForm,
  type AnnouncementFormErrors,
} from "@/lib/announcements";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import type { AdminAnnouncement, AdminAnnouncementList, AdminAnnouncementSendResponse } from "@/types";
import AnnouncementComposer, { type AnnouncementDraft } from "./_components/AnnouncementComposer";
import AnnouncementHistory from "./_components/AnnouncementHistory";
import ConfirmSendDialog from "./_components/ConfirmSendDialog";

const EMPTY_DRAFT: AnnouncementDraft = { title: "", body: "", link: "", sendPush: true };

function reportDelivery(response: AdminAnnouncementSendResponse) {
  const delivery = response.delivery;
  if (!delivery) return;
  if (delivery.status === "partial") {
    toast(
      `Push барлық құрылғыға жетіп үлгермеді (${deliverySummary(delivery)}). Тізімнен «Жіберуді жалғастыру» басыңыз.`,
      { icon: "⚠️", duration: 10_000 }
    );
  } else {
    toast.success(`Push: ${deliverySummary(delivery)}`, { duration: 8_000 });
  }
}

export default function AdminAnnouncementsPage() {
  const { data: session, status } = useSession();
  const email = session?.user?.email || "";
  const { loading: accessLoading, allowed } = useAdminPageAccess("review", status, email || null);

  const [list, setList] = useState<AdminAnnouncementList | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AnnouncementDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<AnnouncementFormErrors>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [siteOrigin, setSiteOrigin] = useState("");
  // One id per confirmation: a second click, or a retry after a lost answer, cannot send twice.
  const requestIdRef = useRef<string | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    setSiteOrigin(window.location.origin);
  }, []);

  const load = useCallback(async () => {
    if (!email) return;
    const { data, error } = await getAdminAnnouncements(email);
    if (error) {
      setLoadError(error);
    } else {
      setList(data);
      setLoadError(null);
    }
    setLoading(false);
  }, [email]);

  useEffect(() => {
    if (allowed && email) void load();
  }, [allowed, email, load]);

  const openConfirm = () => {
    const found = validateAnnouncementForm(draft, siteOrigin);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    requestIdRef.current = makeClientRequestId();
    setSendError(null);
    setConfirmOpen(true);
  };

  const cancelConfirm = useCallback(() => {
    if (sendingRef.current) return;
    setConfirmOpen(false);
    requestIdRef.current = null;
  }, []);

  const send = async () => {
    if (sendingRef.current || !email || !requestIdRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    const link = linkInputToPath(draft.link, siteOrigin);
    const { data, error } = await createAdminAnnouncement(email, {
      title: draft.title.trim(),
      body: draft.body.trim(),
      link_path: link || null,
      send_push: Boolean(draft.sendPush && list?.push.enabled),
      client_request_id: requestIdRef.current,
    });
    sendingRef.current = false;
    setSending(false);
    if (error || !data) {
      // The dialog stays open with the same request id: «Иә, жіберу» again cannot send twice.
      setSendError(readableApiError(error || "Жіберу мүмкін болмады"));
      return;
    }
    setConfirmOpen(false);
    requestIdRef.current = null;
    setDraft(EMPTY_DRAFT);
    setErrors({});
    toast.success(data.created === false ? "Бұл хабарландыру бұрын жарияланған." : "Хабарландыру жарияланды.");
    reportDelivery(data);
    await load();
  };

  const endAnnouncement = async (item: AdminAnnouncement) => {
    if (!email || busyId !== null) return;
    if (!window.confirm(`«${item.title}» баннерін оқушылардан жасыру керек пе?`)) return;
    setBusyId(item.id);
    const { error } = await endAdminAnnouncement(email, item.id);
    setBusyId(null);
    if (error) {
      toast.error(readableApiError(error));
      return;
    }
    toast.success("Хабарландыру аяқталды: оқушылар оны енді көрмейді.");
    await load();
  };

  const resumePush = async (item: AdminAnnouncement) => {
    if (!email || busyId !== null) return;
    setBusyId(item.id);
    const { data, error } = await resumeAdminAnnouncementPush(email, item.id);
    setBusyId(null);
    if (error || !data) {
      toast.error(readableApiError(error || "Жіберу мүмкін болмады"));
    } else {
      reportDelivery(data);
    }
    await load();
  };

  if (status === "loading" || accessLoading || (allowed && loading)) {
    return (
      <div className="min-h-screen bg-gradient-math animate-gradient pb-20 md:pb-0">
        <DesktopNav />
        <MobileNav currentPage="admin" />
        <div className="container mx-auto px-4 pt-20 md:pt-8 md:ml-64">
          <SkeletonLoader variant="card" className="mb-4" />
          <SkeletonLoader variant="card" className="mb-4" />
        </div>
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl">Қолжетім жоқ</div>
      </div>
    );
  }

  const push = list?.push ?? { enabled: false, devices: 0, students: 0 };
  const canSend = Boolean(list?.can_send);

  return (
    <div className="min-h-screen bg-gradient-math animate-gradient pb-20 md:pb-0 relative">
      <div className="absolute inset-0 bg-black/5" />
      <DesktopNav />
      <MobileNav currentPage="admin" />
      <main className="md:ml-64 px-4 sm:px-6 lg:px-8 py-8 relative z-10">
        <div className="max-w-5xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold text-gray-900">Хабарландырулар</h1>
              <p className="text-gray-600">Барлық оқушыға: модульдер картасындағы баннер және push хабарландыру</p>
            </div>
            <Link
              href="/admin"
              className="self-start rounded-lg border border-white/40 bg-white/70 px-3 py-2 text-sm text-gray-700 hover:bg-white sm:self-auto"
            >
              Артқа
            </Link>
          </div>

          {loadError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700" role="alert">
              {readableApiError(loadError)}
            </div>
          ) : null}

          {list && canSend ? (
            <AnnouncementComposer
              draft={draft}
              errors={errors}
              push={push}
              siteOrigin={siteOrigin}
              busy={sending}
              onChange={(next) => {
                setDraft(next);
                if (Object.keys(errors).length) setErrors(validateAnnouncementForm(next, siteOrigin));
              }}
              onSubmit={openConfirm}
            />
          ) : list ? (
            <div className="rounded-xl border border-gray-200 bg-white/70 p-4 text-sm text-gray-700">
              Хабарландыру барлық оқушыға жететіндіктен, оны тек супер әкімші жібере алады.
            </div>
          ) : null}

          {list ? (
            <AnnouncementHistory
              items={list.items}
              canManage={canSend}
              busyId={busyId}
              onEnd={(item) => void endAnnouncement(item)}
              onResume={(item) => void resumePush(item)}
            />
          ) : null}
        </div>
      </main>

      <ConfirmSendDialog
        open={confirmOpen}
        title={draft.title.trim()}
        sendPush={Boolean(draft.sendPush && push.enabled)}
        devices={push.devices}
        students={push.students}
        sending={sending}
        error={sendError}
        onCancel={cancelConfirm}
        onConfirm={() => void send()}
      />
    </div>
  );
}

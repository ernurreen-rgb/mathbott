"use client";

import { useEffect, useRef } from "react";

/**
 * Asked before an announcement goes to every student. The safe choice has the focus, so Enter
 * does not send by accident; while sending, the confirm button is disabled.
 */
export default function ConfirmSendDialog({
  open,
  title,
  sendPush,
  devices,
  students,
  sending,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  sendPush: boolean;
  devices: number;
  students: number;
  sending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sending) onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, sending, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !sending) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="announcement-confirm-title"
        aria-describedby="announcement-confirm-text"
        className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl"
      >
        <h2 id="announcement-confirm-title" className="text-xl font-bold text-gray-900">
          Барлық оқушыларға жіберу керек пе?
        </h2>
        <div id="announcement-confirm-text" className="mt-3 space-y-2 text-sm text-gray-700">
          <p>
            «<span className="font-semibold">{title}</span>» барлық оқушының модульдер картасында баннер болып
            көрсетіледі.
          </p>
          {sendPush ? (
            <p>
              Push хабарландыру {devices} құрылғыға ({students} оқушы) бірден жіберіледі. Жіберілген push-ты кері
              қайтару мүмкін емес.
            </p>
          ) : (
            <p>Push хабарландыру жіберілмейді.</p>
          )}
          <p>Алдыңғы хабарландыру болса, бұл оны ауыстырады. Баннерді кейін «Аяқтау» арқылы жасыруға болады.</p>
        </div>
        {error ? (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Бас тарту
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            className="rounded-xl bg-purple-600 px-4 py-2 text-sm font-bold text-white hover:bg-purple-700 disabled:opacity-60"
          >
            {sending ? "Жіберілуде..." : "Иә, жіберу"}
          </button>
        </div>
      </div>
    </div>
  );
}

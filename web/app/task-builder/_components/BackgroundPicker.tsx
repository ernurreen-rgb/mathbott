"use client";

import { useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import { apiPath } from "@/lib/api/client";
import { deleteTaskCollectionImage, uploadTaskCollectionImage } from "@/lib/api/constructor";
import { prepareBackground } from "@/lib/constructor-export";
import { useI18n } from "@/lib/i18n/provider";
import type { TaskCollectionImageKind, TaskCollectionSummary } from "@/types/constructor";

/** One of the deck's two pictures: the title slide or the background of the task slides. */
export default function BackgroundPicker({
  collectionId,
  email,
  kind,
  filename,
  disabled,
  onChange,
}: {
  collectionId: number;
  email: string;
  kind: TaskCollectionImageKind;
  filename: string | null;
  disabled?: boolean;
  onChange: (summary: TaskCollectionSummary) => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = t(kind === "title" ? "constructor.titleImage" : "constructor.background");

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const prepared = await prepareBackground(file);
      const result = await uploadTaskCollectionImage(collectionId, kind, prepared, email);
      if (!result.data) {
        if (result.status === 413) throw new Error("image-too-large");
        console.error("Background image upload failed:", result.status, result.error);
        throw new Error("upload");
      }
      onChange(result.data);
    } catch (problem) {
      setError(t(problem instanceof Error && problem.message === "image-too-large" ? "constructor.imageTooLarge" : "constructor.imageFailed"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    const result = await deleteTaskCollectionImage(collectionId, kind, email);
    setBusy(false);
    if (result.data) onChange(result.data);
    else setError(t("constructor.loadError"));
  };

  return (
    <div className="min-w-0">
      <p className="qmu-display text-xs font-bold text-[var(--qmu-fg-2)]">{label}</p>
      {/* A preview of a slide, which is white in the exported file: light in both themes. */}
      <div
        data-theme="light"
        style={{ backgroundColor: "#ffffff" }}
        className="relative mt-2 aspect-video overflow-hidden rounded-xl border-2 border-[var(--qmu-border)]"
      >
        {filename ? (
          // A 16:9 preview of the uploaded slide picture.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={apiPath(`images/${filename}`)} alt={label} className="h-full w-full object-cover" />
        ) : (
          <div className={`flex h-full justify-center text-xs font-semibold text-[#64748b] ${kind === "background" ? "items-end pb-2" : "items-center"}`}>
            {t("constructor.noImage")}
          </div>
        )}
        {kind === "background" && (
          // Where a slide puts "Есеп №N:" and the task text, on the background itself.
          <div aria-hidden="true" className="absolute left-[6%] top-[22%] w-[60%] space-y-[6%]">
            <div className="h-1.5 w-1/4 rounded-full bg-[#2436AE]" />
            <div className="h-1 w-full rounded-full bg-[#64748b]/70" />
            <div className="h-1 w-4/5 rounded-full bg-[#64748b]/70" />
            <div className="h-1 w-1/3 rounded-full bg-[#64748b]/50" />
            <div className="h-1 w-1/3 rounded-full bg-[#64748b]/50" />
          </div>
        )}
        {busy && (
          <div
            className="absolute inset-0 flex items-center justify-center text-xs font-bold text-[#141824]"
            style={{ backgroundColor: "rgba(255, 255, 255, 0.78)" }}
          >
            <Icon name="loader" className="mr-1.5 h-4 w-4 animate-spin" />
            {t("constructor.uploading")}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy || disabled}
          className="qmu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
        >
          <Icon name="upload" className="h-3.5 w-3.5" />
          {t(filename ? "constructor.replace" : "constructor.upload")}
        </button>
        {filename && (
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy || disabled}
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-[var(--qmu-muted)] transition-colors hover:bg-[var(--qmu-danger-soft)] hover:text-[var(--qmu-danger)] disabled:opacity-50"
          >
            <Icon name="trash" className="h-3.5 w-3.5" />
            {t("constructor.remove")}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg"
          className="sr-only"
          aria-label={`${label}: ${t("constructor.upload")}`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </div>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[var(--qmu-danger)]">{error}</p>}
    </div>
  );
}

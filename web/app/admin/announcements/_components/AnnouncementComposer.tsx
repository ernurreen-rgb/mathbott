"use client";

import AnnouncementBanner from "@/components/modules/AnnouncementBanner";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_LINK_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  linkInputToPath,
  safeAnnouncementPath,
  type AnnouncementFormErrors,
} from "@/lib/announcements";

export type AnnouncementDraft = { title: string; body: string; link: string; sendPush: boolean };

const inputClass =
  "mt-1 w-full rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-2 text-sm text-qmu-fg placeholder:text-qmu-muted focus:border-qmu-brand focus:outline-none";

function Counter({ value, max }: { value: string; max: number }) {
  const over = value.trim().length > max;
  return (
    <span className={`text-xs ${over ? "font-bold text-qmu-danger" : "text-qmu-muted"}`}>
      {value.trim().length} / {max}
    </span>
  );
}

/** The super admin's form: title, text, optional link, push or not, and a preview of the banner. */
export default function AnnouncementComposer({
  draft,
  errors,
  push,
  siteOrigin,
  busy,
  onChange,
  onSubmit,
}: {
  draft: AnnouncementDraft;
  errors: AnnouncementFormErrors;
  push: { enabled: boolean; devices: number; students: number };
  siteOrigin: string;
  busy: boolean;
  onChange: (draft: AnnouncementDraft) => void;
  onSubmit: () => void;
}) {
  const previewLink = safeAnnouncementPath(linkInputToPath(draft.link, siteOrigin));
  const hasPreview = draft.title.trim() || draft.body.trim();

  return (
    <form
      className="qmu-card p-5 sm:p-6"
      aria-labelledby="announcement-form-title"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h2 id="announcement-form-title" className="qmu-display text-xl font-bold text-qmu-fg">
        Жаңа хабарландыру
      </h2>
      <p className="mt-1 text-sm text-qmu-muted">
        Модульдер картасында барлық оқушыға баннер болып шығады; оқушы оны жапқанша немесе жаңа хабарландыру
        жарияланғанша тұрады.
      </p>

      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <label className="block text-sm font-semibold text-qmu-fg-2">
            <span className="flex items-center justify-between">
              Тақырып <Counter value={draft.title} max={ANNOUNCEMENT_TITLE_MAX} />
            </span>
            <input
              type="text"
              value={draft.title}
              maxLength={ANNOUNCEMENT_TITLE_MAX + 20}
              onChange={(event) => onChange({ ...draft, title: event.target.value })}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? "announcement-title-error" : undefined}
              className={inputClass}
              placeholder="Мысалы: Жаңа модуль қосылды"
            />
            {errors.title ? (
              <span id="announcement-title-error" className="mt-1 block text-xs text-qmu-danger">
                {errors.title}
              </span>
            ) : null}
          </label>

          <label className="block text-sm font-semibold text-qmu-fg-2">
            <span className="flex items-center justify-between">
              Мәтін <Counter value={draft.body} max={ANNOUNCEMENT_BODY_MAX} />
            </span>
            <textarea
              value={draft.body}
              rows={4}
              maxLength={ANNOUNCEMENT_BODY_MAX + 50}
              onChange={(event) => onChange({ ...draft, body: event.target.value })}
              aria-invalid={errors.body ? true : undefined}
              aria-describedby={errors.body ? "announcement-body-error" : undefined}
              className={inputClass}
              placeholder="Қысқа мәтін: не өзгерді, оқушы не істеуі керек."
            />
            {errors.body ? (
              <span id="announcement-body-error" className="mt-1 block text-xs text-qmu-danger">
                {errors.body}
              </span>
            ) : null}
          </label>

          <label className="block text-sm font-semibold text-qmu-fg-2">
            Сілтеме (міндетті емес)
            <input
              type="text"
              inputMode="url"
              value={draft.link}
              maxLength={ANNOUNCEMENT_LINK_MAX + 100}
              onChange={(event) => onChange({ ...draft, link: event.target.value })}
              aria-invalid={errors.link ? true : undefined}
              aria-describedby="announcement-link-hint"
              className={inputClass}
              placeholder="/modules/1"
            />
            <span id="announcement-link-hint" className={`mt-1 block text-xs ${errors.link ? "text-qmu-danger" : "text-qmu-muted"}`}>
              {errors.link || "Сайттың ішіндегі бет, мысалы /modules/1 (осы сайттың толық сілтемесін де қоюға болады)."}
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-sm text-qmu-fg-2">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-qmu-brand"
              checked={draft.sendPush && push.enabled}
              disabled={!push.enabled}
              onChange={(event) => onChange({ ...draft, sendPush: event.target.checked })}
            />
            <span>
              <span className="font-semibold text-qmu-fg">Push хабарландыру да жіберу</span>
              <span className="block text-xs text-qmu-muted mt-0.5">
                {push.enabled
                  ? `Еске салуды қосқан ${push.students} оқушының ${push.devices} құрылғысына.`
                  : "Push бапталмаған (серверде VAPID кілттері жоқ): тек баннер жарияланады."}
              </span>
            </span>
          </label>
        </div>

        <div>
          <p className="text-sm font-semibold text-qmu-fg-2">Оқушылар осылай көреді</p>
          <div className="mt-1.5 rounded-2xl border-2 border-dashed border-qmu-border bg-qmu-surface-2 p-3">
            {hasPreview ? (
              <AnnouncementBanner
                announcement={{
                  id: 0,
                  title: draft.title.trim() || "Тақырып",
                  body: draft.body.trim() || "Мәтін",
                  link_path: previewLink,
                }}
              />
            ) : (
              <p className="p-6 text-center text-sm text-qmu-muted">Тақырып пен мәтінді жазсаңыз, баннер осында көрінеді.</p>
            )}
          </div>
        </div>
      </div>

      <div className="mt-5 flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="qmu-btn-primary px-5 py-2.5 text-sm disabled:opacity-60"
        >
          Жіберу...
        </button>
      </div>
    </form>
  );
}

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
  "mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-200";

function Counter({ value, max }: { value: string; max: number }) {
  const over = value.trim().length > max;
  return (
    <span className={`text-xs ${over ? "font-semibold text-red-700" : "text-gray-500"}`}>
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
      className="glass rounded-2xl border border-white/30 p-4 sm:p-6"
      aria-labelledby="announcement-form-title"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h2 id="announcement-form-title" className="text-xl font-semibold text-gray-900">
        Жаңа хабарландыру
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        Модульдер картасында барлық оқушыға баннер болып шығады; оқушы оны жапқанша немесе жаңа хабарландыру
        жарияланғанша тұрады.
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <label className="block text-sm font-medium text-gray-700">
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
              <span id="announcement-title-error" className="mt-1 block text-xs text-red-700">
                {errors.title}
              </span>
            ) : null}
          </label>

          <label className="block text-sm font-medium text-gray-700">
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
              <span id="announcement-body-error" className="mt-1 block text-xs text-red-700">
                {errors.body}
              </span>
            ) : null}
          </label>

          <label className="block text-sm font-medium text-gray-700">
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
            <span id="announcement-link-hint" className={`mt-1 block text-xs ${errors.link ? "text-red-700" : "text-gray-500"}`}>
              {errors.link || "Сайттың ішіндегі бет, мысалы /modules/1 (осы сайттың толық сілтемесін де қоюға болады)."}
            </span>
          </label>

          <label className="flex items-start gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={draft.sendPush && push.enabled}
              disabled={!push.enabled}
              onChange={(event) => onChange({ ...draft, sendPush: event.target.checked })}
            />
            <span>
              Push хабарландыру да жіберу
              <span className="block text-xs text-gray-500">
                {push.enabled
                  ? `Еске салуды қосқан ${push.students} оқушының ${push.devices} құрылғысына.`
                  : "Push бапталмаған (серверде VAPID кілттері жоқ): тек баннер жарияланады."}
              </span>
            </span>
          </label>
        </div>

        <div>
          <p className="text-sm font-medium text-gray-700">Оқушылар осылай көреді</p>
          <div className="mt-1 rounded-2xl border border-dashed border-gray-300 bg-white/40 p-3">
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
              <p className="p-6 text-center text-sm text-gray-500">Тақырып пен мәтінді жазсаңыз, баннер осында көрінеді.</p>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-purple-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-purple-700 disabled:opacity-60"
        >
          Жіберу...
        </button>
      </div>
    </form>
  );
}

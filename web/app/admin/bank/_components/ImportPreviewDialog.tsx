"use client";
import MathRender from "@/components/ui/MathRender";
import type { Dispatch, SetStateAction } from "react";
import { ImportPreviewState } from "./model";

type Props = {
  importPreviewState: ImportPreviewState | null;
  setImportPreviewState: Dispatch<SetStateAction<ImportPreviewState | null>>;
  runBankImportConfirm: (dedupConfirmed: boolean) => Promise<void>;
  confirmingImport: boolean;
};

export default function ImportPreviewDialog({ importPreviewState, setImportPreviewState, runBankImportConfirm, confirmingImport }: Props) {
  return (
    <>
      {importPreviewState && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[80vh] overflow-y-auto">
            <h3 className="qmu-display text-lg font-bold mb-2">JSON импорт preview</h3>
            <p className="text-sm text-qmu-muted mb-4">
              Алдымен тексеру нәтижесі көрсетіледі. Растамайынша базаға ештеңе сақталмайды.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-sm font-semibold mb-4">
              <div className="bg-qmu-surface-2 border border-qmu-border text-qmu-fg rounded-xl px-3 py-1.5">Барлығы: {importPreviewState.preview.summary.total_tasks}</div>
              <div className="bg-qmu-success-soft border border-qmu-success-line text-qmu-success rounded-xl px-3 py-1.5">Дұрыс: {importPreviewState.preview.summary.valid_count}</div>
              <div className="bg-qmu-danger-soft border border-qmu-danger-line text-qmu-danger rounded-xl px-3 py-1.5">Қате: {importPreviewState.preview.summary.invalid_count}</div>
              <div className="bg-qmu-gold-soft border border-qmu-gold-line text-qmu-gold rounded-xl px-3 py-1.5">Дубликат: {importPreviewState.preview.summary.duplicate_count}</div>
              <div className="bg-qmu-brand-soft border border-qmu-brand-line text-qmu-brand-ink rounded-xl px-3 py-1.5 col-span-2 md:col-span-1">
                Растау: {importPreviewState.preview.summary.can_confirm ? "Иә" : "Жоқ"}
              </div>
            </div>

            {importPreviewState.preview.validation_errors.length > 0 && (
              <div className="mb-4">
                <div className="font-bold mb-2 text-qmu-danger">Валидация қателері</div>
                <ul className="list-disc pl-5 text-sm text-qmu-fg-2 space-y-1">
                  {importPreviewState.preview.validation_errors.map((item, index) => (
                    <li key={`${item.index}-${item.field}-${index}`}>
                      #{item.index + 1} · {item.field}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {importPreviewState.preview.duplicate_conflicts.length > 0 && (
              <div className="space-y-2 mb-4">
                <div className="font-bold text-qmu-gold">Ұқсас тапсырмалар</div>
                {importPreviewState.preview.duplicate_conflicts.map((conflict) => (
                  <div key={`conflict-${conflict.index}`} className="border border-qmu-border bg-qmu-surface-2 rounded-xl p-3">
                    <div className="text-xs font-bold text-qmu-muted mb-2">JSON жолы: #{conflict.index + 1}</div>
                    {conflict.similar_tasks.map((item) => (
                      <div key={`${conflict.index}-${item.id}`} className="border border-qmu-border bg-qmu-surface rounded-xl p-3 mb-2 last:mb-0">
                        <div className="text-xs text-qmu-muted mb-1">
                          #{item.id} · ұқсастық: {(item.score * 100).toFixed(1)}% · {item.question_type}
                        </div>
                        <div className="text-sm text-qmu-fg break-words">
                          {item.text ? <MathRender inline latex={item.text} /> : `Тапсырма #${item.id}`}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setImportPreviewState(null)}
                className="qmu-btn-secondary py-2 px-4 text-sm"
              >
                Бас тарту
              </button>
              <button
                onClick={() => void runBankImportConfirm(false)}
                disabled={
                  confirmingImport ||
                  !importPreviewState.preview.summary.can_confirm ||
                  importPreviewState.preview.summary.duplicate_count > 0
                }
                className="bg-qmu-success-solid hover:bg-qmu-success-hover disabled:opacity-60 text-white font-bold py-2 px-4 rounded-xl text-sm shadow-qmu-success"
              >
                {confirmingImport ? "Расталуда..." : "Импортты растау"}
              </button>
              <button
                onClick={() => void runBankImportConfirm(true)}
                disabled={
                  confirmingImport ||
                  !importPreviewState.preview.summary.can_confirm ||
                  importPreviewState.preview.summary.duplicate_count === 0
                }
                className="bg-qmu-warm-solid hover:bg-qmu-warm-hover disabled:opacity-60 text-white font-bold py-2 px-4 rounded-xl text-sm shadow-qmu-warm"
              >
                Соған қарамастан импорттау
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

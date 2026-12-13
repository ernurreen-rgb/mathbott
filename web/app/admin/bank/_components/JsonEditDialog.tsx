"use client";
import type { Dispatch, SetStateAction } from "react";
import { JsonEditState } from "./model";

type Props = {
  jsonEdit: JsonEditState | null;
  setJsonEdit: Dispatch<SetStateAction<JsonEditState | null>>;
  saveJsonEdit: (dedupConfirmed?: boolean) => Promise<void>;
};

export default function JsonEditDialog({ jsonEdit, setJsonEdit, saveJsonEdit }: Props) {
  return (
    <>
      {jsonEdit && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="qmu-display text-lg font-bold">JSON өңдеу #{jsonEdit.task.id}</h3>
                <div className="text-xs text-qmu-muted">v{jsonEdit.versionNo} нұсқасы бойынша</div>
              </div>
              <button
                onClick={() => setJsonEdit(null)}
                disabled={jsonEdit.saving}
                className="qmu-btn-secondary disabled:opacity-60 px-3 py-1 text-sm"
              >
                Жабу
              </button>
            </div>
            {jsonEdit.error && (
              <div className="mb-3 rounded-xl border border-qmu-danger-line bg-qmu-danger-soft p-3 text-sm text-qmu-danger">
                {jsonEdit.error}
              </div>
            )}
            <label htmlFor="bank-json-edit" className="mb-2 block text-sm font-bold text-qmu-fg-2">
              Тапсырма JSON
            </label>
            <textarea
              id="bank-json-edit"
              value={jsonEdit.value}
              onChange={(e) =>
                setJsonEdit((prev) =>
                  prev ? { ...prev, value: e.target.value, error: null, canForceSave: false } : prev
                )
              }
              spellCheck={false}
              className="min-h-[420px] w-full rounded-xl border-2 border-qmu-border bg-[#0f1420] p-3.5 font-mono text-xs leading-5 text-[#f0f4ff] outline-none focus:border-qmu-brand"
            />
            <div className="mt-2 text-xs text-qmu-muted">
              image_filename және solution_filename тек анықтама үшін көрсетіледі.
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                onClick={() => setJsonEdit(null)}
                disabled={jsonEdit.saving}
                className="qmu-btn-secondary disabled:opacity-60 py-2 px-4 text-sm"
              >
                Бас тарту
              </button>
              {jsonEdit.canForceSave && (
                <button
                  onClick={() => saveJsonEdit(true)}
                  disabled={jsonEdit.saving}
                  className="bg-qmu-warm-solid hover:bg-qmu-warm-hover disabled:opacity-60 text-white font-bold py-2 px-4 rounded-xl text-sm shadow-qmu-warm"
                >
                  Сонда да сақтау
                </button>
              )}
              <button
                onClick={() => saveJsonEdit(false)}
                disabled={jsonEdit.saving}
                className="qmu-btn-primary disabled:opacity-60 py-2 px-4 text-sm"
              >
                {jsonEdit.saving ? "Сақталуда..." : "JSON сақтау"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

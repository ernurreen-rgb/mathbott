"use client";
import MathRender from "@/components/ui/MathRender";
import type { Dispatch, SetStateAction } from "react";
import { PendingDedupState } from "./model";

type Props = {
  pendingDedup: PendingDedupState | null;
  setPendingDedup: Dispatch<SetStateAction<PendingDedupState | null>>;
  submitBankForm: (dedupConfirmed?: boolean) => Promise<void>;
  saving: boolean;
};

export default function DuplicateDialog({ pendingDedup, setPendingDedup, submitBankForm, saving }: Props) {
  return (
    <>
      {pendingDedup && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[80vh] overflow-y-auto">
            <h3 className="qmu-display text-lg font-bold mb-2">Ұқсас тапсырмалар табылды</h3>
            <p className="text-sm text-qmu-muted mb-4">
              Төмендегі тізімді тексеріңіз. Бас тартуға немесе мәжбүрлеп сақтауға болады.
            </p>
            <div className="space-y-2 mb-4">
              {pendingDedup.similarTasks.map((item) => (
                <div key={item.id} className="border border-qmu-border bg-qmu-surface-2 rounded-xl p-3">
                  <div className="text-xs text-qmu-muted mb-1">
                    #{item.id} · ұқсастық: {(item.score * 100).toFixed(1)}% · {item.question_type}
                  </div>
                  <div className="text-sm text-qmu-fg break-words">
                    {item.text ? <MathRender inline latex={item.text} /> : `Тапсырма #${item.id}`}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setPendingDedup(null)}
                className="qmu-btn-secondary py-2 px-4 text-sm"
              >
                Бас тарту
              </button>
              <button
                onClick={() => submitBankForm(true)}
                disabled={saving}
                className="bg-qmu-warm-solid hover:bg-qmu-warm-hover disabled:opacity-60 text-white font-bold py-2 px-4 rounded-xl text-sm shadow-qmu-warm"
              >
                Соған қарамастан сақтау
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

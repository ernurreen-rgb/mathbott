"use client";
import {
  BankTask,
  BankTaskVersionItem
} from "@/types";
import type { Dispatch, SetStateAction } from "react";
import { JsonEditState, SnapshotViewState } from "./model";

type Props = {
  historyTask: BankTask | null;
  setHistoryTask: Dispatch<SetStateAction<BankTask | null>>;
  setSnapshotView: Dispatch<SetStateAction<SnapshotViewState | null>>;
  setJsonEdit: Dispatch<SetStateAction<JsonEditState | null>>;
  historyLoading: boolean;
  historyError: string | null;
  historyItems: BankTaskVersionItem[];
  openSnapshot: (taskId: number, versionNo: number) => Promise<void>;
  handleRollbackVersion: (task: BankTask, versionNo: number) => Promise<void>;
  rollbackLoading: boolean;
  handleDeleteVersion: (task: BankTask, versionNo: number) => Promise<void>;
  deleteVersionLoadingNo: number | null;
  openJsonEdit: (task: BankTask, versionNo: number) => Promise<void>;
};

export default function HistoryDialog({
  historyTask,
  setHistoryTask,
  setSnapshotView,
  setJsonEdit,
  historyLoading,
  historyError,
  historyItems,
  openSnapshot,
  handleRollbackVersion,
  rollbackLoading,
  handleDeleteVersion,
  deleteVersionLoadingNo,
  openJsonEdit,
}: Props) {
  return (
    <>
      {historyTask && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="qmu-display text-lg font-bold">Тапсырма нұсқаларының тарихы #{historyTask.id}</h3>
              <button
                onClick={() => {
                  setHistoryTask(null);
                  setSnapshotView(null);
                  setJsonEdit(null);
                }}
                className="qmu-btn-secondary px-3 py-1 text-sm"
              >
                Жабу
              </button>
            </div>
            {historyLoading ? (
              <div className="text-sm text-qmu-muted">Тарих жүктелуде...</div>
            ) : historyError ? (
              <div className="text-sm text-qmu-danger">{historyError}</div>
            ) : historyItems.length === 0 ? (
              <div className="text-sm text-qmu-muted">Нұсқалар табылмады</div>
            ) : (
              <div className="space-y-2.5">
                {historyItems.map((item) => {
                  return (
                    <div key={item.id} className="border border-qmu-border bg-qmu-surface-2 rounded-xl p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="text-sm font-bold text-qmu-fg">
                          v{item.version_no} · {item.event_type}
                        </div>
                        <div className="text-xs text-qmu-muted">{item.created_at}</div>
                      </div>
                      <div className="text-xs text-qmu-muted mb-3">
                        Өзгерген өрістер: {item.changed_fields?.length ? item.changed_fields.join(", ") : "-"}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => openSnapshot(historyTask.id, item.version_no)}
                          className="qmu-btn-secondary text-xs px-3 py-1.5"
                        >
                          Нұсқа көрінісі
                        </button>
                        <button
                          onClick={() => handleRollbackVersion(historyTask, item.version_no)}
                          disabled={rollbackLoading}
                          className="bg-qmu-warm-solid hover:bg-qmu-warm-hover disabled:opacity-60 text-white font-bold text-xs px-3 py-1.5 rounded-xl"
                        >
                          v{item.version_no} нұсқасына қайтару
                        </button>
                        <button
                          onClick={() => handleDeleteVersion(historyTask, item.version_no)}
                          disabled={deleteVersionLoadingNo === item.version_no}
                          className="bg-qmu-danger-solid hover:bg-qmu-danger-hover disabled:opacity-60 text-white font-bold text-xs px-3 py-1.5 rounded-xl"
                        >
                          Біржола жою
                        </button>
                        <button
                          onClick={() => openJsonEdit(historyTask, item.version_no)}
                          className="qmu-btn-primary text-xs px-3 py-1.5"
                        >
                          Өңдеу
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

"use client";
import type { Dispatch, SetStateAction } from "react";
import { SnapshotViewState } from "./model";

type Props = {
  snapshotView: SnapshotViewState | null;
  setSnapshotView: Dispatch<SetStateAction<SnapshotViewState | null>>;
};

export default function SnapshotDialog({ snapshotView, setSnapshotView }: Props) {
  return (
    <>
      {snapshotView && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="qmu-display text-lg font-bold">Нұсқа көрінісі v{snapshotView.versionNo}</h3>
              <button
                onClick={() => setSnapshotView(null)}
                className="qmu-btn-secondary px-3 py-1 text-sm"
              >
                Жабу
              </button>
            </div>
            <pre className="text-xs font-mono bg-qmu-surface-2 border border-qmu-border text-qmu-fg rounded-xl p-3.5 overflow-auto whitespace-pre-wrap break-words">
              {JSON.stringify(snapshotView.snapshot, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </>
  );
}

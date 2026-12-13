"use client";
import {
  BankTask,
  BankTaskUsageItem
} from "@/types";
import Link from "next/link";
import type { Dispatch, SetStateAction } from "react";

type Props = {
  usageTask: BankTask | null;
  setUsageTask: Dispatch<SetStateAction<BankTask | null>>;
  usageLoading: boolean;
  usageError: string | null;
  usageItems: BankTaskUsageItem[];
};

export default function UsageDialog({ usageTask, setUsageTask, usageLoading, usageError, usageItems }: Props) {
  return (
    <>
      {usageTask && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-qmu-surface border-2 border-qmu-border text-qmu-fg rounded-2xl p-5 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="qmu-display text-lg font-bold">Тапсырма #{usageTask.id} қай жерде қолданылады</h3>
              <button
                onClick={() => setUsageTask(null)}
                className="qmu-btn-secondary px-3 py-1 text-sm"
              >
                Жабу
              </button>
            </div>
            {usageLoading ? (
              <div className="text-sm text-qmu-muted">Жүктелуде...</div>
            ) : usageError ? (
              <div className="text-sm text-qmu-danger">{usageError}</div>
            ) : usageItems.length === 0 ? (
              <div className="text-sm text-qmu-muted">Белсенді орналастыру жоқ</div>
            ) : (
              <div className="space-y-2">
                {usageItems.map((item) => (
                  <div key={`${item.kind}-${item.placement_id}`} className="border border-qmu-border bg-qmu-surface-2 rounded-xl p-3 text-sm text-qmu-fg">
                    {item.kind === "trial_test" ? (
                      <div>
                        Сынақ тесті #{item.trial_test_id}: {item.trial_test_title || "-"} · ұяшық {item.sort_order + 1} ·{" "}
                        <Link href="/admin/trial-tests" className="font-semibold text-qmu-brand-ink hover:underline">Ашу</Link>
                      </div>
                    ) : (
                      <div>
                        Модуль: {item.module_name || "-"} · Бөлім: {item.section_name || "-"} · Сабақ: {item.lesson_title || "-"} · орын {item.sort_order + 1} ·{" "}
                        <Link href="/admin/cms" className="font-semibold text-qmu-brand-ink hover:underline">Ашу</Link>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

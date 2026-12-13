"use client";

import { useCallback, useEffect, useState } from "react";

import MathRender from "@/components/ui/MathRender";
import {
  acceptAdminBankUnrecognizedAnswer,
  getAdminBankUnrecognizedAnswers,
} from "@/lib/api";
import type { BankAnswerSource, BankUnrecognizedAnswerItem } from "@/types";

type Props = {
  email: string;
};

const SOURCE_LABELS: Record<BankAnswerSource, string> = {
  lesson: "Сабақ",
  trial_test: "Сынақ тесті",
  module_review: "Қателерді талдау",
};

const formatDateTime = (value: string): string => {
  if (!value) return "—";
  const parsed = new Date(value.endsWith("Z") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("kk-KZ", { dateStyle: "short", timeStyle: "short" });
};

export default function UnrecognizedAnswersPanel({ email }: Props) {
  const [items, setItems] = useState<BankUnrecognizedAnswerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [minCount, setMinCount] = useState(2);
  const [loading, setLoading] = useState(true);
  const [acceptingKey, setAcceptingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await getAdminBankUnrecognizedAnswers(email, { minCount, limit: 100 });
    if (result.error || !result.data) {
      setItems([]);
      setTotal(0);
      setError(result.error || "Жауаптарды жүктеу мүмкін болмады");
    } else {
      setItems(result.data.items || []);
      setTotal(result.data.total || 0);
    }
    setLoading(false);
  }, [email, minCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const acceptAnswer = async (item: BankUnrecognizedAnswerItem) => {
    const key = `${item.bank_task_id}:${item.student_answer}`;
    setAcceptingKey(key);
    setError(null);
    setMessage(null);
    const result = await acceptAdminBankUnrecognizedAnswer(
      item.bank_task_id,
      item.student_answer,
      email,
      item.current_version
    );
    setAcceptingKey(null);

    if (result.error || !result.data) {
      setError(result.error || "Жауапты сақтау мүмкін болмады");
      return;
    }

    const updatedTask = result.data.task;
    setItems((current) =>
      current
        .filter(
          (candidate) =>
            candidate.bank_task_id !== item.bank_task_id ||
            candidate.student_answer !== item.student_answer
        )
        .map((candidate) =>
          candidate.bank_task_id === item.bank_task_id
            ? {
                ...candidate,
                current_version: updatedTask.current_version || candidate.current_version,
                accepted_answers: updatedTask.accepted_answers || [],
              }
            : candidate
        )
    );
    setTotal((current) => Math.max(0, current - 1));
    setMessage(
      result.data.added
        ? `«${item.student_answer}» енді №${item.bank_task_id} тапсырмасында дұрыс жауап ретінде қабылданады.`
        : "Бұл жауап бұрыннан дұрыс деп қабылданады."
    );
  };

  return (
    <section className="space-y-4">
      <div className="qmu-card p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="qmu-display text-xl font-bold text-qmu-fg">Танылмаған жазбаша жауаптар</h2>
            <p className="mt-1 max-w-3xl text-sm text-qmu-muted">
              Сабақтар мен сынақ тесттеріндегі жиі қате деп белгіленген жауаптар. Қабылданған жауап
              тапсырманың балама дұрыс жауаптарына қосылады және болашақ тексерулерде есепке алынады.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="unrecognized-min-count" className="text-sm font-bold text-qmu-fg-2">
              Қайталау саны:
            </label>
            <select
              id="unrecognized-min-count"
              value={minCount}
              onChange={(event) => setMinCount(Number(event.target.value))}
              className="rounded-xl border-2 border-qmu-border bg-qmu-surface px-3 py-2 text-sm text-qmu-fg focus:border-qmu-brand focus:outline-none"
            >
              <option value={1}>1+</option>
              <option value={2}>2+</option>
              <option value={3}>3+</option>
              <option value={5}>5+</option>
              <option value={10}>10+</option>
            </select>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="qmu-btn-secondary px-4 py-2 text-sm disabled:opacity-60"
            >
              Жаңарту
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-qmu-danger-line bg-qmu-danger-soft px-4 py-3 text-sm text-qmu-danger">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-xl border border-qmu-success-line bg-qmu-success-soft px-4 py-3 text-sm text-qmu-success">
          {message}
        </div>
      )}

      {loading ? (
        <div className="py-8 text-center text-qmu-muted">Жүктелуде...</div>
      ) : items.length === 0 ? (
        <div className="qmu-card py-10 text-center text-qmu-muted">
          Осы жиілікке сай танылмаған жауаптар жоқ.
        </div>
      ) : (
        <>
          <div className="text-sm text-qmu-muted">Табылды: {total}. Алғашқы 100 жауап көрсетіледі.</div>
          <div className="space-y-3">
            {items.map((item, index) => {
              const key = `${item.bank_task_id}:${item.student_answer}`;
              return (
                <article key={`${key}:${index}`} className="qmu-card p-5">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold uppercase tracking-wide text-qmu-brand-ink">
                        Тапсырма #{item.bank_task_id}
                      </div>
                      <div className="mt-1 break-words font-bold text-qmu-fg">
                        <MathRender inline latex={item.task_text} />
                      </div>

                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <div className="rounded-xl border border-qmu-gold-line bg-qmu-gold-soft p-3">
                          <div className="text-xs font-bold text-qmu-gold">Оқушы жауабы</div>
                          <div className="mt-1 break-words text-lg text-qmu-fg">
                            <MathRender inline latex={item.student_answer} />
                          </div>
                        </div>
                        <div className="rounded-xl border border-qmu-success-line bg-qmu-success-soft p-3">
                          <div className="text-xs font-bold text-qmu-success">Негізгі дұрыс жауап</div>
                          <div className="mt-1 break-words text-lg text-qmu-fg">
                            <MathRender inline latex={item.primary_answer} />
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2 text-xs text-qmu-fg-2">
                        <span className="rounded-full border border-qmu-brand-line bg-qmu-brand-soft px-3 py-1 font-bold text-qmu-brand-ink">
                          {item.occurrences} рет
                        </span>
                        <span className="rounded-full border border-qmu-border bg-qmu-surface-2 px-3 py-1 font-bold text-qmu-fg">
                          {item.students_count} оқушы
                        </span>
                        {item.sources.map((source) => (
                          <span key={source} className="rounded-full bg-qmu-surface-2 px-3 py-1 text-qmu-muted">
                            {SOURCE_LABELS[source]}
                          </span>
                        ))}
                        <span className="rounded-full bg-qmu-surface-2 px-3 py-1 text-qmu-muted">
                          Соңғысы: {formatDateTime(item.last_seen_at)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void acceptAnswer(item)}
                      disabled={acceptingKey !== null}
                      className="shrink-0 rounded-xl bg-qmu-success-solid px-4 py-2 text-sm font-bold text-white shadow-qmu-success hover:bg-qmu-success-hover disabled:opacity-60"
                    >
                      {acceptingKey === key ? "Сақталуда..." : "Дұрыс деп қабылдау"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

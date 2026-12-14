"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2, Cloud, Send } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { ItemPromptCard } from "@/components/ItemPromptCard";
import { useApp } from "@/components/Providers";
import { apiClient } from "@/lib/api/client";

function isAnswered(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return true;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.some((x) => String(x ?? "").trim().length > 0);
  return true;
}

export default function ExamSimulatorPage() {
  const params = useParams<{ id: string }>();
  const examId = Number(params.id);
  const router = useRouter();
  const { t, user, refreshAuth } = useApp();
  const queryClient = useQueryClient();

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [draftStatus, setDraftStatus] = useState<"idle" | "saving" | "saved">("idle");
  const hydratedRef = useRef(false);
  const dirtyRef = useRef(false);
  const submittingRef = useRef(false);
  const draftTimerRef = useRef<number | null>(null);
  const draftAbortRef = useRef<AbortController | null>(null);
  const attemptIdRef = useRef<string>("");

  useEffect(() => {
    if (!attemptIdRef.current && typeof crypto !== "undefined" && "randomUUID" in crypto) {
      attemptIdRef.current = crypto.randomUUID();
    }
  }, []);

  const examQuery = useQuery({
    queryKey: ["exam", examId, user?.id ?? "guest"],
    enabled: Number.isFinite(examId) && examId > 0,
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v2/exams/{exam_id}", {
        params: { path: { exam_id: examId } },
      });
      if (error || !data) throw new Error("Exam not found");
      return data;
    },
  });

  // Hydrate saved draft once
  useEffect(() => {
    if (examQuery.data && !hydratedRef.current) {
      hydratedRef.current = true;
      if (examQuery.data.draft) {
        setAnswers(examQuery.data.draft.answers ?? {});
        const maxIdx = Math.max(0, examQuery.data.slots.length - 1);
        setCurrentIdx(Math.min(examQuery.data.draft.current_index, maxIdx));
      }
    }
  }, [examQuery.data]);

  // Debounced autosave draft ONLY after user edits (never on initial page load or after submit)
  useEffect(() => {
    if (!user || !hydratedRef.current || !dirtyRef.current || submittingRef.current || !examQuery.data) {
      return;
    }
    const hasAnyAnswer = Object.values(answers).some(isAnswered);
    if (!hasAnyAnswer && !examQuery.data.draft) {
      return;
    }

    setDraftStatus("saving");
    const timer = window.setTimeout(async () => {
      if (submittingRef.current) return;
      draftAbortRef.current?.abort();
      const controller = new AbortController();
      draftAbortRef.current = controller;
      try {
        const { error } = await apiClient.PUT("/api/v2/exams/{exam_id}/draft", {
          params: { path: { exam_id: examId } },
          body: { answers, current_index: currentIdx },
          signal: controller.signal,
        });
        if (!error && !submittingRef.current) {
          setDraftStatus("saved");
        }
      } catch {
        // Ignore aborted autosave when user submits immediately
      }
    }, 900);
    draftTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (draftTimerRef.current === timer) {
        draftTimerRef.current = null;
      }
    };
  }, [answers, currentIdx, examId, user, examQuery.data]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      // Cancel pending/in-flight autosave so a stale draft PUT can never recreate the draft after submit
      submittingRef.current = true;
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      draftAbortRef.current?.abort();

      const { data, error } = await apiClient.POST("/api/v2/exams/{exam_id}/submit", {
        params: { path: { exam_id: examId } },
        body: {
          answers,
          attempt_id: attemptIdRef.current || undefined,
        },
      });
      if (error || !data) throw new Error("Failed to submit exam");
      return data;
    },
    // Any failure, including a network error thrown by fetch, turns autosave back on
    onError: () => {
      submittingRef.current = false;
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["exams"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["mastery"] });
      await queryClient.invalidateQueries({ queryKey: ["review"] });
      await refreshAuth();
      router.push(`/exams/attempts/${res.id}`);
    },
  });

  if (examQuery.isLoading) {
    return <div className="qmu-card p-8 text-center text-sm font-bold text-qmu-muted">{t.common.loading}</div>;
  }

  const exam = examQuery.data;
  if (!exam || exam.slots.length === 0) {
    return (
      <div className="qmu-card p-8 text-center space-y-3">
        <p className="text-sm font-bold text-qmu-muted">{t.common.emptyState}</p>
        <Link href="/exams" className="qmu-btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          {t.exams.backToExams}
        </Link>
      </div>
    );
  }

  const slot = exam.slots[currentIdx] ?? exam.slots[0]!;
  const answeredCount = exam.slots.filter((s) => isAnswered(answers[String(s.slot_id)])).length;

  const handleSubmitClick = () => {
    if (!user) return;
    if (window.confirm(t.exams.confirmSubmit)) {
      submitMutation.mutate();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/exams"
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-qmu-muted hover:text-qmu-fg"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.exams.backToExams}</span>
          </Link>
          <h1 className="mt-1 font-display text-2xl font-extrabold">{exam.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {user && draftStatus !== "idle" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-qmu-muted">
              <Cloud className="h-4 w-4" />
              {draftStatus === "saving" ? t.exams.draftSaving : t.exams.draftSaved}
            </span>
          )}
          <span className="qmu-badge bg-qmu-surface-2 text-qmu-fg-2">
            {answeredCount} / {exam.slots.length}
          </span>
          {user ? (
            <button
              type="button"
              onClick={handleSubmitClick}
              disabled={submitMutation.isPending}
              className="qmu-btn-primary"
            >
              <Send className="h-4 w-4" />
              <span>{submitMutation.isPending ? t.common.loading : t.exams.finishExam}</span>
            </button>
          ) : (
            <a href={`/api/v2/auth/google/start?next=/exams/${examId}`} className="qmu-btn-primary">
              {t.auth.signInGoogle}
            </a>
          )}
        </div>
      </div>

      {/* Question palette */}
      <div className="qmu-card p-3">
        <div className="flex flex-wrap gap-1.5">
          {exam.slots.map((s, idx) => {
            const done = isAnswered(answers[String(s.slot_id)]);
            const active = idx === currentIdx;
            return (
              <button
                key={s.slot_id}
                type="button"
                onClick={() => setCurrentIdx(idx)}
                className={`flex h-9 w-9 items-center justify-center rounded-xl text-xs font-extrabold transition ${
                  active
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : done
                      ? "border border-qmu-success-line bg-qmu-success-soft text-qmu-success"
                      : "border border-qmu-border bg-qmu-surface-2 text-qmu-fg-2 hover:bg-qmu-surface-3"
                }`}
              >
                {s.position}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Slot */}
      <ItemPromptCard
        prompt={slot.prompt}
        value={answers[String(slot.slot_id)] ?? ""}
        onChange={(nextVal) => {
          dirtyRef.current = true;
          setAnswers((prev) => ({
            ...prev,
            [String(slot.slot_id)]: nextVal,
          }));
        }}
        reportSurface="exam"
        contextRefId={slot.slot_id}
        badge={`#${slot.position} · ${slot.max_score} ${t.common.pointsShort}`}
      />

      {/* Navigation Footer */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
          disabled={currentIdx === 0}
          className="qmu-btn-secondary"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.common.prev}</span>
        </button>

        {currentIdx < exam.slots.length - 1 ? (
          <button
            type="button"
            onClick={() => setCurrentIdx((i) => Math.min(exam.slots.length - 1, i + 1))}
            className="qmu-btn-primary"
          >
            <span>{t.common.next}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          user && (
            <button
              type="button"
              onClick={handleSubmitClick}
              disabled={submitMutation.isPending}
              className="qmu-btn-primary"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{t.exams.finishExam}</span>
            </button>
          )
        )}
      </div>
    </div>
  );
}

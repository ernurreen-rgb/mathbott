"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import Icon from "@/components/ui/Icon";
import MathRender from "@/components/ui/MathRender";
import StudentMathAnswerInput from "@/components/student/StudentMathAnswerInput";
import TaskStatement from "@/components/student/TaskStatement";
import { SkeletonLoader } from "@/components/ui/SkeletonLoader";
import { hasEmptyMcqOptionTexts } from "@/lib/comparison-task";
import { checkQuizPracticeAnswer, getQuizReview } from "@/lib/api/quizzes";
import { readQuizPlayer } from "@/lib/quiz-player-storage";
import type { QuizAuth, QuizPracticeResult, QuizQuestion, QuizReview } from "@/types/quiz";
import { useI18n } from "@/lib/i18n/provider";
import { tr, type Translate } from "@/lib/i18n/translate";

function answerText(question: QuizQuestion, answer: string, t: Translate) {
  if (!answer || answer === "__timeout__") return t("review.noAnswer");
  if (question.question_type === "input") return answer;
  const options = Array.isArray(question.options) ? question.options : [];
  return answer
    .split(",")
    .map((id) => options.find((option) => option.id === id)?.text?.trim() || id)
    .join("; ");
}

export default function QuizResultReview({ sessionId, participantId }: { sessionId: number; participantId: number }) {
  const { t } = useI18n();
  const { data: session, status } = useSession();
  const email = session?.user?.email || undefined;
  const [review, setReview] = useState<QuizReview | null>(null);
  const [auth, setAuth] = useState<QuizAuth>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [practicing, setPracticing] = useState(false);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<QuizPracticeResult | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [solved, setSolved] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (status === "loading") return;
    let active = true;
    setLoading(true);
    setError(null);
    setReview(null);
    setPracticing(false);
    setSolved(new Set());
    const nextAuth = { email, participantToken: readQuizPlayer(sessionId, participantId)?.token };
    setAuth(nextAuth);
    void getQuizReview(sessionId, participantId, nextAuth).then((response) => {
      if (!active) return;
      setReview(response.data);
      setError(response.error);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [sessionId, participantId, email, status, reload]);

  const mistakes = review?.items.filter((item) => !item.is_correct) || [];
  const current = mistakes[index];
  const resetAnswer = () => {
    setAnswer("");
    setResult(null);
    setError(null);
  };

  const check = async () => {
    if (!current || !answer.trim() || checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    setError(null);
    try {
      const response = await checkQuizPracticeAnswer(sessionId, participantId, current.question.id, answer, auth);
      if (response.error || !response.data) {
        setError(response.error || tr("review.checkFailed"));
        return;
      }
      setResult(response.data);
      if (response.data.is_correct) setSolved((previous) => new Set([...previous, current.question.id]));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  };

  return (
    <main className="qmu-page min-h-screen px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="space-y-4">
          <Link
            href="/quiz/history"
            className="qmu-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm"
          >
            <Icon name="arrowLeft" size={16} />
            <span>{t("history.title")}</span>
          </Link>
          <h1
            className="qmu-display text-2xl sm:text-3xl font-extrabold tracking-tight"
            style={{ color: "var(--qmu-fg)" }}
          >
            {t("quizPlay.mistakesReview")}
          </h1>
        </div>

        {loading ? (
          <div role="status" aria-label={t("review.loading")} className="space-y-4">
            <div className="qmu-card p-6 space-y-3">
              <SkeletonLoader variant="rect" width="48%" height={22} className="rounded-lg" />
              <SkeletonLoader variant="rect" width="72%" height={15} className="rounded-md" />
            </div>
            <div className="qmu-card p-6 space-y-3">
              <SkeletonLoader variant="rect" width="32%" height={16} className="rounded-md" />
              <SkeletonLoader variant="rect" width="85%" height={20} className="rounded-lg" />
            </div>
          </div>
        ) : error && !review ? (
          <div role="alert" className="qmu-card p-6 space-y-4">
            <p className="text-sm font-bold" style={{ color: "var(--qmu-danger)" }}>
              {t("review.openFailed")}
            </p>
            <button
              type="button"
              onClick={() => setReload((value) => value + 1)}
              className="qmu-btn-primary px-4 py-2 text-sm"
            >
              {t("quizPlay.reload")}
            </button>
          </div>
        ) : (
          review && (
            <>
              <div className="qmu-card p-5 sm:p-6">
                <h2 className="qmu-display text-lg sm:text-xl font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                  {review.quiz_title}
                </h2>
                <p className="mt-2 text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
                  {review.participant.nickname} ·{" "}
                  <span className="qmu-mono font-bold" style={{ color: "var(--qmu-brand-ink)" }}>
                    {t("host.points", { count: review.participant.score })}
                  </span>{" "}
                  · {t("review.mistakesCount", { count: mistakes.length })}
                </p>
                <p className="mt-1 text-xs sm:text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
                  {t("review.practiceNote")}
                </p>
                {!practicing && mistakes.length > 0 && (
                  <button
                    type="button"
                    className="qmu-btn-primary mt-4 inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                    onClick={() => {
                      setIndex(0);
                      resetAnswer();
                      setPracticing(true);
                    }}
                  >
                    <Icon name="play" size={15} />
                    <span>{t("review.redoMistakes")}</span>
                  </button>
                )}
                {mistakes.length === 0 && (
                  <div
                    className="qmu-display mt-4 inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-extrabold"
                    style={{
                      backgroundColor: "var(--qmu-success-soft)",
                      border: "1.5px solid var(--qmu-success-line)",
                      color: "var(--qmu-success)",
                    }}
                  >
                    <Icon name="check" size={16} />
                    <span>{t("review.allCorrect")}</span>
                  </div>
                )}
              </div>

              {practicing && current ? (
                <section className="qmu-card space-y-5 p-5 sm:p-7" aria-label={t("review.practiceAria")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="qmu-mono rounded-full px-3 py-1 text-xs font-bold"
                      style={{
                        backgroundColor: "var(--qmu-brand-soft)",
                        border: "1.5px solid var(--qmu-brand-line)",
                        color: "var(--qmu-brand-ink)",
                      }}
                    >
                      {t("quizPlay.questionOf", { n: index + 1, total: mistakes.length })}
                    </span>
                    <span className="text-xs font-bold" style={{ color: "var(--qmu-muted)" }}>
                      {t("review.fixedInPractice", { count: solved.size })}
                    </span>
                  </div>

                  <TaskStatement
                    task={{
                      text: current.question.question_text,
                      image_filename: current.question.image_filename,
                      text_scale: "md",
                      question_type: current.question.question_type,
                      options: Array.isArray(current.question.options) ? current.question.options : [],
                    }}
                  />

                  {current.question.question_type === "input" ? (
                    <StudentMathAnswerInput
                      key={current.question.id}
                      ariaLabel={t("review.practiceAnswerAria")}
                      value={answer}
                      onChange={setAnswer}
                      disabled={checking || !!result?.is_correct}
                    />
                  ) : (
                    (() => {
                      const quizOptions = Array.isArray(current.question.options) ? current.question.options : [];
                      const labelOnly = hasEmptyMcqOptionTexts(quizOptions);
                      return (
                        <div className={labelOnly ? "grid grid-cols-2 sm:grid-cols-4 gap-2.5" : "grid gap-2.5"}>
                          {quizOptions.map((option) => {
                            const selected = answer.split(",").includes(option.id);
                            return (
                              <button
                                key={option.id}
                                type="button"
                                aria-pressed={selected}
                                data-state={selected ? "selected" : "idle"}
                                disabled={checking || !!result?.is_correct}
                                className={`qmu-choice p-3.5 ${
                                  labelOnly ? "text-center font-extrabold text-lg" : "flex items-center gap-3 text-left"
                                }`}
                                onClick={() => {
                                  setResult(null);
                                  setAnswer(
                                    current.question.question_type === "multi_select"
                                      ? (selected
                                          ? answer.split(",").filter((id) => id !== option.id)
                                          : [...answer.split(",").filter(Boolean), option.id]
                                        )
                                          .sort()
                                          .join(",")
                                      : option.id
                                  );
                                }}
                              >
                                {labelOnly ? (
                                  <span className="qmu-display">{option.id}</span>
                                ) : (
                                  <>
                                    <span
                                      className="qmu-display inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold"
                                      style={
                                        selected
                                          ? { backgroundColor: "var(--qmu-brand)", color: "#ffffff" }
                                          : { backgroundColor: "var(--qmu-surface-2)", color: "var(--qmu-fg-2)" }
                                      }
                                    >
                                      {option.id}
                                    </span>
                                    <span className="min-w-0 flex-1 font-semibold" style={{ color: "var(--qmu-fg)" }}>
                                      <MathRender inline latex={option.text} />
                                    </span>
                                  </>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}

                  {error && (
                    <p role="alert" className="text-sm font-bold" style={{ color: "var(--qmu-danger)" }}>
                      {error}
                    </p>
                  )}

                  {result && (
                    <div
                      role="status"
                      className="rounded-2xl border-2 p-4 space-y-2"
                      style={
                        result.is_correct
                          ? {
                              backgroundColor: "var(--qmu-success-soft)",
                              borderColor: "var(--qmu-success-line)",
                              color: "var(--qmu-success)",
                            }
                          : {
                              backgroundColor: "var(--qmu-warm-soft)",
                              borderColor: "var(--qmu-warm-line)",
                              color: "var(--qmu-warm)",
                            }
                      }
                    >
                      <p className="qmu-display font-extrabold">
                        {result.is_correct ? t("review.correct") : t("review.tryAgain")}
                      </p>
                      <div className="text-sm font-semibold" style={{ color: "var(--qmu-fg)" }}>
                        <span className="font-bold">{t("quizPlay.correctAnswerLabel")} </span>
                        <MathRender inline latex={answerText(current.question, result.correct_answer, t)} />
                      </div>
                      {result.explanation && (
                        <div className="text-sm font-semibold" style={{ color: "var(--qmu-fg-2)" }}>
                          <MathRender latex={result.explanation} />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-3">
                    {!result?.is_correct && (
                      <button
                        type="button"
                        disabled={checking || !answer.trim()}
                        onClick={() => void check()}
                        className="qmu-btn-primary px-5 py-2.5 text-sm disabled:opacity-50"
                      >
                        {checking ? t("review.checking") : t("review.check")}
                      </button>
                    )}
                    {index < mistakes.length - 1 ? (
                      <button
                        type="button"
                        disabled={checking}
                        onClick={() => {
                          setIndex(index + 1);
                          resetAnswer();
                        }}
                        className="qmu-btn-secondary px-5 py-2.5 text-sm disabled:opacity-50"
                      >
                        {t("review.nextQuestion")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={checking}
                        onClick={() => setPracticing(false)}
                        className="qmu-btn-secondary px-5 py-2.5 text-sm disabled:opacity-50"
                      >
                        {t("review.backToAnalysis")}
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                <div className="space-y-4">
                  {review.items.map((item, itemIndex) => (
                    <article key={item.question.id} className="qmu-card space-y-3 p-5 sm:p-6">
                      <span
                        className="qmu-display inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold"
                        style={
                          item.is_correct
                            ? {
                                backgroundColor: "var(--qmu-success-soft)",
                                border: "1.5px solid var(--qmu-success-line)",
                                color: "var(--qmu-success)",
                              }
                            : {
                                backgroundColor: "var(--qmu-danger-soft)",
                                border: "1.5px solid var(--qmu-danger-line)",
                                color: "var(--qmu-danger)",
                              }
                        }
                      >
                        {t("review.questionN", { n: itemIndex + 1 })} ·{" "}
                        {item.is_correct ? t("review.itemCorrect") : t("review.itemWrong")}
                      </span>

                      <TaskStatement
                        task={{
                          text: item.question.question_text,
                          image_filename: item.question.image_filename,
                          text_scale: "md",
                          question_type: item.question.question_type,
                          options: Array.isArray(item.question.options) ? item.question.options : [],
                        }}
                      />

                      <div className="space-y-2 pt-1">
                        <div
                          className="rounded-2xl border-2 px-3.5 py-2.5 text-sm font-semibold"
                          style={
                            item.is_correct
                              ? {
                                  backgroundColor: "var(--qmu-success-soft)",
                                  borderColor: "var(--qmu-success-line)",
                                  color: "var(--qmu-fg)",
                                }
                              : {
                                  backgroundColor: "var(--qmu-danger-soft)",
                                  borderColor: "var(--qmu-danger-line)",
                                  color: "var(--qmu-fg)",
                                }
                          }
                        >
                          <span
                            className="qmu-display font-extrabold"
                            style={{ color: item.is_correct ? "var(--qmu-success)" : "var(--qmu-danger)" }}
                          >
                            {t("review.yourAnswer")}{" "}
                          </span>
                          <MathRender inline latex={answerText(item.question, item.user_answer, t)} />
                        </div>

                        {!item.is_correct && (
                          <div
                            className="rounded-2xl border-2 px-3.5 py-2.5 text-sm font-semibold"
                            style={{
                              backgroundColor: "var(--qmu-success-soft)",
                              borderColor: "var(--qmu-success-line)",
                              color: "var(--qmu-fg)",
                            }}
                          >
                            <span className="qmu-display font-extrabold" style={{ color: "var(--qmu-success)" }}>
                              {t("quizPlay.correctAnswerLabel")}{" "}
                            </span>
                            <MathRender inline latex={answerText(item.question, item.question.correct_answer || "", t)} />
                          </div>
                        )}
                      </div>

                      {item.question.explanation && (
                        <div
                          className="pt-3 text-sm font-semibold"
                          style={{
                            borderTop: "1.5px solid var(--qmu-surface-2)",
                            color: "var(--qmu-fg-2)",
                          }}
                        >
                          <MathRender latex={item.question.explanation} />
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </>
          )
        )}
      </div>
    </main>
  );
}

"use client";
import Icon from "@/components/ui/Icon";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { joinQuizSession, getQuizSessionByPin } from "@/lib/api/quizzes";
import { canReuseSavedQuizToken, readQuizPlayer, saveQuizPlayer } from "@/lib/quiz-player-storage";
import {
  QuizAvatar,
  QuizAvatarPicker,
  encodeQuizAvatar,
  QUIZ_AVATAR_COLORS,
  QUIZ_AVATAR_CHARACTERS,
} from "@/components/quiz/QuizAvatar";
import toast from "react-hot-toast";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { useI18n } from "@/lib/i18n/provider";

function JoinForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const { t } = useI18n();

  const [pinCode, setPinCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [step, setStep] = useState<"identity" | "avatar">("identity");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const nicknameRef = useRef<HTMLInputElement>(null);
  const nicknamePrefilledRef = useRef(false);
  const [selectedAvatar, setSelectedAvatar] = useState(() =>
    encodeQuizAvatar(QUIZ_AVATAR_COLORS[0].hex, QUIZ_AVATAR_CHARACTERS[0].id)
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const pinParam = searchParams.get("pin");
    if (pinParam) {
      setPinCode(pinParam.trim().replace(/[^0-9]/g, "").slice(0, 6));
    }
  }, [searchParams]);

  const sessionName = session?.user?.name || "";

  useEffect(() => {
    if (!nicknamePrefilledRef.current && sessionName) {
      nicknamePrefilledRef.current = true;
      setNickname((prev) => (prev.trim() ? prev : sessionName));
    }
  }, [sessionName]);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const cleanPin = pinCode.trim().replace(/\s+/g, "");
    const cleanNick = nickname.trim();

    if (!cleanPin || cleanPin.length !== 6) {
      toast.error(t("join.enterPin"));
      pinRef.current?.focus();
      return;
    }

    if (!cleanNick) {
      toast.error(t("join.enterNickname"));
      nicknameRef.current?.focus();
      return;
    }

    if (step === "identity") {
      setPinCode(cleanPin);
      setNickname(cleanNick);
      setStep("avatar");
      return;
    }

    setLoading(true);
    try {
      const email = session?.user?.email || undefined;
      const lobby = await getQuizSessionByPin(cleanPin);
      if (!lobby.data) {
        toast.error(lobby.error || t("join.gameNotFound"));
        setLoading(false);
        return;
      }
      const saved = readQuizPlayer(lobby.data.id);
      const normalizedEmail = email?.trim().toLowerCase() || undefined;
      const { data, error } = await joinQuizSession(
        cleanPin,
        cleanNick,
        email,
        selectedAvatar,
        saved && canReuseSavedQuizToken(saved, cleanNick, normalizedEmail) ? saved.token : undefined
      );

      if (error || !data) {
        toast.error(error || t("join.joinFailed"));
        setLoading(false);
        return;
      }

      // Preserve guest access after closing the tab and signing up later.
      if (typeof window !== "undefined") {
        const persisted = saveQuizPlayer({
          sessionId: data.session.id,
          participantId: data.participant.id,
          token: data.participant_token,
          nickname: data.participant.nickname,
          avatarColor: data.participant.avatar_color,
          ...(normalizedEmail ? { accountEmail: normalizedEmail } : {}),
        });
        if (!persisted) toast.error(t("join.storageBlocked"));
      }

      toast.success(t("join.joined"));
      router.push(`/quiz/play/${data.session.id}`);
    } catch (err: any) {
      toast.error(err?.message || t("join.sessionError"));
      setLoading(false);
    }
  };

  return (
    <section
      aria-labelledby="join-title"
      className="qmu-card flex max-h-full w-full max-w-lg flex-col overflow-hidden"
    >
      <div className="shrink-0 px-5 pb-4 pt-5 text-center sm:px-8 sm:pt-6">
        {step === "identity" && (
          <div className="mb-4 flex justify-center">
            <LanguageSwitcher />
          </div>
        )}
        <ol aria-label={t("join.stepsAria")} className="mb-4 flex justify-center gap-4 text-xs font-extrabold">
          {(["identity", "avatar"] as const).map((item, index) => {
            const active = step === item;
            return (
              <li
                key={item}
                aria-current={active ? "step" : undefined}
                className="qmu-display flex items-center gap-2"
                style={{ color: active ? "var(--qmu-brand-ink)" : "var(--qmu-muted)" }}
              >
                <span
                  className="qmu-mono flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold"
                  style={
                    active
                      ? {
                          backgroundColor: "var(--qmu-brand)",
                          color: "var(--qmu-brand-fg)",
                        }
                      : {
                          backgroundColor: "var(--qmu-surface-2)",
                          color: "var(--qmu-muted)",
                        }
                  }
                >
                  {index + 1}
                </span>
                {item === "identity" ? t("join.stepIdentity") : t("join.stepAvatar")}
              </li>
            );
          })}
        </ol>
        <h1
          id="join-title"
          ref={titleRef}
          tabIndex={-1}
          className="qmu-display text-2xl font-extrabold tracking-tight outline-none sm:text-3xl"
          style={{ color: "var(--qmu-fg)" }}
        >
          {step === "identity" ? t("join.title") : t("join.chooseAvatarTitle")}
        </h1>
        <p className="mt-1 text-sm font-semibold" style={{ color: "var(--qmu-muted)" }}>
          {step === "identity" ? t("join.identityHint") : t("join.avatarHint")}
        </p>
      </div>

      <form onSubmit={handleJoin} className="flex min-h-0 flex-col">
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-5 sm:px-7">
          {step === "identity" ? (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="quiz-pin"
                  className="qmu-display mb-1.5 block text-center text-xs font-extrabold uppercase tracking-wider"
                  style={{ color: "var(--qmu-muted)" }}
                >
                  {t("join.pinLabel")}
                </label>
                <input
                  id="quiz-pin"
                  ref={pinRef}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={pinCode}
                  onChange={(e) => setPinCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                  className="qmu-mono w-full rounded-2xl px-4 py-3 text-center text-3xl font-bold tracking-[0.25em] transition-colors focus:outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)]"
                  style={{
                    backgroundColor: "var(--qmu-surface-2)",
                    border: "2px solid var(--qmu-border)",
                    color: "var(--qmu-brand-ink)",
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor="quiz-nickname"
                  className="qmu-display mb-1.5 block text-xs font-extrabold uppercase tracking-wider"
                  style={{ color: "var(--qmu-muted)" }}
                >
                  {t("join.nicknameLabel")}
                </label>
                <input
                  id="quiz-nickname"
                  ref={nicknameRef}
                  type="text"
                  autoComplete="nickname"
                  enterKeyHint="next"
                  maxLength={25}
                  placeholder={t("join.nicknamePlaceholder")}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="w-full rounded-2xl px-4 py-3 text-base font-bold transition-colors focus:outline-none focus:ring-4 focus:ring-[var(--qmu-brand-line)]"
                  style={{
                    backgroundColor: "var(--qmu-surface-2)",
                    border: "2px solid var(--qmu-border)",
                    color: "var(--qmu-fg)",
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div
                className="flex items-center gap-3 rounded-2xl p-3"
                style={{
                  backgroundColor: "var(--qmu-brand-soft)",
                  border: "2px solid var(--qmu-brand-line)",
                }}
              >
                <QuizAvatar avatarColor={selectedAvatar} nickname={nickname} size="lg" />
                <div className="min-w-0">
                  <p className="qmu-display break-words text-base font-extrabold" style={{ color: "var(--qmu-fg)" }}>
                    {nickname}
                  </p>
                </div>
              </div>
              <QuizAvatarPicker
                value={selectedAvatar}
                nickname={nickname}
                onChange={setSelectedAvatar}
                compact
                showCharacterNames={false}
              />
            </div>
          )}
        </div>

        <div
          className="shrink-0 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7"
          style={{
            backgroundColor: "var(--qmu-surface)",
            borderTop: "1.5px solid var(--qmu-surface-2)",
          }}
        >
          <div className="flex gap-3">
            {step === "avatar" && (
              <button
                type="button"
                disabled={loading}
                onClick={() => setStep("identity")}
                className="qmu-btn-secondary inline-flex shrink-0 items-center justify-center gap-1.5 px-4 py-3 text-sm disabled:opacity-50"
              >
                <Icon name="arrowLeft" size={16} />
                <span>{t("common.back")}</span>
              </button>
            )}
            <button
              type="submit"
              disabled={loading}
              className="qmu-btn-primary inline-flex min-w-0 flex-1 items-center justify-center gap-2 px-4 py-3.5 text-sm sm:text-base disabled:opacity-50"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-static-white border-t-transparent" />
                  {t("join.joining")}
                </span>
              ) : step === "identity" ? (
                <>
                  <span>{t("join.chooseAvatar")}</span>
                  <Icon name="arrowRight" size={17} />
                </>
              ) : (
                <>
                  <span>{t("join.enterGame")}</span>
                  <Icon name="rocket" size={17} />
                </>
              )}
            </button>
          </div>
          {step === "identity" && (
            <div className="mt-4 text-center">
              <Link
                href="/quizzes"
                className="inline-flex items-center gap-1.5 text-xs font-bold hover:underline"
                style={{ color: "var(--qmu-muted)" }}
              >
                <Icon name="arrowLeft" size={14} />
                <span>{t("join.backToCatalog")}</span>
              </Link>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}

export default function JoinQuizPage() {
  const { t } = useI18n();
  return (
    <div className="qmu-page flex h-[100dvh] flex-col items-center justify-center p-3 sm:p-4">
      <Suspense
        fallback={
          <div className="qmu-card w-full max-w-lg p-8 text-center font-bold" style={{ color: "var(--qmu-muted)" }}>
            {t("common.loading")}
          </div>
        }
      >
        <JoinForm />
      </Suspense>
    </div>
  );
}

/**
 * «Жеке ойнау»: a quiz game with one player that starts at once (bot/routes/quiz_game.py, POST
 * /api/quiz-sessions/solo). The signed-in player is its host and only participant; nobody can
 * join it by PIN, and it finishes when the player does.
 */
import { startSoloQuizSession } from "@/lib/api/quizzes";
import { saveQuizPlayer } from "@/lib/quiz-player-storage";

export const SOLO_MODE = "solo";

/** Whether a session's settings mark a solo game. */
export function isSoloSettings(settings: unknown): boolean {
  return !!settings && typeof settings === "object" && (settings as Record<string, unknown>).mode === SOLO_MODE;
}

/**
 * Starts a solo game and keeps the player's credentials on this device, like a PIN join does.
 * Returns the session to open at /quiz/play/[id], or the error to show.
 */
export async function startSoloGame(
  quizId: number,
  email: string,
): Promise<{ sessionId: number; error?: undefined } | { sessionId?: undefined; error: string | null }> {
  const { data, error } = await startSoloQuizSession(quizId, email);
  if (!data) return { error };
  saveQuizPlayer({
    sessionId: data.session.id,
    participantId: data.participant.id,
    token: data.participant_token,
    nickname: data.participant.nickname,
    avatarColor: data.participant.avatar_color,
    accountEmail: email.trim().toLowerCase(),
  });
  return { sessionId: data.session.id };
}

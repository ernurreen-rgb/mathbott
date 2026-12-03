/**
 * The host's side of a live quiz game (/quiz/host/[sessionId]).
 */
import type { QuizParticipant } from "@/types/quiz";

type Progress = Pick<QuizParticipant, "is_finished">;

/**
 * Players who have not reached the end yet. Ending the game now stops them mid-way: on 3 December
 * a game was ended after six minutes while 18 of 56 players were still answering, and their
 * remaining answers were refused.
 */
export function unfinishedPlayers(participants: readonly Progress[]): { count: number; total: number } {
  return { count: participants.filter((p) => !p.is_finished).length, total: participants.length };
}

import { beforeEach, describe, expect, it, vi } from "vitest";

// «Жеке ойнау»: starting a one-player quiz game from the quiz page (lib/quiz-solo.ts).

const startSoloQuizSession = vi.fn();
const saveQuizPlayer = vi.fn(() => true);
vi.mock("@/lib/api/quizzes", () => ({ startSoloQuizSession: (...args: unknown[]) => startSoloQuizSession(...args) }));
vi.mock("@/lib/quiz-player-storage", () => ({ saveQuizPlayer: (...args: unknown[]) => saveQuizPlayer(...(args as [])) }));

const { isSoloSettings, startSoloGame } = await import("@/lib/quiz-solo");

describe("solo games", () => {
  beforeEach(() => {
    startSoloQuizSession.mockReset();
    saveQuizPlayer.mockClear();
  });

  it("are told apart by their settings", () => {
    expect(isSoloSettings({ mode: "solo", shuffle_questions: false })).toBe(true);
    expect(isSoloSettings({ shuffle_questions: true })).toBe(false);
    expect(isSoloSettings(null)).toBe(false);
    expect(isSoloSettings("solo")).toBe(false);
  });

  it("start at once and keep the player's seat like a PIN join", async () => {
    startSoloQuizSession.mockResolvedValue({
      data: {
        session: { id: 70 },
        participant: { id: 9, nickname: "Айша", avatar_color: "#f3f4f6:fox" },
        participant_token: "t".repeat(43),
      },
      error: null,
    });
    await expect(startSoloGame(5, "Aisha@Example.test")).resolves.toEqual({ sessionId: 70 });
    expect(startSoloQuizSession).toHaveBeenCalledWith(5, "Aisha@Example.test");
    expect(saveQuizPlayer).toHaveBeenCalledWith({
      sessionId: 70, participantId: 9, token: "t".repeat(43), nickname: "Айша", avatarColor: "#f3f4f6:fox",
      accountEmail: "aisha@example.test",
    });
  });

  it("pass the API's refusal on and save nothing", async () => {
    startSoloQuizSession.mockResolvedValue({ data: null, error: "Private quiz is not available" });
    await expect(startSoloGame(5, "a@example.test")).resolves.toEqual({ error: "Private quiz is not available" });
    expect(saveQuizPlayer).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from "vitest";

import { isQuizPollDue, QUIZ_POLL_MS, quizPlayerPollMs } from "@/lib/quiz-polling";

describe("live quiz polling", () => {
  it("polls fast only while a player waits in the lobby", () => {
    expect(quizPlayerPollMs(undefined)).toBe(4000);
    expect(quizPlayerPollMs(null)).toBe(4000);
    expect(quizPlayerPollMs("lobby")).toBe(4000);
    expect(quizPlayerPollMs("in_progress")).toBe(15000);
    // Finished players stop polling altogether (the hook is disabled); the value is not used.
    expect(quizPlayerPollMs("finished")).toBe(15000);
  });

  it("is due once the interval has passed", () => {
    expect(isQuizPollDue(3999, QUIZ_POLL_MS.waiting, false)).toBe(false);
    expect(isQuizPollDue(4000, QUIZ_POLL_MS.waiting, false)).toBe(true);
    expect(isQuizPollDue(14000, QUIZ_POLL_MS.playing, false)).toBe(false);
    expect(isQuizPollDue(15000, QUIZ_POLL_MS.playing, false)).toBe(true);
  });

  it("only reconciles every 20 s while a WebSocket brings the events", () => {
    expect(isQuizPollDue(15000, QUIZ_POLL_MS.waiting, true)).toBe(false);
    expect(isQuizPollDue(20000, QUIZ_POLL_MS.waiting, true)).toBe(true);
    expect(isQuizPollDue(20000, QUIZ_POLL_MS.playing, true)).toBe(true);
  });

  it("cuts a 30-player game's polls during play by about three quarters", () => {
    const pollsPerMinute = (ms: number) => 60000 / ms;
    expect(pollsPerMinute(QUIZ_POLL_MS.waiting) * 30).toBe(450);
    expect(pollsPerMinute(QUIZ_POLL_MS.playing) * 30).toBe(120);
  });
});

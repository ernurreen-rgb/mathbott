/**
 * How often a live quiz page asks the server for its state when no WebSocket carries events
 * (on Vercel there is none, so this is the only channel).
 *
 * Every poll runs two functions (the site's API proxy and the API), and Vercel's Hobby plan has
 * 4 CPU-hours a month: at 4 s a class of 30 spends minutes of CPU per game. A player only needs
 * fast polling in the lobby, to see the start at once. During the game their state changes by
 * their own answers and «Келесі», which return the new state, and the question clock runs on the
 * device; polling only has to notice the host closing the game. The host's page keeps the
 * default: the host is one device and watches the leaderboard live.
 */
export const QUIZ_POLL_MS = {
  /** Lobby or not loaded yet: players wait for the host to start. */
  waiting: 4000,
  /** Playing or done and waiting for the host: nothing changes without the player. */
  playing: 15000,
  /** A live WebSocket brings events; polling only reconciles. */
  socket: 20000,
} as const;

export function quizPlayerPollMs(status: string | null | undefined): number {
  return !status || status === "lobby" ? QUIZ_POLL_MS.waiting : QUIZ_POLL_MS.playing;
}

/** Whether a poll is due: a live socket stretches the interval to the reconciliation one. */
export function isQuizPollDue(sinceLastMs: number, pollMs: number, socketOpen: boolean): boolean {
  return sinceLastMs >= (socketOpen ? Math.max(QUIZ_POLL_MS.socket, pollMs) : pollMs);
}

/**
 * Riding out a phone's brief loss of network during a live quiz (lib/use-quiz-player.ts).
 *
 * On 3 December 16 answers in one game failed to send because a student's connection dropped for
 * a moment; the page showed "answer not saved" and waited for the student to press retry. A
 * request that never reached the API (no HTTP status) is now sent once more on its own. Answers
 * and "next" are safe to repeat: the API returns the answer already saved instead of a second one.
 */
import type { FetchResult } from "@/lib/api/client";

export const NETWORK_RETRY_DELAY_MS = 1500;

/** No HTTP answer at all: offline, a dropped connection or a timeout. A 4xx/5xx is not retried. */
export function isNetworkFailure(result: FetchResult<unknown>): boolean {
  return result.data === null && result.status === undefined;
}

/**
 * Calls `send`, and once more after a short pause when the first try never reached the API.
 * `stillWanted` is checked before the second try (the player may have left or moved on).
 */
export async function sendWithNetworkRetry<T>(
  send: () => Promise<FetchResult<T>>,
  stillWanted: () => boolean = () => true,
  delayMs: number = NETWORK_RETRY_DELAY_MS,
): Promise<FetchResult<T>> {
  const first = await send();
  if (!isNetworkFailure(first) || !stillWanted()) return first;
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  if (!stillWanted()) return first;
  return send();
}

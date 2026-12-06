/**
 * A page whose script file failed to load (a weak phone connection, or a new deploy replaced the
 * file) is reloaded once instead of staying broken. On 3 December a student's quiz page stopped
 * twice with "Loading chunk 168 failed" while the same file loaded for everyone else.
 *
 * Only once per page and minute, so a file that really is gone cannot cause a reload loop.
 */
const STORAGE_KEY = "qm:chunk-reload";
const RETRY_WINDOW_MS = 60_000;

const CHUNK_ERROR = [
  /Loading (CSS )?chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
];

/** Whether a thrown value says a script or style file of the app did not load. */
export function isChunkLoadError(value: unknown): boolean {
  if (!value) return false;
  const name = value instanceof Error ? value.name : "";
  const message = value instanceof Error ? value.message : typeof value === "string" ? value : "";
  return name === "ChunkLoadError" || CHUNK_ERROR.some((pattern) => pattern.test(message));
}

type Recovery = { storage?: Pick<Storage, "getItem" | "setItem"> | null; reload?: () => void; path?: string; now?: number };

/** Reloads the page for a chunk error, at most once per page and minute; true when it did. */
export function reloadOnceForChunkError(value: unknown, recovery: Recovery = {}): boolean {
  if (!isChunkLoadError(value) || typeof window === "undefined") return false;
  const path = recovery.path ?? window.location.pathname;
  const now = recovery.now ?? Date.now();
  let storage: Recovery["storage"] = null;
  try {
    storage = recovery.storage !== undefined ? recovery.storage : window.sessionStorage;
  } catch {
    storage = null;
  }
  if (!storage) return false; // Without memory of the last try a reload could repeat forever.
  try {
    const last = JSON.parse(storage.getItem(STORAGE_KEY) || "null") as { path?: string; at?: number } | null;
    if (last?.path === path && typeof last.at === "number" && now - last.at < RETRY_WINDOW_MS) return false;
    storage.setItem(STORAGE_KEY, JSON.stringify({ path, at: now }));
  } catch {
    return false;
  }
  (recovery.reload ?? (() => window.location.reload()))();
  return true;
}

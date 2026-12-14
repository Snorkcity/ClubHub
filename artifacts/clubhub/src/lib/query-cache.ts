import type { QueryClient, QueryKey } from "@tanstack/react-query";

const CACHE_PREFIX = "nahreo.queryCache.v1:";
const MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours
const MAX_SERIALIZED_BYTES = 512_000;
const STALE_OFFSET_MS = 60_000; // Mark hydrated data stale so fresh data always loads quietly in the background.

// Strictly allowlist non-sensitive startup & Home-screen queries.
// Never persist private messages, tactical lineups, player monitoring/wellness,
// development reports, or directory contact lists.
const PERSISTABLE_PATHS = new Set([
  "/api/onboarding/status",
  "/api/team-invitations/pending",
  "/api/platform/access",
  "/api/me",
  "/api/teams",
  "/api/club/overview",
  "/api/feed",
  "/api/events/upcoming",
  "/api/unreads",
]);

interface CachedEntry {
  key: QueryKey;
  data: unknown;
  savedAt: number;
}

interface CacheEnvelope {
  v: 1;
  savedAt: number;
  entries: CachedEntry[];
}

function isPersistableKey(key: QueryKey): boolean {
  if (!Array.isArray(key) || key.length === 0) return false;
  const first = key[0];
  return typeof first === "string" && PERSISTABLE_PATHS.has(first);
}

function cacheStorageKey(userId: string, clubId: string | null): string {
  return `${CACHE_PREFIX}${userId}:${clubId ?? "default"}`;
}

let activeScope: string | null = null;
let hydratedScope: string | null = null;
let unsubscribeCache: (() => void) | null = null;
let persistTimer: number | null = null;

export function clearPersistedQueryCache(): void {
  activeScope = null;
  hydratedScope = null;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {
    // Ignore storage errors (private browsing / restricted storage).
  }
}

function writeSnapshot(queryClient: QueryClient, storageKey: string): void {
  try {
    const now = Date.now();
    const entries: CachedEntry[] = [];
    for (const query of queryClient.getQueryCache().getAll()) {
      if (query.state.status !== "success" || query.state.data === undefined) continue;
      if (!isPersistableKey(query.queryKey)) continue;
      entries.push({
        key: query.queryKey,
        data: query.state.data,
        savedAt: query.state.dataUpdatedAt || now,
      });
    }
    if (!entries.length) return;
    const envelope: CacheEnvelope = { v: 1, savedAt: now, entries };
    const serialized = JSON.stringify(envelope);
    if (serialized.length > MAX_SERIALIZED_BYTES) return;
    localStorage.setItem(storageKey, serialized);
  } catch {
    // Ignore quota or serialization errors; live queries still work normally.
  }
}

function schedulePersist(queryClient: QueryClient, storageKey: string): void {
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    if (activeScope === storageKey) {
      writeSnapshot(queryClient, storageKey);
    }
  }, 400);
}

/**
 * Synchronously hydrates the query cache for the current signed-in Clerk user
 * and active club, then subscribes to persist allowlisted Home/startup queries.
 * Safe to call during render — hydration runs at most once per (userId, clubId).
 */
export function bindPersistedQueryCache(
  queryClient: QueryClient,
  userId: string | null,
  clubId: string | null,
): void {
  if (!userId) {
    if (activeScope !== null) {
      clearPersistedQueryCache();
    }
    return;
  }

  const storageKey = cacheStorageKey(userId, clubId);
  activeScope = storageKey;

  if (hydratedScope !== storageKey) {
    hydratedScope = storageKey;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEnvelope | null;
        const now = Date.now();
        if (parsed && parsed.v === 1 && Array.isArray(parsed.entries) && now - parsed.savedAt < MAX_AGE_MS) {
          const staleTimestamp = now - STALE_OFFSET_MS;
          for (const entry of parsed.entries) {
            if (!isPersistableKey(entry.key)) continue;
            if (now - entry.savedAt >= MAX_AGE_MS) continue;
            // Only hydrate if no fresh in-memory data already exists for this key.
            if (queryClient.getQueryData(entry.key) === undefined) {
              queryClient.setQueryData(entry.key, entry.data, {
                updatedAt: Math.min(entry.savedAt, staleTimestamp),
              });
            }
          }
        } else {
          localStorage.removeItem(storageKey);
        }
      }
    } catch {
      try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
    }
  }

  if (!unsubscribeCache) {
    unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
      if (!activeScope) return;
      if (event.type !== "updated" || event.action.type !== "success") return;
      if (!isPersistableKey(event.query.queryKey)) return;
      schedulePersist(queryClient, activeScope);
    });
  }
}

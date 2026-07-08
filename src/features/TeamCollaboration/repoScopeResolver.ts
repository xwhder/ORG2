/**
 * Repo path → shareable scope key resolution (design §8.3, submission side).
 *
 * When a local checkout has a git remote, the org scope key becomes the
 * NORMALIZED remote URL so differently-located checkouts of the same repo
 * agree on one key; a repo WITHOUT a remote has no shareable identity at all
 * (git-remote-only sharing — `resolveShareableScopeKey` returns null for it).
 * Resolution happens before every cloud metadata push — the server stores
 * whatever was submitted verbatim, so an unresolved submission would split
 * the scope key space into mixed formats.
 *
 * The remote lookup reuses the existing git HTTP IPC (`getGitRemotes`,
 * Rust server, `repo_id` = filesystem path). It already swallows transport
 * errors and returns `undefined`; a transport failure is treated as "no key
 * right now" but is deliberately NOT cached, so a repo is never permanently
 * marked unshareable by a hiccup (e.g. the git server still booting).
 */
import { getGitRemotes } from "@src/api/http/git/remotes";

import { isLocalRepoPath, normalizeRepoScopeKey } from "./collabSyncUtils";

// ============================================================================
// Shareable scope keys (git-remote-only sharing)
// ============================================================================

/**
 * Cache of `normalized local path → shareable key`. `null` is a POSITIVE
 * result ("the repo really has no remote", confirmed by a successful remotes
 * read); transport failures never land here. Shared by the sync engine
 * (push eligibility) and the UI (share dialog gating, repo picker) so one
 * resolution serves every consumer. Machine-global truth for the lifetime of
 * the app run — a repo gaining a remote is picked up after restart (or a
 * `clearShareableScopeKeyCache` in tests).
 */
const shareableScopeKeyCache = new Map<string, string | null>();
const shareableScopeKeyInFlight = new Map<string, Promise<string | null>>();

type ShareableScopeKeyListener = (repoPath: string, key: string | null) => void;
const shareableScopeKeyListeners = new Set<ShareableScopeKeyListener>();
let shareableScopeKeyVersion = 0;

function notifyShareableScopeKey(repoPath: string, key: string | null): void {
  shareableScopeKeyVersion += 1;
  for (const listener of shareableScopeKeyListeners) listener(repoPath, key);
}

/**
 * Subscribe to cache fills. The listener signature is compatible with
 * `useSyncExternalStore` (which passes a zero-arg callback); richer consumers
 * (the sync engine) get the resolved path + key to react precisely.
 */
export function subscribeShareableScopeKeys(
  listener: ShareableScopeKeyListener
): () => void {
  shareableScopeKeyListeners.add(listener);
  return () => shareableScopeKeyListeners.delete(listener);
}

/** Monotonic cache version — `useSyncExternalStore` snapshot. */
export function getShareableScopeKeyVersion(): number {
  return shareableScopeKeyVersion;
}

/**
 * Synchronous cache read. `undefined` = not resolved yet (call
 * `primeShareableScopeKey`/`resolveShareableScopeKey`); `null` = resolved,
 * repo has NO git remote (not shareable); string = the shareable scope key.
 * Inputs that are already remote-style keys resolve synchronously.
 */
export function peekShareableScopeKey(
  input: string
): string | null | undefined {
  const normalizedInput = normalizeRepoScopeKey(input);
  if (!normalizedInput) return null;
  if (!isLocalRepoPath(normalizedInput)) return normalizedInput;
  return shareableScopeKeyCache.get(normalizedInput);
}

/**
 * The git-remote-only resolver (design §8.3): returns the normalized remote
 * scope key when the repo has a real git remote, and `null` when it does not
 * — that null IS the "not shareable" signal. Unlike `resolveRepoScopeKey`,
 * a local path is never returned. Concurrent calls for one path share one
 * in-flight lookup.
 */
export async function resolveShareableScopeKey(
  input: string
): Promise<string | null> {
  const normalizedInput = normalizeRepoScopeKey(input);
  if (!normalizedInput) return null;
  if (!isLocalRepoPath(normalizedInput)) return normalizedInput;

  const cached = shareableScopeKeyCache.get(normalizedInput);
  if (cached !== undefined) return cached;
  const pending = shareableScopeKeyInFlight.get(normalizedInput);
  if (pending) return pending;

  // Deferred body (then-callback, not an IIFE) so the closure can compare
  // against `task` itself without tripping TS2454 (used before assigned).
  const task: Promise<string | null> = Promise.resolve().then(
    async (): Promise<string | null> => {
      const data = await getGitRemotes({ repo_id: normalizedInput });
      if (data === undefined) {
        // Transport failure (git server down / repo unknown): report "no
        // key" but do NOT cache — the next consumer retries.
        return null;
      }
      const remotes = data.remotes ?? [];
      const preferred =
        remotes.find((remote) => remote.name === "origin") ?? remotes[0];
      const remoteUrl = preferred?.url || preferred?.fetch_url;
      const key = remoteUrl ? normalizeRepoScopeKey(remoteUrl) || null : null;
      // Guard against a cache cleared while this lookup was in flight
      // (tests, future invalidation): a stale task must not repopulate it.
      if (shareableScopeKeyInFlight.get(normalizedInput) === task) {
        shareableScopeKeyCache.set(normalizedInput, key);
        notifyShareableScopeKey(normalizedInput, key);
      }
      return key;
    }
  );
  void task
    .finally(() => {
      if (shareableScopeKeyInFlight.get(normalizedInput) === task) {
        shareableScopeKeyInFlight.delete(normalizedInput);
      }
    })
    .catch(() => undefined);
  shareableScopeKeyInFlight.set(normalizedInput, task);
  return task;
}

/**
 * Fire-and-forget resolution kick — safe from render paths and sync engine
 * cycles (result lands in the cache; subscribers are notified).
 */
export function primeShareableScopeKey(input: string): void {
  void resolveShareableScopeKey(input).catch(() => null);
}

/** Test seam: drop every cached / in-flight resolution. */
export function clearShareableScopeKeyCache(): void {
  shareableScopeKeyCache.clear();
  shareableScopeKeyInFlight.clear();
}

// ============================================================================
// Reverse resolution: remote scope key → local checkout (fork relay)
// ============================================================================

/**
 * Find a LOCAL checkout whose git remote resolves to `scopeKey` — the
 * reverse of `resolveShareableScopeKey`, using the same resolver (and its
 * cache) so both directions agree on normalization. Used at fork time: a
 * teammate's `repoPath` is THEIR absolute path and is meaningless on this
 * machine; the fork's workspace must instead be one of OUR checkouts of the
 * same repo, matched by the cross-machine `repoScopeKey`.
 *
 * `candidatePaths` is the caller-enumerated local repo set (known repos +
 * paths of local sessions); non-local-path entries are ignored. Candidates
 * are probed in order — first match wins — and resolution failures on one
 * candidate never abort the scan. Returns null when no local checkout
 * matches (the caller opens the fork without a workspace and surfaces a
 * non-blocking hint, rather than shipping a dead foreign path).
 */
export async function resolveLocalCheckoutForScopeKey(
  scopeKey: string | null | undefined,
  candidatePaths: readonly string[],
  resolve: (path: string) => Promise<string | null> = resolveShareableScopeKey
): Promise<string | null> {
  if (!scopeKey) return null;
  const normalizedKey = normalizeRepoScopeKey(scopeKey);
  if (!normalizedKey || isLocalRepoPath(normalizedKey)) return null;

  const seen = new Set<string>();
  for (const candidate of candidatePaths) {
    if (!candidate) continue;
    const normalizedPath = normalizeRepoScopeKey(candidate);
    if (!normalizedPath || !isLocalRepoPath(normalizedPath)) continue;
    if (seen.has(normalizedPath)) continue;
    seen.add(normalizedPath);
    try {
      if ((await resolve(normalizedPath)) === normalizedKey) {
        return normalizedPath;
      }
    } catch {
      // A single unresolvable candidate (transport hiccup) must not hide a
      // later match.
    }
  }
  return null;
}

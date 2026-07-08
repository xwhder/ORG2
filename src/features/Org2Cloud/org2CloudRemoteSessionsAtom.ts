/**
 * Per-cloud-org remote session rows for the sidebar (in-memory only).
 *
 * Maps orgId → the org's retention-windowed `cloud_list_org_sessions` rows
 * plus fetch state. Fetched lazily by `useCloudOrgRemoteSessions` when the
 * sidebar's active scope is that cloud org, with a short TTL so re-selecting
 * an org doesn't refetch on every render; `refresh()` bypasses the TTL.
 * NOT persisted — retention filtering is server-side and rows go stale.
 */
import { atom, useAtom } from "jotai";
import { useCallback, useEffect, useRef } from "react";

import { createLogger } from "@src/hooks/logger";
import type { RemoteTeammateSessionMetadata } from "@src/store/collaboration/types";

import { commitRefreshedAuth, org2CloudAuthAtom } from "./org2CloudAuthAtom";
import { ensureFreshSession } from "./org2CloudClient";
import { listOrgSessions } from "./org2CloudSyncClient";

const log = createLogger("Org2CloudRemoteSessions");

const REMOTE_SESSIONS_TTL_MS = 60_000;

export type CloudRemoteSessionsFetchState =
  | "idle"
  | "loading"
  | "ready"
  | "error";

export interface CloudOrgRemoteSessionsEntry {
  rows: RemoteTeammateSessionMetadata[];
  state: CloudRemoteSessionsFetchState;
  /** Epoch ms of the last completed fetch attempt (0 ⇒ never fetched). */
  fetchedAt: number;
}

const EMPTY_ENTRY: CloudOrgRemoteSessionsEntry = {
  rows: [],
  state: "idle",
  fetchedAt: 0,
};

export const org2CloudRemoteSessionsAtom = atom<
  Record<string, CloudOrgRemoteSessionsEntry>
>({});
org2CloudRemoteSessionsAtom.debugLabel = "org2CloudRemoteSessionsAtom";

export interface UseCloudOrgRemoteSessionsResult {
  rows: RemoteTeammateSessionMetadata[];
  state: CloudRemoteSessionsFetchState;
  /** Refetch now, ignoring the TTL. */
  refresh: () => void;
}

/**
 * Rows for `orgId` (null ⇒ no cloud scope active — returns the idle empty
 * entry and fetches nothing). Auto-fetches when the entry is missing or
 * older than the TTL.
 */
export function useCloudOrgRemoteSessions(
  orgId: string | null
): UseCloudOrgRemoteSessionsResult {
  const [auth, setAuth] = useAtom(org2CloudAuthAtom);
  const [entries, setEntries] = useAtom(org2CloudRemoteSessionsAtom);
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);
  // Latest auth via ref so the token-refresh write inside the fetch does
  // not retrigger it (same idiom as org2CloudOrgsAtom).
  const authRef = useRef(auth);
  useEffect(() => {
    authRef.current = auth;
  }, [auth]);
  const signedIn = Boolean(auth);

  const fetchOrgSessions = useCallback(
    async (targetOrgId: string): Promise<void> => {
      const current = authRef.current;
      if (!current) return;
      setEntries((previous) => ({
        ...previous,
        [targetOrgId]: {
          ...(previous[targetOrgId] ?? EMPTY_ENTRY),
          state: "loading",
        },
      }));
      try {
        const fresh = await ensureFreshSession(current);
        if (!fresh) throw new Error("token refresh failed");
        commitRefreshedAuth(setAuth, current, fresh);
        const result = await listOrgSessions(fresh.accessToken, targetOrgId);
        setEntries((previous) => ({
          ...previous,
          [targetOrgId]: {
            rows: result.sessions,
            state: "ready",
            fetchedAt: Date.now(),
          },
        }));
      } catch (error) {
        log.warn("cloud_list_org_sessions failed:", error);
        setEntries((previous) => ({
          ...previous,
          [targetOrgId]: {
            ...(previous[targetOrgId] ?? EMPTY_ENTRY),
            state: "error",
            fetchedAt: Date.now(),
          },
        }));
      }
    },
    [setAuth, setEntries]
  );

  useEffect(() => {
    if (!orgId || !signedIn) return;
    const entry = entriesRef.current[orgId];
    const stale =
      !entry ||
      entry.state === "idle" ||
      Date.now() - entry.fetchedAt > REMOTE_SESSIONS_TTL_MS;
    if (!stale || entry?.state === "loading") return;
    void fetchOrgSessions(orgId);
  }, [orgId, signedIn, fetchOrgSessions]);

  const refresh = useCallback(() => {
    if (!orgId || !signedIn) return;
    if (entriesRef.current[orgId]?.state === "loading") return;
    void fetchOrgSessions(orgId);
  }, [orgId, signedIn, fetchOrgSessions]);

  const entry = (orgId ? entries[orgId] : undefined) ?? EMPTY_ENTRY;
  return { rows: entry.rows, state: entry.state, refresh };
}

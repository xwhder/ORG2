/**
 * ORG2 Cloud inbound-sync Realtime manager (design: cloud-sync-supabase-realtime).
 *
 * Replaces 60s polling as the PRIMARY inbound trigger with Supabase Postgres
 * Changes. Mounted once in the router root beside `useOrg2CloudOrgs` /
 * `useOrg2CloudSyncEngine`. Owns exactly one Realtime connection per signed-in
 * session/endpoint and drives three inbound slices:
 *
 *  - Slice A (roster):   subscribe `org_memberships` filtered to the current
 *                        user; any change → `refetchOrgs()` (`list_my_orgs`),
 *                        the single source of truth. Catches admin/foreign
 *                        org-delete and remove-member without a re-login.
 *  - Slice B (projects): per-org subscribe `cloud_projects` + `cloud_work_items`
 *                        → `engine.invalidateOrgInbound(orgId)` (reuses the
 *                        existing collab-state pull + cursor/LWW/apply).
 *  - Slice C (tasks):    per-org subscribe the comment-tasks table → same
 *                        `invalidateOrgInbound(orgId)` nudge.
 *
 * Realtime is an INVALIDATION signal only: the data still arrives through the
 * existing RPC pull paths, so no cursor/tombstone logic is duplicated here. The
 * sync engine keeps a low-frequency fallback pass (see org2CloudSyncEngine) so
 * a dropped socket still reaches eventual consistency.
 *
 * On (re)subscribe the true-edge of `onStatus` forces a compensating full pull
 * (roster refetch for A; `invalidateOrgInbound` for B/C) to recover any events
 * missed while disconnected.
 */
import { useAtomValue } from "jotai";
import { useEffect, useRef } from "react";

import { createLogger } from "@src/hooks/logger";

import { org2CloudAuthAtom } from "./org2CloudAuthAtom";
import {
  org2CloudOrgsAtom,
  useRefetchOrg2CloudOrgs,
} from "./org2CloudOrgsAtom";
import {
  type Org2CloudRealtimeConnection,
  createOrg2CloudRealtimeConnection,
} from "./org2CloudRealtimeClient";
import { org2CloudSyncEngine } from "./org2CloudSyncEngine";

const log = createLogger("Org2CloudRealtime");

/**
 * Comment-tasks table (schema `org2_cloud`) for Slice C: `cloud_comment_tasks`,
 * defined in the consolidated `0001_org2_cloud_schema.sql` (schema_version 2)
 * with `REPLICA IDENTITY FULL`, membership in `supabase_realtime`, and an
 * `is_org_member(org_id)` SELECT policy — the row-level authorization Realtime
 * needs. A change here nudges `invalidateOrgInbound(orgId)`, which re-pulls via
 * `cloud_list_comment_tasks` (LWW merge). Set to `null` to disable the
 * subscription (the fallback pass still keeps tasks eventually consistent).
 */
const COMMENT_TASKS_TABLE: string | null = "cloud_comment_tasks";

/**
 * Establish + maintain the inbound Realtime subscriptions for the signed-in
 * cloud user. No-op when signed out. Re-establishes on userId / endpoint
 * change; refreshes the socket auth token when it rotates.
 */
export function useOrg2CloudRealtime(): void {
  const auth = useAtomValue(org2CloudAuthAtom);
  const cloudOrgs = useAtomValue(org2CloudOrgsAtom);
  const refetchOrgs = useRefetchOrg2CloudOrgs();

  const userId = auth?.userId ?? null;
  const endpointUrl = auth?.supabaseUrl ?? null;

  // Stable refs so the per-org effect and status callbacks read current values
  // without forcing the connection to rebuild.
  const refetchRef = useRef(refetchOrgs);
  useEffect(() => {
    refetchRef.current = refetchOrgs;
  }, [refetchOrgs]);

  const connectionRef = useRef<Org2CloudRealtimeConnection | null>(null);

  // --- Connection + Slice A (roster). Rebuilds on user / endpoint change. ---
  useEffect(() => {
    if (!userId || !auth) {
      return undefined;
    }
    const connection = createOrg2CloudRealtimeConnection(auth.accessToken);
    connectionRef.current = connection;

    // Slice A: the signed-in user's OWN membership rows. Filtering by user_id
    // (not org_id) is what lets a REMOVED member still receive their own
    // removal row — the second RLS SELECT policy (user_id = auth.uid()) keeps
    // it visible after is_org_member() would already return false.
    const unsubRoster = connection.subscribe({
      table: "org_memberships",
      filter: `user_id=eq.${userId}`,
      onChange: () => {
        // Any membership change (removed / re-activated / role change / new
        // org) → re-pull the authoritative roster. Never optimistically mutate.
        void refetchRef.current();
      },
      onStatus: (subscribed) => {
        if (subscribed) {
          // Compensate for events missed before/while (re)subscribing.
          void refetchRef.current();
        }
      },
    });

    return () => {
      unsubRoster();
      connection.dispose();
      connectionRef.current = null;
    };
  }, [userId, endpointUrl, auth]);

  // --- Keep the socket's auth token fresh without rebuilding the connection.
  useEffect(() => {
    if (auth?.accessToken) {
      connectionRef.current?.setAuth(auth.accessToken);
    }
  }, [auth?.accessToken]);

  // --- Slices B + C: per-org project/work-item/comment-task subscriptions.
  // Re-runs when the org set changes so channels track membership. Guarded on
  // the same connection identity as Slice A via connectionRef.
  const orgIdsKey = cloudOrgs.map((o) => o.orgId).join(",");
  useEffect(() => {
    const connection = connectionRef.current;
    if (!connection || !userId) return undefined;

    const unsubscribes: Array<() => void> = [];
    for (const org of cloudOrgs) {
      const orgId = org.orgId;
      const onChange = (): void => {
        org2CloudSyncEngine.invalidateOrgInbound(orgId);
      };
      const onStatus = (subscribed: boolean): void => {
        // On (re)subscribe force a complete listing for this org so tombstones
        // (revoked projects / deleted work items / removed tasks) that landed
        // while disconnected are observed.
        if (subscribed) org2CloudSyncEngine.invalidateOrgInbound(orgId);
      };
      // Slice B: two tables, one nudge target.
      unsubscribes.push(
        connection.subscribe({
          table: "cloud_projects",
          filter: `org_id=eq.${orgId}`,
          onChange,
          onStatus,
        })
      );
      unsubscribes.push(
        connection.subscribe({
          table: "cloud_work_items",
          filter: `org_id=eq.${orgId}`,
          onChange,
        })
      );
      // Slice C: comment tasks. Skipped until the table name is verified
      // (see COMMENT_TASKS_TABLE); the fallback pass covers it meanwhile.
      if (COMMENT_TASKS_TABLE) {
        unsubscribes.push(
          connection.subscribe({
            table: COMMENT_TASKS_TABLE,
            filter: `org_id=eq.${orgId}`,
            onChange,
          })
        );
      }
    }
    log.info(
      `realtime: subscribed inbound planes for ${cloudOrgs.length} org(s)`
    );

    return () => {
      for (const unsub of unsubscribes) unsub();
    };
    // orgIdsKey captures membership churn; connection identity is tracked by
    // the Slice A effect (userId/endpointUrl) which rebuilds connectionRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgIdsKey, userId, endpointUrl]);
}

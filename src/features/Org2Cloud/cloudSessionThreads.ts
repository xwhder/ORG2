/**
 * Pure fork-thread grouping for cloud-org remote sessions (sidebar view).
 *
 * Groups `RemoteTeammateSessionMetadata` rows into fork threads keyed on the
 * denormalized `forkedFrom.rootSessionId` (design §16.11) — the root key
 * survives the parent row falling out of the retention window. Descendants
 * of any depth sit FLAT under the root (no recursive tree), sorted by
 * recency; threads themselves sort by their most recent activity.
 */
import type { RemoteTeammateSessionMetadata } from "@src/store/collaboration/types";

import { cloudSessionIdFromRowId } from "./org2CloudBackendAdapter";

export interface CloudSessionThreadRow {
  row: RemoteTeammateSessionMetadata;
  /** Bare session id (owner-side) — `cloudSessionIdFromRowId(row.id)`. */
  bareSessionId: string;
  /**
   * The bare id matches one of the viewer's LOCAL sessions — the sidebar
   * routes clicks locally and hides the duplicate from the flat local list.
   */
  isMine: boolean;
  /**
   * The thread root aged out of the retention window: this fork renders
   * top-level with attribution ("forked from @X") instead of nested.
   */
  isOrphan: boolean;
}

export interface CloudSessionThread {
  /** Bare session id of the thread root (present or aged out). */
  rootKey: string;
  /** Null when the root row aged out — descendants render top-level. */
  root: CloudSessionThreadRow | null;
  /** All descendants (any depth), flat, sorted by lastActivityAt desc. */
  descendants: CloudSessionThreadRow[];
}

export interface BuildCloudSessionThreadsOptions {
  /** ownerUserId to filter by; null/undefined ⇒ everyone. */
  memberFilter?: string | null;
  /** Local session ids owned by the viewer (bare-id matches ⇒ isMine). */
  localOwnSessionIds?: ReadonlySet<string>;
}

function activityTime(row: RemoteTeammateSessionMetadata): number {
  if (!row.lastActivityAt) return 0;
  const parsed = Date.parse(row.lastActivityAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Ordered thread list for one cloud org's remote session rows. */
export function buildCloudSessionThreads(
  rows: readonly RemoteTeammateSessionMetadata[],
  {
    memberFilter = null,
    localOwnSessionIds,
  }: BuildCloudSessionThreadsOptions = {}
): CloudSessionThread[] {
  const byRootKey = new Map<
    string,
    { root: CloudSessionThreadRow | null; descendants: CloudSessionThreadRow[] }
  >();

  for (const row of rows) {
    if (row.deletedAt) continue;
    const bareSessionId = cloudSessionIdFromRowId(row.id);
    const rootKey = row.forkedFrom?.rootSessionId ?? bareSessionId;
    const threadRow: CloudSessionThreadRow = {
      row,
      bareSessionId,
      isMine: localOwnSessionIds?.has(bareSessionId) ?? false,
      isOrphan: false,
    };
    let bucket = byRootKey.get(rootKey);
    if (!bucket) {
      bucket = { root: null, descendants: [] };
      byRootKey.set(rootKey, bucket);
    }
    if (bareSessionId === rootKey) {
      bucket.root = threadRow;
    } else {
      bucket.descendants.push(threadRow);
    }
  }

  const threads: CloudSessionThread[] = [];
  for (const [rootKey, bucket] of byRootKey) {
    bucket.descendants.sort(
      (a, b) => activityTime(b.row) - activityTime(a.row)
    );
    // Root aged out (retention window): descendants render top-level with
    // "forked from @X" attribution instead of nesting under a ghost.
    const descendants = bucket.root
      ? bucket.descendants
      : bucket.descendants.map((descendant) => ({
          ...descendant,
          isOrphan: true,
        }));
    threads.push({ rootKey, root: bucket.root, descendants });
  }

  // Member filter keeps a thread when ANY row in it matches, and then keeps
  // ALL of that thread's rows — thread integrity beats strict filtering (a
  // fork without its parent context would be unreadable attribution-wise).
  const filtered = memberFilter
    ? threads.filter((thread) =>
        [...(thread.root ? [thread.root] : []), ...thread.descendants].some(
          (threadRow) => threadRow.row.ownerUserId === memberFilter
        )
      )
    : threads;

  const threadTime = (thread: CloudSessionThread): number =>
    Math.max(
      thread.root ? activityTime(thread.root.row) : 0,
      ...thread.descendants.map((descendant) => activityTime(descendant.row)),
      0
    );
  filtered.sort((a, b) => threadTime(b) - threadTime(a));
  return filtered;
}

/**
 * A thread row is disabled only when it is a TEAMMATE row without published
 * segments. Rows that are MINE route to the LOCAL session on click and need
 * no published segments, so they are never disabled.
 */
export function isCloudThreadRowDisabled(
  threadRow: CloudSessionThreadRow
): boolean {
  return !threadRow.isMine && threadRow.row.eventsEpoch === undefined;
}

/**
 * Local session ids that actually RENDER at a threaded position in the given
 * (already member-filtered) thread list. The sidebar hides exactly these from
 * the flat local list — a session is excluded only if it is visible in the
 * team section, so a member filter that drops a thread returns the viewer's
 * own sessions to the flat list instead of vanishing them from both.
 */
export function collectThreadedLocalSessionIds(
  threads: readonly CloudSessionThread[]
): Set<string> {
  const ids = new Set<string>();
  for (const thread of threads) {
    for (const threadRow of [
      ...(thread.root ? [thread.root] : []),
      ...thread.descendants,
    ]) {
      if (threadRow.isMine) ids.add(threadRow.bareSessionId);
    }
  }
  return ids;
}

import { describe, expect, it } from "vitest";

import type { RemoteTeammateSessionMetadata } from "@src/store/collaboration/types";

import {
  buildCloudSessionThreads,
  collectThreadedLocalSessionIds,
  isCloudThreadRowDisabled,
} from "./cloudSessionThreads";

const ORG = "11111111-1111-1111-1111-111111111111";
const USER_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

function makeRow(
  sessionId: string,
  overrides: Partial<RemoteTeammateSessionMetadata> = {}
): RemoteTeammateSessionMetadata {
  const ownerUserId = overrides.ownerUserId ?? USER_A;
  return {
    id: `${ORG}:${ownerUserId}:${sessionId}`,
    orgId: ORG,
    ownerMemberId: "member-1",
    ownerUserId,
    ownerDisplayName: "Alice",
    ownerIdentityKind: "human",
    sourceSessionId: sessionId,
    title: `Session ${sessionId}`,
    eventsEpoch: 1,
    eventsFrozenSeq: 0,
    eventsCount: 1,
    eventsTailHash: "hash",
    ...overrides,
  };
}

function fork(
  sessionId: string,
  rootSessionId: string,
  sourceSessionId: string,
  overrides: Partial<RemoteTeammateSessionMetadata> = {}
): RemoteTeammateSessionMetadata {
  return makeRow(sessionId, {
    forkedFrom: {
      sourceSessionId,
      rootSessionId,
      ownerDisplayName: "Alice",
    },
    ...overrides,
  });
}

describe("buildCloudSessionThreads", () => {
  it("groups descendants flat under the root, sorted by lastActivityAt desc", () => {
    const rows = [
      makeRow("root-1", { lastActivityAt: "2026-07-01T00:00:00Z" }),
      fork("fork-1", "root-1", "root-1", {
        lastActivityAt: "2026-07-02T00:00:00Z",
      }),
      // Second-depth fork (fork of fork-1) still sits FLAT under root-1.
      fork("fork-2", "root-1", "fork-1", {
        lastActivityAt: "2026-07-03T00:00:00Z",
      }),
    ];
    const threads = buildCloudSessionThreads(rows);
    expect(threads).toHaveLength(1);
    expect(threads[0].rootKey).toBe("root-1");
    expect(threads[0].root?.bareSessionId).toBe("root-1");
    expect(threads[0].descendants.map((d) => d.bareSessionId)).toEqual([
      "fork-2",
      "fork-1",
    ]);
  });

  it("drops rows with deletedAt", () => {
    const rows = [
      makeRow("root-1"),
      makeRow("gone", { deletedAt: "2026-07-01T00:00:00Z" }),
    ];
    const threads = buildCloudSessionThreads(rows);
    expect(threads).toHaveLength(1);
    expect(threads[0].rootKey).toBe("root-1");
  });

  it("renders orphaned forks top-level with isOrphan when the root aged out", () => {
    const rows = [fork("fork-1", "aged-out-root", "aged-out-root")];
    const threads = buildCloudSessionThreads(rows);
    expect(threads).toHaveLength(1);
    expect(threads[0].root).toBeNull();
    expect(threads[0].descendants[0].isOrphan).toBe(true);
  });

  it("sorts threads by max lastActivityAt in the thread, desc", () => {
    const rows = [
      makeRow("old-root", { lastActivityAt: "2026-07-04T00:00:00Z" }),
      makeRow("busy-root", { lastActivityAt: "2026-06-01T00:00:00Z" }),
      // The fork's recency should pull busy-root's thread to the top.
      fork("busy-fork", "busy-root", "busy-root", {
        lastActivityAt: "2026-07-05T00:00:00Z",
      }),
    ];
    const threads = buildCloudSessionThreads(rows);
    expect(threads.map((thread) => thread.rootKey)).toEqual([
      "busy-root",
      "old-root",
    ]);
  });

  it("keeps whole threads when ANY row matches the member filter", () => {
    const rows = [
      makeRow("root-1", { ownerUserId: USER_A }),
      fork("fork-1", "root-1", "root-1", { ownerUserId: USER_B }),
      makeRow("root-2", { ownerUserId: USER_A }),
    ];
    const threads = buildCloudSessionThreads(rows, { memberFilter: USER_B });
    expect(threads).toHaveLength(1);
    expect(threads[0].rootKey).toBe("root-1");
    // Thread integrity: the non-matching root stays in the kept thread.
    expect(threads[0].root?.row.ownerUserId).toBe(USER_A);
    expect(threads[0].descendants).toHaveLength(1);
  });

  it("flags rows whose bare id is a local session as isMine", () => {
    const rows = [makeRow("root-1"), makeRow("root-2")];
    const threads = buildCloudSessionThreads(rows, {
      localOwnSessionIds: new Set(["root-2"]),
    });
    const mine = threads.find((thread) => thread.rootKey === "root-2");
    const theirs = threads.find((thread) => thread.rootKey === "root-1");
    expect(mine?.root?.isMine).toBe(true);
    expect(theirs?.root?.isMine).toBe(false);
  });

  it("uses the bare session id even when the row id carries org/user prefixes", () => {
    const rows = [
      fork("fork-1", "root-1", "root-1"),
      makeRow("root-1", { ownerUserId: USER_B }),
    ];
    const threads = buildCloudSessionThreads(rows);
    expect(threads).toHaveLength(1);
    expect(threads[0].root?.bareSessionId).toBe("root-1");
  });
});

describe("collectThreadedLocalSessionIds", () => {
  it("collects only isMine rows from the given threads", () => {
    const threads = buildCloudSessionThreads(
      [
        makeRow("root-1"),
        fork("fork-1", "root-1", "root-1"),
        makeRow("root-2"),
      ],
      { localOwnSessionIds: new Set(["fork-1", "root-2"]) }
    );
    expect(collectThreadedLocalSessionIds(threads)).toEqual(
      new Set(["fork-1", "root-2"])
    );
  });

  it("keeps own sessions in the flat list when a member filter drops their thread", () => {
    // Viewer (USER_A) owns root-2; the member filter shows only USER_B, whose
    // activity is entirely in root-1's thread. root-2's thread is filtered
    // out of the team section, so root-2 must NOT be in the exclusion set —
    // otherwise it would vanish from BOTH lists.
    const rows = [
      makeRow("root-1", { ownerUserId: USER_B }),
      makeRow("root-2", { ownerUserId: USER_A }),
    ];
    const filteredThreads = buildCloudSessionThreads(rows, {
      memberFilter: USER_B,
      localOwnSessionIds: new Set(["root-2"]),
    });
    expect(collectThreadedLocalSessionIds(filteredThreads)).toEqual(
      new Set<string>()
    );
    // Without the filter the session renders in the team section and IS
    // excluded from the flat list.
    const allThreads = buildCloudSessionThreads(rows, {
      localOwnSessionIds: new Set(["root-2"]),
    });
    expect(collectThreadedLocalSessionIds(allThreads)).toEqual(
      new Set(["root-2"])
    );
  });
});

describe("isCloudThreadRowDisabled", () => {
  it("never disables isMine rows, even without published segments", () => {
    const threads = buildCloudSessionThreads(
      [makeRow("root-1", { eventsEpoch: undefined })],
      { localOwnSessionIds: new Set(["root-1"]) }
    );
    expect(isCloudThreadRowDisabled(threads[0].root!)).toBe(false);
  });

  it("disables teammate rows without published segments only", () => {
    const threads = buildCloudSessionThreads([
      makeRow("root-1", { eventsEpoch: undefined, ownerUserId: USER_B }),
      makeRow("root-2", { ownerUserId: USER_B }),
    ]);
    const unpublished = threads.find((t) => t.rootKey === "root-1")!.root!;
    const published = threads.find((t) => t.rootKey === "root-2")!.root!;
    expect(isCloudThreadRowDisabled(unpublished)).toBe(true);
    expect(isCloudThreadRowDisabled(published)).toBe(false);
  });
});

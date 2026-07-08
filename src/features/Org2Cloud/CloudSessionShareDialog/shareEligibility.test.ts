import { describe, expect, it } from "vitest";

import { cloudOrgToken } from "@src/features/TeamCollaboration/sessionOrgTagsAtom";
import type { Session } from "@src/store/session/sessionAtom/types";

import type { Org2CloudOrg } from "../org2CloudOrgsAtom";
import { getCloudShareOrgsForSession } from "./shareEligibility";

const ORGS: Org2CloudOrg[] = [
  { orgId: "org-a", name: "Alpha", role: "owner" },
  { orgId: "org-b", name: "Beta", role: "member" },
];

function makeSession(sessionId: string): Session {
  return { session_id: sessionId, repoPath: "/tmp/repo" } as unknown as Session;
}

describe("getCloudShareOrgsForSession", () => {
  it("matches by resolved repo scope key", () => {
    const orgs = getCloudShareOrgsForSession(
      makeSession("s1"),
      ORGS,
      { "org-a": ["github.com/acme/alpha"] },
      {},
      "github.com/acme/alpha"
    );
    expect(orgs.map((org) => org.orgId)).toEqual(["org-a"]);
  });

  it("matches by explicit cloud tag regardless of scope", () => {
    const orgs = getCloudShareOrgsForSession(
      makeSession("s1"),
      ORGS,
      {},
      { s1: [cloudOrgToken("org-b")] },
      null
    );
    expect(orgs.map((org) => org.orgId)).toEqual(["org-b"]);
  });

  it("tag and scope combine without duplicating", () => {
    const orgs = getCloudShareOrgsForSession(
      makeSession("s1"),
      ORGS,
      {
        "org-a": ["github.com/acme/alpha"],
        "org-b": ["github.com/acme/alpha"],
      },
      { s1: [cloudOrgToken("org-a")] },
      "github.com/acme/alpha"
    );
    expect(orgs.map((org) => org.orgId)).toEqual(["org-a", "org-b"]);
  });

  it("unresolved (undefined) or absent scope key matches nothing", () => {
    expect(
      getCloudShareOrgsForSession(
        makeSession("s1"),
        ORGS,
        { "org-a": ["github.com/acme/alpha"] },
        {},
        undefined
      )
    ).toEqual([]);
    expect(
      getCloudShareOrgsForSession(
        makeSession("s1"),
        ORGS,
        { "org-a": ["github.com/acme/alpha"] },
        {},
        null
      )
    ).toEqual([]);
  });

  it("self-hosted tags never count as cloud membership", () => {
    const orgs = getCloudShareOrgsForSession(
      makeSession("s1"),
      ORGS,
      {},
      { s1: ["org-a"] }, // bare token = self-hosted org id
      null
    );
    expect(orgs).toEqual([]);
  });
});

/**
 * Pure eligibility rule for the cloud share dialog (migration 0012): which
 * cloud orgs can one of the owner's sessions be shared under?
 *
 * Mirrors the push engine's per-org membership rule
 * (`Org2CloudSyncEngine.syncAllOrgs`): a session belongs to a cloud org when
 * it is explicitly TAGGED to it (moved), or when its resolved repo scope key
 * matches one of the org's repo scopes. A session outside every org has no
 * server row, so there is nothing to share.
 *
 * React/Jotai-free by design — unit-testable in isolation.
 */
import { isScopeKeyInScopes } from "@src/features/TeamCollaboration/collabSyncUtils";
import {
  type SessionOrgTags,
  cloudOrgIdsForSession,
} from "@src/features/TeamCollaboration/sessionOrgTagsAtom";
import type { Session } from "@src/store/session/sessionAtom/types";

import type { Org2CloudOrg } from "../org2CloudOrgsAtom";

export function getCloudShareOrgsForSession(
  session: Session,
  cloudOrgs: Org2CloudOrg[],
  repoScopesByOrg: Record<string, string[]>,
  tags: SessionOrgTags,
  /** Resolved remote scope key; null = no remote, undefined = resolving. */
  scopeKey: string | null | undefined
): Org2CloudOrg[] {
  const taggedIds = new Set(cloudOrgIdsForSession(tags, session.session_id));
  return cloudOrgs.filter(
    (org) =>
      taggedIds.has(org.orgId) ||
      isScopeKeyInScopes(scopeKey, repoScopesByOrg[org.orgId])
  );
}

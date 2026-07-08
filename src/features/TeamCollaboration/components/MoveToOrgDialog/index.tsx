/**
 * MoveToOrgDialog — explicitly tag ("move") the owner's own session into a
 * shared org, independent of repo-scope auto-sharing.
 *
 * v1 lists the signed-in user's MANAGED CLOUD orgs (a checkbox each). Checking
 * tags the session to that org (`sessionOrgTagsAtom`) and kicks a cloud sync
 * pass so it appears in that org's shared list within moments; unchecking
 * untags and soft-deletes it from the org. Self-hosted orgs join this dialog
 * in the next cut (the tag atom + engine already share one namespace).
 */
import Modal from "@/src/scaffold/ModalSystem";
import { useAtom, useAtomValue } from "jotai";
import React, { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import Checkbox from "@src/components/Checkbox";
import Message from "@src/components/Message";
import { createLogger } from "@src/hooks/logger";
import type { Session } from "@src/store/session/sessionAtom/types";

import { org2CloudAuthAtom } from "../../../Org2Cloud/org2CloudAuthAtom";
import { ensureFreshSession } from "../../../Org2Cloud/org2CloudClient";
import { org2CloudOrgsAtom } from "../../../Org2Cloud/org2CloudOrgsAtom";
import { deleteSession } from "../../../Org2Cloud/org2CloudSyncClient";
import { org2CloudSyncEngine } from "../../../Org2Cloud/org2CloudSyncEngine";
import {
  cloudOrgToken,
  isSessionTaggedToCloudOrg,
  sessionOrgTagsAtom,
  withTag,
  withoutTag,
} from "../../sessionOrgTagsAtom";

const log = createLogger("MoveToOrgDialog");

export interface MoveToOrgDialogProps {
  /** The owner's local session; null keeps the dialog closed. */
  session: Session | null;
  onClose: () => void;
}

const MoveToOrgDialog: React.FC<MoveToOrgDialogProps> = ({
  session,
  onClose,
}) => {
  const { t } = useTranslation("navigation");
  const cloudOrgs = useAtomValue(org2CloudOrgsAtom);
  const auth = useAtomValue(org2CloudAuthAtom);
  const [tags, setTags] = useAtom(sessionOrgTagsAtom);
  const [busyOrgId, setBusyOrgId] = useState<string | null>(null);

  const toggle = useCallback(
    async (orgId: string, orgName: string, nextChecked: boolean) => {
      if (!session) return;
      const sessionId = session.session_id;
      const token = cloudOrgToken(orgId);
      setBusyOrgId(orgId);
      try {
        if (nextChecked) {
          setTags((current) => withTag(current, sessionId, token));
          // Push promptly so the session shows up in the org's shared list.
          void org2CloudSyncEngine.runSyncPass();
          Message.success(t("cloud.moveToOrg.added", { org: orgName }));
        } else {
          // Soft-tombstone on the server BEFORE dropping the local tag: if the
          // delete fails, the tag must stay put rather than orphan a still-live
          // server row that only OTHER members can see (the local user would
          // wrongly believe it was removed, and nothing re-pushes an untagged,
          // unscoped session to self-heal). If the session is still
          // repo-scope-matched, the next pass re-creates it — the invalidate
          // lets that re-upsert clear `deleted_at` instead of looping on
          // ORG2_SESSION_NOT_FOUND (non-backoff) appends.
          if (auth) {
            const fresh = await ensureFreshSession(auth);
            if (!fresh) {
              throw new Error("cloud session token refresh failed");
            }
            await deleteSession(fresh.accessToken, orgId, sessionId);
            org2CloudSyncEngine.invalidatePushedMetadataHash(orgId, sessionId);
          }
          setTags((current) => withoutTag(current, sessionId, token));
          Message.success(t("cloud.moveToOrg.removed", { org: orgName }));
        }
      } catch (error) {
        log.warn("move-to-org toggle failed", error);
        Message.error(t("cloud.moveToOrg.error"));
      } finally {
        setBusyOrgId(null);
      }
    },
    [session, auth, setTags, t]
  );

  return (
    <Modal
      visible={session !== null}
      title={t("cloud.moveToOrg.title")}
      onCancel={onClose}
      footer={null}
      width={460}
    >
      {session ? (
        <div className="flex flex-col gap-3">
          <div className="text-[12px] text-text-3">
            {session.name || session.user_input || session.session_id}
          </div>
          <div className="text-[11px] text-text-3">
            {t("cloud.moveToOrg.hint")}
          </div>
          {cloudOrgs.length === 0 ? (
            <div className="text-[12px] text-text-3">
              {t("cloud.moveToOrg.noOrgs")}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {cloudOrgs.map((org) => {
                const checked = isSessionTaggedToCloudOrg(
                  tags,
                  session.session_id,
                  org.orgId
                );
                return (
                  <div
                    key={org.orgId}
                    className="flex items-center gap-2 rounded-lg border border-border-2 bg-bg-2 px-3 py-2"
                    data-testid={`session-move-org-option-cloud:${org.orgId}`}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={busyOrgId === org.orgId}
                      onChange={(next: boolean) =>
                        void toggle(org.orgId, org.name, next)
                      }
                    />
                    <span className="text-[13px] text-text-1">{org.name}</span>
                    <span className="ml-auto text-[11px] text-text-3">
                      {t("cloud.moveToOrg.cloudBadge")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
};

export default MoveToOrgDialog;

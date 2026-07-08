/**
 * CloudSyncLevelDialog — per-session cloud access ladder editor (§13.4).
 *
 * Opened from the session context menu ("Cloud sync level…"). One row per
 * signed-in cloud org: a sync-level Select (Org default / Off / Metadata
 * only / Full replay) and a visibility Select (Everyone in org / Only me).
 * Writes land in the persisted `org2CloudAccessSettingsAtom` — the ratchet
 * store the push engine re-reads every pass — and kick a sync pass so
 * upgrades publish promptly. Downgrades stop FUTURE pushes; rows already on
 * the server keep their last pushed level until untagged/deleted (the 0010
 * server enforces reads by the persisted columns either way).
 */
import Modal from "@/src/scaffold/ModalSystem";
import { useAtom, useAtomValue } from "jotai";
import React, { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import Select from "@src/components/Select";
import {
  isSessionTaggedToCloudOrg,
  sessionOrgTagsAtom,
} from "@src/features/TeamCollaboration/sessionOrgTagsAtom";
import {
  COLLAB_SESSION_ACCESS_MODE,
  COLLAB_SESSION_VISIBILITY,
} from "@src/store/collaboration/types";
import type {
  CollabSessionAccessMode,
  CollabSessionVisibility,
} from "@src/store/collaboration/types";
import type { Session } from "@src/store/session/sessionAtom/types";

import {
  getCloudOrgAccessSettings,
  org2CloudAccessSettingsAtom,
  withCloudSessionMode,
  withCloudSessionVisibility,
} from "../org2CloudAccessSettings";
import { org2CloudOrgsAtom } from "../org2CloudOrgsAtom";
import { org2CloudSyncEngine } from "../org2CloudSyncEngine";

/** Sentinel select value for "no per-session override" (org default). */
const USE_ORG_DEFAULT = "__org_default__";
/** Above the modal wrapper (9999) so the panel is not swallowed by the mask. */
const MODAL_SELECT_Z_INDEX = 10_000;

export interface CloudSyncLevelDialogProps {
  /** The owner's local session; null keeps the dialog closed. */
  session: Session | null;
  onClose: () => void;
}

const CloudSyncLevelDialog: React.FC<CloudSyncLevelDialogProps> = ({
  session,
  onClose,
}) => {
  const { t } = useTranslation("navigation");
  const cloudOrgs = useAtomValue(org2CloudOrgsAtom);
  const [accessByOrg, setAccessByOrg] = useAtom(org2CloudAccessSettingsAtom);
  const tags = useAtomValue(sessionOrgTagsAtom);

  const modeLabels = useMemo(
    () => ({
      [COLLAB_SESSION_ACCESS_MODE.OFF]: t("cloud.syncLevel.modeOff"),
      [COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY]: t(
        "cloud.syncLevel.modeMetadata"
      ),
      [COLLAB_SESSION_ACCESS_MODE.FULL_REPLAY]: t(
        "cloud.syncLevel.modeFullReplay"
      ),
    }),
    [t]
  );

  const handleModeChange = useCallback(
    (orgId: string, value: string | number | (string | number)[]) => {
      if (!session) return;
      setAccessByOrg((current) =>
        withCloudSessionMode(
          current,
          orgId,
          session.session_id,
          value === USE_ORG_DEFAULT ? null : (value as CollabSessionAccessMode)
        )
      );
      void org2CloudSyncEngine.runSyncPass();
    },
    [session, setAccessByOrg]
  );

  const handleVisibilityChange = useCallback(
    (orgId: string, value: string | number | (string | number)[]) => {
      if (!session) return;
      setAccessByOrg((current) =>
        withCloudSessionVisibility(
          current,
          orgId,
          session.session_id,
          value as CollabSessionVisibility
        )
      );
      void org2CloudSyncEngine.runSyncPass();
    },
    [session, setAccessByOrg]
  );

  const visibilityOptions = useMemo(
    () => [
      {
        value: COLLAB_SESSION_VISIBILITY.ORG,
        label: t("cloud.syncLevel.visibilityOrg"),
      },
      {
        value: COLLAB_SESSION_VISIBILITY.RESTRICTED,
        label: t("cloud.syncLevel.visibilityRestricted"),
      },
    ],
    [t]
  );

  return (
    <Modal
      visible={session !== null}
      title={t("cloud.syncLevel.title")}
      onCancel={onClose}
      footer={null}
      width={480}
    >
      {session ? (
        <div className="flex flex-col gap-3">
          <div className="text-[12px] text-text-3">
            {session.name || session.user_input || session.session_id}
          </div>
          <div className="text-[11px] text-text-3">
            {t("cloud.syncLevel.hint")}
          </div>
          {cloudOrgs.length === 0 ? (
            <div className="text-[12px] text-text-3">
              {t("cloud.moveToOrg.noOrgs")}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {cloudOrgs.map((org) => {
                const settings = getCloudOrgAccessSettings(
                  accessByOrg,
                  org.orgId
                );
                const overrideMode =
                  settings.sessionModes[session.session_id] ?? null;
                const visibility =
                  settings.sessionVisibility[session.session_id] ??
                  COLLAB_SESSION_VISIBILITY.ORG;
                const tagged = isSessionTaggedToCloudOrg(
                  tags,
                  session.session_id,
                  org.orgId
                );
                const modeOptions = [
                  {
                    value: USE_ORG_DEFAULT,
                    label: t("cloud.syncLevel.orgDefaultOption", {
                      mode: modeLabels[settings.defaultMode],
                    }),
                  },
                  {
                    value: COLLAB_SESSION_ACCESS_MODE.OFF,
                    label: modeLabels[COLLAB_SESSION_ACCESS_MODE.OFF],
                  },
                  {
                    value: COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY,
                    label: modeLabels[COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY],
                  },
                  {
                    value: COLLAB_SESSION_ACCESS_MODE.FULL_REPLAY,
                    label: modeLabels[COLLAB_SESSION_ACCESS_MODE.FULL_REPLAY],
                  },
                ];
                return (
                  <div
                    key={org.orgId}
                    className="flex flex-col gap-2 rounded-lg border border-border-2 bg-bg-2 px-3 py-2"
                    data-testid={`session-sync-level-org-${org.orgId}`}
                  >
                    <span className="text-[13px] text-text-1">{org.name}</span>
                    <div className="flex items-center gap-2">
                      <Select
                        value={overrideMode ?? USE_ORG_DEFAULT}
                        options={modeOptions}
                        onChange={(value) => handleModeChange(org.orgId, value)}
                        size="small"
                        className="min-w-0 flex-1"
                        panelZIndex={MODAL_SELECT_Z_INDEX}
                        dataTestId={`session-sync-level-mode-${org.orgId}`}
                      />
                      <Select
                        value={visibility}
                        options={visibilityOptions}
                        onChange={(value) =>
                          handleVisibilityChange(org.orgId, value)
                        }
                        size="small"
                        className="min-w-0 flex-1"
                        panelZIndex={MODAL_SELECT_Z_INDEX}
                        dataTestId={`session-sync-level-visibility-${org.orgId}`}
                      />
                    </div>
                    {tagged ? (
                      // Tagged ("moved") sessions never drop below metadata:
                      // the engine floors effective-off to metadata_only so
                      // the explicit move isn't silently a no-op.
                      <span className="text-[11px] text-text-3">
                        {t("cloud.syncLevel.taggedNote")}
                      </span>
                    ) : null}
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

export default CloudSyncLevelDialog;

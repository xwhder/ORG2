/**
 * Management sections of `CloudOrgPanelView` (managed-cloud mirror of the
 * self-hosted `CollabOrgPanelView/MembersSection`):
 *
 *  - `CloudInvitesCard`   (admin) — create invite (role + max uses + optional
 *    expiry), one-time copyable `orgii://cloud/join` link, inventory with
 *    usage/state, revoke.
 *  - `CloudMembersSection` — member rows; admins get a role dropdown
 *    (admin/member/viewer) and Remove; everyone but the owner gets Leave
 *    with an inline confirm (the owner must transfer or delete instead).
 *  - `CloudOrgSettingsSection` (admin/owner) — rename; owner-only transfer
 *    picker and delete with typed name confirmation.
 *
 * All handlers/state come from `useCloudOrgManagement`; these components
 * are render-only.
 */
import type { TFunction } from "i18next";
import React, { useMemo, useState } from "react";

import Button from "@src/components/Button";
import Input from "@src/components/Input";
import Select from "@src/components/Select";
import type { CloudOrgMember } from "@src/features/Org2Cloud/org2CloudClient";
import {
  CLOUD_INVITE_STATE,
  type CloudInviteRecord,
  deriveCloudInviteState,
  getCloudInviteRemainingUses,
} from "@src/features/Org2Cloud/org2CloudOrgManagement";
import { SectionContainer } from "@src/modules/shared/layouts/SectionLayout";
import {
  DEFAULT_INVITE_EXPIRY_DAYS,
  PANEL_INVITE_USAGE_LIMIT,
} from "@src/store/collaboration/inviteDefaults";
import { formatSmartDateTime } from "@src/util/data/formatters/date";

import type {
  CloudOrgManagement,
  CreateCloudInviteOptions,
} from "./useCloudOrgManagement";

const INVITE_USAGE_LIMIT_OPTIONS = [1, 5, 10, 25] as const;
/** 0 is the "never expires" sentinel (maps to a null expiry). */
const INVITE_EXPIRY_DAY_OPTIONS = [1, 7, 30, 0] as const;
const INVITE_SELECT_STYLE = { minWidth: 88 } as const;
const CLOUD_ROLES = ["admin", "member", "viewer"] as const;

function roleLabel(t: TFunction<"navigation">, role: string): string {
  switch (role) {
    case "admin":
      return t("cloud.orgManagement.invites.roleAdmin");
    case "viewer":
      return t("cloud.orgManagement.invites.roleViewer");
    default:
      return t("cloud.orgManagement.invites.roleMember");
  }
}

function CloudBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full bg-fill-2 px-2 py-0.5 text-[11px] font-medium text-text-2">
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

interface CloudInvitesCardProps {
  t: TFunction<"navigation">;
  management: CloudOrgManagement;
}

export function CloudInvitesCard({ t, management }: CloudInvitesCardProps) {
  const {
    invites,
    inviteListError,
    creatingInvite,
    copyingInvite,
    inviteError,
    revokingInviteId,
    latestCreatedInvite,
    handleCreateInvite,
    handleCopyInvite,
    handleRevokeInvite,
  } = management;

  const [usageLimit, setUsageLimit] = useState<number>(
    PANEL_INVITE_USAGE_LIMIT
  );
  const [expiresInDays, setExpiresInDays] = useState<number>(
    DEFAULT_INVITE_EXPIRY_DAYS
  );
  const [role, setRole] = useState<string>("member");

  const usageOptions = useMemo(
    () =>
      INVITE_USAGE_LIMIT_OPTIONS.map((limit) => ({
        value: limit,
        label: String(limit),
      })),
    []
  );
  const expiryOptions = useMemo(
    () =>
      INVITE_EXPIRY_DAY_OPTIONS.map((days) => ({
        value: days,
        label:
          days === 0
            ? t("cloud.orgManagement.invites.expiryOptionNever")
            : days === 1
              ? t("cloud.orgManagement.invites.expiryOption1d")
              : days === 7
                ? t("cloud.orgManagement.invites.expiryOption7d")
                : t("cloud.orgManagement.invites.expiryOption30d"),
      })),
    [t]
  );
  const roleOptions = useMemo(
    () => CLOUD_ROLES.map((value) => ({ value, label: roleLabel(t, value) })),
    [t]
  );

  const handleRevoke = (invite: CloudInviteRecord) => {
    if (!window.confirm(t("cloud.orgManagement.invites.revokeConfirm"))) {
      return;
    }
    void handleRevokeInvite(invite);
  };

  const handleCreate = () => {
    const options: CreateCloudInviteOptions = {
      usageLimit,
      expiresInDays: expiresInDays === 0 ? null : expiresInDays,
      role,
    };
    void handleCreateInvite(options);
  };

  return (
    <SectionContainer color="chatPanelInfo" padding="none">
      <div className="flex flex-col gap-3 p-4" data-testid="cloud-org-invites">
        <div className="text-[13px] font-semibold text-text-1">
          {t("cloud.orgManagement.invites.title")}
        </div>

        <div className="flex flex-col divide-y divide-border-2 rounded-xl border border-border-2 bg-bg-2">
          {invites.length === 0 ? (
            <div className="px-3 py-3 text-[12px] text-text-3">
              {inviteListError ?? t("cloud.orgManagement.invites.empty")}
            </div>
          ) : (
            invites.map((invite) => {
              const state = deriveCloudInviteState(invite);
              const active = state === CLOUD_INVITE_STATE.ACTIVE;
              return (
                <div
                  key={invite.inviteId}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                  data-testid="cloud-org-invite-row"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <CloudBadge>{roleLabel(t, invite.role)}</CloudBadge>
                      <span className="text-[11px] text-text-3">
                        {t("cloud.orgManagement.invites.createdAt", {
                          date: formatSmartDateTime(invite.createdAt),
                        })}
                      </span>
                    </div>
                    <div className="text-[11px] text-text-3">
                      {active ? (
                        <>
                          {t("cloud.orgManagement.invites.remainingUses", {
                            uses: getCloudInviteRemainingUses(invite),
                          })}
                          {invite.expiresAt
                            ? ` · ${t("cloud.orgManagement.invites.expires", {
                                date: formatSmartDateTime(invite.expiresAt),
                              })}`
                            : ` · ${t(
                                "cloud.orgManagement.invites.neverExpires"
                              )}`}
                        </>
                      ) : (
                        t(
                          state === CLOUD_INVITE_STATE.REVOKED
                            ? "cloud.orgManagement.invites.stateRevoked"
                            : state === CLOUD_INVITE_STATE.EXPIRED
                              ? "cloud.orgManagement.invites.stateExpired"
                              : "cloud.orgManagement.invites.stateExhausted"
                        )
                      )}
                    </div>
                  </div>
                  {active ? (
                    <Button
                      htmlType="button"
                      size="mini"
                      variant="danger"
                      appearance="ghost"
                      disabled={Boolean(revokingInviteId)}
                      loading={revokingInviteId === invite.inviteId}
                      onClick={() => handleRevoke(invite)}
                    >
                      {t("cloud.orgManagement.invites.revoke")}
                    </Button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        {latestCreatedInvite ? (
          <div className="flex flex-col gap-2 rounded-lg bg-fill-1 px-3 py-2">
            <div
              className="select-text break-all font-mono text-[12px] text-text-2"
              data-testid="cloud-org-invite-link"
            >
              {latestCreatedInvite.inviteLink}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-text-3">
                {t("cloud.orgManagement.invites.linkOneTimeNote")}
              </span>
              <Button
                htmlType="button"
                size="mini"
                variant="primary"
                data-testid="cloud-org-invite-link-copy"
                disabled={copyingInvite}
                onClick={() => void handleCopyInvite()}
              >
                {copyingInvite
                  ? t("cloud.orgManagement.invites.copied")
                  : t("cloud.orgManagement.invites.copyLink")}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-text-3">
            {t("cloud.orgManagement.invites.usageLimitLabel")}
            <Select
              size="mini"
              value={usageLimit}
              options={usageOptions}
              style={INVITE_SELECT_STYLE}
              onChange={(value) => setUsageLimit(Number(value))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-text-3">
            {t("cloud.orgManagement.invites.expiryLabel")}
            <Select
              size="mini"
              value={expiresInDays}
              options={expiryOptions}
              style={INVITE_SELECT_STYLE}
              onChange={(value) => setExpiresInDays(Number(value))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-text-3">
            {t("cloud.orgManagement.invites.roleLabel")}
            <Select
              size="mini"
              value={role}
              options={roleOptions}
              style={INVITE_SELECT_STYLE}
              onChange={(value) => setRole(String(value))}
            />
          </label>
          <Button
            htmlType="button"
            size="small"
            variant="primary"
            disabled={creatingInvite}
            loading={creatingInvite}
            data-testid="cloud-org-create-invite"
            onClick={handleCreate}
          >
            {t("cloud.orgManagement.invites.create")}
          </Button>
        </div>

        {inviteError ? (
          <div className="text-[12px] text-danger-6">{inviteError}</div>
        ) : null}
      </div>
    </SectionContainer>
  );
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

interface CloudMembersSectionProps {
  t: TFunction<"navigation">;
  members: CloudOrgMember[];
  currentUserId: string | null;
  management: CloudOrgManagement;
}

export function CloudMembersSection({
  t,
  members,
  currentUserId,
  management,
}: CloudMembersSectionProps) {
  const {
    isAdmin,
    isOwner,
    memberError,
    removingUserId,
    updatingRoleUserId,
    leavingOrg,
    leaveError,
    handleUpdateMemberRole,
    handleRemoveMember,
    handleLeaveOrg,
  } = management;
  const [confirmingLeave, setConfirmingLeave] = useState(false);

  const roleOptions = useMemo(
    () => CLOUD_ROLES.map((value) => ({ value, label: roleLabel(t, value) })),
    [t]
  );

  const handleRoleChange = (member: CloudOrgMember, role: string) => {
    if (role === member.role) return;
    const confirmed = window.confirm(
      t("cloud.orgManagement.members.roleChangeConfirm", {
        member: member.displayName ?? member.userId,
        role: roleLabel(t, role),
      })
    );
    if (!confirmed) return;
    void handleUpdateMemberRole(member, role);
  };

  const handleRemove = (member: CloudOrgMember) => {
    const confirmed = window.confirm(
      t("cloud.orgManagement.members.removeConfirm", {
        member: member.displayName ?? member.userId,
      })
    );
    if (!confirmed) return;
    void handleRemoveMember(member);
  };

  return (
    <SectionContainer color="chatPanelInfo" padding="default">
      <div className="px-3 pb-1 text-[13px] font-semibold text-text-1">
        {t("cloud.orgPanel.membersTitle")}
      </div>
      <div className="flex flex-col divide-y divide-border-2">
        {memberError ? (
          <div
            className="px-3 pb-2 text-[12px] text-danger-6"
            data-testid="cloud-org-member-error"
          >
            {memberError}
          </div>
        ) : null}
        {members.map((member) => {
          const isSelf = currentUserId === member.userId;
          const targetIsOwner = member.role === "owner";
          const canManageMember =
            isAdmin && !isSelf && !targetIsOwner && member.status === "active";
          const canLeave = isSelf && !isOwner;
          return (
            <div key={member.userId} className="flex w-full flex-col">
              <div
                className="flex w-full items-center justify-between gap-3 px-3 py-2"
                data-testid="cloud-org-member-row"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate text-[13px] font-medium text-text-1">
                    {member.displayName ?? member.userId}
                  </span>
                  {targetIsOwner ? (
                    <CloudBadge>
                      {t("cloud.orgManagement.members.ownerTag")}
                    </CloudBadge>
                  ) : null}
                  {isSelf ? (
                    <CloudBadge>
                      {t("cloud.orgManagement.members.youTag")}
                    </CloudBadge>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {canManageMember ? (
                    <>
                      <Select
                        size="mini"
                        value={member.role}
                        options={roleOptions}
                        style={INVITE_SELECT_STYLE}
                        disabled={Boolean(updatingRoleUserId)}
                        loading={updatingRoleUserId === member.userId}
                        dataTestId={`cloud-org-member-role-${member.userId}`}
                        onChange={(value) =>
                          handleRoleChange(member, String(value))
                        }
                      />
                      <Button
                        htmlType="button"
                        size="mini"
                        variant="danger"
                        appearance="ghost"
                        disabled={Boolean(removingUserId)}
                        loading={removingUserId === member.userId}
                        onClick={() => handleRemove(member)}
                      >
                        {t("cloud.orgManagement.members.remove")}
                      </Button>
                    </>
                  ) : (
                    <span className="text-[12px] text-text-3">
                      {member.role} · {member.status}
                    </span>
                  )}
                  {canLeave ? (
                    <Button
                      htmlType="button"
                      size="mini"
                      variant="danger"
                      appearance="ghost"
                      disabled={leavingOrg || confirmingLeave}
                      data-testid="cloud-org-leave"
                      onClick={() => setConfirmingLeave(true)}
                    >
                      {t("cloud.orgManagement.leave.action")}
                    </Button>
                  ) : null}
                </span>
              </div>
              {isSelf && confirmingLeave ? (
                <div className="mx-3 my-2 flex flex-col gap-2 rounded-xl border border-danger-3 bg-bg-2 px-3 py-3">
                  <div className="text-[13px] font-semibold text-text-1">
                    {t("cloud.orgManagement.leave.confirmTitle")}
                  </div>
                  <div className="text-[12px] text-text-3">
                    {t("cloud.orgManagement.leave.warning")}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      htmlType="button"
                      size="small"
                      variant="danger"
                      disabled={leavingOrg}
                      loading={leavingOrg}
                      data-testid="cloud-org-leave-confirm"
                      onClick={() => void handleLeaveOrg()}
                    >
                      {t("cloud.orgManagement.leave.confirm")}
                    </Button>
                    <Button
                      htmlType="button"
                      size="small"
                      variant="secondary"
                      disabled={leavingOrg}
                      onClick={() => setConfirmingLeave(false)}
                    >
                      {t("cloud.orgManagement.leave.cancel")}
                    </Button>
                  </div>
                </div>
              ) : null}
              {isSelf && leaveError ? (
                <div className="px-3 pb-2 text-[12px] text-danger-6">
                  {leaveError}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </SectionContainer>
  );
}

// ---------------------------------------------------------------------------
// Org settings (rename / transfer / delete)
// ---------------------------------------------------------------------------

interface CloudOrgSettingsSectionProps {
  t: TFunction<"navigation">;
  orgName: string;
  members: CloudOrgMember[];
  currentUserId: string | null;
  management: CloudOrgManagement;
}

export function CloudOrgSettingsSection({
  t,
  orgName,
  members,
  currentUserId,
  management,
}: CloudOrgSettingsSectionProps) {
  const {
    isOwner,
    renaming,
    renameSaved,
    renameError,
    handleRenameOrg,
    transferring,
    transferError,
    handleTransferOwnership,
    deleting,
    deleteError,
    handleDeleteOrg,
  } = management;

  const [nameDraft, setNameDraft] = useState(orgName);
  // Re-seed when a rename lands (refetched org name) or the org switches.
  const [seededName, setSeededName] = useState(orgName);
  if (seededName !== orgName) {
    setSeededName(orgName);
    setNameDraft(orgName);
  }

  const [transferTarget, setTransferTarget] = useState<string>("");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const transferOptions = useMemo(
    () =>
      members
        .filter(
          (member) =>
            member.status === "active" && member.userId !== currentUserId
        )
        .map((member) => ({
          value: member.userId,
          label: member.displayName ?? member.userId,
        })),
    [members, currentUserId]
  );

  const nameDirty = nameDraft.trim().length > 0 && nameDraft.trim() !== orgName;

  const handleTransfer = () => {
    if (!transferTarget) return;
    const target = members.find((member) => member.userId === transferTarget);
    const confirmed = window.confirm(
      t("cloud.orgManagement.settings.transferConfirm", {
        org: orgName,
        member: target?.displayName ?? transferTarget,
      })
    );
    if (!confirmed) return;
    void handleTransferOwnership(transferTarget);
  };

  return (
    <SectionContainer color="chatPanelInfo" padding="none">
      <div className="flex flex-col gap-4 p-4" data-testid="cloud-org-settings">
        <div className="text-[13px] font-semibold text-text-1">
          {t("cloud.orgManagement.settings.title")}
        </div>

        {/* Rename (admin/owner) */}
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-text-3">
            {t("cloud.orgManagement.settings.renameLabel")}
          </span>
          <div className="flex items-center gap-2">
            <Input
              value={nameDraft}
              onChange={setNameDraft}
              style={{ maxWidth: 280 }}
              data-testid="cloud-org-rename-input"
            />
            <Button
              htmlType="button"
              size="small"
              variant="primary"
              disabled={!nameDirty || renaming}
              loading={renaming}
              data-testid="cloud-org-rename-save"
              onClick={() => void handleRenameOrg(nameDraft.trim())}
            >
              {t("cloud.orgManagement.settings.renameSave")}
            </Button>
            {renameSaved ? (
              <span className="text-[12px] text-success-6">
                {t("cloud.orgManagement.settings.renamed")}
              </span>
            ) : null}
          </div>
          {renameError ? (
            <span className="text-[12px] text-danger-6">{renameError}</span>
          ) : null}
        </div>

        {isOwner ? (
          <>
            {/* Transfer ownership (owner-only) */}
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-text-3">
                {t("cloud.orgManagement.settings.transferTitle")}
              </span>
              <p className="m-0 text-[12px] text-text-3">
                {t("cloud.orgManagement.settings.transferHint")}
              </p>
              <div className="flex items-center gap-2">
                <Select
                  size="small"
                  value={transferTarget || undefined}
                  options={transferOptions}
                  placeholder={t(
                    "cloud.orgManagement.settings.transferPlaceholder"
                  )}
                  style={{ minWidth: 220 }}
                  disabled={transferring || transferOptions.length === 0}
                  dataTestId="cloud-org-transfer-select"
                  onChange={(value) => setTransferTarget(String(value))}
                />
                <Button
                  htmlType="button"
                  size="small"
                  variant="secondary"
                  disabled={!transferTarget || transferring}
                  loading={transferring}
                  data-testid="cloud-org-transfer-confirm"
                  onClick={handleTransfer}
                >
                  {t("cloud.orgManagement.settings.transferAction")}
                </Button>
              </div>
              {transferError ? (
                <span className="text-[12px] text-danger-6">
                  {transferError}
                </span>
              ) : null}
            </div>

            {/* Delete org (owner-only, typed confirm) */}
            <div className="flex flex-col gap-1 rounded-xl border border-danger-3 bg-bg-2 px-3 py-3">
              <span className="text-[13px] font-semibold text-danger-6">
                {t("cloud.orgManagement.settings.deleteTitle")}
              </span>
              <p className="m-0 text-[12px] text-text-3">
                {t("cloud.orgManagement.settings.deleteHint", {
                  org: orgName,
                })}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <Input
                  value={deleteConfirmText}
                  onChange={setDeleteConfirmText}
                  placeholder={t(
                    "cloud.orgManagement.settings.deleteTypeToConfirm",
                    { org: orgName }
                  )}
                  style={{ maxWidth: 280 }}
                  data-testid="cloud-org-delete-confirm-input"
                />
                <Button
                  htmlType="button"
                  size="small"
                  variant="danger"
                  disabled={deleteConfirmText.trim() !== orgName || deleting}
                  loading={deleting}
                  data-testid="cloud-org-delete-confirm"
                  onClick={() => void handleDeleteOrg()}
                >
                  {t("cloud.orgManagement.settings.deleteAction")}
                </Button>
              </div>
              {deleteError ? (
                <span className="text-[12px] text-danger-6">{deleteError}</span>
              ) : null}
            </div>

            <p className="m-0 text-[12px] text-text-3">
              {t("cloud.orgManagement.settings.ownerLeaveHint")}
            </p>
          </>
        ) : null}
      </div>
    </SectionContainer>
  );
}

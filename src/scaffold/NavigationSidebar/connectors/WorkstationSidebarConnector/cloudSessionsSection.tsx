/**
 * Cloud-org "Team sessions" sidebar section (managed ORG2 Cloud scope).
 *
 * Replaces the Cloud Org panel's shared-sessions list: when the sidebar's
 * active scope is a cloud org, teammates' shared sessions render as
 * collapsible fork-threaded groups under a separator-headed section.
 * Threads come from the pure `buildCloudSessionThreads` helper; replay/fork
 * ride `useCloudSessionActions` (the exact panel semantics, extracted).
 *
 * Row identity:
 * - rows that are MINE (bare id matches a local session) use the LOCAL
 *   session id — clicks route through the normal sessionMap path, and the
 *   duplicate is hidden from the flat local list (threaded position wins);
 * - teammate rows get `cloudremote-<orgId>|<rowId>` ids, resolved in
 *   useWorkstationSidebarHandlers BEFORE the sessionMap fallback.
 *
 * Parent-row choice: NavigationMenuParentRow already forwards label clicks
 * to onMenuItemClick, so thread roots stay natively clickable (replay/open).
 * The primitive renders hover rowActions on LEAF rows only, so Replay/Fork
 * hover buttons appear on descendants and on single-row threads (rendered
 * as leaves); a multi-row thread's root keeps click-to-replay but has no
 * hover fork button — no self-duplicate child row is injected.
 */
import { useAtomValue } from "jotai";
import { Bot, Cloud, GitFork, ListFilter, RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import DropdownItem from "@src/components/Dropdown/DropdownItem";
import {
  DROPDOWN_CLASSES,
  DROPDOWN_PANEL,
  DROPDOWN_WIDTHS,
} from "@src/components/Dropdown/tokens";
import Message from "@src/components/Message";
import { resolveSessionTaskCounts } from "@src/features/Org2Cloud/cloudSessionTaskCounts";
import {
  type CloudSessionThreadRow,
  buildCloudSessionThreads,
  collectThreadedLocalSessionIds,
  isCloudThreadRowDisabled,
} from "@src/features/Org2Cloud/cloudSessionThreads";
import {
  org2CloudCommentTasksAtom,
  tasksForSession,
} from "@src/features/Org2Cloud/org2CloudCommentTasksAtom";
import { useCloudOrgRemoteSessions } from "@src/features/Org2Cloud/org2CloudRemoteSessionsAtom";
import { useCloudSessionActions } from "@src/features/Org2Cloud/useCloudSessionActions";
import { useOpenCloudBilling } from "@src/features/Org2Cloud/useOpenCloudBilling";
import type { NavigationMenuItem } from "@src/scaffold/NavigationSidebar/components/NavigationMenu/config";
import type { RemoteTeammateSessionMetadata } from "@src/store/collaboration/types";
import type { Session } from "@src/store/session";
import { formatRelativeTime } from "@src/util/time/formatRelativeTime";

import { separator } from "../useSessionMenuItems/menuItemBuilders";

export const CLOUD_REMOTE_ITEM_PREFIX = "cloudremote-";

export function buildCloudRemoteItemId(orgId: string, rowId: string): string {
  return `${CLOUD_REMOTE_ITEM_PREFIX}${orgId}|${rowId}`;
}

export function parseCloudRemoteItemId(
  itemId: string
): { orgId: string; rowId: string } | null {
  if (!itemId.startsWith(CLOUD_REMOTE_ITEM_PREFIX)) return null;
  const rest = itemId.slice(CLOUD_REMOTE_ITEM_PREFIX.length);
  const splitAt = rest.indexOf("|");
  if (splitAt <= 0) return null;
  return { orgId: rest.slice(0, splitAt), rowId: rest.slice(splitAt + 1) };
}

interface UseCloudSessionsSectionParams {
  /** Active cloud org id (bare, not `cloud:`-prefixed); null ⇒ no section. */
  orgId: string | null;
  sessions: readonly Session[];
  /** ownerUserId to filter threads by (null ⇒ everyone). */
  memberFilter: string | null;
  onMemberFilterChange: (ownerUserId: string | null) => void;
}

interface UseCloudSessionsSectionResult {
  /** Separator + thread rows; empty when no cloud scope is active. */
  cloudMenuItems: NavigationMenuItem[];
  /** Local session ids to hide from the flat list (threaded position wins). */
  cloudThreadedLocalSessionIds: ReadonlySet<string>;
  /** Click resolver for `cloudremote-` rows (wired into the handlers hook). */
  handleCloudRemoteItemClick: (item: NavigationMenuItem) => boolean;
  /** Member-filter dropdown portal — render once next to the sidebar. */
  cloudMemberFilterDropdown: React.ReactNode;
}

interface MemberFilterMenuState {
  top: number;
  left: number;
}

export function useCloudSessionsSection({
  orgId,
  sessions,
  memberFilter,
  onMemberFilterChange,
}: UseCloudSessionsSectionParams): UseCloudSessionsSectionResult {
  const { t } = useTranslation("navigation");
  const { t: tCommon } = useTranslation("common");
  const { rows, state, refresh } = useCloudOrgRemoteSessions(orgId);
  const { replaySession, forkSession, busySessionRowId } =
    useCloudSessionActions(orgId);
  const openBilling = useOpenCloudBilling();
  // Engine-fed task map (agent-pickup design §4): read-only here — the
  // section renders whatever the atoms already hold; the 60s sync pass is
  // the only thing that refreshes it. No fetches, no timers.
  const commentTaskMap = useAtomValue(org2CloudCommentTasksAtom);
  const [memberMenu, setMemberMenu] = useState<MemberFilterMenuState | null>(
    null
  );

  const localOwnSessionIds = useMemo(
    () => new Set(sessions.map((session) => session.session_id)),
    [sessions]
  );

  const threads = useMemo(
    () =>
      orgId
        ? buildCloudSessionThreads(rows, { memberFilter, localOwnSessionIds })
        : [],
    [orgId, rows, memberFilter, localOwnSessionIds]
  );

  // Local sessions that already render at their threaded position — hidden
  // from the flat local list so they never appear twice. Invariant: a session
  // is excluded from the flat list only if it is actually VISIBLE in the team
  // section, so this derives from the FILTERED threads — a member filter that
  // drops a thread returns the viewer's own sessions to the flat list instead
  // of vanishing them from both lists.
  const cloudThreadedLocalSessionIds = useMemo(
    () => (orgId ? collectThreadedLocalSessionIds(threads) : new Set<string>()),
    [orgId, threads]
  );

  const findRow = useCallback(
    (rowId: string): RemoteTeammateSessionMetadata | undefined =>
      rows.find((row) => row.id === rowId),
    [rows]
  );

  const runReplay = useCallback(
    (row: RemoteTeammateSessionMetadata) => {
      void replaySession(row).then((outcome) => {
        if (outcome === "retention-expired") {
          Message.error(t("cloud.orgPanel.retentionUpgrade"), {
            cancel: {
              label: t("cloud.orgPanel.upgrade"),
              onClick: openBilling,
            },
          });
        }
      });
    },
    [replaySession, t, openBilling]
  );

  const runFork = useCallback(
    (row: RemoteTeammateSessionMetadata) => {
      void forkSession(row).then((outcome) => {
        if (outcome === "retention-expired") {
          Message.error(t("cloud.orgPanel.retentionUpgrade"), {
            cancel: {
              label: t("cloud.orgPanel.upgrade"),
              onClick: openBilling,
            },
          });
        }
      });
    },
    [forkSession, t, openBilling]
  );

  const handleCloudRemoteItemClick = useCallback(
    (item: NavigationMenuItem): boolean => {
      const parsed = parseCloudRemoteItemId(item.id);
      if (!parsed) return false;
      const row = findRow(parsed.rowId);
      // Busy / unpublished / vanished rows swallow the click (no-op).
      if (!row || busySessionRowId || row.eventsEpoch === undefined) {
        return true;
      }
      runReplay(row);
      return true;
    },
    [busySessionRowId, findRow, runReplay]
  );

  const buildRowItem = useCallback(
    (threadRow: CloudSessionThreadRow, asParentOf?: NavigationMenuItem[]) => {
      const { row, bareSessionId, isMine, isOrphan } = threadRow;
      const isFork = Boolean(row.forkedFrom);
      // Mine rows route to the LOCAL session and need no published segments —
      // only teammate rows require an events epoch to be clickable (the
      // connector's "not published" title tooltip keys on this too).
      const disabled = isCloudThreadRowDisabled(threadRow);
      const itemId = isMine
        ? bareSessionId
        : buildCloudRemoteItemId(row.orgId, row.id);
      const relativeTime = row.lastActivityAt
        ? formatRelativeTime(row.lastActivityAt, "nano")
        : "";
      const ownerAndTime = [`@${row.ownerDisplayName}`, relativeTime]
        .filter(Boolean)
        .join(" · ");
      // Unresolved session-comment threads (0014 listing counters): a small
      // count chip in the trailing accessory slot. On LEAF rows the slot
      // fades on hover to reveal the Replay/Fork actions (platform
      // pattern); thread-root parent rows keep it visible.
      // Suppress the unresolved-comment badge on rows the viewer cannot open:
      // a disabled teammate metadata_only row (eventsEpoch === undefined) has
      // no reachable notes surface — clicking is a no-op — so advertising a
      // count the viewer can neither read nor resolve is a pure dead end.
      const unresolvedComments = disabled
        ? 0
        : (row.unresolvedCommentCount ?? 0);
      const commentsBadge =
        unresolvedComments > 0 ? (
          <span
            data-testid="session-comments-badge"
            aria-label={t("cloud.comments.unresolvedBadge", {
              count: unresolvedComments,
            })}
            className="inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-primary-6 px-1 text-[9px] font-medium leading-none text-white"
          >
            {unresolvedComments}
          </span>
        ) : undefined;
      // Agent-task dual chips (0002 listing counters; agent-pickup design
      // §4 UI item 6) next to the comments badge. Per-row server counters
      // are primary; the engine-fed task map is the cross-scope fallback
      // for pre-0002 backends that omit both keys. Both chips share the
      // `session-tasks-badge` testid, split by `data-variant`.
      const taskCounts = resolveSessionTaskCounts(
        row,
        tasksForSession(commentTaskMap, row.orgId, bareSessionId)
      );
      const openTasksLabel = t("cloud.comments.task.openBadge", {
        count: taskCounts.open,
        defaultValue_one: "{{count}} agent task awaiting pickup",
        defaultValue_other: "{{count}} agent tasks awaiting pickup",
      });
      const openTasksChip =
        taskCounts.open > 0 ? (
          <span
            data-testid="session-tasks-badge"
            data-variant="attention"
            aria-label={openTasksLabel}
            title={openTasksLabel}
            className="inline-flex h-[14px] min-w-[14px] items-center justify-center gap-0.5 rounded-full bg-warning-6 px-1 text-[9px] font-medium leading-none text-white"
          >
            <Bot size={9} strokeWidth={2.5} />
            {taskCounts.open}
          </span>
        ) : undefined;
      const activeTasksLabel = t("cloud.comments.task.activeBadge", {
        count: taskCounts.active,
        defaultValue_one: "an agent is working on this session",
        defaultValue_other: "{{count}} agents are working on this session",
      });
      // Subtle pulse, no number: "an agent is working" is presence, not a
      // count the viewer must act on (the attention chip carries counts).
      const activeTasksChip =
        taskCounts.active > 0 ? (
          <span
            data-testid="session-tasks-badge"
            data-variant="active"
            aria-label={activeTasksLabel}
            title={activeTasksLabel}
            className="inline-flex h-[14px] items-center justify-center text-primary-6 motion-safe:animate-pulse motion-reduce:opacity-80"
          >
            <Bot size={11} strokeWidth={2} />
          </span>
        ) : undefined;
      const trailingElement =
        commentsBadge || openTasksChip || activeTasksChip ? (
          <span className="inline-flex items-center gap-1">
            {commentsBadge}
            {openTasksChip}
            {activeTasksChip}
          </span>
        ) : undefined;
      const item: NavigationMenuItem = {
        id: itemId,
        key: itemId,
        // Fork provenance is shown by the GitFork `icon` below — no "⑂ "
        // text prefix too, or the row reads "⑂ ⑂ <title>" (duplicate glyph).
        label: row.title,
        searchText: `${row.title} ${row.ownerDisplayName}`,
        dataTestId: `sidebar-cloud-session-item-${bareSessionId}`,
        icon: isFork ? GitFork : Cloud,
        shortcut: isMine ? relativeTime : ownerAndTime,
        // Root aged out of the retention window — attribute the fork inline.
        // No parent display name ⇒ omit the sublabel entirely (falling back
        // to the fork's OWN owner would mis-attribute the parent).
        subtitle:
          isOrphan && row.forkedFrom?.ownerDisplayName
            ? t("cloud.sidebar.forkedFrom", {
                name: row.forkedFrom.ownerDisplayName,
              })
            : undefined,
        trailingElement,
        disabled,
        children: asParentOf,
      };
      if (!isMine && !disabled && !asParentOf) {
        // The row behaves like a normal session: clicking it replays/opens
        // (handleCloudRemoteItemClick → runReplay), so there is NO Replay
        // button — only Fork, the one action a plain click can't express, is
        // surfaced as a hover affordance (like a normal session's row menu).
        item.showMoreActions = true;
        item.rowActions = [
          {
            icon: GitFork,
            label: t("cloud.orgPanel.fork"),
            onClick: () => runFork(row),
          },
        ];
      }
      return item;
    },
    [commentTaskMap, runFork, t]
  );

  const cloudMenuItems = useMemo<NavigationMenuItem[]>(() => {
    if (!orgId) return [];
    const header = separator(
      "cloud-team-sessions",
      t("cloud.sidebar.teamSessions")
    );
    header.rowActions = [
      {
        icon: RefreshCw,
        label: tCommon("actions.refresh"),
        onClick: () => refresh(),
      },
      {
        icon: ListFilter,
        label: t("cloud.sidebar.memberFilter"),
        active: memberFilter !== null,
        onClick: (event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMemberMenu((current) =>
            current ? null : { top: rect.bottom + 4, left: rect.left }
          );
        },
      },
    ];
    const items: NavigationMenuItem[] = [header];
    for (const thread of threads) {
      if (thread.root) {
        if (thread.descendants.length === 0) {
          items.push(buildRowItem(thread.root));
        } else {
          items.push(
            buildRowItem(
              thread.root,
              thread.descendants.map((descendant) => buildRowItem(descendant))
            )
          );
        }
      } else {
        // Root missing (aged out): orphans render top-level, attributed.
        for (const descendant of thread.descendants) {
          items.push(buildRowItem(descendant));
        }
      }
    }
    if (threads.length === 0) {
      const emptyLabel =
        state === "error"
          ? t("cloud.orgPanel.sessionsLoadError")
          : state === "ready"
            ? t("cloud.orgPanel.sessionsEmpty")
            : t("cloud.orgPanel.loading");
      items.push({
        id: "cloud-team-sessions-empty",
        key: "cloud-team-sessions-empty",
        label: emptyLabel,
        // Stable E2E hook: the section header is a locale-dependent section
        // title (no testid slot), so this row is the deterministic proof the
        // "Team sessions" section rendered (empty, loading, and error states
        // all funnel here).
        dataTestId: "cloud-team-sessions-empty",
        visualTone: "secondary",
        disabled: true,
      });
    }
    return items;
  }, [orgId, threads, state, memberFilter, refresh, buildRowItem, t, tCommon]);

  // Everyone + distinct owners of the CURRENT rows (value = ownerUserId).
  const memberOptions = useMemo(() => {
    const byUserId = new Map<string, string>();
    for (const row of rows) {
      if (row.deletedAt) continue;
      if (!byUserId.has(row.ownerUserId)) {
        byUserId.set(row.ownerUserId, row.ownerDisplayName);
      }
    }
    return [...byUserId.entries()].map(([userId, displayName]) => ({
      userId,
      displayName,
    }));
  }, [rows]);

  const closeMemberMenu = useCallback(() => setMemberMenu(null), []);
  // Escape dismisses the member-filter panel. Document-level because the
  // panel's rows are DropdownItem divs (not focus targets) — keyboard users
  // must be able to bail without picking an option.
  useEffect(() => {
    if (!memberMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMemberMenu(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [memberMenu]);
  const handleMemberSelect = useCallback(
    (ownerUserId: string | null) => {
      onMemberFilterChange(ownerUserId);
      setMemberMenu(null);
    },
    [onMemberFilterChange]
  );

  // Same DropdownMenu look as SessionFilterButton, but anchored to the
  // section header's action button (rendered by NavigationSidebar), so the
  // panel is positioned from the click target instead of a local triggerRef.
  const cloudMemberFilterDropdown = memberMenu
    ? createPortal(
        <>
          <div
            className="fixed inset-0"
            style={{ zIndex: DROPDOWN_PANEL.zIndex - 1 }}
            onMouseDown={closeMemberMenu}
          />
          <div
            className={`${DROPDOWN_CLASSES.panelAnimated} ${DROPDOWN_WIDTHS.sidebarMenuClass} fixed`}
            style={{ top: memberMenu.top, left: memberMenu.left }}
            data-testid="sidebar-cloud-member-filter"
          >
            <div
              className={DROPDOWN_CLASSES.itemsColumnPadded}
              role="listbox"
              aria-label={t("cloud.sidebar.memberFilter")}
            >
              <div className={DROPDOWN_CLASSES.sectionLabel}>
                {t("cloud.sidebar.memberFilter")}
              </div>
              {[
                { userId: null as string | null, displayName: "" },
                ...memberOptions,
              ].map((option) => {
                const active = memberFilter === option.userId;
                return (
                  // DropdownItem carries the option semantics itself
                  // (role="option" + aria-selected + selected check).
                  <DropdownItem
                    key={option.userId ?? "everyone"}
                    selected={active}
                    onClick={() => handleMemberSelect(option.userId)}
                  >
                    <span className="min-w-0 truncate">
                      {option.userId === null
                        ? t("cloud.sidebar.everyone")
                        : option.displayName}
                    </span>
                  </DropdownItem>
                );
              })}
            </div>
          </div>
        </>,
        document.body
      )
    : null;

  return {
    cloudMenuItems,
    cloudThreadedLocalSessionIds,
    handleCloudRemoteItemClick,
    cloudMemberFilterDropdown,
  };
}

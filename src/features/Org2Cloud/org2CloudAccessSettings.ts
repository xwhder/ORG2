/**
 * Per-session cloud sync access ladder (design §13.4) — the managed-cloud
 * mirror of the self-hosted access model (`collabSyncUtils`:
 * createDefaultAccessSettings / getEffectiveAccessMode /
 * getSessionVisibility).
 *
 * Model, per cloud org:
 * - `defaultMode` — the org-wide default for repo-scope-matched sessions.
 *   PRIVACY-FIRST DEFAULT IS OFF (§13.4): adding a repo scope makes sessions
 *   push CANDIDATES, but nothing uploads until the member raises this
 *   default (or sets a per-session override).
 * - `sessionModes` — explicit per-session overrides; an entry ALWAYS wins
 *   over `defaultMode` (both directions: it can silence one session under a
 *   full-replay default, or share one session under an off default).
 * - `sessionVisibility` — per-session 'org' | 'restricted'; only explicit
 *   'restricted' entries are stored ('org' is the wire default).
 *
 * RATCHET GUARANTEE (0010 review finding): all three pieces persist in
 * localStorage (zod-validated, same idiom as org2CloudSyncAtoms) and the
 * engine re-reads them on EVERY push via `resolveCloudPushAccess` — an
 * automated metadata re-push can therefore never rebuild "from defaults"
 * and silently flip a restricted/metadata_only session back to
 * org/full_replay.
 *
 * Wire mapping: the stored values ARE the wire strings the 0010 server
 * persists ('metadata_only' | 'full_replay' for access_mode, 'org' |
 * 'restricted' for visibility). 'off' NEVER reaches the server — the engine
 * skips off sessions entirely (`resolveCloudPushAccess` returns null), and
 * a TAGGED (move-to-org) session whose effective mode is 'off' is floored
 * to 'metadata_only' so the explicit move is not silently dropped.
 */
import { atomWithStorage } from "jotai/utils";
import { z } from "zod/v4";

import {
  COLLAB_SESSION_ACCESS_MODE,
  COLLAB_SESSION_VISIBILITY,
} from "@src/store/collaboration/types";
import type {
  CollabSessionAccessMode,
  CollabSessionVisibility,
} from "@src/store/collaboration/types";
import { createZodJsonStorage } from "@src/util/core/storage/zodStorage";

const CloudAccessModeSchema = z.enum([
  COLLAB_SESSION_ACCESS_MODE.OFF,
  COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY,
  COLLAB_SESSION_ACCESS_MODE.FULL_REPLAY,
]) satisfies z.ZodType<CollabSessionAccessMode>;

const CloudVisibilitySchema = z.enum([
  COLLAB_SESSION_VISIBILITY.ORG,
  COLLAB_SESSION_VISIBILITY.RESTRICTED,
]) satisfies z.ZodType<CollabSessionVisibility>;

const CloudOrgAccessSettingsSchema = z.object({
  defaultMode: CloudAccessModeSchema,
  sessionModes: z.record(z.string(), CloudAccessModeSchema),
  sessionVisibility: z.record(z.string(), CloudVisibilitySchema),
});

export type CloudOrgAccessSettings = z.output<
  typeof CloudOrgAccessSettingsSchema
>;

const CloudAccessSettingsByOrgSchema = z.record(
  z.string(),
  CloudOrgAccessSettingsSchema
);

export type CloudAccessSettingsByOrg = z.output<
  typeof CloudAccessSettingsByOrgSchema
>;

/** Cloud orgId → access-ladder settings (absent org ⇒ defaults: OFF). */
export const org2CloudAccessSettingsAtom =
  atomWithStorage<CloudAccessSettingsByOrg>(
    "orgii:org2-cloud-v1:accessSettings",
    {},
    createZodJsonStorage(CloudAccessSettingsByOrgSchema),
    { getOnInit: true }
  );
org2CloudAccessSettingsAtom.debugLabel = "org2CloudAccessSettingsAtom";

/** The §13.4 privacy-first default: nothing uploads until opted in. */
export function createDefaultCloudOrgAccessSettings(): CloudOrgAccessSettings {
  return {
    defaultMode: COLLAB_SESSION_ACCESS_MODE.OFF,
    sessionModes: {},
    sessionVisibility: {},
  };
}

export function getCloudOrgAccessSettings(
  byOrg: CloudAccessSettingsByOrg,
  orgId: string
): CloudOrgAccessSettings {
  return byOrg[orgId] ?? createDefaultCloudOrgAccessSettings();
}

/** Explicit per-session override wins outright; else the org default. */
export function getEffectiveCloudAccessMode(
  settings: CloudOrgAccessSettings | undefined,
  sessionId: string
): CollabSessionAccessMode {
  if (!settings) return COLLAB_SESSION_ACCESS_MODE.OFF;
  return settings.sessionModes[sessionId] ?? settings.defaultMode;
}

export function getCloudSessionVisibility(
  settings: CloudOrgAccessSettings | undefined,
  sessionId: string
): CollabSessionVisibility {
  return (
    settings?.sessionVisibility[sessionId] ?? COLLAB_SESSION_VISIBILITY.ORG
  );
}

/** What one push pass sends for one session (never 'off' on the wire). */
export interface CloudPushAccess {
  accessMode:
    | typeof COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY
    | typeof COLLAB_SESSION_ACCESS_MODE.FULL_REPLAY;
  visibility: CollabSessionVisibility;
}

/**
 * THE push gate (engine, every pass — the ratchet reads persisted state
 * here, never a cached copy):
 * - effective mode 'off' and NOT tagged → null: the session is a candidate
 *   (repo-scope matched) but is never uploaded;
 * - effective mode 'off' but TAGGED → floored to 'metadata_only': an
 *   explicit "move to org" must not be silently dropped by the privacy
 *   default, but it also must not leak replay events the ladder never
 *   granted;
 * - otherwise the effective mode + persisted visibility go on the wire.
 */
export function resolveCloudPushAccess(
  settings: CloudOrgAccessSettings | undefined,
  sessionId: string,
  tagged: boolean
): CloudPushAccess | null {
  const mode = getEffectiveCloudAccessMode(settings, sessionId);
  const visibility = getCloudSessionVisibility(settings, sessionId);
  if (mode === COLLAB_SESSION_ACCESS_MODE.OFF) {
    if (!tagged) return null;
    return {
      accessMode: COLLAB_SESSION_ACCESS_MODE.METADATA_ONLY,
      visibility,
    };
  }
  return { accessMode: mode, visibility };
}

// ============================================================================
// Immutable update helpers (panel select / per-session dialog)
// ============================================================================

export function withCloudOrgDefaultMode(
  byOrg: CloudAccessSettingsByOrg,
  orgId: string,
  mode: CollabSessionAccessMode
): CloudAccessSettingsByOrg {
  const current = getCloudOrgAccessSettings(byOrg, orgId);
  if (current.defaultMode === mode && byOrg[orgId]) return byOrg;
  return { ...byOrg, [orgId]: { ...current, defaultMode: mode } };
}

/** `mode: null` clears the override (session follows the org default). */
export function withCloudSessionMode(
  byOrg: CloudAccessSettingsByOrg,
  orgId: string,
  sessionId: string,
  mode: CollabSessionAccessMode | null
): CloudAccessSettingsByOrg {
  const current = getCloudOrgAccessSettings(byOrg, orgId);
  const sessionModes = { ...current.sessionModes };
  if (mode === null) {
    if (!(sessionId in sessionModes)) return byOrg;
    delete sessionModes[sessionId];
  } else {
    if (sessionModes[sessionId] === mode) return byOrg;
    sessionModes[sessionId] = mode;
  }
  return { ...byOrg, [orgId]: { ...current, sessionModes } };
}

/** Only explicit 'restricted' entries are stored; 'org' clears the entry. */
export function withCloudSessionVisibility(
  byOrg: CloudAccessSettingsByOrg,
  orgId: string,
  sessionId: string,
  visibility: CollabSessionVisibility
): CloudAccessSettingsByOrg {
  const current = getCloudOrgAccessSettings(byOrg, orgId);
  const sessionVisibility = { ...current.sessionVisibility };
  if (visibility === COLLAB_SESSION_VISIBILITY.ORG) {
    if (!(sessionId in sessionVisibility)) return byOrg;
    delete sessionVisibility[sessionId];
  } else {
    if (sessionVisibility[sessionId] === visibility) return byOrg;
    sessionVisibility[sessionId] = visibility;
  }
  return { ...byOrg, [orgId]: { ...current, sessionVisibility } };
}

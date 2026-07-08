/**
 * "Session Sync" Settings section (cloud design §20.1 + §4.2).
 *
 * Three parts:
 *  1. Status line — "Local only" / "ORG2 Cloud: signed in as X" derived
 *     from org2CloudAuthAtom.
 *  2. RECOMMENDED card — ORG2 Cloud (managed) with the existing sign-in /
 *     sign-out control. Sign-in opens the managed cloud login page in an
 *     app-managed webview window (the `org2_cloud_open_login` Tauri
 *     command, mirroring the Codex/Gemini OAuth pattern). The login page
 *     finishes with a navigation to `orgii://auth/callback#…`, which the
 *     Rust side intercepts and forwards as the `org2-cloud-auth-callback`
 *     event handled at the always-mounted app root (useDeepLinkHandler) so
 *     it survives this section unmounting. The deep-link path in
 *     useDeepLinkHandler stays as a fallback for external browser flows.
 *  3. Agent task runner card (`CloudAgentRunnerCard`, agent-pickup §4 item
 *     7) — per-org account/model/mode defaults for comment-task runs;
 *     hidden until a cloud org exists.
 *  4. ADVANCED — the custom ORG2 Cloud backend card (`CloudEndpointCard`,
 *     cloud-parity Phase C): self-hosting means deploying the SAME stack
 *     and pointing the app at it.
 */
import {
  SectionContainer,
  SectionRow,
} from "@/src/modules/shared/layouts/SectionLayout";
import { invoke } from "@tauri-apps/api/core";
import { useAtom } from "jotai";
import React, { useCallback } from "react";
import { useTranslation } from "react-i18next";

import Button from "@src/components/Button";
import CloudAgentRunnerCard from "@src/features/Org2Cloud/CloudAgentRunnerCard";
import CloudEndpointCard from "@src/features/Org2Cloud/CloudEndpointCard";
import {
  buildOrg2CloudLoginUrl,
  getCloudEndpoint,
} from "@src/features/Org2Cloud/config";
import { org2CloudAuthAtom } from "@src/features/Org2Cloud/org2CloudAuthAtom";
import { createLogger } from "@src/hooks/logger";

const log = createLogger("Org2CloudSection");

const Org2CloudSection: React.FC = () => {
  const { t } = useTranslation("navigation");
  const [auth, setAuth] = useAtom(org2CloudAuthAtom);

  const handleSignIn = useCallback(() => {
    // App-managed login window; window.open(_blank) is a no-op in the
    // bundled WKWebView (no window-open handler is installed). The Rust
    // command validates the URL against the CONFIGURED origin (official or
    // custom endpoint, Phase C) — resolved here from the same settings that
    // built the login URL.
    invoke("org2_cloud_open_login", {
      loginUrl: buildOrg2CloudLoginUrl(),
      allowedOrigin: getCloudEndpoint().webOrigin,
    }).catch((error: unknown) => {
      log.error("failed to open ORG2 Cloud login window", error);
    });
  }, []);

  // The `org2-cloud-auth-callback` event from the in-app login window is now
  // handled at the always-mounted app root (useDeepLinkHandler), so sign-in
  // completes even if this Settings section is unmounted while the login
  // window is open. This section only owns the sign-in / sign-out controls.

  const handleSignOut = useCallback(() => {
    setAuth(null);
  }, [setAuth]);

  const signedInName =
    auth?.profile?.displayName ?? auth?.profile?.primaryEmail ?? auth?.userId;

  // Status line (§20.1): cloud identity wins, else local only.
  const statusText = auth
    ? t("cloud.status.cloudSignedIn", { name: signedInName })
    : t("cloud.status.localOnly");

  return (
    <SectionContainer>
      <SectionRow
        label={t("cloud.sectionTitle")}
        description={statusText}
        layout="vertical"
      >
        <div className="flex flex-col gap-3">
          {/* RECOMMENDED: ORG2 Cloud (managed) */}
          <div
            className="rounded-md border border-border-1 bg-fill-2 p-3"
            data-testid="org2-cloud-recommended-card"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-text-1">
                  {t("cloud.title")}
                </span>
                <span className="rounded-full bg-primary-1 px-2 py-0.5 text-[11px] font-medium text-primary-6">
                  {t("cloud.recommendedBadge")}
                </span>
              </div>
              {auth ? (
                <div className="flex items-center gap-2">
                  <span
                    className="whitespace-nowrap text-xs text-text-1"
                    data-testid="org2-cloud-profile"
                  >
                    {signedInName}
                  </span>
                  <Button
                    size="default"
                    onClick={handleSignOut}
                    data-testid="org2-cloud-sign-out"
                  >
                    {t("cloud.signOut")}
                  </Button>
                </div>
              ) : (
                <Button
                  size="default"
                  onClick={handleSignIn}
                  data-testid="org2-cloud-sign-in"
                >
                  {t("cloud.signIn")}
                </Button>
              )}
            </div>
            <p className="mt-2 text-[12px] leading-[18px] text-text-2">
              {t("cloud.recommendedDesc")}
            </p>
          </div>

          {/* Per-org agent-task runner defaults (agent-pickup §4 item 7);
              renders nothing until a cloud org exists. */}
          <CloudAgentRunnerCard />

          {/* ADVANCED: custom ORG2 Cloud backend (Phase C, BYO server) */}
          <CloudEndpointCard />
        </div>
      </SectionRow>
    </SectionContainer>
  );
};

export default Org2CloudSection;

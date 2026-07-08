/**
 * "Advanced — custom backend" Settings card (cloud-parity Phase C).
 *
 * Three inputs (web origin, Supabase URL, anon key) + reset-to-official for
 * pointing the app at a self-deployed ORG2 Cloud stack. Both URLs are
 * https-only (zod, `Org2CloudEndpointOverrideSchema`). Applying OR resetting
 * switches the backend, which invalidates every backend-coupled piece of
 * state — the card therefore always runs
 * `resetCloudStateForEndpointSwitch()` (sign-out included) on success.
 * Deliberately no setup help beyond the validation errors: deployment docs
 * live in the open-source infra repo.
 */
import { useAtom, useStore } from "jotai";
import React, { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import Button from "@src/components/Button";
import Input from "@src/components/Input";
import Message from "@src/components/Message";
import { CollapsibleSection } from "@src/modules/shared/layouts/blocks";

import {
  ORG2_CLOUD_OFFICIAL_ANON_KEY,
  ORG2_CLOUD_OFFICIAL_SUPABASE_URL,
  ORG2_CLOUD_OFFICIAL_WEB_ORIGIN,
  Org2CloudEndpointOverrideSchema,
} from "./config";
import {
  org2CloudEndpointOverrideAtom,
  resetCloudStateForEndpointSwitch,
} from "./org2CloudEndpointAtom";

interface FieldErrors {
  webOrigin?: string;
  supabaseUrl?: string;
  anonKey?: string;
}

const CloudEndpointCard: React.FC = () => {
  const { t } = useTranslation("navigation");
  const store = useStore();
  const [override, setOverride] = useAtom(org2CloudEndpointOverrideAtom);
  const [webOrigin, setWebOrigin] = useState(override?.webOrigin ?? "");
  const [supabaseUrl, setSupabaseUrl] = useState(override?.supabaseUrl ?? "");
  const [anonKey, setAnonKey] = useState(override?.anonKey ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});

  const handleApply = useCallback(() => {
    const candidate = {
      webOrigin: webOrigin.trim(),
      supabaseUrl: supabaseUrl.trim(),
      anonKey: anonKey.trim(),
    };
    const { shape } = Org2CloudEndpointOverrideSchema;
    const nextErrors: FieldErrors = {};
    if (!shape.webOrigin.safeParse(candidate.webOrigin).success) {
      nextErrors.webOrigin = t("cloud.customEndpoint.httpsRequired");
    }
    if (!shape.supabaseUrl.safeParse(candidate.supabaseUrl).success) {
      nextErrors.supabaseUrl = t("cloud.customEndpoint.httpsRequired");
    }
    if (!shape.anonKey.safeParse(candidate.anonKey).success) {
      nextErrors.anonKey = t("cloud.customEndpoint.anonKeyRequired");
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    // Typing the official endpoint back in by hand IS a reset-to-official:
    // store `null` so future official rotations don't strand a stale copy.
    const isOfficialTarget =
      candidate.webOrigin === ORG2_CLOUD_OFFICIAL_WEB_ORIGIN &&
      candidate.supabaseUrl === ORG2_CLOUD_OFFICIAL_SUPABASE_URL &&
      candidate.anonKey === ORG2_CLOUD_OFFICIAL_ANON_KEY;
    setOverride(isOfficialTarget ? null : candidate);
    resetCloudStateForEndpointSwitch(store);
    Message.success(t("cloud.customEndpoint.appliedToast"));
  }, [anonKey, setOverride, store, supabaseUrl, t, webOrigin]);

  const handleResetToOfficial = useCallback(() => {
    setOverride(null);
    setWebOrigin("");
    setSupabaseUrl("");
    setAnonKey("");
    setErrors({});
    resetCloudStateForEndpointSwitch(store);
    Message.success(t("cloud.customEndpoint.resetToast"));
  }, [setOverride, store, t]);

  return (
    <CollapsibleSection
      title={t("cloud.customEndpoint.title")}
      defaultOpen={false}
      compact
      headerRowClassName="h-6 px-1"
      titleButtonClassName="text-[12px] font-medium text-text-2 hover:text-text-1"
      chevronSize={12}
      titleButtonTestId="org2-cloud-endpoint-toggle"
    >
      <div className="px-1 pt-1">
        <p className="text-[12px] leading-[18px] text-text-2">
          {t("cloud.customEndpoint.desc")}
        </p>
        <p
          className="mt-1 text-[12px] text-text-3"
          data-testid="org2-cloud-endpoint-status"
        >
          {override
            ? t("cloud.customEndpoint.currentCustom", {
                url: override.supabaseUrl,
              })
            : t("cloud.customEndpoint.currentOfficial")}
        </p>
        <div className="mt-2 flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[12px] text-text-2">
            {t("cloud.customEndpoint.webOriginLabel")}
            <Input
              size="small"
              value={webOrigin}
              onChange={setWebOrigin}
              placeholder="https://cloud.example.com"
              errorMessage={errors.webOrigin}
              data-testid="org2-cloud-endpoint-web-origin"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-text-2">
            {t("cloud.customEndpoint.supabaseUrlLabel")}
            <Input
              size="small"
              value={supabaseUrl}
              onChange={setSupabaseUrl}
              placeholder="https://your-project.supabase.co"
              errorMessage={errors.supabaseUrl}
              data-testid="org2-cloud-endpoint-supabase-url"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-text-2">
            {t("cloud.customEndpoint.anonKeyLabel")}
            <Input
              size="small"
              value={anonKey}
              onChange={setAnonKey}
              placeholder="sb_publishable_..."
              errorMessage={errors.anonKey}
              data-testid="org2-cloud-endpoint-anon-key"
            />
          </label>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Button
            size="small"
            onClick={handleApply}
            data-testid="org2-cloud-endpoint-apply"
          >
            {t("cloud.customEndpoint.apply")}
          </Button>
          <Button
            size="small"
            disabled={override === null}
            onClick={handleResetToOfficial}
            data-testid="org2-cloud-endpoint-reset"
          >
            {t("cloud.customEndpoint.resetToOfficial")}
          </Button>
        </div>
      </div>
    </CollapsibleSection>
  );
};

export default CloudEndpointCard;

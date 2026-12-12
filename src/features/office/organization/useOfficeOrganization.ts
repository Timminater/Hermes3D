import { useCallback, useEffect, useState } from "react";
import { t, tError } from "@/i18n";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { normalizeGatewayKey, resolveOfficeOrganization } from "@/lib/studio/settings";
import { EMPTY_ORGANIZATION, type OfficeOrganization } from "./organizationState";

export function useOfficeOrganization(gatewayUrl: string, connected: boolean, settings: StudioSettingsCoordinator) {
  const gatewayKey = normalizeGatewayKey(gatewayUrl);
  const key = connected ? gatewayKey : null;
  const [record, setRecord] = useState<{ key: string; organization?: OfficeOrganization; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!key) return;
    let mounted = true;
    void settings.loadSettings({ force: true }).then((result) => {
      if (!mounted) return;
      if (!result) throw new Error(t("Studio returned no settings."));
      setRecord({ key, organization: resolveOfficeOrganization(result, key) });
    }).catch((cause: unknown) => {
      if (!mounted) return;
      setRecord({ key, error: cause instanceof Error ? tError(cause.message) : t("Could not load the organization.") });
    });
    return () => { mounted = false; };
  }, [key, refresh, settings]);

  const save = useCallback(async (next: OfficeOrganization) => {
    if (!key) throw new Error(t("Connect to a gateway to edit its organization."));
    await settings.applyPatchNow({ organizations: { [key]: { expectedRevision: next.revision, next } } });
    const result = await settings.loadSettings();
    if (!result) throw new Error(t("Studio could not confirm the saved organization."));
    const organization = resolveOfficeOrganization(result, key);
    setRecord((current) => current?.key === key ? { key, organization } : current);
    if (JSON.stringify(organization) !== JSON.stringify({ ...next, revision: next.revision + 1 })) {
      throw new Error(t("The saved organization changed. Cancel your draft to load the latest version."));
    }
  }, [key, settings]);

  const current = record?.key === key ? record : null;
  return {
    key,
    // Keep room geometry through a transient disconnect, while editing and
    // synchronization still require a live connection to the same gateway.
    sceneOrganization: record?.key === gatewayKey ? record?.organization : undefined,
    organization: current?.organization ?? EMPTY_ORGANIZATION,
    loading: Boolean(key && !current),
    error: current?.error,
    reload: () => { setRecord(undefined); setRefresh((value) => value + 1); },
    save,
  };
}

"use client";

import { t } from "@/i18n";

import { useEffect, useState } from "react";

import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { normalizeGatewayKey, resolveOfficePreferencePublic } from "@/lib/studio/settings";

type ProjectPreference = { key: string; project: string | null; error: string | null };

export function useOfficeProject(gatewayUrl: string, settingsCoordinator: StudioSettingsCoordinator) {
  const key = normalizeGatewayKey(gatewayUrl);
  const [preference, setPreference] = useState<ProjectPreference | null>(null);
  const [retry, setRetry] = useState(0);
  const current = preference?.key === key ? preference : null;
  const ready = Boolean(key && current && !current.error);

  useEffect(() => {
    if (!key) return;
    let active = true;
    void settingsCoordinator.loadSettings({ maxAgeMs: 0 }).then((settings) => {
      if (!settings) throw new Error(t("Studio settings are unavailable."));
      if (active) setPreference({
        key,
        project: resolveOfficePreferencePublic(settings, key).activeProject,
        error: null,
      });
    }).catch(() => {
      if (active) setPreference({ key, project: null, error: t("Could not load the saved project.") });
    });
    return () => { active = false; };
  }, [key, retry, settingsCoordinator]);

  async function save(project: string | null) {
    if (!key || !ready) return;
    await settingsCoordinator.applyPatchNow({ office: { [key]: { activeProject: project } } });
    const saved = await settingsCoordinator.loadSettings();
    if (!saved || resolveOfficePreferencePublic(saved, key).activeProject !== project) {
      throw new Error(t("Studio could not confirm the project change. Reload the projects panel and try again."));
    }
    setPreference((previous) => previous?.key === key ? { ...previous, project } : previous);
  }

  return {
    key,
    project: current?.project ?? null,
    ready,
    error: current?.error ?? null,
    retry: () => {
      setPreference(null);
      setRetry((value) => value + 1);
    },
    save,
  };
}

import fs from "node:fs";
import path from "node:path";

import { buildGatewayDefaults, resolveEffectiveGateway, resolveStudioSettingsPath } from "../../../server/studio-settings";

import {
  defaultStudioSettings,
  mergeStudioSettings,
  normalizeStudioSettings,
  type StudioGatewaySettings,
  type StudioSettings,
  type StudioSettingsPatch,
} from "@/lib/studio/settings";

// Studio settings are intentionally stored as a local JSON file for a single-user workflow.
// That includes gateway connection details, so treat the state directory as plaintext secret
// storage and document any changes to this threat model in README.md and SECURITY.md.
export { resolveStudioSettingsPath };

export const loadLocalGatewayDefaults = () =>
  buildGatewayDefaults() as StudioGatewaySettings | null;

const loadSavedStudioSettings = (): StudioSettings => {
  const settingsPath = resolveStudioSettingsPath();
  if (!fs.existsSync(settingsPath)) return defaultStudioSettings();
  const raw = fs.readFileSync(settingsPath, "utf8");
  return normalizeStudioSettings(JSON.parse(raw));
};

const withEffectiveGateway = (settings: StudioSettings): StudioSettings => ({
  ...settings,
  gateway: resolveEffectiveGateway(settings.gateway) as StudioGatewaySettings | null,
});

export const loadStudioSettings = (): StudioSettings => withEffectiveGateway(loadSavedStudioSettings());

export const saveStudioSettings = (next: StudioSettings) => {
  const settingsPath = resolveStudioSettingsPath();
  const dir = path.dirname(settingsPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(settingsPath, JSON.stringify(next, null, 2), "utf8");
};

export const applyStudioSettingsPatch = (patch: StudioSettingsPatch): StudioSettings => {
  const current = loadSavedStudioSettings();
  const next = mergeStudioSettings(current, patch);
  saveStudioSettings(next);
  return withEffectiveGateway(next);
};

"use client";

import { useCallback, useEffect, useState } from "react";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import {
  defaultStudioVoiceRepliesPreference,
  resolveVoiceRepliesPreference,
  type StudioVoiceRepliesPreference,
  type StudioVoiceRepliesPreferencePatch,
} from "@/lib/studio/settings";

const VOICE_ID_FIELDS = {
  local: "localVoiceId",
  elevenlabs: "voiceId",
  minimax: "minimaxVoiceId",
} as const;
const defaultPreference = defaultStudioVoiceRepliesPreference();

type UseStudioVoiceRepliesPreferenceParams = {
  gatewayUrl: string;
  settingsCoordinator: StudioSettingsCoordinator;
};

export const useStudioVoiceRepliesPreference = ({
  gatewayUrl,
  settingsCoordinator,
}: UseStudioVoiceRepliesPreferenceParams) => {
  const gatewayKey = gatewayUrl.trim();
  const [snapshot, setSnapshot] = useState<{ gatewayKey: string; preference: StudioVoiceRepliesPreference }>();
  const loaded = !gatewayKey || snapshot?.gatewayKey === gatewayKey;
  const preference = snapshot?.gatewayKey === gatewayKey ? snapshot.preference : defaultPreference;

  useEffect(() => {
    if (!gatewayKey) return;
    let cancelled = false;
    const loadPreference = async () => {
      let preference = defaultPreference;
      try {
        const settings = await settingsCoordinator.loadSettings({ maxAgeMs: 30_000 });
        if (settings) preference = resolveVoiceRepliesPreference(settings, gatewayKey);
      } catch (error) {
        if (!cancelled) console.warn("Failed to load voice replies preference.", error);
      }
      if (!cancelled) setSnapshot({ gatewayKey, preference });
    };
    void loadPreference();
    return () => {
      cancelled = true;
    };
  }, [gatewayKey, settingsCoordinator]);

  const patchPreference = useCallback((patch: StudioVoiceRepliesPreferencePatch) => {
    if (!loaded) return;
    setSnapshot((current) => ({
      gatewayKey,
      preference: {
        ...(current?.gatewayKey === gatewayKey ? current.preference : defaultPreference),
        ...patch,
      },
    }));
    if (gatewayKey) settingsCoordinator.schedulePatch({ voiceReplies: { [gatewayKey]: patch } }, 0);
  }, [gatewayKey, loaded, settingsCoordinator]);

  const setVoiceId = useCallback((voiceId: string | null) => {
    patchPreference({ [VOICE_ID_FIELDS[preference.provider]]: voiceId });
  }, [patchPreference, preference.provider]);

  return {
    loaded,
    preference,
    voiceId: preference[VOICE_ID_FIELDS[preference.provider]],
    patchPreference,
    setVoiceId,
  };
};

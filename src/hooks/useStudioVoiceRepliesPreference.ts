"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import {
  defaultStudioVoiceRepliesPreference,
  normalizeGatewayKey,
  resolveVoiceRepliesPreference,
  type StudioVoiceRepliesPreference,
  type StudioVoiceRepliesPreferencePatch,
} from "@/lib/studio/settings";
import {
  createSpeechConsentStore,
  SPEECH_CONSENT_SCOPES,
  type AcceptedSpeechRevisions,
  type SpeechConsentScope,
  type SpeechPlaybackKind,
} from "@/lib/voiceReply/consent";
import { isCloudVoiceProvider } from "@/lib/voiceReply/types";

const VOICE_ID_FIELDS = {
  local: "localVoiceId",
  elevenlabs: "voiceId",
  minimax: "minimaxVoiceId",
} as const;
const CONSENT_FIELDS = { replies: "enabled", booth: "boothSpeechEnabled", cloud: "provider" } as const;
const defaultPreference = defaultStudioVoiceRepliesPreference();
const getServerSnapshot = () => "";

type UseStudioVoiceRepliesPreferenceParams = {
  gatewayUrl: string;
  settingsCoordinator: StudioSettingsCoordinator;
};

type VoiceSettingsSnapshot = {
  store: ReturnType<typeof createSpeechConsentStore>;
  preference: StudioVoiceRepliesPreference;
  accepted: AcceptedSpeechRevisions;
  error: string | null;
};

export const useStudioVoiceRepliesPreference = ({
  gatewayUrl,
  settingsCoordinator,
}: UseStudioVoiceRepliesPreferenceParams) => {
  const gatewayKey = normalizeGatewayKey(gatewayUrl) ?? "";
  const store = useMemo(() => createSpeechConsentStore(gatewayKey), [gatewayKey, settingsCoordinator]);
  useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);
  const [snapshot, setSnapshot] = useState<VoiceSettingsSnapshot>();
  const current = snapshot?.store === store ? snapshot : undefined;
  const loaded = !gatewayKey || Boolean(current);
  const raw = current?.preference ?? defaultPreference;
  const accepted = current?.accepted;
  const pendingConsent = useMemo(() => new Map<SpeechConsentScope, symbol>(), [store]);
  const permits = useCallback((scope: SpeechConsentScope) =>
    gatewayKey ? Boolean(accepted && store.permits(accepted, scope)) : scope !== "cloud", [accepted, gatewayKey, store]);

  useEffect(() => {
    if (!gatewayKey) return;
    let cancelled = false;
    const accepted = store.acceptedOnLoad();
    const loadPreference = async () => {
      let preference = defaultPreference;
      let error: string | null = null;
      try {
        const settings = await settingsCoordinator.loadSettings({ force: true });
        if (settings) preference = resolveVoiceRepliesPreference(settings, gatewayKey);
      } catch {
        error = "Could not load speech settings.";
      }
      if (!cancelled) setSnapshot({ store, preference, accepted, error });
    };
    void loadPreference();
    return () => {
      cancelled = true;
      pendingConsent.clear();
    };
  }, [gatewayKey, pendingConsent, settingsCoordinator, store]);

  const preference = {
    ...raw,
    enabled: raw.enabled && permits("replies"),
    boothSpeechEnabled: raw.boothSpeechEnabled && permits("booth"),
    provider: permits("cloud") ? raw.provider : "local" as const,
  };

  const isSpeechAllowed = useCallback((kind: SpeechPlaybackKind) => {
    // Recheck local storage at playback time, including before the storage
    // event or React update from a background tab has been delivered.
    if (!loaded || (isCloudVoiceProvider(preference.provider) && !permits("cloud"))) return false;
    const replies = preference.enabled && permits("replies");
    const booth = preference.boothSpeechEnabled && permits("booth");
    return kind === "preview" ? replies || booth : kind === "booth" ? booth : replies;
  }, [loaded, permits, preference.boothSpeechEnabled, preference.enabled, preference.provider]);

  const patchPreference = useCallback((patch: StudioVoiceRepliesPreferencePatch) => {
    if (!loaded) return;
    if (!gatewayKey && isCloudVoiceProvider(patch.provider)) {
      setSnapshot((previous) => ({
        store,
        preference: previous?.preference ?? defaultPreference,
        accepted: {},
        error: "Choose a gateway before enabling cloud speech.",
      }));
      return;
    }
    const immediate = { ...patch };
    const grants: Array<{ scope: SpeechConsentScope; revision: string }> = [];
    const operation = Symbol();
    let localSaveError = false;
    for (const scope of SPEECH_CONSENT_SCOPES) {
      const field = CONSENT_FIELDS[scope];
      const next = patch[field];
      if (next === undefined) continue;
      pendingConsent.set(scope, operation);
      if (gatewayKey && (next === false || next === "local" || (
        scope === "cloud" && isCloudVoiceProvider(raw.provider) && next !== raw.provider
      ))) {
        if (!store.revoke(scope)) localSaveError = true;
      }
      if (gatewayKey && (next === true || isCloudVoiceProvider(next))) {
        delete immediate[field];
        grants.push({ scope, revision: store.currentRevision(scope) });
      }
    }
    const localError = localSaveError ? "Could not store the speech revocation in this browser." : null;
    setSnapshot((previous) => ({
      store,
      preference: { ...(previous?.store === store ? previous.preference : defaultPreference), ...immediate },
      accepted: previous?.store === store ? previous.accepted : {},
      error: localError,
    }));
    if (!gatewayKey) return;

    void settingsCoordinator.applyPatchNow({ voiceReplies: { [gatewayKey]: patch } }).then(() => {
      const approved: AcceptedSpeechRevisions = {};
      const applied: StudioVoiceRepliesPreferencePatch = {};
      let approvalError = false;
      for (const { scope, revision } of grants) {
        if (pendingConsent.get(scope) !== operation || store.currentRevision(scope) !== revision) continue;
        if (!store.approve(scope, revision)) {
          approvalError = true;
          continue;
        }
        approved[scope] = revision;
        if (scope === "cloud" && isCloudVoiceProvider(patch.provider)) applied.provider = patch.provider;
        if (scope === "replies") applied.enabled = true;
        if (scope === "booth") applied.boothSpeechEnabled = true;
      }
      if (!grants.length) return;
      setSnapshot((previous) => previous?.store === store ? {
        ...previous,
        preference: { ...previous.preference, ...applied },
        accepted: { ...previous.accepted, ...approved },
        error: approvalError ? "Could not store speech consent in this browser." : previous.error,
      } : previous);
    }).catch(() => {
      setSnapshot((previous) => previous?.store === store ? {
        ...previous,
        error: "Could not save speech settings. Revoked speech stays off in this browser.",
      } : previous);
    });
  }, [gatewayKey, loaded, pendingConsent, raw.provider, settingsCoordinator, store]);

  const setVoiceId = useCallback((voiceId: string | null) => {
    patchPreference({ [VOICE_ID_FIELDS[preference.provider]]: voiceId });
  }, [patchPreference, preference.provider]);

  return {
    loaded,
    preference,
    voiceId: preference[VOICE_ID_FIELDS[preference.provider]],
    error: current?.error ?? null,
    isSpeechAllowed,
    patchPreference,
    setVoiceId,
  };
};

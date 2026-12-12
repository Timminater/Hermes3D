import { describe, expect, it } from "vitest";
import {
  mergeStudioSettings,
  normalizeStudioSettings,
  resolveVoiceRepliesPreference,
} from "@/lib/studio/settings";

const gateway = "ws://localhost:18789";

describe("saved speech preferences", () => {
  it("defaults to local with reply speech, booth speech and booth effects disabled", () => {
    const empty = normalizeStudioSettings({});
    expect(resolveVoiceRepliesPreference(empty, gateway)).toMatchObject({
      enabled: false, provider: "local", boothSpeechEnabled: false, boothEffectsEnabled: false,
    });
    const enabled = mergeStudioSettings(empty, { voiceReplies: { [gateway]: { boothSpeechEnabled: true } } });
    expect(resolveVoiceRepliesPreference(enabled, gateway)).toMatchObject({
      enabled: false, provider: "local", boothSpeechEnabled: true, boothEffectsEnabled: false,
    });
  });

  it.each([undefined, "elevenlabs"])("preserves stored ElevenLabs opt-in and voice (%s)", (provider) => {
    const settings = normalizeStudioSettings({ voiceReplies: {
      [gateway]: { enabled: true, voiceId: "saved-voice", speed: 0.85, provider },
    } });
    expect(resolveVoiceRepliesPreference(settings, gateway)).toMatchObject({
      enabled: true, provider: "elevenlabs", voiceId: "saved-voice", speed: 0.85,
      boothSpeechEnabled: false, boothEffectsEnabled: false,
    });
    const miniMax = mergeStudioSettings(settings, { voiceReplies: {
      [gateway]: { provider: "minimax", minimaxVoiceId: "mini-custom", boothEffectsEnabled: true },
    } });
    const switched = mergeStudioSettings(miniMax, { voiceReplies: {
      [gateway]: { provider: "elevenlabs" },
    } });
    expect(resolveVoiceRepliesPreference(switched, gateway)).toMatchObject({
      enabled: true, provider: "elevenlabs", voiceId: "saved-voice", minimaxVoiceId: "mini-custom", boothEffectsEnabled: true,
    });
  });
});

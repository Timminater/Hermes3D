export type CloudVoiceProvider = "elevenlabs" | "minimax";
export type VoiceReplyProvider = "local" | CloudVoiceProvider;

export type VoiceReplyRequest = {
  text: string;
  provider: VoiceReplyProvider;
  voiceId?: string | null;
  speed?: number;
};

export const DEFAULT_VOICE_PROVIDER: VoiceReplyProvider = "local";
export const MIN_VOICE_SPEED = 0.7;
export const MAX_VOICE_SPEED = 1.2;

export const isCloudVoiceProvider = (value: unknown): value is CloudVoiceProvider =>
  value === "elevenlabs" || value === "minimax";

export const isVoiceReplyProvider = (value: unknown): value is VoiceReplyProvider =>
  value === "local" || isCloudVoiceProvider(value);

export const normalizeVoiceSpeed = (value: unknown, fallback = 1): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_VOICE_SPEED, Math.max(MIN_VOICE_SPEED, value))
    : fallback;

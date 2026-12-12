export const SPEAKER_CAMERA_RETURN_DELAY_MS = 4_000;
export const SPEAKER_CAMERA_STORAGE_KEY = "hermes-office-speaker-camera-v1";

type SpeakerCameraShot =
  | { kind: "speaker"; agentId: string }
  | { kind: "return" }
  | { kind: "release" }
  | { kind: "idle" };

export function createSpeakerCameraDirector() {
  let engaged = false;
  let previousManualRevision = 0;
  let suppressedSpeaker: string | null = null;
  let returnAt: number | null = null;
  let lastSpeaker: string | null = null;

  return ({
    speakerId,
    enabled,
    now,
    blocked,
    manualRevision,
    returned,
  }: {
    speakerId: string | null;
    enabled: boolean;
    now: number;
    blocked: boolean;
    manualRevision: number;
    returned: boolean;
  }): SpeakerCameraShot => {
    if (speakerId !== suppressedSpeaker) suppressedSpeaker = null;
    if (blocked || previousManualRevision !== manualRevision) {
      previousManualRevision = manualRevision;
      suppressedSpeaker = speakerId;
      returnAt = null;
      lastSpeaker = null;
      const shot = engaged ? { kind: "release" as const } : { kind: "idle" as const };
      engaged = false;
      return shot;
    }
    if (enabled && speakerId && speakerId !== suppressedSpeaker) {
      engaged = true;
      returnAt = null;
      lastSpeaker = speakerId;
      return { kind: "speaker", agentId: speakerId };
    }
    if (!engaged) return { kind: "idle" };
    if (!enabled) returnAt = now;
    returnAt ??= now + SPEAKER_CAMERA_RETURN_DELAY_MS;
    if (now < returnAt && lastSpeaker) return { kind: "speaker", agentId: lastSpeaker };
    if (returned) {
      engaged = false;
      returnAt = null;
      lastSpeaker = null;
      return { kind: "release" };
    }
    return { kind: "return" };
  };
}

export function readSpeakerCameraPreference(): boolean {
  try {
    return localStorage.getItem(SPEAKER_CAMERA_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSpeakerCameraPreference(enabled: boolean) {
  try {
    localStorage.setItem(SPEAKER_CAMERA_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // The preference remains usable in this view.
  }
}

// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  createSpeakerCameraDirector,
  readSpeakerCameraPreference,
  writeSpeakerCameraPreference,
} from "@/features/retro-office/core/speakerCamera";

const baseFrame = {
  enabled: true,
  now: 0,
  blocked: false,
  manualRevision: 0,
  returned: false,
  speakerId: null,
};

afterEach(() => localStorage.clear());

describe("speaker camera", () => {
  it("is a local opt-in", () => {
    expect(readSpeakerCameraPreference()).toBe(false);
    writeSpeakerCameraPreference(true);
    expect(readSpeakerCameraPreference()).toBe(true);
    writeSpeakerCameraPreference(false);
    expect(readSpeakerCameraPreference()).toBe(false);
  });

  it("follows a real speaker and waits four seconds after their turn before restoring the view", () => {
    const direct = createSpeakerCameraDirector();
    expect(direct(baseFrame)).toEqual({ kind: "idle" });
    expect(direct({ ...baseFrame, speakerId: "engineer" })).toEqual({ kind: "speaker", agentId: "engineer" });
    expect(direct({ ...baseFrame, now: 100 })).toEqual({ kind: "speaker", agentId: "engineer" });
    expect(direct({ ...baseFrame, now: 4099 })).toEqual({ kind: "speaker", agentId: "engineer" });
    expect(direct({ ...baseFrame, now: 4100 })).toEqual({ kind: "return" });
    expect(direct({ ...baseFrame, now: 4200, returned: true })).toEqual({ kind: "release" });
    expect(direct({ ...baseFrame, now: 4300 })).toEqual({ kind: "idle" });
  });

  it("keeps the previous view through successive replies, resetting the grace period", () => {
    const direct = createSpeakerCameraDirector();
    direct({ ...baseFrame, speakerId: "engineer" });
    direct({ ...baseFrame, now: 500 });
    expect(direct({ ...baseFrame, speakerId: "analyst", now: 4400 })).toEqual({ kind: "speaker", agentId: "analyst" });
    expect(direct({ ...baseFrame, now: 4500 })).toEqual({ kind: "speaker", agentId: "analyst" });
    expect(direct({ ...baseFrame, now: 8499 })).toEqual({ kind: "speaker", agentId: "analyst" });
    expect(direct({ ...baseFrame, now: 8500 })).toEqual({ kind: "return" });
  });

  it("yields immediately to manual camera choices or a pressed pointer without restoring over them", () => {
    const direct = createSpeakerCameraDirector();
    const frame = { ...baseFrame, speakerId: "engineer" };
    direct(frame);
    expect(direct({ ...frame, manualRevision: 1 })).toEqual({ kind: "release" });
    expect(direct({ ...frame, manualRevision: 1, now: 10_000 })).toEqual({ kind: "idle" });
    expect(direct({ ...frame, speakerId: "analyst", manualRevision: 1, blocked: true })).toEqual({ kind: "idle" });
    expect(direct({ ...frame, speakerId: "analyst", manualRevision: 1 })).toEqual({ kind: "idle" });
    direct({ ...baseFrame, manualRevision: 1 });
    expect(direct({ ...frame, manualRevision: 1 })).toEqual({ kind: "speaker", agentId: "engineer" });
  });

  it("restores immediately when the feature is disabled and rejects speech while disabled", () => {
    const direct = createSpeakerCameraDirector();
    expect(direct({ ...baseFrame, enabled: false, speakerId: "engineer" })).toEqual({ kind: "idle" });
    direct({ ...baseFrame, speakerId: "engineer" });
    expect(direct({ ...baseFrame, enabled: false })).toEqual({ kind: "return" });
  });
});

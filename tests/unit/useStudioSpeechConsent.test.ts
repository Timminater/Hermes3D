import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStudioVoiceRepliesPreference } from "@/hooks/useStudioVoiceRepliesPreference";
import { useVoiceReplyPlayback } from "@/hooks/useVoiceReplyPlayback";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { mergeStudioSettings, normalizeStudioSettings, sanitizeStudioSettings } from "@/lib/studio/settings";

const mainGateway = "ws://localhost:18789";
const otherGateway = "ws://localhost:18801";
const coordinatorFixture = () => {
  let settings = normalizeStudioSettings({
    voiceReplies: {
      [mainGateway]: { enabled: true, boothSpeechEnabled: true, provider: "elevenlabs", voiceId: "saved-voice" },
      [otherGateway]: { enabled: true, provider: "elevenlabs" },
    },
  });
  const applyPatchNow = vi.fn(async (patch) => {
    settings = mergeStudioSettings(settings, patch);
  });
  const coordinator = {
    loadSettings: vi.fn(async () => sanitizeStudioSettings(settings)),
    applyPatchNow,
  } as unknown as StudioSettingsCoordinator;
  return { coordinator, applyPatchNow };
};

const useTab = (settingsCoordinator: StudioSettingsCoordinator, gatewayUrl = mainGateway) => {
  const voice = useStudioVoiceRepliesPreference({ gatewayUrl, settingsCoordinator });
  const playback = useVoiceReplyPlayback({
    enabled: voice.loaded && voice.preference.enabled,
    previewEnabled: voice.loaded && (voice.preference.enabled || voice.preference.boothSpeechEnabled),
    isSpeechAllowed: voice.isSpeechAllowed,
    provider: voice.preference.provider,
    voiceId: voice.voiceId,
  });
  return { ...voice, playback };
};

const pendingFetch = () => vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
  const signal = init?.signal;
  signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
}));

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("speech consent across tabs", () => {
  it("revokes replies for the same gateway before a delayed save and aborts in-flight playback", async () => {
    const fetchMock = pendingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { coordinator, applyPatchNow } = coordinatorFixture();
    const first = renderHook(() => useTab(coordinator));
    const second = renderHook(() => useTab(coordinator, "ws://127.0.0.1:18789"));
    const unrelated = renderHook(() => useTab(coordinator, otherGateway));
    await waitFor(() => expect(second.result.current.preference.enabled).toBe(true));
    expect(first.result.current.voiceId).toBe("saved-voice");
    const staleEnqueue = second.result.current.playback.enqueue;
    staleEnqueue("In-flight reply");
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);

    let finishSave!: () => void;
    applyPatchNow.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
    act(() => {
      first.result.current.patchPreference({ enabled: false });
      staleEnqueue("Reply before the new render");
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(true);
    expect(second.result.current.preference.enabled).toBe(false);
    expect(second.result.current.preference.boothSpeechEnabled).toBe(true);
    expect(unrelated.result.current.preference.enabled).toBe(true);
    await act(async () => finishSave());

    act(() => first.result.current.patchPreference({ enabled: true }));
    await waitFor(() => expect(first.result.current.preference.enabled).toBe(true));
    expect(second.result.current.preference.enabled).toBe(false);
    staleEnqueue("Reply after another tab opted in");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("blocks stale cloud traffic on switch to on-device voices even if the server save fails", async () => {
    const fetchMock = pendingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { coordinator, applyPatchNow } = coordinatorFixture();
    const first = renderHook(() => useTab(coordinator));
    const second = renderHook(() => useTab(coordinator));
    await waitFor(() => expect(second.result.current.loaded).toBe(true));
    const preview = second.result.current.playback.preview("In-flight preview");
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;

    applyPatchNow.mockRejectedValueOnce(new Error("Offline"));
    act(() => first.result.current.patchPreference({ provider: "local" }));
    await waitFor(() => expect(first.result.current.error).toContain("Could not save"));
    expect(signal?.aborted).toBe(true);
    expect(await preview).toBeNull();
    expect(second.result.current.preference.provider).toBe("local");
    expect(second.result.current.isSpeechAllowed("booth")).toBe(true);
    second.unmount();

    const reloaded = renderHook(() => useTab(coordinator));
    await waitFor(() => expect(reloaded.result.current.loaded).toBe(true));
    expect(reloaded.result.current.preference.provider).toBe("local");
    expect(fetchMock).toHaveBeenCalledOnce();

    act(() => first.result.current.patchPreference({ provider: "minimax" }));
    await waitFor(() => expect(first.result.current.preference.provider).toBe("minimax"));
    expect(reloaded.result.current.preference.provider).toBe("local");
  });

  it("applies a remote browser storage event and cancels preview when only booth speech was active", async () => {
    const fetchMock = pendingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { coordinator, applyPatchNow } = coordinatorFixture();
    await applyPatchNow({ voiceReplies: { [mainGateway]: { enabled: false } } });
    const tab = renderHook(() => useTab(coordinator));
    await waitFor(() => expect(tab.result.current.loaded).toBe(true));
    const pending = tab.result.current.playback.preview("In-flight preview");
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    const key = "hermes3d:voice-consent:ws://localhost:18789:booth:revoked";
    act(() => {
      window.localStorage.setItem(key, "revoked-in-other-tab");
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: "revoked-in-other-tab", storageArea: window.localStorage }));
    });
    expect(tab.result.current.preference.boothSpeechEnabled).toBe(false);
    expect(tab.result.current.isSpeechAllowed("booth")).toBe(false);
    expect(signal?.aborted).toBe(true);
    expect(await pending).toBeNull();
  });
});

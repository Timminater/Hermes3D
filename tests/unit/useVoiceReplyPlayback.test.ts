import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceReplyPlayback } from "@/hooks/useVoiceReplyPlayback";
import type { VoiceReplyProvider } from "@/lib/voiceReply/types";

const cloudVoice = { voiceURI: "remote", name: "Cloud", lang: "en-US", default: true, localService: false };
const localVoice = { voiceURI: "device", name: "Device", lang: "en-GB", default: false, localService: true };

const defaults = { enabled: true, previewEnabled: true, provider: "local" as VoiceReplyProvider };
let lastSpoken: SpeechSynthesisUtterance | undefined;

const speak = vi.fn((utterance: SpeechSynthesisUtterance) => {
  lastSpoken = utterance;
});
const cancel = vi.fn();
const fetchMock = vi.fn<typeof fetch>();
const getVoices = vi.fn();

beforeEach(() => {
  lastSpoken = undefined;
  speak.mockClear();
  cancel.mockClear();
  fetchMock.mockReset();
  getVoices.mockReturnValue([cloudVoice, localVoice]);
  vi.stubGlobal("speechSynthesis", { speak, cancel, getVoices });
  vi.stubGlobal("SpeechSynthesisUtterance", class {
    constructor(readonly text: string) {}
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("reply and preview speech", () => {
  it("blocks both enqueue and preview when speech is disabled, including stale callers", async () => {
    const { result, rerender } = renderHook(useVoiceReplyPlayback, {
      initialProps: { ...defaults, provider: "elevenlabs" },
    });
    const { enqueue, preview } = result.current;
    rerender({ provider: "elevenlabs", enabled: false, previewEnabled: false });
    enqueue("Private reply");
    expect(await preview("Sample voice")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it("uses an installed local voice with the requested speed, skipping the browser cloud default", async () => {
    const { result } = renderHook(() => useVoiceReplyPlayback({ ...defaults, speed: 1.15 }));
    const preview = result.current.preview("Sample voice");
    expect(speak).toHaveBeenCalledOnce();
    expect(lastSpoken).toMatchObject({ text: "Sample voice", voice: localVoice, rate: 1.15 });
    await act(async () => lastSpoken!.onend?.call(lastSpoken!, {} as SpeechSynthesisEvent));
    expect(await preview).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, "remote"])("does not use cloud when there is no matching on-device voice (%s)", async (voiceId) => {
    if (!voiceId) getVoices.mockReturnValue([cloudVoice]);
    const { result } = renderHook(() => useVoiceReplyPlayback({ ...defaults, voiceId }));
    expect(await result.current.preview("Sample voice")).toContain("No matching on-device voice");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it("stops active local speech on opt-out and drops a queued reply", () => {
    const { result, rerender } = renderHook(useVoiceReplyPlayback, { initialProps: defaults });
    result.current.enqueue("First reply");
    result.current.enqueue("Queued reply");
    rerender({ ...defaults, enabled: false });
    expect(speak).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aborts a MiniMax preview on opt-out and can immediately use a new selection", async () => {
    fetchMock.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
    }));
    const { result, rerender } = renderHook(useVoiceReplyPlayback, {
      initialProps: { ...defaults, provider: "minimax" },
    });
    const pending = result.current.preview("First preview");
    const [, options] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(options?.body))).toMatchObject({ provider: "minimax", text: "First preview" });
    rerender({ ...defaults, enabled: false, previewEnabled: false, provider: "minimax" });
    expect(options?.signal?.aborted).toBe(true);
    expect(await pending).toBeNull();
    rerender({ ...defaults, enabled: false });
    const second = result.current.preview("Local preview");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(lastSpoken?.voice).toBe(localVoice);
    await act(async () => lastSpoken!.onend?.call(lastSpoken!, {} as SpeechSynthesisEvent));
    expect(await second).toBeNull();
  });

  it("previews with booth speech enabled while still blocking replies", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Missing MINIMAX_API_KEY." }, { status: 503 }));
    const { result } = renderHook(() => useVoiceReplyPlayback({ ...defaults, enabled: false, provider: "minimax" }));
    result.current.enqueue("Private reply");
    expect(await result.current.preview("Sample voice")).toBe("Missing MINIMAX_API_KEY.");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(speak).not.toHaveBeenCalled();
  });
});

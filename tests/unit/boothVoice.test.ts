import { afterEach, describe, expect, it, vi } from "vitest";
import { createBoothVoicePlayback } from "@/features/retro-office/systems/boothVoice";

afterEach(() => vi.unstubAllGlobals());

const request = { text: "A recorded phone message", provider: "elevenlabs" } as const;

function audioFixture() {
  const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
  const context = {
    state: "running",
    decodeAudioData: vi.fn().mockResolvedValue({}),
    createBufferSource: vi.fn().mockReturnValue(source),
  };
  const getAudioContext = vi.fn().mockResolvedValue(context);
  return { source, context, getAudioContext };
}

describe("phone booth voice", () => {
  it("does not contact synthesis until the current preferences allow speech", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { getAudioContext } = audioFixture();

    await createBoothVoicePlayback().play({ enabled: false, request, getAudioContext });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAudioContext).not.toHaveBeenCalled();
  });

  it("speaks through the on-device service without a fetch or effects context", async () => {
    const fetchMock = vi.fn();
    const localVoice = { voiceURI: "installed", lang: "en-GB", localService: true };
    const speak = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("speechSynthesis", { speak, cancel, getVoices: () => [localVoice] });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      constructor(readonly text: string) {}
    });
    const { getAudioContext } = audioFixture();
    const booth = createBoothVoicePlayback();

    const playback = booth.play({ enabled: true, request: { ...request, provider: "local" }, getAudioContext });
    expect(speak).toHaveBeenCalledWith(expect.objectContaining({ voice: localVoice }));
    booth.stop();
    await playback;

    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAudioContext).not.toHaveBeenCalled();
  });

  it("aborts a pending request and ignores its late response", async () => {
    let deliver!: (response: Response) => void;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => {
      deliver = resolve;
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { getAudioContext } = audioFixture();
    const booth = createBoothVoicePlayback();

    const playback = booth.play({ enabled: true, request, getAudioContext });
    booth.stop();
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    deliver(new Response("fixture audio"));
    await playback;

    expect(getAudioContext).not.toHaveBeenCalled();
  });

  it("stops the current spoken message when the booth closes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("fixture audio")));
    const { source, getAudioContext } = audioFixture();
    const booth = createBoothVoicePlayback();

    await booth.play({ enabled: true, request, getAudioContext });
    expect(source.start).toHaveBeenCalledOnce();
    booth.stop();
    expect(source.stop).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
  });
});

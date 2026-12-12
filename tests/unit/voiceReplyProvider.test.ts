// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/office/voice/reply/route";

const post = (body: object, signal?: AbortSignal) => POST(new Request("http://localhost/api/office/voice/reply", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
}));

const miniMaxResponse = () => Response.json({
  data: { audio: "494433" },
  base_resp: { status_code: 0 },
});

describe("voice reply route", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MINIMAX_API_KEY", "minimax-fixture");
    vi.stubEnv("MINIMAX_MODEL_ID", "");
    vi.stubEnv("MINIMAX_VOICE_ID", "");
    vi.stubEnv("MINIMAX_API_REGION", "");
    vi.stubEnv("MINIMAX_TIMEOUT_MS", "");
    vi.stubEnv("ELEVENLABS_API_KEY", "elevenlabs-fixture");
    vi.stubEnv("ELEVENLABS_VOICE_ID", "");
    vi.stubEnv("ELEVENLABS_MODEL_ID", "");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([undefined, "local", "invalid"])("requires an explicit cloud provider (%s)", async (provider) => {
    const result = await post({ text: "Sample reply", provider });
    expect(result.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps ElevenLabs voice, server defaults, and speed", async () => {
    vi.stubEnv("ELEVENLABS_VOICE_ID", "server-default");
    vi.stubEnv("ELEVENLABS_MODEL_ID", "fixture-model");
    fetchMock.mockResolvedValue(new Response("ID3", { headers: { "Content-Type": "audio/mpeg" } }));

    const result = await post({ text: "  Sample\nreply ", provider: "elevenlabs", speed: 0.9 });

    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.text()).toBe("ID3");
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/text-to-speech/server-default/stream?output_format=mp3_44100_128");
    expect(new Headers(options?.headers).get("xi-api-key")).toBe("elevenlabs-fixture");
    expect(JSON.parse(String(options?.body))).toMatchObject({
      text: "Sample reply", model_id: "fixture-model", voice_settings: { speed: 0.9 },
    });
  });

  it("sends MiniMax model, explicit voice ID and speed to the configured region", async () => {
    vi.stubEnv("MINIMAX_API_REGION", "cn_zh");
    vi.stubEnv("MINIMAX_MODEL_ID", "fixture-mini-model");
    vi.stubEnv("MINIMAX_VOICE_ID", "server-voice");
    fetchMock.mockImplementation(async () => miniMaxResponse());

    const result = await post({ text: "Sample reply", provider: "minimax", voiceId: "explicit-voice", speed: 10 });

    expect(result.status).toBe(200);
    expect(result.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(await result.text()).toBe("ID3");
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.minimaxi.com/v1/t2a_v2");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer minimax-fixture");
    expect(options?.redirect).toBe("error");
    expect(JSON.parse(String(options?.body))).toEqual({
      model: "fixture-mini-model",
      text: "Sample reply",
      stream: false,
      output_format: "hex",
      voice_setting: { voice_id: "explicit-voice", speed: 1.2 },
      audio_setting: { format: "mp3" },
    });
    await post({ text: "Server default voice", provider: "minimax", voiceId: null });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).voice_setting).toEqual({ voice_id: "server-voice", speed: 1 });
  });

  it("reports missing or invalid MiniMax config without a request to either cloud", async () => {
    vi.stubEnv("MINIMAX_API_KEY", "");
    const missing = await post({ text: "Sample reply", provider: "minimax" });
    expect(missing.status).toBe(503);
    expect(await missing.json()).toEqual({ error: "Missing MINIMAX_API_KEY." });
    vi.stubEnv("MINIMAX_API_KEY", "minimax-fixture");
    vi.stubEnv("MINIMAX_API_REGION", "toString");
    expect((await post({ text: "Sample reply", provider: "minimax" })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [500, { message: "private upstream detail" }],
    [200, { base_resp: { status_code: 42 }, data: { audio: "494433" } }],
    [200, { base_resp: { status_code: 0 }, data: { audio: "not-hex" } }],
  ])("does not fall back after a MiniMax error (HTTP %s)", async (status, body) => {
    fetchMock.mockResolvedValue(Response.json(body, { status }));
    const result = await post({ text: "Sample reply", provider: "minimax" });
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain("private upstream detail");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.minimax.io/v1/t2a_v2");
  });

  it.each(["request", "timeout"])("cancels the upstream MiniMax request on %s", async (reason) => {
    const timeout = new AbortController();
    const caller = new AbortController();
    vi.stubEnv("MINIMAX_TIMEOUT_MS", "2345");
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    let upstream!: AbortSignal;
    fetchMock.mockImplementation((_url, options) => {
      upstream = options!.signal!;
      return new Promise((_resolve, reject) => {
        upstream.addEventListener("abort", () => reject(upstream.reason), { once: true });
      });
    });
    const result = post({ text: "Sample reply", provider: "minimax" }, caller.signal);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    (reason === "request" ? caller : timeout).abort();
    expect(upstream.aborted).toBe(true);
    expect(timeoutSpy).toHaveBeenCalledWith(2345);
    expect((await result).status).toBe(reason === "request" ? 499 : 504);
  });
});

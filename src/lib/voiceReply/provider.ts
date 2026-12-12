import { isCloudVoiceProvider, normalizeVoiceSpeed, type CloudVoiceProvider, type VoiceReplyRequest } from "./types";

type CloudSpeechRequest = VoiceReplyRequest & { provider: CloudVoiceProvider };

const ELEVENLABS_API_URL = "https://api.elevenlabs.io/v1/text-to-speech";
const MINIMAX_API_URLS = {
  global_en: "https://api.minimax.io/v1/t2a_v2",
  cn_zh: "https://api.minimaxi.com/v1/t2a_v2",
} as const;

export class VoiceSynthesisError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const postSpeech = (url: string, headers: Record<string, string>, body: object, signal: AbortSignal) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal,
  });

const synthesizeWithElevenLabs = async (request: CloudSpeechRequest, signal: AbortSignal) => {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new VoiceSynthesisError("Missing ELEVENLABS_API_KEY.", 503);

  const voiceId = request.voiceId?.trim() || process.env.ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";
  const response = await postSpeech(
    `${ELEVENLABS_API_URL}/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
    { Accept: "audio/mpeg", "xi-api-key": apiKey },
    {
      text: request.text,
      model_id: process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5",
      voice_settings: {
        stability: 0.42,
        similarity_boost: 0.88,
        style: 0.2,
        use_speaker_boost: true,
        speed: normalizeVoiceSpeed(request.speed),
      },
    },
    signal
  );
  if (!response.ok || !response.body) {
    throw new VoiceSynthesisError("ElevenLabs voice synthesis failed.", 502);
  }
  return response;
};

const synthesizeWithMiniMax = async (request: CloudSpeechRequest, signal: AbortSignal) => {
  const apiKey = process.env.MINIMAX_API_KEY?.trim();
  if (!apiKey) throw new VoiceSynthesisError("Missing MINIMAX_API_KEY.", 503);

  const region = process.env.MINIMAX_API_REGION?.trim() || "global_en";
  if (region !== "global_en" && region !== "cn_zh") {
    throw new VoiceSynthesisError("MINIMAX_API_REGION must be global_en or cn_zh.", 503);
  }
  const response = await postSpeech(
    MINIMAX_API_URLS[region],
    { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
    {
      model: process.env.MINIMAX_MODEL_ID?.trim() || "speech-2.8-hd",
      text: request.text,
      stream: false,
      output_format: "hex",
      voice_setting: {
        voice_id: request.voiceId?.trim() || process.env.MINIMAX_VOICE_ID?.trim() || "English_Graceful_Lady",
        speed: normalizeVoiceSpeed(request.speed),
      },
      audio_setting: { format: "mp3" },
    },
    signal
  );
  if (!response.ok) throw new VoiceSynthesisError("MiniMax voice synthesis failed.", 502);

  const payload = (await response.json()) as {
    data?: { audio?: unknown };
    base_resp?: { status_code?: unknown };
  } | null;
  if (payload?.base_resp?.status_code !== 0) {
    throw new VoiceSynthesisError("MiniMax voice synthesis failed.", 502);
  }
  const audio = payload?.data?.audio;
  if (typeof audio !== "string" || !audio || audio.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(audio)) {
    throw new VoiceSynthesisError("MiniMax returned invalid audio data.", 502);
  }
  return new Response(Buffer.from(audio, "hex"), { headers: { "Content-Type": "audio/mpeg" } });
};

export const synthesizeVoiceReply = async (
  request: CloudSpeechRequest,
  signal?: AbortSignal
): Promise<Response> => {
  if (!isCloudVoiceProvider(request.provider)) {
    throw new VoiceSynthesisError("Select ElevenLabs or MiniMax for server synthesis.", 400);
  }
  const configuredTimeout = Number(process.env.MINIMAX_TIMEOUT_MS);
  const miniMaxTimeout = Number.isInteger(configuredTimeout) && configuredTimeout >= 1_000 && configuredTimeout <= 120_000
    ? configuredTimeout
    : 30_000;
  const timeout = AbortSignal.timeout(request.provider === "minimax" ? miniMaxTimeout : 30_000);
  const upstreamSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    upstreamSignal.throwIfAborted();
    const result = await (request.provider === "minimax"
      ? synthesizeWithMiniMax(request, upstreamSignal)
      : synthesizeWithElevenLabs(request, upstreamSignal));
    upstreamSignal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal?.aborted) throw new VoiceSynthesisError("Voice request canceled.", 499);
    if (timeout.aborted) throw new VoiceSynthesisError("Voice provider timed out.", 504);
    if (error instanceof VoiceSynthesisError) throw error;
    throw new VoiceSynthesisError("Voice provider request failed.", 502);
  }
};

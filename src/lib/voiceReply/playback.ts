import { normalizeVoiceSpeed, type CloudVoiceProvider, type VoiceReplyRequest } from "./types";

export const getLocalSpeechVoices = (): SpeechSynthesisVoice[] =>
  typeof window === "undefined"
    ? []
    : window.speechSynthesis?.getVoices().filter((voice) => voice.localService === true) ?? [];

// The browser exposes a single speech queue with no per-utterance cancellation.
// Keep one Hermes3D utterance active so a canceled request cannot stop its successor.
let cancelLocalSpeech: (() => void) | null = null;

export const speakLocally = async (request: VoiceReplyRequest, signal: AbortSignal): Promise<void> => {
  signal.throwIfAborted();
  const voices = getLocalSpeechVoices();
  const voice = request.voiceId
    ? voices.find((entry) => entry.voiceURI === request.voiceId)
    : voices.find((entry) => entry.default) ?? voices[0];
  if (!voice || typeof SpeechSynthesisUtterance === "undefined") {
    throw new Error("No matching on-device voice is available. Choose an installed voice in Studio settings.");
  }
  const speech = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(request.text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = normalizeVoiceSpeed(request.speed);
  cancelLocalSpeech?.();

  await new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      utterance.onend = null;
      utterance.onerror = null;
      signal.removeEventListener("abort", cancel);
      if (cancelLocalSpeech === cancel) cancelLocalSpeech = null;
      if (error) reject(error);
      else resolve();
    };
    const cancel = () => {
      finish(new DOMException("On-device speech canceled.", "AbortError"));
      speech.cancel();
    };
    signal.addEventListener("abort", cancel, { once: true });
    cancelLocalSpeech = cancel;
    utterance.onend = () => finish();
    utterance.onerror = (event) => finish(new Error(`On-device speech failed (${event.error}).`));
    try {
      speech.speak(utterance);
    } catch (error) {
      finish(error);
    }
  });
};

export const requestVoiceAudio = async (
  request: VoiceReplyRequest & { provider: CloudVoiceProvider },
  signal: AbortSignal
): Promise<Response> => {
  signal.throwIfAborted();
  const response = await fetch("/api/office/voice/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof body?.error === "string" ? body.error : "Voice reply request failed.");
  }
  signal.throwIfAborted();
  return response;
};

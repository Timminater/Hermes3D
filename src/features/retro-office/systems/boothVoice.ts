import type { VoiceReplySynthesisRequest } from "@/lib/voiceReply/provider";

export function createBoothVoicePlayback() {
  let pending: AbortController | null = null;
  let active: AudioBufferSourceNode | null = null;

  const stop = () => {
    pending?.abort();
    pending = null;
    if (!active) return;
    active.onended = null;
    active.stop();
    active.disconnect();
    active = null;
  };

  const play = async ({ enabled, request, getAudioContext }: {
    enabled: boolean;
    request: VoiceReplySynthesisRequest;
    getAudioContext: () => Promise<AudioContext | null>;
  }) => {
    if (!enabled || !request.text.trim()) return;
    stop();
    const controller = new AbortController();
    pending = controller;
    try {
      const response = await fetch("/api/office/voice/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      if (!response.ok || controller.signal.aborted) return;
      const audioContext = await getAudioContext();
      if (!audioContext || controller.signal.aborted) return;
      if (audioContext.state === "suspended") await audioContext.resume();
      const bytes = await response.arrayBuffer();
      const decoded = await audioContext.decodeAudioData(bytes);
      if (controller.signal.aborted) return;
      const source = audioContext.createBufferSource();
      source.buffer = decoded;
      source.connect(audioContext.destination);
      source.onended = () => {
        source.disconnect();
        if (active === source) active = null;
      };
      source.start();
      active = source;
    } catch (error) {
      if (!controller.signal.aborted) console.warn("Booth voice playback failed.", error);
    } finally {
      if (pending === controller) pending = null;
    }
  };

  return { play, stop };
}

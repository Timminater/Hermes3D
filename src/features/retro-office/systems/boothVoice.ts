import { requestVoiceAudio, speakLocally } from "@/lib/voiceReply/playback";
import type { VoiceReplyRequest } from "@/lib/voiceReply/types";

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
    request: VoiceReplyRequest;
    getAudioContext: () => Promise<AudioContext | null>;
  }) => {
    stop();
    if (!enabled || !request.text.trim()) return;
    const controller = new AbortController();
    pending = controller;
    try {
      const { provider } = request;
      if (provider === "local") {
        await speakLocally(request, controller.signal);
        return;
      }
      const response = await requestVoiceAudio({ ...request, provider }, controller.signal);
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
      try {
        source.start();
        active = source;
      } catch (error) {
        source.disconnect();
        throw error;
      }
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === "AbortError")) {
        console.warn("Booth voice playback failed.", error);
      }
    } finally {
      if (pending === controller) pending = null;
    }
  };

  return { play, stop };
}

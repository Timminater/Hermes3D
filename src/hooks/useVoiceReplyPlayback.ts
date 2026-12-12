"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { getLocalSpeechVoices, requestVoiceAudio, speakLocally } from "@/lib/voiceReply/playback";
import { type VoiceReplyRequest } from "@/lib/voiceReply/types";

const getAudioContextConstructor = () =>
  window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

const playAudioElement = async (blob: Blob, signal: AbortSignal) => {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        signal.removeEventListener("abort", cancel);
        audio.onended = null;
        audio.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      const cancel = () => {
        audio.pause();
        finish(signal.reason);
      };
      signal.addEventListener("abort", cancel, { once: true });
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error("Voice reply playback failed."));
      void audio.play().catch(finish);
    });
  } finally {
    audio.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
};

const playCloudAudio = async (blob: Blob, context: AudioContext | null, signal: AbortSignal) => {
  if (!context) return playAudioElement(blob, signal);
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    signal.throwIfAborted();
    if (context.state === "suspended") await context.resume();
    signal.throwIfAborted();
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    try {
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: unknown) => {
          signal.removeEventListener("abort", cancel);
          source.onended = null;
          if (error) reject(error);
          else resolve();
        };
        const cancel = () => {
          source.stop();
          finish(signal.reason);
        };
        signal.addEventListener("abort", cancel, { once: true });
        source.onended = () => finish();
        try {
          source.start();
        } catch (error) {
          finish(error);
        }
      });
      return;
    } finally {
      source.disconnect();
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  return playAudioElement(blob, signal);
};

type PlaybackEntry = {
  text: string;
  finishPreview?: (error: string | null) => void;
};
type PlaybackOptions = Omit<VoiceReplyRequest, "text"> & {
  enabled: boolean;
  previewEnabled?: boolean;
  isSpeechAllowed?: (kind: "replies" | "preview") => boolean;
};

export const useVoiceReplyPlayback = (options: PlaybackOptions) => {
  const currentOptions = useRef(options);
  const queue = useRef<PlaybackEntry[]>([]);
  const active = useRef<{ controller: AbortController; preview: boolean } | null>(null);
  const audioContext = useRef<AudioContext | null>(null);

  const getAudioContext = useCallback(() => {
    if (!audioContext.current) {
      const Constructor = getAudioContextConstructor();
      try {
        audioContext.current = Constructor ? new Constructor() : null;
      } catch {
        return null;
      }
    }
    return audioContext.current;
  }, []);

  const stop = useCallback(() => {
    active.current?.controller.abort();
    active.current = null;
    for (const entry of queue.current) entry.finishPreview?.(null);
    queue.current = [];
  }, []);

  useLayoutEffect(() => {
    const providerChanged = options.provider !== currentOptions.current.provider;
    currentOptions.current = options;
    const activeAllowed = !active.current || (active.current.preview
      ? options.previewEnabled && options.isSpeechAllowed?.("preview") !== false
      : options.enabled && options.isSpeechAllowed?.("replies") !== false);
    if (providerChanged || !activeAllowed) {
      stop();
    }
  });

  const primeLocalVoices = options.provider === "local" && Boolean(options.enabled || options.previewEnabled);
  useEffect(() => {
    if (primeLocalVoices) getLocalSpeechVoices();
  }, [primeLocalVoices]);

  useEffect(() => {
    const unlockCloudAudio = () => {
      const { provider, enabled, previewEnabled } = currentOptions.current;
      if (provider === "local" || (!enabled && !previewEnabled)) return;
      const context = getAudioContext();
      if (context?.state === "suspended") void context.resume().catch(() => undefined);
    };
    window.addEventListener("pointerdown", unlockCloudAudio, true);
    window.addEventListener("keydown", unlockCloudAudio, true);
    return () => {
      window.removeEventListener("pointerdown", unlockCloudAudio, true);
      window.removeEventListener("keydown", unlockCloudAudio, true);
      stop();
      if (audioContext.current && audioContext.current.state !== "closed") {
        void audioContext.current.close().catch(() => undefined);
      }
      audioContext.current = null;
    };
  }, [getAudioContext, stop]);

  const drainQueue = useCallback(async () => {
    while (!active.current) {
      const entry = queue.current.shift();
      if (!entry) return;
      const { provider, voiceId, speed, enabled, previewEnabled, isSpeechAllowed } = currentOptions.current;
      const isPreview = Boolean(entry.finishPreview);
      if (!(isPreview ? previewEnabled : enabled) || isSpeechAllowed?.(isPreview ? "preview" : "replies") === false) {
        entry.finishPreview?.(null);
        continue;
      }
      const controller = new AbortController();
      const { signal } = controller;
      active.current = { controller, preview: isPreview };
      const request = { text: entry.text, voiceId, speed };
      try {
        if (provider === "local") {
          await speakLocally({ ...request, provider }, signal);
        } else {
          const response = await requestVoiceAudio({ ...request, provider }, signal);
          const blob = await response.blob();
          signal.throwIfAborted();
          await playCloudAudio(blob, getAudioContext(), signal);
        }
        entry.finishPreview?.(null);
      } catch (error) {
        const canceled = signal.aborted || (error instanceof DOMException && error.name === "AbortError");
        if (isPreview) {
          entry.finishPreview?.(canceled ? null : error instanceof Error ? error.message : "Voice preview failed.");
        } else if (!canceled) {
          console.warn("Failed to play voice reply.", error);
        }
      } finally {
        if (active.current?.controller === controller) active.current = null;
      }
    }
  }, [getAudioContext]);

  const enqueue = useCallback((value: string) => {
    const text = value.replace(/\s+/g, " ").trim();
    if (!text || !currentOptions.current.enabled || currentOptions.current.isSpeechAllowed?.("replies") === false) return;
    queue.current.push({ text });
    void drainQueue();
  }, [drainQueue]);

  const preview = useCallback((value: string): Promise<string | null> => {
    const text = value.trim();
    if (!text || !currentOptions.current.previewEnabled || currentOptions.current.isSpeechAllowed?.("preview") === false) return Promise.resolve(null);
    stop();
    return new Promise((finishPreview) => {
      queue.current.push({ text, finishPreview });
      void drainQueue();
    });
  }, [drainQueue, stop]);

  return { enqueue, preview, stop };
};

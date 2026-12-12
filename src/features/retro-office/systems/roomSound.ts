import type { OfficeRoomAudioPreference, OfficeStation } from "@/lib/office/stations";

export type SoundRoom = OfficeStation | "kanban" | "standup";
type Point = { x: number; z: number };

const tones: Record<SoundRoom, readonly [number, number, number]> = {
  github: [146.83, 220, 293.66],
  qa: [164.81, 246.94, 329.63],
  phone: [196, 293.66, 392],
  sms: [220, 329.63, 440],
  kanban: [138.59, 207.65, 277.18],
  standup: [130.81, 196, 261.63],
};

export function spatialRoomSound(source: Point, camera: Point, focus: Point) {
  const offsetX = source.x - camera.x;
  const offsetZ = source.z - camera.z;
  const distance = Math.hypot(offsetX, offsetZ);
  const forwardX = focus.x - camera.x;
  const forwardZ = focus.z - camera.z;
  const norm = distance * Math.hypot(forwardX, forwardZ);
  const pan = norm ? (offsetZ * forwardX - offsetX * forwardZ) / norm : 0;
  return { pan: Math.max(-1, Math.min(1, pan)), attenuation: 1 / (1 + distance * 0.12) };
}

export function createOfficeRoomSound(makeContext = () => typeof AudioContext === "function" ? new AudioContext() : null) {
  let context: AudioContext | null = null;
  let output: GainNode | null = null;
  let enabled = false;
  let volume = 0;
  let version = 0;
  let resume: Promise<void> | null = null;
  let stopCue: (() => void) | null = null;

  const stop = () => {
    version += 1;
    stopCue?.();
    stopCue = null;
  };

  const unlock = () => {
    if (!enabled || volume === 0) return;
    try {
      context ??= makeContext();
      if (context?.state === "suspended" && !resume) {
        const current = context.resume().catch(() => undefined).finally(() => {
          if (resume === current) resume = null;
        });
        resume = current;
      }
    } catch { /* Audio may be unavailable in the browser. */ }
  };

  return {
    unlock,
    stop,
    configure(preference: OfficeRoomAudioPreference) {
      enabled = preference.enabled;
      volume = Number.isFinite(preference.volume) ? Math.max(0, Math.min(preference.volume, 1)) : 0;
      if (!enabled || volume === 0) stop();
      if (output && context) output.gain.setValueAtTime(enabled ? volume : 0, context.currentTime);
    },
    async enter(room: SoundRoom, spatial: ReturnType<typeof spatialRoomSound>) {
      stop();
      if (!enabled || volume === 0 || !context) return;
      const started = version;
      const audio = context;
      if (resume) await resume;
      if (version !== started || audio.state !== "running") return;
      if (!output) {
        output = audio.createGain();
        output.gain.value = volume;
        output.connect(audio.destination);
      }
      const bus = audio.createGain();
      bus.gain.value = spatial.attenuation;
      const panner = typeof audio.createStereoPanner === "function" ? audio.createStereoPanner() : null;
      if (panner) {
        panner.pan.value = spatial.pan;
        bus.connect(panner);
        panner.connect(output);
      } else bus.connect(output);

      const voices = tones[room].map((frequency, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const begin = audio.currentTime + index * 0.045;
        oscillator.type = index === 0 ? "sine" : "triangle";
        oscillator.frequency.setValueAtTime(frequency, begin);
        gain.gain.setValueAtTime(0.0001, begin);
        gain.gain.exponentialRampToValueAtTime(index === 0 ? 0.06 : 0.025, begin + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, begin + 0.55);
        oscillator.connect(gain);
        gain.connect(bus);
        oscillator.start(begin);
        oscillator.stop(begin + 0.56);
        return { oscillator, gain };
      });
      let remaining = voices.length;
      const dispose = () => {
        for (const { oscillator, gain } of voices) {
          oscillator.onended = null;
          try { oscillator.stop(); } catch { /* The voice already ended. */ }
          oscillator.disconnect();
          gain.disconnect();
        }
        bus.disconnect();
        panner?.disconnect();
      };
      stopCue = dispose;
      for (const { oscillator } of voices) {
        oscillator.onended = () => {
          if (--remaining !== 0) return;
          dispose();
          if (stopCue === dispose) stopCue = null;
        };
      }
    },
    close() {
      stop();
      output?.disconnect();
      output = null;
      const previous = context;
      context = null;
      resume = null;
      if (previous && previous.state !== "closed") void previous.close().catch(() => undefined);
    },
  };
}

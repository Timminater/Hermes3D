"use client";

import { useEffect, useRef, useState } from "react";
import type { StudioVoiceRepliesPreference, StudioVoiceRepliesPreferencePatch } from "@/lib/studio/settings";
import { CURATED_ELEVENLABS_VOICES } from "@/lib/voiceReply/catalog";
import type { SpeechPlaybackKind } from "@/lib/voiceReply/consent";
import { getLocalSpeechVoices } from "@/lib/voiceReply/playback";
import { isVoiceReplyProvider, MAX_VOICE_SPEED, MIN_VOICE_SPEED } from "@/lib/voiceReply/types";

const PLAYBACK_OPTIONS = [
  { key: "enabled", label: "Voice replies", detail: "Speak finalized assistant replies." },
  { key: "boothSpeechEnabled", label: "Booth speech", detail: "Speak phone-booth messages." },
  { key: "boothEffectsEnabled", label: "Booth sound effects", detail: "Play dialing, ringing, and keypad sounds." },
] as const;

export type OfficeAudioSettingsProps = {
  loaded: boolean;
  preference: StudioVoiceRepliesPreference;
  saveError: string | null;
  isSpeechAllowed: (kind: SpeechPlaybackKind) => boolean;
  voiceId: string | null;
  onChange: (patch: StudioVoiceRepliesPreferencePatch) => void;
  onVoiceChange: (voiceId: string | null) => void;
  onPreview: (text: string) => Promise<string | null>;
  onStopPlayback: () => void;
};

export function OfficeAudioSettings({
  loaded, preference, saveError, voiceId, onChange, onVoiceChange, onPreview, onStopPlayback,
}: OfficeAudioSettingsProps) {
  const { provider, speed } = preference;
  const [localVoices, setLocalVoices] = useState(getLocalSpeechVoices);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewId = useRef(0);
  const activePreview = useRef(false);
  const canPreview = loaded && (preference.enabled || preference.boothSpeechEnabled);
  const localVoiceUnavailable = provider === "local" && (
    localVoices.length === 0 || (voiceId !== null && !localVoices.some((voice) => voice.voiceURI === voiceId))
  );
  const elevenLabsVoice = CURATED_ELEVENLABS_VOICES.find((voice) => voice.id === voiceId);

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const updateVoices = () => setLocalVoices(getLocalSpeechVoices());
    synth.addEventListener("voiceschanged", updateVoices);
    updateVoices();
    return () => synth.removeEventListener("voiceschanged", updateVoices);
  }, []);

  useEffect(() => () => {
    previewId.current += 1;
    if (activePreview.current) onStopPlayback();
  }, [onStopPlayback]);

  const stopPreview = () => {
    previewId.current += 1;
    setPreviewing(false);
    setPreviewError(null);
    if (activePreview.current) onStopPlayback();
    activePreview.current = false;
  };

  const preview = async () => {
    const id = ++previewId.current;
    activePreview.current = true;
    setPreviewing(true);
    setPreviewError(null);
    const error = await onPreview("Hi, how can I help you?");
    if (previewId.current === id) {
      activePreview.current = false;
      setPreviewing(false);
      setPreviewError(error);
    }
  };

  return (
    <>
      {PLAYBACK_OPTIONS.map(({ key, label, detail }) => (
        <div key={key} className="ui-settings-row mt-3 flex items-center gap-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
          <button
            type="button"
            role="switch"
            aria-label={label}
            aria-checked={preference[key]}
            className={`ui-switch ${preference[key] ? "ui-switch--on" : ""}`}
            onClick={() => {
              if (key === "enabled" || key === "boothSpeechEnabled") setPreviewError(null);
              onChange({ [key]: !preference[key] });
            }}
            disabled={!loaded}
          >
            <span className="ui-switch-thumb" />
          </button>
          <div className="flex flex-col">
            <span className="text-[11px] font-medium text-white">{label}</span>
            <span className="text-[10px] text-white/80">{detail}</span>
          </div>
        </div>
      ))}
      <div className="mt-3 space-y-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
        <label className="block text-[11px] font-medium text-white">
          Speech provider
          <select
            value={provider}
            disabled={!loaded}
            onChange={(event) => {
              const next = event.target.value;
              if (isVoiceReplyProvider(next)) {
                stopPreview();
                onChange({ provider: next });
              }
            }}
            className="ui-input mt-1 block w-full"
          >
            <option value="local">On-device voices</option>
            <option value="elevenlabs">ElevenLabs</option>
            <option value="minimax">MiniMax</option>
          </select>
        </label>
        <p className="text-[10px] text-white/75">
          {provider === "local"
            ? "Uses speech voices installed on this device."
            : `With speech enabled, reply or booth text is sent to ${provider === "minimax" ? "MiniMax" : "ElevenLabs"}. Configure its API key on the server.`}
        </p>
        {provider === "local" ? (
          <label className="block text-[11px] font-medium text-white">
            Voice
            <select
              className="ui-input mt-1 block w-full"
              value={voiceId ?? ""}
              disabled={!loaded || localVoices.length === 0}
              onChange={(event) => {
                stopPreview();
                onVoiceChange(event.target.value || null);
              }}
            >
              <option value="">Default on-device voice</option>
              {voiceId && localVoiceUnavailable ? <option value={voiceId}>Unavailable voice</option> : null}
              {localVoices.map((voice) => (
                <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} ({voice.lang})</option>
              ))}
            </select>
            {localVoiceUnavailable ? (
              <span className="mt-1 block text-[10px] text-white/75">
                {localVoices.length ? "Choose an available on-device voice." : "Install an on-device voice in your operating system or browser."}
              </span>
            ) : null}
          </label>
        ) : provider === "minimax" ? (
          <label className="block text-[11px] font-medium text-white">
            MiniMax voice ID
            <input
              type="text"
              value={voiceId ?? ""}
              placeholder="Server default"
              maxLength={256}
              disabled={!loaded}
              className="ui-input mt-1 block w-full"
              onChange={(event) => {
                stopPreview();
                onVoiceChange(event.target.value || null);
              }}
            />
          </label>
        ) : (
          <label className="block text-[11px] font-medium text-white">
            Voice
            <select
              className="ui-input mt-1 block w-full"
              value={voiceId ?? ""}
              disabled={!loaded}
              onChange={(event) => {
                stopPreview();
                onVoiceChange(event.target.value || null);
              }}
            >
              {voiceId && !elevenLabsVoice ? <option value={voiceId}>{voiceId}</option> : null}
              {CURATED_ELEVENLABS_VOICES.map((voice) => (
                <option key={voice.id ?? "default"} value={voice.id ?? ""}>{voice.id ? voice.label : "Server default"}</option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-[11px] font-medium text-white">
          Speed <span className="float-right font-mono text-cyan-200/70">{speed.toFixed(2)}x</span>
          <input
            aria-label="Speech speed"
            type="range"
            min={MIN_VOICE_SPEED}
            max={MAX_VOICE_SPEED}
            step="0.05"
            value={speed}
            disabled={!loaded}
            onChange={(event) => onChange({ speed: Number(event.target.value) })}
            className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-full bg-cyan-500/15 accent-cyan-400"
          />
        </label>
        <button
          type="button"
          disabled={!previewing && (!canPreview || localVoiceUnavailable)}
          className="ui-btn-secondary px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40"
          onClick={previewing ? stopPreview : () => void preview()}
        >
          {previewing ? "Stop preview" : "Preview selected voice"}
        </button>
        {saveError ? <p role="alert" className="text-xs text-amber-200">{saveError}</p> : null}
        {previewError ? <p role="status" className="text-xs text-amber-200">{previewError}</p> : null}
      </div>
    </>
  );
}

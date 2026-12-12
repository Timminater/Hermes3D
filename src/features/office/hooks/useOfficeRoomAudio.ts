"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { OfficeRoomAudioPreference } from "@/lib/office/stations";

const STORAGE_KEY = "hermes3d.office.roomAudio";
const CHANGE_EVENT = "hermes3d:office-room-audio";
const defaults = { enabled: false, volume: 0.45 };
let volatilePreference = "";

const read = () => {
  try { return volatilePreference || (window.localStorage.getItem(STORAGE_KEY) ?? ""); }
  catch { return volatilePreference; }
};

const subscribe = (notify: () => void) => {
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key === STORAGE_KEY) notify();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(CHANGE_EVENT, notify);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(CHANGE_EVENT, notify);
  };
};

const normalize = (value: string): OfficeRoomAudioPreference => {
  try {
    const parsed: Partial<OfficeRoomAudioPreference> | null = JSON.parse(value);
    return {
      enabled: parsed?.enabled === true,
      volume: typeof parsed?.volume === "number" && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume)) : defaults.volume,
    };
  } catch { return defaults; }
};

const update = (patch: Partial<OfficeRoomAudioPreference>) => {
  const next = JSON.stringify({ ...normalize(read()), ...patch });
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
    volatilePreference = "";
  } catch { volatilePreference = next; }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

export function useOfficeRoomAudio() {
  const stored = useSyncExternalStore(subscribe, read, () => "");
  return { preference: useMemo(() => normalize(stored), [stored]), update };
}

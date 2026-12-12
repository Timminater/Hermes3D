import { useSyncExternalStore } from "react";

const STORAGE_KEY = "hermes-office-reduced-motion-v1";
const CHANGE_EVENT = "hermes-office-motion-change";
const MEDIA_QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(MEDIA_QUERY);
  media.addEventListener("change", onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    media.removeEventListener("change", onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

let memoryPreference: boolean | undefined;
function getSnapshot() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "true" || value === "false") return value === "true";
  } catch {
    // Use the preference from this tab if browser storage is unavailable.
  }
  return memoryPreference ?? window.matchMedia(MEDIA_QUERY).matches;
}

function setReducedMotion(reduced: boolean) {
  memoryPreference = reduced;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(reduced));
  } catch {
    // The preference still applies in this tab.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useOfficeReducedMotion() {
  return [useSyncExternalStore(subscribe, getSnapshot, () => false), setReducedMotion] as const;
}

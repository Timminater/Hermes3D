"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

const STORAGE_NAMESPACE = "hermes3d.office.hidden-profiles:";
const CHANGE_EVENT = "hermes3d-office-visibility";
const EMPTY_HIDDEN = new Set<string>();

function parseHiddenProfiles(stored: string | null): ReadonlySet<string> {
  if (!stored) return EMPTY_HIDDEN;
  try {
    const ids: unknown = JSON.parse(stored);
    if (Array.isArray(ids)) {
      return new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0));
    }
  } catch {
    // Invalid local preferences leave profiles visible.
  }
  return EMPTY_HIDDEN;
}

function readServerSnapshot() {
  return null;
}

export function useOfficeProfileVisibility(gatewayUrl: string) {
  const gatewayKey = gatewayUrl.trim();
  const storageKey = gatewayKey ? STORAGE_NAMESPACE + gatewayKey : null;
  const subscribe = useCallback((onChange: () => void) => {
    if (!storageKey) return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) onChange();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(CHANGE_EVENT, onChange);
    };
  }, [storageKey]);

  const readSnapshot = useCallback(() => {
    if (!storageKey) return null;
    try {
      return window.localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }, [storageKey]);

  const stored = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  const hiddenProfileIds = useMemo(() => parseHiddenProfiles(stored), [stored]);

  const setProfileVisible = useCallback((id: string, visible: boolean): boolean => {
    if (!storageKey) return false;
    try {
      const next = new Set(parseHiddenProfiles(window.localStorage.getItem(storageKey)));
      if (visible) next.delete(id);
      else next.add(id);
      if (next.size) window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      else window.localStorage.removeItem(storageKey);
      window.dispatchEvent(new Event(CHANGE_EVENT));
      return true;
    } catch {
      return false;
    }
  }, [storageKey]);

  return { hiddenProfileIds, setProfileVisible };
}

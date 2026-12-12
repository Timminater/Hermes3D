"use client";

import { useSyncExternalStore } from "react";

export const OFFICE_THEME_OPTIONS = [
  { id: "classic", label: "Classic" },
  { id: "forest-lodge", label: "Forest lodge" },
] as const;

export type OfficeTheme = (typeof OFFICE_THEME_OPTIONS)[number]["id"];

const DEFAULT_THEME: OfficeTheme = "classic";
const STORAGE_KEY = "hermes-office-theme-v1";
const listeners = new Set<() => void>();
let tabPreference: OfficeTheme | undefined;

function getSnapshot(): OfficeTheme {
  if (tabPreference) return tabPreference;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return OFFICE_THEME_OPTIONS.find(({ id }) => id === stored)?.id ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setOfficeTheme(theme: OfficeTheme) {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
    tabPreference = undefined;
  } catch {
    tabPreference = theme;
  }
  listeners.forEach((onChange) => onChange());
}

export function useOfficeTheme() {
  return [useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_THEME), setOfficeTheme] as const;
}

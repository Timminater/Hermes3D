"use client";

import { useCallback, useSyncExternalStore } from "react";

const MOBILE_CHAT_QUERY = "(max-width: 767px), (max-width: 1023px) and (pointer: coarse)";

const getMobile = () => window.matchMedia?.(MOBILE_CHAT_QUERY).matches ?? false;
const getServerMobile = () => false;

function subscribeToMobile(change: () => void) {
  const query = window.matchMedia?.(MOBILE_CHAT_QUERY);
  query?.addEventListener("change", change);
  return () => query?.removeEventListener("change", change);
}

export function useMobileChatMode() {
  return useSyncExternalStore(subscribeToMobile, getMobile, getServerMobile);
}

/** Anchor a mobile chat shell inside the part of the screen above the keyboard. */
export function useMobileChatViewport(active: boolean) {
  return useCallback((element: HTMLDivElement | null) => {
    const viewport = window.visualViewport;
    if (!active || !element || !viewport) return;

    const clear = () => {
      element.style.removeProperty("--chat-visible-height");
      element.style.removeProperty("--chat-visible-top");
      delete element.dataset.chatCompact;
    };

    const update = () => {
      // Preserve the browser's normal scroll and layout behavior under pinch zoom.
      if (Math.abs(viewport.scale - 1) > 0.01 || viewport.height <= 0) {
        clear();
        return;
      }
      element.style.setProperty("--chat-visible-height", `${Math.floor(viewport.height)}px`);
      element.style.setProperty("--chat-visible-top", `${Math.max(0, viewport.offsetTop)}px`);
      element.dataset.chatCompact = String(viewport.height < 500);
    };

    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      clear();
    };
  }, [active]);
}

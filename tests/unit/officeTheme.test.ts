import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfficeTheme } from "@/features/office/hooks/useOfficeTheme";

const storageKey = "hermes-office-theme-v1";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(storageKey);
});

describe("3D office theme preference", () => {
  it("falls back to Classic for unknown choices", () => {
    localStorage.setItem(storageKey, "old-theme");
    const { result } = renderHook(useOfficeTheme);
    expect(result.current[0]).toBe("classic");
  });

  it("switches all subscribers immediately and restores the choice after remount", () => {
    const scene = renderHook(useOfficeTheme);
    const settings = renderHook(useOfficeTheme);
    expect(scene.result.current[0]).toBe("classic");
    act(() => settings.result.current[1]("forest-lodge"));
    expect(scene.result.current[0]).toBe("forest-lodge");
    expect(localStorage.getItem(storageKey)).toBe("forest-lodge");
    scene.unmount();
    settings.unmount();

    const restored = renderHook(useOfficeTheme);
    expect(restored.result.current[0]).toBe("forest-lodge");
    act(() => restored.result.current[1]("classic"));
    expect(localStorage.getItem(storageKey)).toBe("classic");
  });

  it("applies a theme for the current tab if a storage write fails", () => {
    localStorage.setItem(storageKey, "classic");
    const { result } = renderHook(useOfficeTheme);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    });
    try {
      act(() => result.current[1]("forest-lodge"));
      expect(result.current[0]).toBe("forest-lodge");
      expect(localStorage.getItem(storageKey)).toBe("classic");
    } finally {
      write.mockRestore();
      act(() => result.current[1]("classic"));
    }
  });
});

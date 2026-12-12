// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveStreamOutput } from "@/features/retro-office/core/streamOutput";
import { startStreamFrameClock } from "@/features/retro-office/systems/streamFrameClock";

describe("resolveStreamOutput", () => {
  it("requires one explicit opt-in", () => {
    expect(resolveStreamOutput({ fps: "60" })).toBeNull();
    expect(resolveStreamOutput({ stream: "true" })).toBeNull();
    expect(resolveStreamOutput({ stream: ["1", "0"] })).toBeNull();
    expect(resolveStreamOutput({ stream: "1", fps: " ", dpr: "Infinity" })).toEqual({
      fps: 30, dpr: 1, shadows: true, camera: "overview",
    });
  });

  it("selects the speaker camera only for an explicitly enabled stream", () => {
    expect(resolveStreamOutput({ camera: "SPEAKER" })).toBeNull();
    expect(resolveStreamOutput({ stream: "1", camera: "SPEAKER" })?.camera).toBe("speaker");
    expect(resolveStreamOutput({ stream: "1", camera: ["SPEAKER", "ORBIT"] })?.camera).toBe("overview");
  });

  it("bounds the render settings", () => {
    expect(resolveStreamOutput({ stream: "1", fps: "240", dpr: "0.1", shadows: "0", camera: "ORBIT" })).toEqual({
      fps: 60, dpr: 0.5, shadows: false, camera: "orbit",
    });
    expect(resolveStreamOutput({ stream: "1", fps: "-10", dpr: "10" })).toMatchObject({ fps: 1, dpr: 2 });
  });
});

function mountClock(advanceFrame = () => {}) {
  const canvas = document.createElement("canvas");
  const render = vi.fn();
  const getRenderTarget = vi.fn<() => object | null>(() => null);
  const isContextLost = vi.fn(() => false);
  const renderer = { domElement: canvas, render, getRenderTarget, getContext: () => ({ isContextLost }) };
  const advance = vi.fn<(elapsed: number, runGlobalEffects: boolean) => void>(advanceFrame);
  const onError = vi.fn();
  const dispose = startStreamFrameClock({
    renderer: renderer as unknown as Parameters<typeof startStreamFrameClock>[0]["renderer"],
    advance, fps: 10, dpr: 1, onError,
  });
  return { advance, canvas, dispose, getRenderTarget, isContextLost, onError, originalRender: render, renderer };
}

const startFakeTimers = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  return vi.spyOn(document, "hidden", "get").mockReturnValue(false);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("stream frame clock", () => {
  it("counts successful on-screen renders once per advance and ignores other renderer work", () => {
    startFakeTimers();
    const clock = mountClock();
    try {
      clock.renderer.render();
      vi.advanceTimersByTime(200);
      expect(clock.advance).toHaveBeenCalledTimes(3);
      expect(window.__hermes3dStream?.frames).toBe(0);
      clock.advance.mockImplementation(() => {
        clock.getRenderTarget.mockReturnValueOnce({});
        clock.renderer.render();
      });
      vi.advanceTimersByTime(100);
      expect(window.__hermes3dStream?.frames).toBe(0);
      clock.advance.mockImplementation(() => {
        clock.renderer.render();
        clock.renderer.render();
      });
      vi.advanceTimersByTime(100);
      expect(window.__hermes3dStream?.frames).toBe(1);
      expect(clock.advance).toHaveBeenLastCalledWith(0.5, false);
    } finally {
      clock.dispose();
    }
    expect(clock.renderer.render).toBe(clock.originalRender);
    expect(window.__hermes3dStream).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops for visibility, lifecycle, pause, or context loss and resumes one clock", () => {
    const hidden = startFakeTimers();
    const clock = mountClock();
    const visibility = () => document.dispatchEvent(new Event("visibilitychange"));
    const key = () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
    try {
      vi.advanceTimersByTime(100);
      expect(clock.advance).toHaveBeenCalledTimes(2);
      hidden.mockReturnValue(true);
      visibility();
      vi.advanceTimersByTime(5000);
      expect(clock.advance).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);

      hidden.mockReturnValue(false);
      visibility();
      visibility();
      vi.advanceTimersByTime(10);
      expect(clock.advance).toHaveBeenCalledTimes(3);
      expect(clock.advance.mock.lastCall?.[0]).toBeCloseTo(0.3);
      expect(vi.getTimerCount()).toBe(1);

      window.dispatchEvent(new Event("pagehide"));
      expect(vi.getTimerCount()).toBe(0);
      window.dispatchEvent(new Event("pageshow"));
      expect(vi.getTimerCount()).toBe(1);
      key();
      expect(vi.getTimerCount()).toBe(0);

      clock.isContextLost.mockReturnValue(true);
      const contextLost = new Event("webglcontextlost", { cancelable: true });
      clock.canvas.dispatchEvent(contextLost);
      expect(contextLost.defaultPrevented).toBe(true);
      expect(window.__hermes3dStream?.state).toBe("context-lost");
      clock.isContextLost.mockReturnValue(false);
      clock.canvas.dispatchEvent(new Event("webglcontextrestored"));
      expect(window.__hermes3dStream?.state).toBe("paused");
      expect(vi.getTimerCount()).toBe(0);
      key();
      vi.advanceTimersByTime(100);
      expect(clock.advance).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      clock.dispose();
    }
  });

  it("stops and reports advance failures for bounded renderer recovery", () => {
    startFakeTimers();
    const failure = new Error("Renderer failed");
    const clock = mountClock(() => { throw failure; });
    try {
      vi.advanceTimersByTime(5000);
      expect(clock.advance).toHaveBeenCalledTimes(1);
      expect(clock.onError).toHaveBeenCalledWith(failure);
      expect(window.__hermes3dStream?.state).toBe("failed");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      clock.dispose();
    }
  });
});

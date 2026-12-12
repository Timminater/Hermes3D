import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebGLRenderer } from "three";
import { startOfficeRenderBenchmark } from "@/features/retro-office/systems/officeRenderBenchmark";

function fixture() {
  const canvas = document.createElement("canvas");
  const originalRender = vi.fn();
  const context = {
    getExtension: () => null,
    getParameter: () => "Fixture WebGL",
    isContextLost: vi.fn(() => false),
  };
  const getRenderTarget = vi.fn<() => object | null>(() => null);
  const renderer = { domElement: canvas, render: originalRender, getRenderTarget, getContext: () => context };
  let before = () => {};
  let after = () => {};
  const removeBefore = vi.fn();
  const removeAfter = vi.fn();
  const dispose = startOfficeRenderBenchmark({
    renderer: renderer as unknown as WebGLRenderer,
    preset: "low",
    agentCount: 3,
    registerBeforeFrame: (callback) => {
      before = callback;
      return removeBefore;
    },
    registerAfterFrame: (callback) => {
      after = callback;
      return removeAfter;
    },
  });
  return { canvas, originalRender, renderer, getRenderTarget, context, dispose, removeBefore, removeAfter,
    before: () => before(), after: () => after(),
    probe: window.__hermes3dOfficeBenchmark!,
  };
}

describe("office renderer measurement", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.__hermes3dOfficeBenchmark;
  });

  it("counts successful canvas renders once per completed renderer loop", () => {
    let now = 100;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const room = fixture();
    room.probe.begin();
    room.renderer.render(); // Renderer work outside an office frame.
    room.before();
    room.after(); // No renderer work during this frame.
    room.getRenderTarget.mockReturnValueOnce({});
    room.before();
    room.renderer.render(); // Offscreen pass.
    room.after();
    expect(room.probe.read().frames).toBe(0);

    room.before();
    room.originalRender.mockImplementationOnce(() => { throw new Error("Render error"); });
    expect(() => room.renderer.render()).toThrow("Render error");
    room.after();
    expect(room.probe.read().frames).toBe(0);

    for (const timestamp of [120, 150, 170]) {
      now = timestamp;
      room.before();
      room.renderer.render();
      room.renderer.render();
      room.after();
    }
    now = 190;
    expect(room.probe.finish()).toMatchObject({ renderCount: 3, elapsedMs: 90, medianFrameMs: 25 });
    expect(room.probe.read()).toMatchObject({ preset: "low", agentCount: 3, frames: 3 });
    room.dispose();
    expect(room.renderer.render).toBe(room.originalRender);
    expect(room.removeBefore).toHaveBeenCalledOnce();
    expect(room.removeAfter).toHaveBeenCalledOnce();
    expect(window.__hermes3dOfficeBenchmark).toBeUndefined();
  });

  it("records context loss and visibility changes and excludes lost-context renders", () => {
    const room = fixture();
    room.probe.begin();
    room.context.isContextLost.mockReturnValue(true);
    room.canvas.dispatchEvent(new Event("webglcontextlost"));
    document.dispatchEvent(new Event("visibilitychange"));
    room.before();
    room.renderer.render();
    room.after();
    expect(room.probe.finish()).toMatchObject({
      renderCount: 0, medianFrameMs: null, contextLosses: 1, visibilityChanges: 1,
    });
    room.dispose();
  });
});

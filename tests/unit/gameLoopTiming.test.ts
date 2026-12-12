import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { consumeGameLoopSteps, GameLoop } from "@/features/retro-office/systems/sceneRuntime";

let stepFrame: (delta: number) => void;
vi.mock("@react-three/fiber", () => ({
  useFrame: (frame: (state: unknown, delta: number) => void) => {
    stepFrame = (delta) => frame({}, delta);
  },
}));

describe("GameLoop timing", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps simulation speed consistent when rendered at 15 FPS", () => {
    let accumulator = 0;
    let steps = 0;

    for (let render = 0; render < 15; render += 1) {
      const next = consumeGameLoopSteps(accumulator, 1 / 15);
      accumulator = next.remainder;
      steps += next.steps;
    }

    expect(steps).toBe(60);
  });

  it("pauses a hidden tab and discards the paused time on return", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const tick = vi.fn();
    render(createElement(GameLoop, { tick }));

    stepFrame(1 / 60);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    stepFrame(1);
    expect(tick).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    stepFrame(10);
    expect(tick).toHaveBeenCalledTimes(1);
    stepFrame(1 / 60);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it("tick advances follow the explicit stream clock in a hidden tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const tick = vi.fn();
    render(createElement(GameLoop, { tick, pauseWhenHidden: false }));

    stepFrame(1 / 15);
    expect(tick).toHaveBeenCalledTimes(4);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GRAPHICS_QUALITY_STORAGE_KEY,
  getGraphicsQualityConfig,
  resolveAutomaticGraphicsQuality,
  resolveInitialGraphicsQuality,
  resolveRenderDpr,
  saveGraphicsQuality,
} from "@/features/retro-office/core/graphicsQuality";

const desktop = {
  viewportWidth: 1440,
  coarsePointer: false,
  softwareRenderer: false,
};

describe("3D graphics quality", () => {
  afterEach(() => {
    window.localStorage.removeItem(GRAPHICS_QUALITY_STORAGE_KEY);
    vi.restoreAllMocks();
  });

  it("uses Low for software rendering or constrained narrow viewports", () => {
    expect(resolveAutomaticGraphicsQuality({ ...desktop, softwareRenderer: true })).toBe("low");
    expect(resolveAutomaticGraphicsQuality({
      ...desktop,
      viewportWidth: 768,
      coarsePointer: true,
    })).toBe("low");
    expect(resolveAutomaticGraphicsQuality({
      ...desktop,
      viewportWidth: 768,
      deviceMemory: 4,
    })).toBe("low");
  });

  it("keeps Balanced for wide viewports and for narrow viewports without a known constraint", () => {
    expect(resolveAutomaticGraphicsQuality({ ...desktop, deviceMemory: 4 })).toBe("balanced");
    expect(resolveAutomaticGraphicsQuality({ ...desktop, coarsePointer: true })).toBe("balanced");
    expect(resolveAutomaticGraphicsQuality({ ...desktop, viewportWidth: 420 })).toBe("balanced");
  });

  it("loads a manual choice without creating a graphics probe", () => {
    const probe = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    saveGraphicsQuality("ultra");

    expect(resolveInitialGraphicsQuality()).toBe("ultra");
    expect(probe).not.toHaveBeenCalled();
  });

  it("turns off decorative particles, shadows and effects in Low", () => {
    expect(getGraphicsQualityConfig("low")).toMatchObject({
      decorativeParticles: false,
      shadows: false,
      postProcessing: false,
      maxDpr: 1,
    });
    expect(getGraphicsQualityConfig("balanced")).toMatchObject({
      decorativeParticles: true,
      smaa: true,
    });
  });

  it("bounds the render DPR and handles unavailable device DPR", () => {
    expect(resolveRenderDpr(3, 1)).toBe(1);
    expect(resolveRenderDpr(1.25, 2)).toBe(1.25);
    expect(resolveRenderDpr(0.5, 2)).toBe(0.75);
    expect(resolveRenderDpr(Number.NaN, 2)).toBe(1);
  });
});

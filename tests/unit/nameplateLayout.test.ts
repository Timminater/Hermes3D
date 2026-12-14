import { describe, expect, it } from "vitest";
import { placeNameplate } from "@/features/retro-office/core/nameplateLayout";

describe("3D agent nameplate placement", () => {
  it("keeps labels beside each other when their bounds have enough space", () => {
    const bounds = { left: 60, right: 110, top: 100, bottom: 122 };
    const placed = [{ left: 10, right: 57, top: 100, bottom: 122 }];
    expect(placeNameplate(bounds, placed, 66)).toBe(0);
  });

  it("clears multiple adjacent labels without drifting horizontally", () => {
    const bounds = { left: 40, right: 120, top: 140, bottom: 162 };
    const placed = [
      { left: 20, right: 100, top: 106, bottom: 128 },
      { left: 80, right: 140, top: 140, bottom: 162 },
    ];
    expect(placeNameplate(bounds, placed, 66)).toBe(59);
    expect(bounds).toEqual({ left: 40, right: 120, top: 81, bottom: 103 });
  });

  it("leaves a label hidden when the next row is offscreen or too far from the agent", () => {
    const placed = [{ left: 15, right: 95, top: 18, bottom: 40 }];
    expect(placeNameplate({ ...placed[0] }, placed, 66)).toBeNull();

    const lower = { ...placed[0], top: 100, bottom: 122 };
    expect(placeNameplate({ ...lower }, [lower], 24)).toBeNull();
  });
});

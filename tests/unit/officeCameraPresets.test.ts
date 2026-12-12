import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { CANVAS_H, CANVAS_W, SCALE } from "@/features/retro-office/core/constants";
import { COURTYARD_ZONES } from "@/features/retro-office/core/courtyardLayout";
import { toWorld } from "@/features/retro-office/core/geometry";
import { buildDepartmentWing } from "@/features/retro-office/core/departmentRoomGeometry";
import { buildDepartmentRoomPlan } from "@/features/retro-office/core/departmentRooms";
import { computeOverviewCameraPosition, fitOfficeCameraFrame, resolveOfficeCameraPreset, SCENE_CAMERA_FOV } from "@/features/retro-office/systems/cameraLighting";

describe("office camera presets", () => {
  const overviewTarget = toWorld(900, 360);
  const overview = {
    target: overviewTarget,
    pos: computeOverviewCameraPosition(overviewTarget, 56),
    zoom: 56,
  };

  it("uses the established Standard camera positions", () => {
    expect(resolveOfficeCameraPreset("frontDesk", "standard", overview)).toEqual({
      target: [-3, 0, -2],
      pos: [-2, 8, 4],
      zoom: 70,
    });
    expect(resolveOfficeCameraPreset("lounge", "standard", overview)).toEqual({
      target: [5, 0, -3],
      pos: [7, 7, -5],
      zoom: 62,
    });
  });

  it.each([
    ["frontDesk", "work"],
    ["lounge", "lounge"],
  ] as const)("turns the Courtyard %s location into world coordinates in the %s zone", (key, zone) => {
    const { target, pos } = resolveOfficeCameraPreset(key, "courtyard", overview);
    const x = target[0] / SCALE + CANVAS_W / 2;
    const y = target[2] / SCALE + CANVAS_H / 2;
    const bounds = COURTYARD_ZONES[zone];
    expect(x).toBeGreaterThan(bounds.x);
    expect(x).toBeLessThan(bounds.x + bounds.w);
    expect(y).toBeGreaterThan(bounds.y);
    expect(y).toBeLessThan(bounds.y + bounds.h);
    expect(pos[1]).toBeGreaterThan(target[1]);
  });

  it("returns Courtyard to the current local or district overview", () => {
    expect(resolveOfficeCameraPreset("overview", "courtyard", overview)).toBe(overview);
    const district = { target: toWorld(900, 900), pos: [14, 16, 18] as [number, number, number], zoom: 34 };
    expect(resolveOfficeCameraPreset("overview", "courtyard", district)).toBe(district);
  });

  it.each([966 / 645, 390 / 844, 320 / 970])("fits both departments and HQ in the overview at aspect %f", (aspect) => {
    const wing = buildDepartmentWing(buildDepartmentRoomPlan({ revision: 1, members: [], departments: [
      { id: "support", name: "Support", leadId: null },
      { id: "engineering", name: "Engineering", leadId: null },
    ] }));
    const min = toWorld(0, 0);
    const max = toWorld(wing.floor.x + wing.floor.w, wing.floor.y + wing.floor.h);
    max[1] = 2.5;
    const fitted = fitOfficeCameraFrame({ min, max }, aspect);
    const camera = new PerspectiveCamera(SCENE_CAMERA_FOV, aspect, 0.3, 500);
    camera.position.set(...fitted.pos);
    camera.lookAt(...fitted.target);
    camera.updateMatrixWorld();
    for (const x of [min[0], max[0]]) {
      for (const y of [min[1], max[1]]) {
        for (const z of [min[2], max[2]]) {
          const projected = new Vector3(x, y, z).project(camera);
          expect(Math.abs(projected.x)).toBeLessThan(0.9);
          expect(Math.abs(projected.y)).toBeLessThan(0.82);
        }
      }
    }
    expect(resolveOfficeCameraPreset("overview", "departments", fitted)).toBe(fitted);
  });
});

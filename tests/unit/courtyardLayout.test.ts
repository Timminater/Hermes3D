// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCourtyardNavGrid,
  canPlaceInCourtyard,
  COURTYARD_POOL,
  COURTYARD_ROAM_POINTS,
  COURTYARD_SPAWN_POINTS,
  COURTYARD_WALLS,
  COURTYARD_ZONES,
  createCourtyardFurniture,
  getCourtyardApproach,
  getCourtyardServerTarget,
} from "@/features/retro-office/core/courtyardLayout";
import {
  courtyardFurnitureNamespace,
  loadCourtyardDeskAssignments,
  loadCourtyardFurniture,
  loadOfficeLayout,
  saveCourtyardDeskAssignments,
  saveOfficeLayout,
} from "@/features/retro-office/core/courtyardPersistence";
import { materializeDefaults } from "@/features/retro-office/core/furnitureDefaults";
import {
  astar,
  getDeskLocations,
  getGymWorkoutLocations,
  getQaLabStations,
  isNavPointFree,
} from "@/features/retro-office/core/navigation";
import { loadFurniture, saveFurniture } from "@/features/retro-office/core/persistence";

afterEach(() => localStorage.clear());

describe("Courtyard office", () => {
  it("uses different placements while keeping the interactive Standard office stations", () => {
    const standard = materializeDefaults();
    const courtyard = createCourtyardFurniture();
    expect(courtyard).not.toEqual(standard);
    expect(new Set(courtyard.map(({ _uid }) => _uid)).size).toBe(courtyard.length);
    for (const type of [
      "desk_cubicle", "computer", "round_table", "server_rack", "server_terminal",
      "qa_terminal", "device_rack", "test_bench", "kanban_board", "atm", "phone_booth",
      "sms_booth", "jukebox", "pingpong", "treadmill",
    ]) {
      expect(courtyard.some((item) => item.type === type), type).toBe(true);
    }
    for (const item of courtyard) {
      expect(canPlaceInCourtyard(item), item._uid).toBe(true);
    }
  });

  it("provides routes that cross between work, lounge, gym, and the walkable garden deck", () => {
    const furniture = createCourtyardFurniture();
    const grid = buildCourtyardNavGrid(furniture);
    const origin = COURTYARD_SPAWN_POINTS[0];
    const destinations = [
      ...COURTYARD_ROAM_POINTS.slice(1),
      ...getDeskLocations(furniture),
      ...getGymWorkoutLocations(furniture).map((point) => getCourtyardApproach(grid, point)),
      ...getQaLabStations(furniture).map((point) => getCourtyardApproach(grid, point)),
      getCourtyardServerTarget(furniture, grid),
    ];
    for (const destination of destinations) {
      expect(isNavPointFree(grid, destination.x, destination.y), JSON.stringify(destination)).toBe(true);
      const path = astar(origin.x, origin.y, destination.x, destination.y, grid);
      expect(path.at(-1), JSON.stringify(destination)).toEqual({ x: destination.x, y: destination.y });
      expect(path.every(({ x, y }) => isNavPointFree(grid, x, y))).toBe(true);
      expect(path.every(({ y }) => y >= COURTYARD_ZONES.work.y && y < 690)).toBe(true);
    }
    const blockedCorner = COURTYARD_WALLS.find(({ x }) => x === 777)!;
    expect(isNavPointFree(grid, blockedCorner.x, blockedCorner.y + 100)).toBe(false);
    expect(isNavPointFree(grid, 780, 612)).toBe(true);
    expect(isNavPointFree(grid, COURTYARD_POOL.x + 100, COURTYARD_POOL.y + 40)).toBe(false);
  });

  it("keeps furniture inside the Courtyard and out of the pool, planters and walls", () => {
    const plant = { _uid: "user-plant", type: "plant", x: 334, y: 58 };
    expect(canPlaceInCourtyard(plant)).toBe(true);
    expect(canPlaceInCourtyard({ ...plant, x: 1390, y: 470 })).toBe(false);
    expect(canPlaceInCourtyard({ ...plant, x: 1240, y: 416 })).toBe(false);
    expect(canPlaceInCourtyard({ ...plant, y: 1120 })).toBe(false);
    expect(canPlaceInCourtyard({ ...plant, x: 770, y: 246 })).toBe(false);
    expect(canPlaceInCourtyard({ ...plant, x: 770, y: 545 })).toBe(true);
  });

  it("keeps layout choice, furniture, and desk links local with independent persisted furniture", () => {
    const namespace = "hermes";
    expect(loadOfficeLayout()).toBe("standard");
    const standard = materializeDefaults().slice(0, 3);
    const courtyard = createCourtyardFurniture().slice(0, 2);
    saveFurniture(standard, namespace);
    expect(loadCourtyardFurniture(namespace)).toEqual(createCourtyardFurniture());
    saveOfficeLayout("courtyard");
    expect(loadOfficeLayout()).toBe("courtyard");
    saveFurniture(courtyard, courtyardFurnitureNamespace(namespace));
    saveCourtyardDeskAssignments(namespace, { [courtyard[0]._uid]: "operator" });
    saveOfficeLayout("standard");
    expect(loadOfficeLayout()).toBe("standard");
    expect(loadFurniture(namespace)).toEqual(standard);
    expect(loadCourtyardFurniture(namespace)).toEqual(courtyard);
    expect(loadCourtyardDeskAssignments(namespace)).toEqual({ [courtyard[0]._uid]: "operator" });
    expect(loadCourtyardDeskAssignments("other")).toEqual({});
    saveFurniture([], courtyardFurnitureNamespace(namespace));
    expect(loadCourtyardFurniture(namespace)).toEqual([]);
  });
});

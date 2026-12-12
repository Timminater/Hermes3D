import { describe, expect, it } from "vitest";
import type { OfficeOrganization, OrganizationMember } from "@/features/office/organization/organizationState";
import { buildDepartmentWing, DEPARTMENT_WING_ENTRANCE, reconcileDepartmentWalk } from "@/features/retro-office/core/departmentRoomGeometry";
import { allocateDepartmentRoomDesks, buildDepartmentRoomPlan } from "@/features/retro-office/core/departmentRooms";
import { materializeDefaults } from "@/features/retro-office/core/furnitureDefaults";
import { SCALE } from "@/features/retro-office/core/constants";
import { toWorld } from "@/features/retro-office/core/geometry";
import { astar, buildNavGrid, getDeskLocations, isNavPointFree } from "@/features/retro-office/core/navigation";
import { buildOfficeGroundsTrees } from "@/features/retro-office/systems/atmosphere";

const member = (agentId: string, departmentId: string | null, role = ""): OrganizationMember => ({
  agentId, departmentId, role, managerId: null,
});

const organization: OfficeOrganization = {
  revision: 1,
  departments: [
    { id: "support", name: "Customer Support", leadId: "support-lead" },
    { id: "engineering", name: "Engineering", leadId: "engineering-lead" },
  ],
  members: [
    member("engineering-lead", "engineering", "Team lead"),
    member("support-lead", "support", "Team lead"),
    member("director", null, " Algemeen directeur "),
    member("reserved", "engineering"),
    ...Array.from({ length: 8 }, (_, index) => member(`engineer-${index}`, "engineering")),
  ],
};

describe("department office plans", () => {
  it("prioritizes team rooms and private offices while respecting saved HQ overflow reservations", () => {
    const plan = buildDepartmentRoomPlan(organization);
    const engineeringRoom = plan.rooms.find((room) => room.kind === "department" && room.departmentId === "engineering")!;
    const engineeringLead = plan.rooms.find((room) => room.kind === "lead" && room.departmentId === "engineering")!;
    const supportLead = plan.rooms.find((room) => room.kind === "lead" && room.departmentId === "support")!;
    const directorRoom = plan.rooms.find((room) => room.kind === "director")!;
    const assignments = {
      "saved-desk": "reserved",
      "saved-director": "director",
      "absent-desk": "offline",
      "deleted-desk": "engineer-0",
      [engineeringRoom.desks[0].id]: "reserve-for-later",
    };
    const result = allocateDepartmentRoomDesks({
      plan,
      agentIds: [...organization.members.filter((entry) => entry.agentId !== "support-lead").map((entry) => entry.agentId), "unaffiliated"],
      assignments,
      overflowDeskIds: ["saved-desk", "saved-director", "absent-desk", "common-1", "common-2"],
    });
    expect(result.assignments).toMatchObject({
      "saved-desk": "reserved",
      [engineeringRoom.desks[0].id]: "reserve-for-later",
      [engineeringLead.desks[0].id]: "engineering-lead",
      [directorRoom.desks[0].id]: "director",
      [engineeringRoom.desks[1].id]: "engineer-0",
      [engineeringRoom.desks[5].id]: "engineer-4",
      "common-1": "engineer-5",
      "common-2": "engineer-6",
    });
    expect(result.assignments[supportLead.desks[0].id]).toBeUndefined();
    expect(result.assignments["saved-director"]).toBeUndefined();
    expect(result.assignments["absent-desk"]).toBeUndefined();
    expect(result.assignments["deleted-desk"]).toBeUndefined();
    expect(assignments["saved-director"]).toBe("director");
    expect(result.overflowAgentIds).toEqual(["engineer-7", "unaffiliated"]);
    expect(new Set(Object.values(result.assignments)).size).toBe(Object.keys(result.assignments).length);
  });

  it("keeps room and desk IDs across organization renames and reordering", () => {
    const renamed = {
      ...organization,
      departments: [...organization.departments].reverse().map((entry) => ({ ...entry, name: `Renamed ${entry.id}` })),
      members: [...organization.members].reverse(),
    };
    const originalPlan = buildDepartmentRoomPlan(organization);
    const renamedPlan = buildDepartmentRoomPlan(renamed);
    expect(renamedPlan.rooms.map(({ id, desks }) => ({ id, desks })))
      .toEqual(originalPlan.rooms.map(({ id, desks }) => ({ id, desks })));
    const agentIds = organization.members.map((entry) => entry.agentId);
    expect(allocateDepartmentRoomDesks({ plan: renamedPlan, agentIds, assignments: {} }))
      .toEqual(allocateDepartmentRoomDesks({ plan: originalPlan, agentIds, assignments: {} }));
  });

  it("connects every department, lead, and director desk to the original office through doorways", () => {
    const wing = buildDepartmentWing(buildDepartmentRoomPlan(organization));
    const grid = buildNavGrid([...materializeDefaults(), ...wing.furniture, ...wing.entranceWalls], [
      { x: 0, y: 0, w: 1800, h: 720 },
      wing.floor,
    ]);
    const hall = { x: 1650, y: 350 };
    for (const seat of getDeskLocations(wing.furniture)) {
      expect(isNavPointFree(grid, seat.x, seat.y), `seat (${seat.x}, ${seat.y})`).toBe(true);
      const path = astar(hall.x, hall.y, seat.x, seat.y, grid);
      expect(path.at(-1)).toEqual(seat);
      expect(path.every(({ x, y }) => isNavPointFree(grid, x, y))).toBe(true);
      expect(path.some(({ x, y }) => x > 1800 && x < 1850 && y > DEPARTMENT_WING_ENTRANCE.north && y < DEPARTMENT_WING_ENTRANCE.south)).toBe(true);
      expect(astar(seat.x, seat.y, hall.x, hall.y, grid).at(-1)).toEqual(hall);
    }
    expect(isNavPointFree(grid, 1875, 800)).toBe(true);
    expect(isNavPointFree(grid, 1700, 800)).toBe(false);
  });

  it("drops positions and destinations from rooms removed by an organization edit", () => {
    const oldWing = buildDepartmentWing(buildDepartmentRoomPlan(organization));
    const shortened = { ...organization, departments: organization.departments.slice(1) };
    const wing = buildDepartmentWing(buildDepartmentRoomPlan(shortened));
    const grid = buildNavGrid([...materializeDefaults(), ...wing.furniture, ...wing.entranceWalls], [
      { x: 0, y: 0, w: 1800, h: 720 },
      wing.floor,
    ]);
    const oldLead = oldWing.rooms.find(({ room }) => room.kind === "lead" && room.departmentId === "engineering")!;
    const oldDesk = oldWing.furniture.find((item) => item._uid === oldLead.room.desks[0].id)!;
    const [oldSeat] = getDeskLocations([oldDesk]);
    const oldWalk = { ...oldSeat, targetX: 1650, targetY: 350, path: [{ x: 1650, y: 350 }], state: "walking" as const };
    expect(reconcileDepartmentWalk(oldWalk, grid)).toBeUndefined();
    const inHq = { x: 1650, y: 350, targetX: oldSeat.x, targetY: oldSeat.y, path: [oldSeat], state: "walking" as const };
    expect(reconcileDepartmentWalk(inHq, grid)).toEqual({ x: 1650, y: 350, targetX: 1650, targetY: 350, path: [], state: "standing" });
    const still = { ...inHq, targetX: 1650, targetY: 350, path: [], state: "standing" as const };
    expect(reconcileDepartmentWalk(still, grid)).toBe(still);
  });

  it("keeps park trees, including their canopies, out of the expanded floor", () => {
    const wing = buildDepartmentWing(buildDepartmentRoomPlan(organization));
    const [centerX, , centerZ] = toWorld(900, 360);
    const grounds = { centerX, centerZ, width: 1800 * SCALE, height: 720 * SCALE };
    const ordinaryTrees = buildOfficeGroundsTrees(grounds);
    const departmentTrees = buildOfficeGroundsTrees({ ...grounds, occupiedFloor: wing.floor });
    const [left, , top] = toWorld(wing.floor.x, wing.floor.y);
    const [right, , bottom] = toWorld(wing.floor.x + wing.floor.w, wing.floor.y + wing.floor.h);
    expect(ordinaryTrees).toHaveLength(18);
    expect(departmentTrees.length).toBeLessThan(ordinaryTrees.length);
    for (const tree of departmentTrees) {
      const { position: [x, , z], scale } = tree;
      const canopy = 1.3 * scale;
      expect(x + canopy < left || x - canopy > right || z + canopy < top || z - canopy > bottom).toBe(true);
      expect(ordinaryTrees).toContainEqual(tree);
    }
  });
});

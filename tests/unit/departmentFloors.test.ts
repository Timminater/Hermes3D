import { describe, expect, it } from "vitest";
import { buildDepartmentFloorViews } from "@/features/office/organization/departmentFloorViews";
import type { OfficeOrganization } from "@/features/office/organization/organizationState";
import { buildDepartmentWing } from "@/features/retro-office/core/departmentRoomGeometry";
import { buildNavGrid, isNavPointFree, getDeskLocations } from "@/features/retro-office/core/navigation";
import type { OfficeAgent } from "@/features/retro-office/core/types";
import { buildDepartmentPixelFloor } from "@/features/pixel-office/map/departmentMap";
import { buildPixelNavGrid, tileCenter } from "@/features/pixel-office/map/navGrid";
import { astar2D } from "@/lib/office/pathfinding";

const organization: OfficeOrganization = {
  revision: 1,
  departments: [
    { id: "support", name: "Support", leadId: "lead" },
    { id: "engineering", name: "Engineering", leadId: null },
  ],
  members: [
    { agentId: "alice", departmentId: "engineering", role: "Engineer", managerId: null },
    { agentId: "bob", departmentId: "support", role: "Support", managerId: null },
  ],
};

const roster = ["alice", "bob", "lead", "unassigned", "remote:observer"].map((id): OfficeAgent => ({
  id, name: id, status: "idle", color: "#77ccaa", item: "globe",
}));

describe("department floor views", () => {
  it("uses the current agents and reservations without mutating the shared office", () => {
    const supportDesk = "office-room:department:support:desk:4";
    const assignments = Object.freeze({ "ground-desk": "alice", [supportDesk]: "bob" });
    const floors = buildDepartmentFloorViews(organization, roster, assignments);
    expect(floors.map(({ name, number, agents }) => ({ name, number, ids: agents.map(({ id }) => id) }))).toEqual([
      { name: "Engineering", number: 1, ids: ["alice"] },
      { name: "Support", number: 2, ids: ["bob", "lead"] },
    ]);
    expect(floors[1].deskByAgentId.get("bob")).toBe(supportDesk);
    expect(floors[1].deskByAgentId.get("lead")).toBe("office-room:lead:support:desk:1");
    expect(assignments).toEqual({ "ground-desk": "alice", [supportDesk]: "bob" });
    expect(roster).toHaveLength(5);
  });

  it("retains floor and desk IDs when a department is renamed and handles missing organization data", () => {
    const original = buildDepartmentFloorViews(organization, roster, {});
    const changed = buildDepartmentFloorViews({
      ...organization,
      departments: [...organization.departments].reverse().map((entry) => ({ ...entry, name: `New ${entry.name}` })),
    }, roster, {});
    expect(changed.map(({ id, deskByAgentId }) => ({ id, deskByAgentId })))
      .toEqual(original.map(({ id, deskByAgentId }) => ({ id, deskByAgentId })));
    expect(buildDepartmentFloorViews(undefined, roster, {})).toEqual([]);
  });

  it("uses a saved department desk before a default room and keeps overflow team members on the floor", () => {
    const additional = Array.from({ length: 10 }, (_, index): OfficeAgent => ({
      ...roster[0], id: `agent-${index}`,
    }));
    const expanded: OfficeOrganization = {
      ...organization,
      members: [...organization.members, ...additional.map(({ id }) => ({
        agentId: id, departmentId: "support", managerId: null, role: "",
      }))],
    };
    const desk = "office-room:department:engineering:desk:1";
    const [engineering, support] = buildDepartmentFloorViews(expanded, [...roster, ...additional], { [desk]: "bob" });
    expect(engineering.deskByAgentId.get("bob")).toBe(desk);
    expect(support.agents.map(({ id }) => id)).not.toContain("bob");
    expect(support.agents).toHaveLength(11);
    expect(support.deskByAgentId.size).toBe(7);
  });

  it("renders the same two rooms and desk IDs in the standalone 2D and 3D floor maps", () => {
    const [floor] = buildDepartmentFloorViews(organization, roster, {});
    const wing = buildDepartmentWing(floor.plan, "floor");
    const pixel = buildDepartmentPixelFloor(floor.plan);
    expect(wing.rooms.map(({ room }) => room.id)).toEqual(pixel.zones.map(({ id }) => id));
    expect(wing.furniture.filter(({ type }) => type === "desk_cubicle").map(({ _uid }) => _uid))
      .toEqual(pixel.desks.map(({ id }) => id));
    expect(wing.entranceWalls).toEqual([]);
    expect(pixel.stations.every(({ kind }) => kind === "wander")).toBe(true);
    const grid = buildNavGrid(wing.furniture, [wing.floor]);
    for (const seat of getDeskLocations(wing.furniture)) expect(isNavPointFree(grid, seat.x, seat.y)).toBe(true);

    const spawn = tileCenter(pixel.spawn.tx, pixel.spawn.ty);
    const pixelGrid = buildPixelNavGrid(pixel);
    for (const desk of pixel.desks) {
      const seat = tileCenter(desk.seatTx, desk.seatTy);
      expect(astar2D(spawn.x, spawn.y, seat.x, seat.y, pixelGrid).length, desk.id).toBeGreaterThan(0);
    }
    for (const { id, tx, ty } of pixel.stations) {
      const stop = tileCenter(tx, ty);
      expect(astar2D(spawn.x, spawn.y, stop.x, stop.y, pixelGrid).length, id).toBeGreaterThan(0);
    }
  });
});

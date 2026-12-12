import { describe, expect, it } from "vitest";

import { MAX_DEPARTMENTS, type OfficeOrganization } from "@/features/office/organization/organizationState";
import { allocatePixelRoomDesks, buildDepartmentPixelMap } from "@/features/pixel-office/map/departmentMap";
import { buildHermesHqMap } from "@/features/pixel-office/map/hermesHqMap";
import { buildPixelNavGrid, tileCenter } from "@/features/pixel-office/map/navGrid";
import { createPixelSimulation } from "@/features/pixel-office/sim/agentSimulation";
import type { PixelAgentInput, PixelOfficeMap } from "@/features/pixel-office/types";
import { buildDepartmentRoomPlan } from "@/features/retro-office/core/departmentRooms";

const organization: OfficeOrganization = {
  revision: 1,
  departments: [
    { id: "design", name: "Design", leadId: "lead" },
    { id: "support", name: "Support", leadId: null },
  ],
  members: [
    { agentId: "director", departmentId: "design", role: "Director", managerId: null },
    { agentId: "lead", departmentId: "design", role: "Lead", managerId: "director" },
    ...Array.from({ length: 7 }, (_, index) => ({
      agentId: `designer-${index}`, departmentId: "design", role: "Designer", managerId: "lead",
    })),
    { agentId: "supporter", departmentId: "support", role: "Support", managerId: null },
  ],
};

const reachableTiles = (map: PixelOfficeMap): Set<number> => {
  const { cols, rows, cells } = buildPixelNavGrid(map);
  const queue = [map.spawn.ty * cols + map.spawn.tx];
  const visited = new Set(queue);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const tile = queue[cursor];
    const x = tile % cols;
    const y = Math.floor(tile / cols);
    const neighbors = [
      ...(x > 0 ? [tile - 1] : []), ...(x < cols - 1 ? [tile + 1] : []),
      ...(y > 0 ? [tile - cols] : []), ...(y < rows - 1 ? [tile + cols] : []),
    ];
    for (const neighbor of neighbors) {
      if (cells[neighbor] || visited.has(neighbor)) continue;
      visited.add(neighbor);
      queue.push(neighbor);
    }
  }
  return visited;
};

describe("pixel department layout", () => {
  it("builds a named, walled room for each department, its lead, and the director", () => {
    const plan = buildDepartmentRoomPlan(organization);
    const map = buildDepartmentPixelMap(plan);
    const byId = new Map(map.zones.map((zone) => [zone.id, zone]));
    expect(plan.rooms.map((room) => byId.get(room.id)?.label)).toEqual([
      "Director's office", "Design", "Design lead office", "Support", "Support lead office",
    ]);
    expect(byId.get("office-room:department:design")?.ty).toBe(byId.get("office-room:lead:design")?.ty);
    expect(byId.get("office-room:department:support")?.ty).toBe(byId.get("office-room:lead:support")?.ty);
    const { cells } = buildPixelNavGrid(map);
    for (const room of plan.rooms) {
      const zone = byId.get(room.id)!;
      const northWall = cells.slice(zone.ty * map.cols + zone.tx, zone.ty * map.cols + zone.tx + zone.tw);
      expect([...northWall].filter((cell) => cell === 0)).toHaveLength(2);
      expect(cells[(zone.ty + zone.th - 1) * map.cols + zone.tx]).toBe(1);
      for (const { id } of room.desks) {
        const seat = map.desks.find((desk) => desk.id === id)!;
        expect(seat.seatTx).toBeGreaterThan(zone.tx);
        expect(seat.seatTx).toBeLessThan(zone.tx + zone.tw - 1);
        expect(seat.seatTy).toBeGreaterThan(zone.ty);
        expect(seat.seatTy).toBeLessThan(zone.ty + zone.th - 1);
      }
    }
  });

  it("keeps all room seats and existing stations reachable at the maximum department count", () => {
    const plan = buildDepartmentRoomPlan({
      revision: 1,
      departments: Array.from({ length: MAX_DEPARTMENTS }, (_, index) => ({
        id: `dept-${index}`, name: `Department ${index}`, leadId: null,
      })),
      members: [],
    });
    const hq = buildHermesHqMap();
    const map = buildDepartmentPixelMap(plan);
    expect(map.ground).toHaveLength(map.rows * map.cols);
    expect(map.desks).toHaveLength(hq.desks.length + plan.rooms.reduce((count, room) => count + room.desks.length, 0));
    expect(map.stations).toEqual(hq.stations);
    const reachable = reachableTiles(map);
    const deskTiles = map.desks.map(({ seatTx, seatTy }) => seatTy * map.cols + seatTx);
    expect(new Set(deskTiles).size).toBe(deskTiles.length);
    expect(deskTiles.filter((tile) => !reachable.has(tile))).toEqual([]);
    expect(map.stations.filter(({ tx, ty }) => !reachable.has(ty * map.cols + tx))).toEqual([]);
  });

  it("routes agents to their own rooms and gives overflow and unassigned agents shared desks", () => {
    const plan = buildDepartmentRoomPlan(organization);
    const agentIds = [...organization.members.map(({ agentId }) => agentId), "unassigned"];
    const assignments = allocatePixelRoomDesks({
      sharedDesks: buildHermesHqMap().desks, plan, agentIds,
      assignments: { "desk-a2": "unassigned", "desk-a3": "lead", "3d-only-desk": "director" },
    });
    const findRoom = (kind: "department" | "lead" | "director", departmentId: string | null) =>
      plan.rooms.find((room) => room.kind === kind && room.departmentId === departmentId)!;
    expect(assignments.get("director")).toBe(findRoom("director", null).desks[0].id);
    expect(assignments.get("lead")).toBe(findRoom("lead", "design").desks[0].id);
    expect(assignments.get("supporter")).toBe(findRoom("department", "support").desks[0].id);
    expect(assignments.get("designer-0")).toBe(findRoom("department", "design").desks[0].id);
    expect(assignments.get("designer-6")).toBe("desk-a1");
    expect(assignments.get("unassigned")).toBe("desk-a2");
    expect(new Set(assignments.values()).size).toBe(agentIds.length);
  });

  it("walks working agents to their assigned seats and keeps hold routing available", () => {
    const plan = buildDepartmentRoomPlan(organization);
    const map = buildDepartmentPixelMap(plan);
    const sim = createPixelSimulation(map);
    const input: PixelAgentInput = {
      id: "lead", name: "Lead", status: "working", color: "#70a291",
      streaming: false, thinking: false, awaitingApproval: false, dancing: false,
      hold: null, standup: false,
    };
    const roomDeskByAgentId = allocatePixelRoomDesks({ sharedDesks: buildHermesHqMap().desks, plan, agentIds: [input.id] });
    const deskId = roomDeskByAgentId.get(input.id);
    const seat = map.desks.find((desk) => desk.id === deskId)!;
    let nowMs = 0;
    const tick = (hold: PixelAgentInput["hold"]) => sim.tick({
      inputs: [{ ...input, hold }], dtMs: 100, nowMs: nowMs += 100,
      cleaningActive: false, roomDeskByAgentId,
    })[0];
    for (let step = 0; step < 300; step += 1) tick(null);
    expect(tick(null)).toMatchObject({
      ...tileCenter(seat.seatTx, seat.seatTy), activity: "sitting_desk", deskId,
    });
    for (let step = 0; step < 300; step += 1) tick("github_desk");
    const station = map.stations.find((candidate) => candidate.kind === "github_desk")!;
    expect(tick("github_desk")).toMatchObject({
      ...tileCenter(station.tx, station.ty), activity: "station", stationId: station.id, deskId,
    });
  });
});

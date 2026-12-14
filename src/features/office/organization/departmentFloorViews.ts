import { isRemoteOfficeAgentId } from "@/features/retro-office/core/district";
import {
  allocateDepartmentRoomDesks,
  buildDepartmentRoomPlan,
  type DepartmentRoomPlan,
} from "@/features/retro-office/core/departmentRooms";
import type { OfficeAgent } from "@/features/retro-office/core/types";
import type { OfficeOrganization } from "./organizationState";

export const GROUND_FLOOR_ID = "ground";

export type DepartmentFloorView = {
  id: string;
  name: string;
  number: number;
  plan: DepartmentRoomPlan;
  agents: OfficeAgent[];
  deskByAgentId: ReadonlyMap<string, string>;
};

/** Project the existing organization and reservations into room-only views. */
export function buildDepartmentFloorViews(
  organization: OfficeOrganization | undefined,
  agents: readonly OfficeAgent[],
  assignments: Readonly<Record<string, string>>,
): DepartmentFloorView[] {
  if (!organization?.departments.length) return [];
  const plan = buildDepartmentRoomPlan(organization);
  const departmentByAgent = new Map(organization.members.map(({ agentId, departmentId }) => [agentId, departmentId]));
  for (const [departmentId, leadId] of plan.leadsByDepartmentId) {
    departmentByAgent.set(leadId, departmentId);
  }

  // An explicit reservation in a department takes precedence over that
  // agent's default department. Leave saved ground-floor reservations intact.
  const reservedFloorByAgent = new Map<string, string>();
  for (const room of plan.rooms) {
    if (!room.departmentId) continue;
    for (const { id } of room.desks) {
      const reservedTo = assignments[id];
      if (reservedTo && !reservedFloorByAgent.has(reservedTo)) reservedFloorByAgent.set(reservedTo, room.departmentId);
    }
  }
  const agentsByDepartment = new Map<string, OfficeAgent[]>();
  for (const agent of agents) {
    if (isRemoteOfficeAgentId(agent.id)) continue;
    const departmentId = reservedFloorByAgent.get(agent.id) ?? departmentByAgent.get(agent.id);
    if (!departmentId) continue;
    const team = agentsByDepartment.get(departmentId) ?? [];
    team.push(agent);
    agentsByDepartment.set(departmentId, team);
  }
  return plan.rooms.filter((room) => room.kind === "department").map((room, index) => {
    const scopedPlan = { ...plan, rooms: plan.rooms.filter(({ departmentId }) => departmentId === room.departmentId) };
    const team = agentsByDepartment.get(room.departmentId!) ?? [];
    const { assignments: floorAssignments } = allocateDepartmentRoomDesks({
      plan: scopedPlan,
      agentIds: team.map(({ id }) => id),
      assignments,
    });
    return {
      id: room.id,
      number: index + 1,
      name: room.name ?? "",
      plan: scopedPlan,
      agents: team,
      deskByAgentId: new Map(Object.entries(floorAssignments).map(([deskId, agentId]) => [agentId, deskId])),
    };
  });
}

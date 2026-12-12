import type { OfficeOrganization } from "@/features/office/organization/organizationState";
import { t } from "@/i18n";

export type DepartmentRoom = {
  id: string;
  kind: "department" | "lead" | "director";
  departmentId: string | null;
  name: string | null;
  desks: { id: string }[];
};

export type DepartmentRoomPlan = {
  rooms: DepartmentRoom[];
  members: OfficeOrganization["members"];
  leadsByDepartmentId: ReadonlyMap<string, string>;
};

const TEAM_DESK_COUNT = 6;
const directorRoles = [
  ["director", "managing director", "directeur", "algemeen directeur", "directie"],
  ["coo", "chief operating officer"],
  ["executive"],
  ["owner", "eigenaar"],
];

export function buildDepartmentRoomPlan(organization?: OfficeOrganization): DepartmentRoomPlan {
  const teams = [...(organization?.departments ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const rooms: DepartmentRoom[] = [{
    id: "office-room:director",
    kind: "director",
    departmentId: null,
    name: null,
    desks: [{ id: "office-room:director:desk:1" }],
  }];
  const leadsByDepartmentId = new Map<string, string>();
  for (const { id, name, leadId } of teams) {
    const teamId = `office-room:department:${id}`;
    const leadRoomId = `office-room:lead:${id}`;
    rooms.push({
      id: teamId, kind: "department", departmentId: id, name,
      desks: Array.from({ length: TEAM_DESK_COUNT }, (_, index) => ({ id: `${teamId}:desk:${index + 1}` })),
    }, {
      id: leadRoomId, kind: "lead", departmentId: id, name,
      desks: [{ id: `${leadRoomId}:desk:1` }],
    });
    if (leadId) leadsByDepartmentId.set(id, leadId);
  }
  return { rooms, members: organization?.members ?? [], leadsByDepartmentId };
}

export function departmentRoomLabel(room: DepartmentRoom): string {
  if (room.kind === "director") return t("Director's office");
  if (room.kind === "lead") return t("{department} lead office", { department: room.name });
  return room.name ?? "";
}

export function allocateDepartmentRoomDesks({ plan, agentIds, assignments, overflowDeskIds = [] }: {
  plan: DepartmentRoomPlan;
  agentIds: readonly string[];
  assignments: Readonly<Record<string, string>>;
  overflowDeskIds?: readonly string[];
}): { assignments: Record<string, string>; overflowAgentIds: string[] } {
  const roomDeskIds = new Set(plan.rooms.flatMap((room) => room.desks.map((desk) => desk.id)));
  const explicitAssignments = Object.entries(assignments);
  const occupiedDesks = new Map(explicitAssignments.filter(([deskId]) => roomDeskIds.has(deskId)));
  const seatedAgents = new Set(occupiedDesks.values());
  const activeIds = new Set(agentIds);
  const membersByDepartment = new Map<string, string[]>();
  const members = plan.members.filter((member) => activeIds.has(member.agentId));
  members.sort((a, b) => a.agentId.localeCompare(b.agentId));
  let directorId: string | undefined;
  let directorRank = Infinity;
  for (const { agentId, departmentId, role } of members) {
    const rank = directorRoles.findIndex((roles) => roles.includes(role.trim().toLowerCase()));
    if (rank >= 0 && rank < directorRank) {
      directorId = agentId;
      directorRank = rank;
    }
    if (departmentId) {
      const roster = membersByDepartment.get(departmentId) ?? [];
      roster.push(agentId);
      membersByDepartment.set(departmentId, roster);
    }
  }

  const assign = (deskId: string, agentId: string | undefined) => {
    if (!agentId || !activeIds.has(agentId) || seatedAgents.has(agentId) || occupiedDesks.has(deskId)) return;
    occupiedDesks.set(deskId, agentId);
    seatedAgents.add(agentId);
  };
  for (const room of plan.rooms) {
    if (room.kind === "director") assign(room.desks[0].id, directorId);
    if (room.kind === "lead" && room.departmentId) {
      assign(room.desks[0].id, plan.leadsByDepartmentId.get(room.departmentId));
    }
  }
  for (const room of plan.rooms) {
    if (room.kind !== "department" || !room.departmentId) continue;
    const freeDesks = room.desks.filter((desk) => !occupiedDesks.has(desk.id));
    const roster = membersByDepartment.get(room.departmentId) ?? [];
    const waiting = roster.filter((agentId) => !seatedAgents.has(agentId));
    freeDesks.forEach(({ id }, index) => assign(id, waiting[index]));
  }
  const sharedDesks = [...new Set(overflowDeskIds)].filter((id) => !roomDeskIds.has(id));
  for (const id of sharedDesks) {
    // HQ reservations stay available when an agent returns to Standard. In
    // department mode they supply a seat for agents without a room seat.
    if (Object.hasOwn(assignments, id)) assign(id, assignments[id]);
  }
  const waiting = [...activeIds].sort().filter((agentId) => !seatedAgents.has(agentId));
  const openSharedDesks = sharedDesks.filter((id) => !Object.hasOwn(assignments, id));
  openSharedDesks.forEach((id, index) => assign(id, waiting[index]));
  return {
    assignments: Object.fromEntries(occupiedDesks),
    overflowAgentIds: waiting.filter((agentId) => !seatedAgents.has(agentId)),
  };
}

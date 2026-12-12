import type { FurnitureItem } from "@/features/retro-office/core/types";
import { getOrganizationMember, type OfficeOrganization } from "./organizationState";

export type OfficeDesk = Pick<FurnitureItem, "_uid" | "x" | "y">;
export type DeskAllocationAgent = { agentId: string; name: string };
export type DeskPlacement = { deskUid: string; deskNumber: number; agentId: string };

export function planDeskAllocation({ desks, agents, assignments, organization }: {
  desks: readonly OfficeDesk[];
  agents: readonly DeskAllocationAgent[];
  assignments: Readonly<Record<string, string>>;
  organization: OfficeOrganization;
}) {
  const desksByPosition = desks.map((desk, index) => ({ ...desk, number: index + 1 }))
    .sort((a, b) => a.y - b.y || a.x - b.x || a._uid.localeCompare(b._uid));
  const openDesks = desksByPosition.filter((desk) => !Object.hasOwn(assignments, desk._uid));
  const occupiedAgentIds = new Set(Object.values(assignments));
  const memberAgents = agents.map((agent) => ({ ...agent, ...getOrganizationMember(organization, agent.agentId) }));
  const departments = [...organization.departments].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const placements: DeskPlacement[] = [];
  const unassigned: string[] = [];
  for (const department of [...departments, null]) {
    const members = memberAgents.filter((member) => member.departmentId === (department?.id ?? null));
    const membersById = new Map(members.map((member) => [member.agentId, member]));
    const existing = desksByPosition.filter((desk) => membersById.has(assignments[desk._uid] ?? ""));
    let teamAnchor = existing.find((desk) => assignments[desk._uid] === department?.leadId) ?? existing[0];
    const roleAnchors = new Map(existing.map((desk) => [membersById.get(assignments[desk._uid])!.role.toLowerCase(), desk]));
    const pending = members.filter((member) => !occupiedAgentIds.has(member.agentId)).sort((a, b) =>
      Number(b.agentId === department?.leadId) - Number(a.agentId === department?.leadId) ||
      a.role.localeCompare(b.role) || a.name.localeCompare(b.name) || a.agentId.localeCompare(b.agentId));
    for (const member of pending) {
      const role = member.role.toLowerCase();
      const anchor = (role && roleAnchors.get(role)) || teamAnchor;
      // The first free desk anchors a new department. Leads go first, and a
      // repeated role chooses the nearest remaining desk to its role's anchor.
      let choice = 0;
      if (anchor) {
        const distance = (desk: OfficeDesk) => (desk.x - anchor.x) ** 2 + (desk.y - anchor.y) ** 2;
        for (let index = 1; index < openDesks.length; index += 1) {
          if (distance(openDesks[index]) < distance(openDesks[choice])) choice = index;
        }
      }
      const [desk] = openDesks.splice(choice, 1);
      if (!desk) {
        unassigned.push(member.agentId);
        continue;
      }
      placements.push({ deskUid: desk._uid, deskNumber: desk.number, agentId: member.agentId });
      if (!teamAnchor) teamAnchor = desk;
      if (role && !roleAnchors.has(role)) roleAnchors.set(role, desk);
    }
  }
  return { placements, unassigned };
}

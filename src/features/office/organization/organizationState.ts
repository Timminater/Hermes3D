export type Department = { id: string; name: string; leadId: string | null };
export type OrganizationMember = {
  agentId: string;
  departmentId: string | null;
  role: string;
  managerId: string | null;
};

export type OfficeOrganization = {
  revision: number;
  departments: Department[];
  members: OrganizationMember[];
};

export const EMPTY_ORGANIZATION: OfficeOrganization = { revision: 0, departments: [], members: [] };
export const MAX_DEPARTMENTS = 100;
export const MAX_ORGANIZATION_MEMBERS = 500;
export const MAX_ORGANIZATION_LABEL = 80;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number) =>
  typeof value === "string" && value.trim().length <= limit ? value.trim() : null;
const id = (value: unknown) => text(value, 160) || null;

export function wouldCreateReportingCycle(members: OrganizationMember[], agentId: string, managerId: string) {
  const managers = new Map(members.map((member) => [member.agentId, member.managerId]));
  const visited = new Set([agentId]);
  for (let current: string | null = managerId; current; current = managers.get(current) ?? null) {
    if (visited.has(current)) return true;
    visited.add(current);
  }
  return false;
}

export function parseOfficeOrganization(value: unknown): OfficeOrganization | null {
  if (!isRecord(value) || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) ||
    value.revision < 0 || !Array.isArray(value.departments) || value.departments.length > MAX_DEPARTMENTS ||
    !Array.isArray(value.members) || value.members.length > MAX_ORGANIZATION_MEMBERS) return null;
  const departments: Department[] = [];
  const departmentIds = new Set<string>();
  const departmentNames = new Set<string>();
  for (const raw of value.departments) {
    if (!isRecord(raw)) return null;
    const departmentId = id(raw.id);
    const name = text(raw.name, MAX_ORGANIZATION_LABEL);
    const leadId = id(raw.leadId);
    if (!departmentId || !name || departmentIds.has(departmentId) || departmentNames.has(name.toLowerCase()) ||
      (raw.leadId !== null && !leadId)) return null;
    departmentIds.add(departmentId);
    departmentNames.add(name.toLowerCase());
    departments.push({ id: departmentId, name, leadId });
  }
  const members: OrganizationMember[] = [];
  const membersById = new Map<string, OrganizationMember>();
  for (const raw of value.members) {
    if (!isRecord(raw)) return null;
    const agentId = id(raw.agentId);
    const departmentId = id(raw.departmentId);
    const role = text(raw.role, MAX_ORGANIZATION_LABEL);
    const managerId = id(raw.managerId);
    if (!agentId || role === null || membersById.has(agentId) ||
      (raw.departmentId !== null && (!departmentId || !departmentIds.has(departmentId))) ||
      (raw.managerId !== null && !managerId)) return null;
    const member = { agentId, departmentId, role, managerId };
    membersById.set(agentId, member);
    members.push(member);
  }
  const resolved = new Set<string>();
  for (const member of members) {
    const path = new Set<string>();
    for (let current: string | null = member.agentId; current && !resolved.has(current);) {
      const target = membersById.get(current);
      if (!target || path.has(current)) return null;
      path.add(current);
      current = target.managerId;
    }
    for (const agentId of path) resolved.add(agentId);
  }
  if (departments.some(({ id: departmentId, leadId }) => leadId &&
    membersById.get(leadId)?.departmentId !== departmentId)) return null;
  return { revision: value.revision, departments, members };
}

export function getDepartmentAgentIds(organization: OfficeOrganization, departmentId: string): ReadonlySet<string> {
  return new Set(organization.members.filter((member) => member.departmentId === departmentId).map((member) => member.agentId));
}

export function getOrganizationMember(organization: OfficeOrganization, agentId: string): OrganizationMember {
  return organization.members.find((member) => member.agentId === agentId) ?? {
    agentId, departmentId: null, role: "", managerId: null,
  };
}

export function updateOrganizationMember(
  organization: OfficeOrganization, agentId: string, patch: Partial<Omit<OrganizationMember, "agentId">>,
): OfficeOrganization {
  const member = { ...getOrganizationMember(organization, agentId), ...patch };
  if (member.managerId && wouldCreateReportingCycle(organization.members, agentId, member.managerId)) return organization;
  const missingManager = member.managerId && !organization.members.some((item) => item.agentId === member.managerId)
    ? [getOrganizationMember(organization, member.managerId)] : [];
  const exists = organization.members.some((item) => item.agentId === agentId);
  return {
    ...organization,
    departments: organization.departments.map((department) =>
      department.leadId === agentId && member.departmentId !== department.id
        ? { ...department, leadId: null } : department),
    members: [
      ...organization.members.map((item) => item.agentId === agentId ? member : item),
      ...(!exists ? [member] : []),
      ...missingManager,
    ],
  };
}

export function removeOrganizationDepartment(organization: OfficeOrganization, departmentId: string): OfficeOrganization {
  return {
    ...organization,
    departments: organization.departments.filter((department) => department.id !== departmentId),
    members: organization.members.map((member) => member.departmentId === departmentId
      ? { ...member, departmentId: null } : member),
  };
}

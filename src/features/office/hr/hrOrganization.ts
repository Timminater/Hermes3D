import { planDeskAllocation, type OfficeDesk } from "@/features/office/organization/deskAllocation";
import {
  getOrganizationMember, MAX_DEPARTMENTS, MAX_ORGANIZATION_LABEL, MAX_ORGANIZATION_MEMBERS,
  parseOfficeOrganization, updateOrganizationMember, type OfficeOrganization,
} from "@/features/office/organization/organizationState";

export const HR_MANAGER_ID = "hr-manager";

export type HrOrganizationEmployee = {
  agentId: string;
  name: string;
  department: string;
  role: string;
  status: "active" | "standby" | "archived";
};

export type HrOrganizationConflict = {
  agentId: string;
  name: string;
  field: "department" | "role" | "department lead";
  studio: string;
  hr: string;
};

function managedEmployees(employees: readonly HrOrganizationEmployee[]) {
  return employees.filter((employee) => employee.status === "active" &&
    (employee.agentId === HR_MANAGER_ID || employee.department.trim() || employee.role.trim()));
}

export function planHrOrganization(organization: OfficeOrganization, employees: readonly HrOrganizationEmployee[],
  { applyHrValues = false, dismissedAgentIds = [] }: { applyHrValues?: boolean; dismissedAgentIds?: readonly string[] } = {}) {
  let next = organization;
  const conflicts: HrOrganizationConflict[] = [];
  const blocked: HrOrganizationEmployee[] = [];
  const managed = managedEmployees(employees);
  const names = new Map(employees.map((employee) => [employee.agentId, employee.name]));
  const dismissed = new Set(dismissedAgentIds.filter((agentId) => !names.has(agentId)));
  if (organization.members.some(({ agentId }) => dismissed.has(agentId))) {
    next = {
      ...organization,
      departments: organization.departments.map((dept) => dept.leadId && dismissed.has(dept.leadId)
        ? { ...dept, leadId: null } : dept),
      members: organization.members.filter(({ agentId }) => !dismissed.has(agentId)).map((member) =>
        member.managerId && dismissed.has(member.managerId) ? { ...member, managerId: null } : member),
    };
  }
  const departmentByName = new Map(next.departments.map((dept) => [dept.name.toLowerCase(), dept]));
  const departmentIds = new Set(next.departments.map((dept) => dept.id));
  const assignedDepartmentIds = new Map<string, string>();
  const reportDifference = (employee: HrOrganizationEmployee, field: HrOrganizationConflict["field"], studio: string, hr: string) => {
    conflicts.push({ agentId: employee.agentId, name: employee.name, field, studio, hr });
    return applyHrValues;
  };

  for (const employee of managed) {
    const { agentId } = employee;
    const manager = agentId === HR_MANAGER_ID;
    const departmentName = employee.department.trim() || (manager ? "Human Resources" : "");
    const role = employee.role.trim() || (manager ? "HR Manager" : "");
    if (!agentId || agentId.length > 160 || role.length > MAX_ORGANIZATION_LABEL || departmentName.length > MAX_ORGANIZATION_LABEL ||
      (next.members.length >= MAX_ORGANIZATION_MEMBERS && !next.members.some((item) => item.agentId === agentId))) {
      blocked.push(employee);
      continue;
    }
    const member = getOrganizationMember(next, agentId);
    const currentDepartment = next.departments.find(({ id }) => id === member.departmentId);
    const requestedDepartmentKey = departmentName.toLowerCase();
    const department = departmentByName.get(requestedDepartmentKey) ?? (manager &&
      (requestedDepartmentKey === "hr" || requestedDepartmentKey === "human resources")
        ? departmentByName.get(requestedDepartmentKey === "hr" ? "human resources" : "hr") : undefined);
    let requestedDepartmentId = department?.id;
    let departmentId = member.departmentId;
    if (departmentName && department?.id !== member.departmentId && (!currentDepartment ||
      reportDifference(employee, "department", currentDepartment.name, departmentName))) {
      if (department) {
        departmentId = department.id;
      } else if (next.departments.length < MAX_DEPARTMENTS) {
        let sequence = next.departments.length + 1;
        while (departmentIds.has(`hr-department-${sequence}`)) sequence += 1;
        departmentId = `hr-department-${sequence}`;
        requestedDepartmentId = departmentId;
        const createdDepartment = { id: departmentId, name: departmentName, leadId: null };
        departmentIds.add(departmentId);
        departmentByName.set(requestedDepartmentKey, createdDepartment);
        next = { ...next, departments: [...next.departments, createdDepartment] };
      } else {
        blocked.push(employee);
        continue;
      }
    }
    const nextRole = role && role !== member.role && (!member.role ||
      reportDifference(employee, "role", member.role, role)) ? role : member.role;
    if (nextRole !== member.role || departmentId !== member.departmentId || !next.members.some((item) => item.agentId === agentId)) {
      next = updateOrganizationMember(next, agentId, { departmentId, role: nextRole });
    }
    if (!departmentId || departmentId !== requestedDepartmentId) continue;
    assignedDepartmentIds.set(agentId, departmentId);
    if (!manager) continue;
    const hrDepartment = next.departments.find(({ id }) => id === departmentId);
    if (hrDepartment && hrDepartment.leadId !== agentId && (!hrDepartment.leadId ||
      reportDifference(employee, "department lead", names.get(hrDepartment.leadId) ?? hrDepartment.leadId, employee.name))) {
      next = {
        ...next,
        departments: next.departments.map((dept) => dept.id === departmentId ? { ...dept, leadId: agentId } : dept),
      };
    }
  }
  for (const [agentId, departmentId] of assignedDepartmentIds) {
    const leadId = next.departments.find(({ id }) => id === departmentId)?.leadId;
    const member = getOrganizationMember(next, agentId);
    if (leadId && leadId !== agentId && !member.managerId && !employees.some((employee) =>
      employee.agentId === leadId && employee.status !== "active")) {
      next = updateOrganizationMember(next, agentId, { managerId: leadId });
    }
  }
  const validated = next !== organization ? parseOfficeOrganization(next) : null;
  return { organization: validated ?? organization, conflicts, blocked, dismissed };
}

export function planHrDesks({ desks, agents, assignments, organization, employees, blockedAgentIds }: {
  desks: readonly OfficeDesk[];
  agents: ReadonlySet<string>;
  assignments: Readonly<Record<string, string>>;
  organization: OfficeOrganization;
  employees: readonly HrOrganizationEmployee[];
  blockedAgentIds: ReadonlySet<string>;
}) {
  const eligible = managedEmployees(employees).filter(({ agentId }) => agents.has(agentId) && !blockedAgentIds.has(agentId));
  const eligibleIds = new Set(eligible.map(({ agentId }) => agentId));
  const anchors = [...new Set(Object.values(assignments))].filter((agentId) => agents.has(agentId) && !eligibleIds.has(agentId))
    .map((agentId) => ({ agentId, name: agentId }));
  return planDeskAllocation({
    desks, organization, assignments,
    agents: [...eligible, ...anchors],
  });
}

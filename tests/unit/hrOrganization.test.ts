import { describe, expect, it, vi } from "vitest";
import { hydrateAgentFleetFromGateway } from "@/features/agents/operations/agentFleetHydration";
import { HR_MANAGER_ID, planHrDesks, planHrOrganization, type HrOrganizationEmployee } from "@/features/office/hr/hrOrganization";
import { getOrganizationMember, parseOfficeOrganization, type OfficeOrganization } from "@/features/office/organization/organizationState";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { HermesRuntimeProvider } from "@/lib/runtime/hermes/provider";
import { defaultStudioSettings, mergeStudioSettings, resolveDeskAssignments } from "@/lib/studio/settings";

const gateway = "ws://localhost:18789";
const otherGateway = "wss://another-gateway.example";
const manager = { agentId: HR_MANAGER_ID, name: "HR Manager", department: "Human Resources", role: "HR Manager", status: "active" } as const;
const hire = { agentId: "new-hire", name: "Design Hire", department: "design", role: "Designer", status: "active" } as const;
const organization: OfficeOrganization = {
  revision: 1,
  departments: [
    { id: "design", name: "Design", leadId: "lead" },
    { id: "hr", name: "HR", leadId: null },
    { id: "research", name: "Research", leadId: null },
  ],
  members: [
    { agentId: "lead", departmentId: "design", role: "Design lead", managerId: null },
    { agentId: "existing", departmentId: "research", role: "Analyst", managerId: null },
  ],
};

const desks = [{ _uid: "lead", x: 10, y: 10 }, { _uid: "near", x: 10, y: 11 }, { _uid: "far", x: 1, y: 1 }];

function plan(organization: OfficeOrganization, employees: HrOrganizationEmployee[], assignments: Record<string, string>) {
  return planHrDesks({ desks, agents: new Set(["lead", ...employees.filter(({ status }) => status === "active").map(({ agentId }) => agentId)]), assignments,
    organization, employees, blockedAgentIds: new Set() });
}

describe("HR organization reconciliation", () => {
  it("reuses Studio departments, adds new hires beneath the department lead and sets the HR manager as HR lead", () => {
    const result = planHrOrganization(organization, [manager, hire]);
    expect(result.organization.departments).toEqual(organization.departments.map((entry) =>
      entry.id === "hr" ? { ...entry, leadId: HR_MANAGER_ID } : entry));
    expect(getOrganizationMember(result.organization, hire.agentId)).toEqual({
      agentId: hire.agentId, departmentId: "design", role: "Designer", managerId: "lead",
    });
    expect(getOrganizationMember(result.organization, "existing")).toEqual(organization.members[1]);
    expect(parseOfficeOrganization(result.organization)).toEqual(result.organization);
    expect(planHrOrganization(result.organization, [manager, hire]).organization).toBe(result.organization);
    expect(plan(result.organization, [manager, hire], { lead: "lead" }).placements).toEqual([
      { agentId: hire.agentId, deskNumber: 2, deskUid: "near" },
      { agentId: manager.agentId, deskNumber: 3, deskUid: "far" },
    ]);
  });

  it("requires explicit approval of conflicting Studio metadata and guards reporting cycles", () => {
    const existing = { ...hire, agentId: "existing" };
    const result = planHrOrganization(organization, [existing]);
    expect(result.organization).toBe(organization);
    expect(result.conflicts).toEqual([
      { agentId: "existing", name: existing.name, field: "department", studio: "Research", hr: "design" },
      { agentId: "existing", name: existing.name, field: "role", studio: "Analyst", hr: "Designer" },
    ]);
    const managerCycle = { ...organization, members: organization.members.map((member) => member.agentId === "lead"
      ? { ...member, managerId: "existing" } : member) };
    const approved = planHrOrganization(managerCycle, [existing], { applyHrValues: true });
    expect(getOrganizationMember(approved.organization, "existing")).toMatchObject({
      departmentId: "design", role: "Designer", managerId: null,
    });
    expect(parseOfficeOrganization(approved.organization)).toEqual(approved.organization);
  });

  it("reserves inactive staff seats for restoration and removes metadata only for confirmed dismissals", () => {
    const initial = planHrOrganization(organization, [manager, hire]).organization;
    const assignments = { lead: "lead", near: hire.agentId };
    for (const status of ["standby", "archived"] as const) {
      const inactive = { ...hire, status };
      expect(planHrOrganization(initial, [manager, inactive]).organization).toBe(initial);
      expect(plan(initial, [manager, inactive], assignments).placements).toEqual([
        { agentId: manager.agentId, deskNumber: 3, deskUid: "far" },
      ]);
    }
    expect(plan(initial, [manager, hire], assignments).placements).toEqual([
      { agentId: manager.agentId, deskNumber: 3, deskUid: "far" },
    ]);
    const dismissed = planHrOrganization(initial, [manager], { dismissedAgentIds: [hire.agentId] });
    expect(dismissed.organization.members).toEqual(initial.members.filter(({ agentId }) => agentId !== hire.agentId));
    expect(dismissed.dismissed).toEqual(new Set([hire.agentId]));
    expect(planHrOrganization(initial, [manager], {}).organization).toBe(initial);
    expect(planHrOrganization(initial, [manager, hire], { dismissedAgentIds: [hire.agentId] }).dismissed.size).toBe(0);
  });

  it("releases only desks still occupied by the exact dismissed profile in the current revision and gateway", () => {
    const base = mergeStudioSettings(defaultStudioSettings(), { deskAssignments: {
      [gateway]: { lead: "lead", near: hire.agentId }, [otherGateway]: { near: hire.agentId },
    } });
    const change = (agentId: string, revision = 0) => mergeStudioSettings(base, { deskAllocations: {
      [gateway]: { organizationRevision: revision, releases: { near: agentId }, assignments: { near: manager.agentId } },
    } });
    expect(resolveDeskAssignments(change("another"), gateway)).toEqual({ lead: "lead", near: hire.agentId });
    expect(resolveDeskAssignments(change(hire.agentId, 1), gateway)).toEqual({ lead: "lead", near: hire.agentId });
    expect(resolveDeskAssignments(change(hire.agentId), gateway)).toEqual({ lead: "lead", near: manager.agentId });
    expect(resolveDeskAssignments(change(hire.agentId), otherGateway)).toEqual({ near: hire.agentId });
  });

  it("uses the current standalone roster without calling approvals absent from the gateway hello", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "agents.list") return { agents: [{ id: manager.agentId, name: manager.name, identity: { name: manager.name } }] };
      if (method === "sessions.list") return { sessions: [{ key: "agent:hr-manager:main" }] };
      if (method === "status") return { sessions: { recent: [], byAgent: [] } };
      if (method === "sessions.preview") return { previews: [] };
      throw new Error(`Unexpected call ${method}`);
    });
    const provider = new HermesRuntimeProvider({ call, getLastHello: () => ({ adapterType: "hermes", features: { methods: ["agents.list"] } }) } as unknown as GatewayClient);
    const logError = vi.fn();
    const result = await hydrateAgentFleetFromGateway({ client: provider, gatewayUrl: gateway, cachedConfigSnapshot: { config: {} },
      loadStudioSettings: async () => null, isDisconnectLikeError: () => false, logError });
    expect(result.seeds.map(({ agentId }) => agentId)).toEqual([manager.agentId]);
    expect(call.mock.calls.map(([method]) => method)).not.toContain("exec.approvals.get");
    expect(logError).not.toHaveBeenCalled();
  });
});

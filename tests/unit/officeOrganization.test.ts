import { describe, expect, it } from "vitest";
import {
  EMPTY_ORGANIZATION, getDepartmentAgentIds, parseOfficeOrganization, removeOrganizationDepartment,
  updateOrganizationMember, type OfficeOrganization,
} from "@/features/office/organization/organizationState";
import { planDeskAllocation } from "@/features/office/organization/deskAllocation";
import {
  defaultStudioSettings, mergeStudioSettings, normalizeStudioSettings, resolveDeskAssignments,
  resolveOfficeOrganization,
} from "@/lib/studio/settings";

const gateway = "http://localhost:9119";
const otherGateway = "https://other.example.net";
const organization: OfficeOrganization = {
  revision: 0,
  departments: [
    { id: "design", name: "Design", leadId: "lead" },
    { id: "ops", name: "Operations", leadId: null },
  ],
  members: [
    { agentId: "lead", departmentId: "design", role: "Director", managerId: null },
    { agentId: "one", departmentId: "design", role: "Designer", managerId: "lead" },
    { agentId: "two", departmentId: "design", role: "Designer", managerId: "one" },
    { agentId: "ops", departmentId: "ops", role: "Reviewer", managerId: null },
  ],
};

const saveOrganization = () => mergeStudioSettings(defaultStudioSettings(), {
  organizations: { [gateway]: { expectedRevision: 0, next: organization } },
});

describe("office organization", () => {
  it("guards cycles and lead membership as agents move departments", () => {
    expect(updateOrganizationMember(organization, "lead", { managerId: "two" })).toBe(organization);
    expect(updateOrganizationMember(organization, "lead", { managerId: "lead" })).toBe(organization);
    expect(parseOfficeOrganization({ ...organization, members: organization.members.map((member) =>
      member.agentId === "lead" ? { ...member, managerId: "two" } : member) })).toBeNull();
    const moved = updateOrganizationMember(organization, "lead", { departmentId: "ops" });
    expect(moved.departments[0].leadId).toBeNull();
    expect([...getDepartmentAgentIds(moved, "ops")]).toEqual(["lead", "ops"]);
    expect(parseOfficeOrganization(moved)).not.toBeNull();
    const removed = removeOrganizationDepartment(moved, "design");
    expect(removed.members.find((member) => member.agentId === "one")).toMatchObject({ departmentId: null, managerId: "lead" });
    expect(parseOfficeOrganization(removed)).not.toBeNull();
  });

  it("round-trips an organization per gateway and ignores changes from a stale draft", () => {
    const saved = saveOrganization();
    const loaded = normalizeStudioSettings(JSON.parse(JSON.stringify(saved)));
    expect(resolveOfficeOrganization(loaded, "http://127.0.0.1:9119")).toEqual({ ...organization, revision: 1 });
    expect(resolveOfficeOrganization(loaded, otherGateway)).toEqual(EMPTY_ORGANIZATION);
    const stale = mergeStudioSettings(loaded, {
      organizations: { [gateway]: { expectedRevision: 0, next: EMPTY_ORGANIZATION } },
    });
    expect(resolveOfficeOrganization(stale, gateway)).toEqual({ ...organization, revision: 1 });
  });
});

describe("automatic desk allocation", () => {
  it("clusters teammates and roles around their lead without using assigned desks or profiles", () => {
    const agents = organization.members.map(({ agentId }) => ({ agentId, name: agentId }));
    const desks = [
      { _uid: "lead-seat", x: 10, y: 10 }, { _uid: "near", x: 10, y: 18 },
      { _uid: "next-near", x: 20, y: 19 }, { _uid: "remote", x: 100, y: 100 },
    ];
    expect(planDeskAllocation({ organization, agents, desks, assignments: { "lead-seat": "lead" } })).toEqual({
      placements: [
        { deskUid: "near", deskNumber: 2, agentId: "one" },
        { deskUid: "next-near", deskNumber: 3, agentId: "two" },
        { deskUid: "remote", deskNumber: 4, agentId: "ops" },
      ],
      unassigned: [],
    });
    expect(planDeskAllocation({ organization, agents, desks: desks.slice(0, 3), assignments: { "lead-seat": "lead" } }).unassigned)
      .toEqual(["ops"]);
  });

  it("applies an allocation atomically and gives manual moves priority over stale previews", () => {
    const current = mergeStudioSettings(saveOrganization(), { deskAssignments: { [gateway]: { a: "lead" } } });
    const apply = (assignments: Record<string, string>, organizationRevision = 1) => mergeStudioSettings(current, {
      deskAllocations: { [gateway]: { organizationRevision, assignments } },
    });
    expect(resolveDeskAssignments(apply({ a: "one", b: "two" }), gateway)).toEqual({ a: "lead" });
    expect(resolveDeskAssignments(apply({ b: "lead", c: "two" }), gateway)).toEqual({ a: "lead" });
    expect(resolveDeskAssignments(apply({ b: "one", c: "one" }), gateway)).toEqual({ a: "lead" });
    expect(resolveDeskAssignments(apply({ b: "one" }, 0), gateway)).toEqual({ a: "lead" });
    const accepted = apply({ b: "one", c: "two" });
    expect(resolveDeskAssignments(accepted, gateway)).toEqual({ a: "lead", b: "one", c: "two" });
    expect(resolveDeskAssignments(accepted, otherGateway)).toEqual({});
    const moved = mergeStudioSettings(accepted, { deskAssignments: { [gateway]: { d: "one" } } });
    expect(resolveDeskAssignments(moved, gateway)).toEqual({ a: "lead", c: "two", d: "one" });
  });
});

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { assign, checkCapacity, plan, policyFrom, specialistHeading } =
  createRequire(import.meta.url)("../../server/hr/personnel-staffing");

const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;

function fixture() {
  const policy = {
    autoHire: false, autoCoach: false, protectedIds: ["hermes", "hr-manager"], idleDays: [7, 14, 30, 60, 90],
    departments: [{ department: "Engineering", maxStaff: 2, budget: 6 }],
    projects: [{ project: "Atlas", budget: 5 }],
  };
  const vacancy = {
    role: "Developer", department: "engineering", project: "atlas", task: "Summarize the release checklist.",
    skills: ["quality-check"], temporary: true, cost: 2,
  };
  const specialist = {
    agentId: "developer", department: "Engineering", project: "Atlas", role: "Developer", status: "active",
    skills: ["quality-check"], model: "local/mini", temporary: false, cost: 2, lastActiveAt: null, expiresAt: null,
  };
  const state = { agentRegistry: new Map([[specialist.agentId, { settings: { model: specialist.model } }]]) };
  const office = { policy, employees: [specialist], requests: [], models: ["local/default", "local/mini", "local/reasoning"] };
  const options = { state, home: "/tmp/hr-home", now: NOW, isBusy: () => false, approved: false };
  return { office, options, specialist, state, vacancy };
}

describe("HR staffing", () => {
  it("reuses an idle specialist in scope without consuming new staffing credits", () => {
    const { office, options, specialist, vacancy } = fixture();
    const request = plan(office, vacancy, NOW);
    assign(office, request, options);
    expect(request).toMatchObject({ status: "running", agentId: specialist.agentId, model: specialist.model });
    expect(office.employees).toEqual([specialist]);
  });

  it.each([
    { role: "Proofreader" },
    { skills: [] },
    { department: "Finance" },
    { project: "Different project" },
  ])("rejects reuse when qualifications or staffing scope differ (%j)", (change) => {
    const { office, options, specialist, vacancy } = fixture();
    Object.assign(specialist, change);
    const request = plan(office, vacancy, NOW);
    assign(office, request, options);
    expect(request).toMatchObject({ status: "pending", agentId: null });
    expect(office.employees).toHaveLength(1);
  });

  it("identifies a future assignee without hiring or dispatching and checks availability again on approval", () => {
    const { office, options, specialist, vacancy } = fixture();
    const request = plan(office, { ...vacancy, dueAt: NOW + DAY }, NOW);
    assign(office, request, options);
    expect(request).toMatchObject({ status: "planned", agentId: specialist.agentId, model: specialist.model });
    const conflict = { ...options, now: NOW + DAY, approved: true, isBusy: () => true };
    expect(() => assign(office, request, conflict)).toThrow(/unavailable/);
    assign(office, request, { ...conflict, isBusy: () => false });
    expect(request.status).toBe("running");
  });

  it("does not preassign a temporary specialist expiring by the review date", () => {
    const { office, options, specialist, vacancy } = fixture();
    Object.assign(specialist, { temporary: true, expiresAt: NOW + DAY });
    const request = plan(office, { ...vacancy, dueAt: NOW + DAY }, NOW);
    assign(office, request, options);
    expect(request).toMatchObject({ status: "planned", agentId: null });
    expect(() => plan(office, { ...vacancy, dueAt: NOW }, NOW)).toThrow(/future/);
  });

  it("provisions a scoped, approved-model specialist with trusted skills and probation", () => {
    const { office, options, specialist, state, vacancy } = fixture();
    specialist.role = "Proofreader";
    office.policy.autoHire = true;
    const request = plan(office, vacancy, NOW);
    assign(office, request, options);
    expect(request).toMatchObject({ status: "running", model: "local/mini" });
    const hire = office.employees[1];
    expect(hire).toMatchObject({
      agentId: request.agentId, department: "Engineering", project: "Atlas", skills: ["quality-check"],
      temporary: true, probationUntil: NOW + 14 * DAY, expiresAt: NOW + 30 * DAY,
    });
    const agent = state.agentRegistry.get(request.agentId) as { systemPrompt?: string } | undefined;
    expect(agent?.systemPrompt).toContain(specialistHeading(hire));
    expect(agent?.systemPrompt).toContain("verify each requested deliverable");
  });

  it("requires operator approval for permanent hires and both budgets for any paid hire", () => {
    const { office, options, specialist, vacancy } = fixture();
    specialist.role = "Proofreader";
    office.policy.autoHire = true;
    office.policy.projects = [];
    const request = plan(office, { ...vacancy, temporary: false }, NOW);
    assign(office, request, options);
    expect(request.reason).toMatch(/requires approval/);
    expect(() => assign(office, request, { ...options, approved: true })).toThrow(/both department and project/);
    expect(office.employees).toHaveLength(1);
    const temporary = plan(office, vacancy, NOW);
    assign(office, temporary, options);
    expect(temporary.reason).toMatch(/both department and project/);
  });

  it("counts standby staff and committed credits while avoiding double-counts for an existing profile", () => {
    const { office, specialist } = fixture();
    specialist.status = "standby";
    expect(() => checkCapacity(office, { ...specialist, status: "active", cost: 5 })).not.toThrow();
    expect(() => checkCapacity(office, { ...specialist, agentId: "new", cost: 4 })).toThrow(/project staffing budget/i);
    office.policy.departments[0].maxStaff = 1;
    expect(() => checkCapacity(office, { ...specialist, agentId: "new" })).toThrow(/headcount/);
    specialist.status = "archived";
    expect(() => checkCapacity(office, { ...specialist, agentId: "new", status: "active" })).not.toThrow();
  });

  it("accepts custom ascending inactivity intervals and preserves the protected profiles", () => {
    const { office } = fixture();
    expect(policyFrom({ ...office.policy, protectedIds: [], idleDays: [1, 2, 3, 5, 8] }, office))
      .toMatchObject({ protectedIds: ["hermes", "hr-manager"], idleDays: [1, 2, 3, 5, 8] });
    expect(() => policyFrom({ ...office.policy, idleDays: [7, 7, 30, 60, 90] }, office)).toThrow(/ascending/);
  });
});

import { describe, expect, it, vi } from "vitest";
import { applyLifecycle } from "../../server/hr/personnel-lifecycle";

const now = 1_800_000_000_000;

function fixture() {
  const people = ["sender", "successor", "sender-2", "hermes", "hr-manager"].map((agentId) => ({
    agentId, status: "active", role: "Specialist", department: "Operations", project: "Operations project", model: `local/${agentId}`,
    managed: agentId === "sender",
    temporary: false, expiresAt: null as number | null,
  }));
  const requests = ["pending", "planned", "completed"].map((status) => ({
    id: `${status}-work`, agentId: "sender", status, task: `Review the ${status} notes`, model: "local/sender", dueAt: now + 100,
  }));
  const office = { policy: { protectedIds: ["sender-2"] }, employees: people, requests, dismissedAgentIds: [] as string[] };
  const state = {
    agentRegistry: new Map(people.map(({ agentId, role, department, project }) => [agentId, {
      id: agentId, role, systemPrompt: `You are a specialist in the role of ${role}.\n\nDepartment: ${department}. Project: ${project}.\n\nExisting skills and boundaries.`,
    }])),
    agentFiles: new Map([
      ["sender/MEMORY.md", "An established lesson."], ["successor/MEMORY.md", "Existing recipient notes."],
      ["sender-2/MEMORY.md", "Another profile."],
    ]),
    sessionSettings: new Map([["agent:sender:main", { model: "old" }], ["agent:sender-2:main", { model: "untouched" }]]),
    conversationHistory: new Map([
      ["agent:sender:main", [{ role: "user", content: "Keep the full conversation private." }]],
      ["agent:sender-2:main", [{ role: "user", content: "An unrelated session." }]],
    ]),
    cronJobs: new Map<string, { agentId: string; enabled: boolean }>(),
  };
  const log = vi.fn();
  const isBusy = vi.fn<(agentId: string) => boolean>().mockReturnValue(false);
  const checkCapacity = vi.fn();
  const run = (type: string, extra: Record<string, unknown> = {}) => applyLifecycle({ office, state, now,
    params: { type, agentId: "sender", ...extra }, isBusy, log, checkCapacity,
    redact: (value: string) => value.replaceAll("secret-token", "[redacted]"),
  });
  return { office, state, log, isBusy, checkCapacity, run };
}

describe("HR personnel lifecycle and handovers", () => {
  it("moves eligible work in place and appends scoped, redacted receiver memory without copying sessions", () => {
    const { run, office, state, log } = fixture();
    run("transfer", { targetId: "successor", notes: "Confirm review ownership. secret-token" });
    expect(office.requests).toMatchObject([
      { id: "pending-work", status: "pending", agentId: "successor", model: "local/successor" },
      { id: "planned-work", status: "planned", agentId: "successor", model: "local/successor", dueAt: now + 100 },
      { id: "completed-work", status: "completed", agentId: "sender", model: "local/sender" },
    ]);
    expect(office.employees[0].status).toBe("active");
    const received = state.agentFiles.get("successor/MEMORY.md");
    expect(received).toContain("Existing recipient notes.");
    expect(received).toContain("An established lesson.");
    expect(received).toContain("Confirm review ownership. [redacted]");
    expect(received).toContain("pending-work");
    expect(received).not.toContain("secret-token");
    expect(received).not.toContain("Keep the full conversation private.");
    expect(state.conversationHistory.has("agent:successor:main")).toBe(false);
    expect(log).toHaveBeenCalledWith("transfer", expect.stringContaining("2 outstanding assignments"));
  });

  it("rejects transfers to protected, busy, inactive, or identical recipients before changing any records", () => {
    const { run, state, office, isBusy, log } = fixture();
    for (const targetId of ["hermes", "hr-manager", "sender-2"]) {
      expect(() => run("transfer", { targetId })).toThrow(/Protected employees/);
    }
    expect(() => run("transfer", { targetId: "sender" })).toThrow(/different active/);
    isBusy.mockImplementation((agentId) => agentId === "successor");
    expect(() => run("transfer", { targetId: "successor" })).toThrow(/in-flight/);
    isBusy.mockReturnValue(false);
    office.employees[1].status = "standby";
    expect(() => run("transfer", { targetId: "successor" })).toThrow(/different active/);
    expect(state.agentFiles.get("successor/MEMORY.md")).toBe("Existing recipient notes.");
    expect(office.requests.every(({ agentId }) => agentId === "sender")).toBe(true);
    expect(log).not.toHaveBeenCalled();
  });

  it("guards protected and busy departures and leaves scheduled jobs untouched", () => {
    const { run, state, office, isBusy } = fixture();
    expect(() => run("archive", { agentId: "sender-2" })).toThrow(/Protected employees/);
    isBusy.mockReturnValueOnce(true);
    expect(() => run("standby")).toThrow(/in-flight/);
    office.requests[0].status = "running";
    expect(() => run("transfer", { targetId: "successor" })).toThrow(/in-flight/);
    office.requests[0].status = "pending";
    expect(() => run("archive")).toThrow(/Hand over outstanding/);
    run("transfer", { targetId: "successor" });
    state.cronJobs.set("scheduled", { agentId: "sender", enabled: true });
    expect(() => run("archive")).toThrow(/scheduled jobs/);
    expect(office.employees[0].status).toBe("active");
    expect(state.cronJobs.get("scheduled")).toEqual({ agentId: "sender", enabled: true });
  });

  it("requires exact dismissal, retained handover, and a summary of current chats before releasing only that profile", () => {
    const { run, office, state } = fixture();
    run("transfer", { targetId: "successor" });
    expect(() => run("delete", { confirm: "sender" })).toThrow(/Archive the employee/);
    run("archive");
    expect(() => run("delete", { confirm: "Sender" })).toThrow(/exact profile ID/);
    expect(() => run("delete", { confirm: "sender" })).toThrow(/summarize any prior chats/);
    run("transfer", { targetId: "successor", notes: "The next action is to review the branch." });
    const targetKey = "successor/MEMORY.md";
    const transferred = state.agentFiles.get(targetKey)!;
    state.agentFiles.set(targetKey, transferred.replace("The next action", "Something else"));
    expect(() => run("delete", { confirm: "sender" })).toThrow(/Hand over/);
    state.agentFiles.set(targetKey, transferred);
    state.cronJobs.set("disabled", { agentId: "sender", enabled: false });
    state.cronJobs.set("unrelated", { agentId: "sender-2", enabled: true });
    run("delete", { confirm: "sender" });
    expect(office.dismissedAgentIds).toEqual(["sender"]);
    expect(office.employees.some(({ agentId }) => agentId === "sender")).toBe(false);
    expect([...state.agentRegistry.keys()]).toEqual(["successor", "sender-2", "hermes", "hr-manager"]);
    expect([...state.agentFiles.keys()]).toEqual([targetKey, "sender-2/MEMORY.md"]);
    expect([...state.sessionSettings.keys()]).toEqual(["agent:sender-2:main"]);
    expect([...state.conversationHistory.keys()]).toEqual(["agent:sender-2:main"]);
    expect([...state.cronJobs.keys()]).toEqual(["unrelated"]);
    expect(office.requests.find(({ id }) => id === "completed-work")).toMatchObject({ agentId: "sender", status: "completed" });
  });

  it("checks capacity before moving or restoring a profile, retaining workspace data", () => {
    const { run, office, state, checkCapacity } = fixture();
    checkCapacity.mockImplementationOnce(() => { throw new Error("Department capacity"); });
    expect(() => run("reassign", { department: "Other", role: "Reviewer" })).toThrow(/capacity/);
    expect(office.employees[0].department).toBe("Operations");
    run("reassign", { department: "Other", role: "Reviewer" });
    expect(office.employees[0]).toMatchObject({ department: "Other", role: "Reviewer" });
    expect(state.agentRegistry.get("sender")?.role).toBe("Reviewer");
    expect(state.agentRegistry.get("sender")?.systemPrompt).toBe(
      "You are a specialist in the role of Reviewer.\n\nDepartment: Other. Project: Operations project.\n\nExisting skills and boundaries.",
    );
    run("transfer", { targetId: "successor" });
    run("archive");
    checkCapacity.mockImplementationOnce(() => { throw new Error("No vacancies"); });
    expect(() => run("restore")).toThrow(/No vacancies/);
    expect(office.employees[0].status).toBe("archived");
    office.employees[0] = { ...office.employees[0], temporary: true, expiresAt: now - 1 };
    run("restore");
    expect(office.employees[0]).toMatchObject({ status: "active", expiresAt: now + 30 * 24 * 60 * 60 * 1_000 });
    expect(state.agentFiles.get("sender/MEMORY.md")).toBe("An established lesson.");
  });
});

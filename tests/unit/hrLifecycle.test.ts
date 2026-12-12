import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HrAction, HrRequestInput, HrSnapshot } from "@/features/office/hr/hrTypes";

type Store = Record<"agentRegistry" | "agentFiles" | "sessionSettings" | "cronJobs" | "conversationHistory" |
  "runReceipts" | "teamRuns" | "hr", Map<string, unknown>>;
type StoreKey = keyof Store;
type State = { get(): Store; change<T>(keys: StoreKey[], update: (next: Store) => T): T };
type Assignment = { agentId: string; runId: string; task: string; signal?: AbortSignal };
type Completion = { model: string; systemPrompt: string; task: string; signal?: AbortSignal };
type Hr = {
  handle(method: "hr.status" | "hr.action", params: object): Promise<HrSnapshot>;
  request(params: HrRequestInput, signal?: AbortSignal): Promise<unknown>;
  isAvailable(agentId: string): boolean;
  isProtected(agentId: string): boolean;
  recordOutcome(fields: StoreKey[], applyRun: (state: Store) => void, event: { agentId: string; runId: string; ok: boolean; model: string; error: string; durationMs: number }): void;
  tick(): void;
};

const requireServer = createRequire(import.meta.url);
const MODEL = "local/hr-fixture";
const DAY = 24 * 60 * 60 * 1_000;
const cleanup: Array<() => void> = [];

function memoryState(initial: Store): State {
  let state = initial;
  return {
    get: () => state,
    change(keys, update) {
      const next = { ...state };
      for (const key of keys) next[key] = new Map(next[key]);
      const result = update(next);
      state = next;
      return result;
    },
  };
}

function fixture(existingAgents: Record<string, string> = {}) {
  const { createHr, validateStoredHr } = requireServer("../../server/hr") as {
    createHr(options: {
      state: State; home: string; defaultModel: string; isBusy(agentId: string): boolean;
      redact(value: string): string; notify(): void;
      dispatch(assignment: Assignment): Promise<{ ok: boolean; response?: string }>;
      complete(completion: Completion): Promise<string>;
    }): Hr;
    validateStoredHr(value: unknown, key: string): boolean;
  };
  const home = mkdtempSync(join(tmpdir(), "hr-lifecycle-"));
  cleanup.push(() => rmSync(home, { force: true, recursive: true }));
  const store: Store = {
    agentRegistry: new Map(), agentFiles: new Map(), sessionSettings: new Map(), cronJobs: new Map(),
    conversationHistory: new Map(), runReceipts: new Map(), teamRuns: new Map(), hr: new Map(),
  };
  let state = memoryState(store);
  const busy = new Set<string>();
  const dispatch = vi.fn(async ({ runId, agentId }: Assignment) => {
    state.change(["runReceipts"], ({ runReceipts }) => runReceipts.set(runId, {
      fingerprint: runId, status: "completed", outcome: "completed", agentId, response: "Fixture delivery.",
    }));
    return { ok: true, response: "Fixture delivery." };
  });
  const complete = vi.fn(async ({ systemPrompt }: Completion) => systemPrompt.includes("Before submitting work")
    ? "Verified deliverable." : "Draft deliverable.");
  function agent(id: string, role: string) {
    state.change(["agentRegistry"], ({ agentRegistry }) => agentRegistry.set(id, {
      id, role, name: role, workspace: join(home, ".hermes", `workspace-${id}`), systemPrompt: `You are a ${role}.`,
      settings: { model: MODEL, wipe: false, continuity: true },
    }));
  }
  agent("hermes", "Orchestrator");
  agent("hr-manager", "HR Manager");
  for (const [id, role] of Object.entries(existingAgents)) agent(id, role);
  function open() {
    return createHr({
      state, home, defaultModel: MODEL, isBusy: (id) => busy.has(id),
      redact: (value) => value, notify: vi.fn(), dispatch, complete,
    });
  }
  let hr = open();
  const status = () => hr.handle("hr.status", {});
  const action = async (idempotencyKey: string, input: HrAction, revision?: number) => hr.handle("hr.action", {
    ...input, revision: revision ?? (await status()).revision, idempotencyKey,
  });
  function restart() {
    const restored = Object.fromEntries(Object.entries(state.get()).map(([key, entries]) => [
      key, new Map(JSON.parse(JSON.stringify([...entries]))),
    ])) as Store;
    expect(validateStoredHr(restored.hr.get("office"), "office")).toBe(true);
    state = memoryState(restored);
    hr = open();
  }
  return { action, busy, complete, dispatch, restart, status, state: () => state, hr: () => hr };
}

const staffing: HrRequestInput = {
  role: "Editor", department: "Editorial", project: "Handbook", task: "Edit the first entry.",
  temporary: true, cost: 2, skills: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0)) dispose();
});

describe("HR service lifecycle", () => {
  it("uses both staffing caps, reuses capacity, and blocks over-budget and scheduled assignments", async () => {
    const office = fixture();
    const policy = {
      ...(await office.status()).policy, autoHire: true,
      departments: [{ department: "Editorial", maxStaff: 2, budget: 5 }],
    };
    await office.action("department-only", { type: "policy", policy });
    const initialRequest = { ...staffing, task: "Request without a project cap." };
    await office.hr().request(initialRequest);
    const findRequest = async (task: string) => (await office.status()).requests.find((request) => request.task === task)!;
    const waiting = await findRequest(initialRequest.task);
    expect(waiting).toMatchObject({ status: "pending", agentId: null });
    expect(office.dispatch).not.toHaveBeenCalled();
    await office.action("reject-uncapped", { type: "reject", requestId: waiting.id });

    await office.action("both-caps", {
      type: "policy", policy: { ...policy, projects: [{ project: "Handbook", budget: 3 }] },
    });
    const permanent = { ...staffing, temporary: false, task: "Staff a permanent position." };
    await office.hr().request(permanent);
    const permanentRequest = await findRequest(permanent.task);
    expect(permanentRequest).toMatchObject({ status: "pending", agentId: null });
    expect(office.dispatch).not.toHaveBeenCalled();
    await office.action("reject-permanent", { type: "reject", requestId: permanentRequest.id });

    await office.hr().request(staffing);
    await vi.waitFor(async () => expect(await findRequest(staffing.task)).toMatchObject({ status: "completed" }));
    const first = await findRequest(staffing.task);
    expect(first.agentId).toBeTruthy();
    expect(office.dispatch).toHaveBeenCalledTimes(1);

    const reuse = { ...staffing, task: "Edit the second entry." };
    await office.hr().request(reuse);
    await vi.waitFor(async () => expect(await findRequest(reuse.task)).toMatchObject({
      status: "completed", agentId: first.agentId,
    }));
    expect(office.dispatch).toHaveBeenCalledTimes(2);
    expect((await office.status()).employees.filter(({ role }) => role === staffing.role)).toHaveLength(1);

    const overBudget = { ...staffing, role: "Indexer", task: "Build an index." };
    await office.hr().request(overBudget);
    const blocked = await findRequest(overBudget.task);
    expect(blocked).toMatchObject({ status: "pending", agentId: null });
    await expect(office.action("approve-over-budget", { type: "approve", requestId: blocked.id })).rejects.toThrow();

    const tomorrow = Date.now() + DAY;
    const planned = { ...staffing, dueAt: tomorrow, task: "Edit tomorrow's entry." };
    await office.hr().request(planned);
    expect(await findRequest(planned.task)).toMatchObject({ status: "planned", dueAt: tomorrow, agentId: first.agentId });
    vi.spyOn(Date, "now").mockReturnValue(tomorrow + DAY);
    office.hr().tick();
    const due = await findRequest(planned.task);
    expect(due.status).toBe("pending");
    expect(office.dispatch).toHaveBeenCalledTimes(2);
    vi.spyOn(Date, "now").mockReturnValue(tomorrow + 31 * DAY);
    office.hr().tick();
    expect(office.hr().isAvailable(first.agentId!)).toBe(true);
    await office.action("decline-planned", { type: "reject", requestId: due.id });
    office.state().get().cronJobs.set("job", { agentId: first.agentId, enabled: true });
    office.hr().tick();
    expect(office.hr().isAvailable(first.agentId!)).toBe(true);
    office.state().get().cronJobs.delete("job");
    office.hr().tick();
    expect(office.hr().isAvailable(first.agentId!)).toBe(false);
    await office.action("renew", { type: "restore", agentId: first.agentId! });
    expect(office.hr().isAvailable(first.agentId!)).toBe(true);
    await office.hr().request({ ...staffing, task: "Edit after renewal." });
    expect(office.dispatch).toHaveBeenCalledTimes(3);
    expect(office.dispatch.mock.calls[2][0].agentId).toBe(first.agentId);
  });

  it("reserves planned work for an existing profile and dispatches to its successor only after approval", async () => {
    const office = fixture({ a: "Editor", b: "Editor" });
    const dueAt = Date.now() + DAY;
    await office.hr().request({ ...staffing, dueAt });
    const [planned] = (await office.status()).requests;
    expect(planned).toMatchObject({ status: "planned", agentId: "a" });
    await expect(office.action("archive-too-soon", { type: "archive", agentId: "a" })).rejects.toThrow(/outstanding/);
    await office.action("handover", { type: "transfer", agentId: "a", targetId: "b", notes: "Review draft 2." });
    await office.action("archive-source", { type: "archive", agentId: "a" });
    office.restart();
    vi.spyOn(Date, "now").mockReturnValue(dueAt + 1);
    office.hr().tick();
    expect((await office.status()).requests[0]).toMatchObject({ id: planned.id, status: "pending", agentId: "b" });
    expect(office.dispatch).not.toHaveBeenCalled();
    await office.action("dispatch", { type: "approve", requestId: planned.id });
    expect(office.dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      agentId: "b", task: staffing.task, runId: expect.stringMatching(/^hr-dispatch:/),
    }));
  });

  it("transfers knowledge before a guarded archive and permanent deletion, including restart", async () => {
    const office = fixture({ source: "Writer", target: "Copy Editor" });
    office.state().change(["agentFiles"], ({ agentFiles }) => {
      agentFiles.set("source/MEMORY.md", "Knowledge to preserve for the handoff.");
      agentFiles.set("target/MEMORY.md", "Existing target knowledge.");
    });
    expect(office.hr().isProtected("hermes")).toBe(true);
    expect(office.hr().isProtected("hr-manager")).toBe(true);
    await expect(office.action("protected-archive", { type: "archive", agentId: "hr-manager" })).rejects.toThrow();
    await expect(office.action("delete-active", { type: "delete", agentId: "source", confirm: "source" })).rejects.toThrow();
    office.busy.add("source");
    await expect(office.action("archive-busy", { type: "archive", agentId: "source" })).rejects.toThrow();
    office.busy.clear();

    await office.action("transfer", { type: "transfer", agentId: "source", targetId: "target", notes: "Complete the draft." });
    const targetKnowledge = [...office.state().get().agentFiles]
      .filter(([key]) => key.startsWith("target/")).map(([, value]) => value).join("\n");
    expect(targetKnowledge).toContain("Knowledge to preserve for the handoff.");
    expect(targetKnowledge).toContain("Existing target knowledge.");
    expect(targetKnowledge).toContain("Complete the draft.");
    await office.action("archive-idle", { type: "archive", agentId: "source" });
    office.restart();
    expect(office.hr().isAvailable("source")).toBe(false);
    expect((await office.status()).employees.find(({ agentId }) => agentId === "source")?.status).toBe("archived");
    await expect(office.action("wrong-confirmation", { type: "delete", agentId: "source", confirm: "target" })).rejects.toThrow();
    await office.action("delete-archive", { type: "delete", agentId: "source", confirm: "source" });
    office.restart();
    expect((await office.status()).employees.map(({ agentId }) => agentId)).not.toContain("source");
    expect(office.state().get().agentRegistry.has("source")).toBe(false);
    expect(office.state().get().agentFiles.has("source/MEMORY.md")).toBe(false);
    expect([...office.state().get().agentFiles].filter(([key]) => key.startsWith("target/"))
      .map(([, value]) => value).join("\n")).toBe(targetKnowledge);
  });

  it("publishes the employee outcome in the same snapshot as the terminal receipt and chat", async () => {
    const office = fixture({ writer: "Editor" });
    const commit = vi.spyOn(office.state(), "change");
    const result = { agentId: "writer", runId: "first", ok: true, model: MODEL, durationMs: 120, error: "" };
    office.hr().recordOutcome(["runReceipts", "conversationHistory"], (draft) => {
      draft.runReceipts.set("first", { status: "completed" });
      draft.conversationHistory.set("agent:writer:main", [{ role: "assistant", content: "Done" }]);
    }, result);
    expect(commit).toHaveBeenCalledTimes(1);
    expect([...commit.mock.calls[0][0]]).toEqual(expect.arrayContaining(["hr", "runReceipts", "conversationHistory"]));
    office.restart();
    expect((await office.status()).employees.find((person) => person.agentId === "writer")?.completed).toBe(1);
    expect(office.state().get().runReceipts.get("first")).toMatchObject({ status: "completed" });
    expect(office.state().get().conversationHistory.get("agent:writer:main")).toHaveLength(1);
    expect(() => office.hr().recordOutcome(["runReceipts"], (draft) => {
      draft.runReceipts.set("second", { status: "completed" });
      throw new Error("Write refused");
    }, { ...result, runId: "second" })).toThrow("Write refused");
    expect(office.state().get().runReceipts.has("second")).toBe(false);
    expect((await office.status()).employees.find((person) => person.agentId === "writer")?.completed).toBe(1);
  });

  it("rolls back through the regular outcome path without rerunning training on idempotent retries", async () => {
    const office = fixture({ coach: "Reviewer" });
    const initial = await office.status();
    const coaching = {
      type: "train", agentId: "coach", instructions: "", skill: "quality-check", model: MODEL,
      task: "Review this deliverable.", expected: "Verified deliverable",
    } as const;
    const [trained, retry] = await Promise.all([
      office.action("training", coaching, initial.revision),
      office.action("training", coaching, initial.revision),
    ]);
    expect(retry).toEqual(trained);
    expect(trained.employees.find(({ agentId }) => agentId === "coach")).toMatchObject({ training: { passed: true, applied: false } });
    await office.action("training", coaching, initial.revision);
    expect(office.complete).toHaveBeenCalledTimes(2);
    await office.action("apply", { type: "apply", agentId: "coach" });
    expect(office.state().get().agentFiles.get("coach/HR_DEVELOPMENT.md")).toContain("Before submitting work");
    office.restart();

    const saveFailure = ({ runReceipts }: Store) => { runReceipts.set("failure", { status: "failed" }); };
    const failure = { agentId: "coach", ok: false, model: MODEL, error: "JSON parse error", durationMs: 200 };
    office.hr().recordOutcome(["runReceipts"], saveFailure, { ...failure, runId: "run-1" });
    office.hr().recordOutcome(["runReceipts"], saveFailure, { ...failure, runId: "run-1" });
    office.hr().recordOutcome(["runReceipts"], saveFailure, { ...failure, runId: "run-2" });
    expect((await office.status()).employees.find(({ agentId }) => agentId === "coach"))
      .toMatchObject({ failed: 2, canRollback: true, skills: ["quality-check"] });
    office.hr().recordOutcome(["runReceipts"], saveFailure, { ...failure, runId: "run-3" });
    expect((await office.status()).employees.find(({ agentId }) => agentId === "coach"))
      .toMatchObject({ failed: 3, canRollback: false, skills: [], training: { applied: false } });
    expect(office.state().get().agentFiles.has("coach/HR_DEVELOPMENT.md")).toBe(false);
    expect(office.complete).toHaveBeenCalledTimes(2);
    expect(office.dispatch).not.toHaveBeenCalled();
  });
});

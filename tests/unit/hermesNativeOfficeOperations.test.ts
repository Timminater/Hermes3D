// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { subscribeKanbanActivity, KANBAN_ACTIVITY_LEASE_MS } from "../../server/hermes-agent/kanban-activity";
import { createNativeTasks } from "../../server/hermes-agent/native-tasks";
import { createNativeCron } from "../../server/hermes-agent/native-cron";
import { createCronReceipts } from "../../server/hermes-agent/cron-receipts";
import { HermesHttpError } from "../../server/hermes-agent/http";
import { toHermes3dCronJobs } from "../../server/hermes-agent/bridge";
import { createHermesProfileApi } from "../../server/hermes-agent/profile-api";
import { parseTurnFrame } from "../../server/hermes-agent/office-speech";
import { resolveOfficeIntentSnapshot } from "@/lib/office/deskDirectives";
import { isInferredGatewayDuplicateCandidate } from "@/features/office/tasks/useTaskBoardController";
import { taskBoardReducer } from "@/features/office/tasks/taskBoardState";
import type { TaskBoardCard } from "@/features/office/tasks/types";

const temporary: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const scratch = async () => {
  const directory = await mkdtemp(join(tmpdir(), "hermes3d-cron-"));
  temporary.push(directory);
  return directory;
};

const task = (extra = {}) => ({ id: "task-1", title: "A card", status: "triage", ...extra });

describe("native board operations", () => {
  it("checks the current selection on demand without changing other reads or an explicit write board", async () => {
    let active = "original";
    const request = vi.fn(async (route: string, options?: { method?: string }) => {
      if (route === "/boards") return { boards: [{ slug: "original" }, { slug: "different" }], current: active };
      if (route.startsWith("/board?")) return { columns: [{ tasks: [] }] };
      if (options?.method === "POST") {
        expect(route).toBe("/tasks?board=original");
        return { task: task() };
      }
      throw new HermesHttpError(404, "task __hermes3d_detail_probe__ not found");
    });
    const board = createNativeTasks(request, "board-refresh-fixture");
    expect(await board.detect()).toBe(true);
    active = "different";
    const [fresh, cached] = await Promise.all([board.list({ refreshBoard: true }), board.list({})]);
    expect(fresh.board).toBe("different");
    expect(cached.board).toBe("original");
    await expect(board.list({})).resolves.toMatchObject({ board: "original" });
    await expect(board.create({ board: "original", title: "A card", idempotencyKey: "fixture-explicit-board" }))
      .resolves.toMatchObject({ id: "kanban:original:task-1" });
  });

  it("includes the board on every call and coalesces repeated task creation including unknown acknowledgements", async () => {
    const stored: ReturnType<typeof task>[] = [];
    const request = vi.fn(async (path: string, options?: { method?: string; body?: object }) => {
      if (path === "/boards") return { boards: [{ slug: "chosen" }], current: "chosen" };
      expect(path).toContain("?board=chosen");
      if (path.startsWith("/board?")) return { columns: [{ tasks: stored }] };
      if (options?.method === "POST") {
        expect(options.body).toMatchObject({ title: "A card", body: "  note\n", triage: true, idempotency_key: "request1" });
        stored.push(task({ body: "  note\n", idempotency_key: "request1" }));
        throw new Error("Lost create response");
      }
      if (options?.method === "PATCH") {
        expect(options.body).toEqual({ status: "ready" });
        return { task: task({ status: "ready" }) };
      }
      if (options?.method === "DELETE") return { deleted: true, task_id: "task-1" };
      throw new Error("Unexpected request");
    });
    const first = createNativeTasks(request, "backend1");
    expect(await first.detect()).toBe(true);
    expect(await first.list({})).toEqual({ tasks: [], board: "chosen" });
    const input = { board: "chosen", title: "A card", description: "  note\n", idempotencyKey: "request1" };
    const results = await Promise.allSettled([first.create(input), first.create(input)]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
    const retry = createNativeTasks(request, "backend1");
    expect(await retry.create(input)).toMatchObject({ id: "kanban:chosen:task-1" });
    expect(await retry.update({ id: "kanban:chosen:task-1", status: "working" })).toMatchObject({ status: "scheduled" });
    await expect(retry.remove("kanban:task-1")).rejects.toThrow("task ID");
    expect(await retry.remove("kanban:chosen:task-1")).toEqual({ ok: true, removed: true });
  });

  it("retains two matching titles as distinct native cards and keeps board identity on a no-op", () => {
    const cards = ["first", "second"].map((id) => ({
      id: `kanban:chosen:${id}`, title: "Same", source: "hermes_event", isArchived: false,
    } as TaskBoardCard));
    const state = { cards, selectedCardId: null };
    expect(cards.filter(isInferredGatewayDuplicateCandidate)).toEqual([]);
    const next = taskBoardReducer(state, { type: "replaceKanban", cards: cards.map((card) => ({ ...card })) });
    expect(next).toBe(state);
  });
});

describe("worker observations", () => {
  it("shares one bounded watcher across tabs, preserves a failed poll and replays a reconnect", async () => {
    vi.useFakeTimers();
    let failing = false;
    let running = true;
    const request = vi.fn(async (path: string) => {
      if (path === "/boards") return { boards: [{ slug: "one", counts: { running: Number(running) } }] };
      if (failing) throw new Error("Restarting Hermes");
      return { workers: [{ run_id: 8, task_id: "task", profile: "alpha", task_title: "Card" }] };
    });
    const options = { backend: "test", intervalMs: 2000, request, log: vi.fn() };
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = subscribeKanbanActivity({ ...options, onSnapshot: first });
    const stopSecond = subscribeKanbanActivity({ ...options, onSnapshot: second });
    try {
      await vi.advanceTimersByTimeAsync(1000);
      expect(request).toHaveBeenCalledTimes(2);
      expect(first).toHaveBeenLastCalledWith([{ key: "kanban:one:task:8", profile: "alpha", title: "Card", observedAt: Date.now() }]);
      expect(second.mock.lastCall).toEqual(first.mock.lastCall);
      const observedAt = Date.now();
      failing = true;
      await vi.advanceTimersByTimeAsync(2000);
      expect(second.mock.lastCall).toEqual(first.mock.lastCall);
      expect(second.mock.lastCall?.[0]).toEqual([expect.objectContaining({ observedAt })]);
      const reconnected = vi.fn();
      const stopReconnect = subscribeKanbanActivity({ ...options, onSnapshot: reconnected });
      await vi.advanceTimersByTimeAsync(1);
      expect(reconnected.mock.lastCall?.[0]).toHaveLength(1);
      stopReconnect();
      await vi.advanceTimersByTimeAsync(KANBAN_ACTIVITY_LEASE_MS);
      expect(first).toHaveBeenLastCalledWith([]);
      failing = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(first.mock.lastCall?.[0]).toHaveLength(1);
      running = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(first).toHaveBeenLastCalledWith([]);
    } finally { stopFirst(); stopSecond(); }
    const calls = request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(request).toHaveBeenCalledTimes(calls);
  });

  it("accepts fresh external lifecycle frames and keeps machine messages out of movement intents", () => {
    const frame = { kind: "agent.activity", profile: "alpha", sessionId: "saved", runId: "real-run", phase: "start", atMs: 500 };
    expect(parseTurnFrame(JSON.stringify(frame), 600)).toMatchObject(frame);
    expect(parseTurnFrame(JSON.stringify({ ...frame, phase: "invented" }), 600)).toBeNull();
    expect(parseTurnFrame(JSON.stringify(frame), 21_500)).toBeNull();
    expect(resolveOfficeIntentSnapshot("[HEARTBEAT] go to your desk").desk).toBeNull();
    expect(resolveOfficeIntentSnapshot("[Team] go to your desk").desk).toBeNull();
    expect(resolveOfficeIntentSnapshot("go to your desk").desk).toBe("desk");
  });
});

const alpha = { id: "alpha", workspace: "/profiles/alpha" };
const beta = { id: "beta", workspace: "/profiles/beta" };
const createInput = { name: "Alert", agentId: "beta", payload: { kind: "agentTurn", message: "Inspect" },
  schedule: { kind: "every", everyMs: 120_000 }, idempotencyKey: "create-review" };

describe("profile-owned cron", () => {
  it("reads ownership before mutation and blocks wrong, duplicate or unproven owners", async () => {
    const directory = await scratch();
    const jobs = new Map<string, Record<string, unknown>[]>([["alpha", []], ["beta", [{ id: "job-1", profile: "beta" }]]]);
    const request = vi.fn(async (path: string, agent: typeof alpha, options?: { method?: string }) => {
      if (!options) return jobs.get(agent.id);
      expect(path).toBe("/api/cron/jobs/job-1");
      expect(agent.id).toBe("beta");
      jobs.set("beta", []);
      return { ok: true };
    });
    const cron = createNativeCron({ api: { request }, roster: () => [alpha, beta],
      requireAgent: (id: string) => id === "alpha" ? alpha : beta,
      receipts: createCronReceipts("ws://cron-owner.invalid", directory), mapJobs: toHermes3dCronJobs });
    await expect(cron.mutate("remove", { id: "job-1", agentId: "alpha" })).rejects.toThrow("ownership");
    jobs.set("alpha", [{ id: "job-1", profile: "alpha" }]);
    await expect(cron.mutate("remove", { id: "job-1", agentId: "beta" })).rejects.toThrow("ownership");
    expect(request.mock.calls.every(([, , options]) => !options)).toBe(true);
    jobs.set("alpha", []);
    expect(await cron.mutate("remove", { id: "job-1", agentId: "beta" })).toEqual({ ok: true, removed: true });
  });

  it("confirms real cron creates, stores only a receipt and keeps uncertain writes reserved", async () => {
    const directory = await scratch();
    const rows: Record<string, unknown>[] = [];
    let lost = false;
    const request = vi.fn(async (path: string, agent: typeof alpha, options?: { method?: string }) => {
      expect(path).toBe("/api/cron/jobs");
      expect(agent.id).toBe("beta");
      if (!options) return rows;
      const job = { id: `job-${rows.length}`, name: "Alert", profile: "beta", schedule: { kind: "interval", minutes: 2 } };
      rows.push(job);
      if (lost) throw new Error("Response lost");
      return job;
    });
    const create = () => createNativeCron({ api: { request }, roster: () => [beta], requireAgent: () => beta,
      receipts: createCronReceipts("ws://cron-receipts.invalid", directory), mapJobs: toHermes3dCronJobs });
    const result = await create().mutate("add", createInput);
    expect(result).toMatchObject({ id: "job-0", agentId: "beta", schedule: { kind: "every", everyMs: 120_000 } });
    expect(await create().mutate("add", createInput)).toEqual(result);
    lost = true;
    const uncertain = { ...createInput, idempotencyKey: "uncertain" };
    await expect(create().mutate("add", uncertain)).rejects.toThrow("may have applied");
    await expect(create().mutate("add", uncertain)).rejects.toThrow("may have applied");
    const child = execFileSync(process.execPath, ["-e", `
      const { createCronReceipts } = require(process.argv[1]);
      const receipts = createCronReceipts('ws://cron-receipts.invalid', process.argv[2]);
      receipts(JSON.parse(process.argv[3]), 'add', 'uncertain',
        { name: 'Alert', prompt: 'Inspect', schedule: 'every 2m', deliver: 'local' },
        () => { throw new Error('DUPLICATE SUBMISSION'); },
        () => { throw new Error('FAKE RECEIPT'); },
      ).then(() => process.exit(1), (error) => {
        process.stdout.write(error.message);
        if (!error.message.includes('A previous attempt has no confirmed result')) process.exitCode = 1;
      });
    `, resolve("server/hermes-agent/cron-receipts.js"), directory, JSON.stringify(beta)], { encoding: "utf8" });
    expect(child).toContain("A previous attempt has no confirmed result");
    expect(request.mock.calls.filter(([, , options]) => options?.method === "POST")).toHaveLength(2);
  });

  it.each(["add", "run"])("keeps a confirmed cron %s reserved if readback returns HTTP 404", async (action) => {
    const directory = await scratch();
    const job = { id: "job-1", profile: "beta", last_run_at: "before" };
    let readbackFailed = false;
    const request = vi.fn(async (_path: string, _agent: typeof beta, options?: { method?: string }) => {
      if (options?.method === "POST") {
        readbackFailed = true;
        return job;
      }
      if (readbackFailed) throw new HermesHttpError(404, "Readback unavailable");
      return [job];
    });
    const cron = createNativeCron({ api: { request }, roster: () => [beta], requireAgent: () => beta,
      receipts: createCronReceipts("ws://cron-readback.invalid", directory), mapJobs: toHermes3dCronJobs });
    const input = action === "add" ? createInput : { id: job.id, agentId: beta.id, idempotencyKey: "run-readback" };

    await expect(cron.mutate(action, input)).rejects.toThrow("may have applied");
    await expect(cron.mutate(action, input)).rejects.toThrow("A previous attempt has no confirmed result");
    expect(request.mock.calls.filter(([, , options]) => options?.method === "POST")).toHaveLength(1);
  });

  it("retries a rejected submission with the same operation key", async () => {
    const directory = await scratch();
    const savedJob = { id: "job-1", profile: "beta", schedule: { kind: "interval", minutes: 2 } };
    let refused = true;
    const request = vi.fn(async (_path: string, _agent: typeof beta, options?: { method?: string }) => {
      if (!options) return [savedJob];
      if (refused) throw new HermesHttpError(403, "Submission refused");
      return savedJob;
    });
    const cron = createNativeCron({ api: { request }, roster: () => [beta], requireAgent: () => beta,
      receipts: createCronReceipts("ws://cron-refused.invalid", directory), mapJobs: toHermes3dCronJobs });

    await expect(cron.mutate("add", createInput)).rejects.toThrow("Submission refused");
    refused = false;
    await expect(cron.mutate("add", createInput)).resolves.toMatchObject({ id: "job-1", agentId: beta.id });
    expect(request.mock.calls.filter(([, , options]) => options?.method === "POST")).toHaveLength(2);
  });

  it.each([true, false])("replays a completed one-shot cron run after the job and bridge exit with explicit owner: %s", async (explicit) => {
    const directory = await scratch();
    const job = { id: "job-1", profile: "beta" };
    const url = "ws://cron-one-shot.invalid";
    let rows = [job];
    const request = vi.fn(async (path: string, _agent: typeof beta, options?: { method?: string }) => {
      if (!options) return rows;
      expect(path).toBe("/api/cron/jobs/job-1/trigger");
      expect(options.method).toBe("POST");
      rows = [];
      return { ...job, enabled: false, state: "completed" };
    });
    const cron = createNativeCron({ api: { request }, roster: () => [beta], requireAgent: () => beta,
      receipts: createCronReceipts(url, directory), mapJobs: toHermes3dCronJobs });
    const input = { id: job.id, ...(explicit ? { agentId: beta.id } : {}), idempotencyKey: "run-once" };
    const expected = { id: job.id, ok: true, ran: true };
    await expect(cron.mutate("run", input)).resolves.toEqual(expected);
    await expect(cron.mutate("run", input)).resolves.toEqual(expected);

    const stdout = execFileSync(process.execPath, ["-e", `
      const { createCronReceipts } = require('./server/hermes-agent/cron-receipts');
      const { createNativeCron } = require('./server/hermes-agent/native-cron');
      const agent = JSON.parse(process.argv[3]);
      const cron = createNativeCron({
        api: { request() { throw new Error('Backend read or write attempted during receipt replay'); } },
        roster: () => [agent], requireAgent: () => agent,
        receipts: createCronReceipts(process.argv[1], process.argv[2]),
      });
      cron.mutate('run', JSON.parse(process.argv[4])).then((receipt) => {
        process.stdout.write(JSON.stringify(receipt));
      }, (error) => { console.error(error); process.exitCode = 1; });
    `, url, directory, JSON.stringify(beta), JSON.stringify(input)], { encoding: "utf8" });
    expect(JSON.parse(stdout)).toEqual(expected);
    expect(request.mock.calls.filter(([, , options]) => options?.method === "POST")).toHaveLength(1);
  });
});

describe("native profile files and skill status", () => {
  it("rejects reserved native selector names before sending a skill or cron request", async () => {
    const request = vi.fn();
    const api = createHermesProfileApi(request);
    await expect(api.updateSkill({ ...beta, id: "current" }, { skillKey: "daily", enabled: false }))
      .rejects.toThrow("REST selector");
    expect(() => api.request("/api/cron/jobs", { ...alpha, id: "all" }, undefined))
      .toThrow("REST selector");
    expect(request).not.toHaveBeenCalled();
  });
  it("routes to the selected profile, validates readback and rejects mismatched remote paths", async () => {
    let content = "before";
    let path = "/profiles/beta/SOUL.md";
    const request = vi.fn(async (route: string, options?: { method?: string; body?: { content?: string } }) => {
      expect(route).toBe("/api/plugins/hermes3d-profile-files/v1/profile/beta/files/SOUL.md");
      if (options?.method === "PUT") content = options.body?.content ?? "";
      return { name: "SOUL.md", missing: false, content, path };
    });
    const api = createHermesProfileApi(request);
    expect(await api.writeFile(beta, "SOUL.md", "  keep spaces\n")).toMatchObject({ file: { content: "  keep spaces\n" } });
    await expect(api.readFile(beta, "../AGENTS.md")).rejects.toThrow("filename");
    path = "/profiles/alpha/SOUL.md";
    await expect(api.readFile(beta, "SOUL.md")).rejects.toThrow("outside");
  });

  it("checks toggled skill status in the same profile and marks disabled skills ineligible", async () => {
    let enabled = true;
    const request = vi.fn(async (path: string, options?: { method?: string; body?: { enabled: boolean } }) => {
      expect(path).toMatch(/\?profile=beta$/);
      if (options?.method === "PUT") {
        enabled = options.body?.enabled ?? true;
        return { ok: true, name: "daily", enabled };
      }
      return [{ name: "daily", enabled, provenance: "bundled" }];
    });
    const api = createHermesProfileApi(request);
    expect(await api.updateSkill(beta, { skillKey: "daily", enabled: false })).toMatchObject({ ok: true });
    expect(await api.skillStatus(beta)).toMatchObject({ skills: [{ skillKey: "daily", disabled: true, eligible: false }] });
  });
});
